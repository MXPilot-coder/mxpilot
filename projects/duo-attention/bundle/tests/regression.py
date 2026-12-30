import math
import torch

B = 1
H = 8
K = 4
D = 16
G = H // K
W = H * D
M = 192
V = 97
LAYERS = 2
SINK = 4
RECENT = 60
EPS = 1e-6
THETA = 10000.0
PATTERN = ((0, 1, 0, 1), (1, 0, 0, 0))
CHUNKS = (32, 96) + (128,) * 15
PROMPT = sum(CHUNKS)
DECODE = 16
TOTAL = PROMPT + DECODE
DT = torch.float64


def _inputs(seed):
    rng = torch.Generator(device='cpu').manual_seed(int(seed))

    def rand(*shape):
        return torch.randn(*shape, generator=rng, device='cpu', dtype=DT)

    def weight(out_dim, in_dim):
        return rand(out_dim, in_dim) * (0.65 / math.sqrt(in_dim))

    state = {
        'model.embed_tokens.weight': rand(V, W) * 0.5,
        'model.norm.weight': 1.0 + rand(W) * 0.04,
        'lm_head.weight': weight(V, W),
    }
    for layer in range(LAYERS):
        p = f'model.layers.{layer}.'
        state[p + 'input_layernorm.weight'] = 1.0 + rand(W) * 0.04
        state[p + 'post_attention_layernorm.weight'] = 1.0 + rand(W) * 0.04
        for name, out_dim in (('q_proj', W), ('k_proj', K * D), ('v_proj', K * D), ('o_proj', W)):
            state[p + 'self_attn.' + name + '.weight'] = weight(out_dim, W)
        state[p + 'mlp.gate_proj.weight'] = weight(M, W)
        state[p + 'mlp.up_proj.weight'] = weight(M, W)
        state[p + 'mlp.down_proj.weight'] = weight(W, M)
    ids = torch.randint(3, V, (B, PROMPT), generator=rng, device='cpu')
    return state, ids


def _pack(parts):
    result = torch.cat([x.reshape(-1) for x in parts])
    assert result.numel() <= 4194304
    assert torch.isfinite(result).all().item()
    return result


@torch.no_grad()
def reference(seed):
    state, prompt = _inputs(seed)
    history = [None] * LAYERS
    output = []
    offset = 0
    next_id = None
    inv = THETA ** (-torch.arange(0, D, 2, dtype=DT, device='cpu') / D)

    def norm(x, scale):
        return x * torch.rsqrt(x.square().mean(dim=-1, keepdim=True) + EPS) * scale

    for step, n in enumerate(CHUNKS + (1,) * DECODE):
        end = offset + n
        ids = prompt[:, offset:end] if step < len(CHUNKS) else next_id
        x = state['model.embed_tokens.weight'][ids]
        pos = torch.arange(offset, end, device='cpu')
        keys = torch.arange(end, device='cpu')
        angle = pos.to(DT)[:, None] * inv[None, :]
        phase = torch.polar(torch.ones_like(angle), angle)[None, None, :, :]

        def rotate(t):
            a, b = t.chunk(2, dim=-1)
            z = torch.complex(a, b) * phase
            return torch.cat((z.real, z.imag), dim=-1)

        for layer in range(LAYERS):
            p = f'model.layers.{layer}.'
            a = p + 'self_attn.'
            h = norm(x, state[p + 'input_layernorm.weight'])

            def project(name, heads):
                y = h @ state[a + name + '.weight'].T
                return y.reshape(B, n, heads, D).transpose(1, 2)

            q = rotate(project('q_proj', H))
            k = rotate(project('k_proj', K))
            v = project('v_proj', K)
            if history[layer] is not None:
                old_k, old_v = history[layer]
                k = torch.cat((old_k, k), dim=2)
                v = torch.cat((old_v, v), dim=2)
            history[layer] = (k, v)
            full = torch.tensor(PATTERN[layer], device='cpu', dtype=torch.bool)
            query_full = full.repeat_interleave(G).view(1, H, 1, 1)
            causal = keys[None, :] <= pos[:, None]
            visible = (keys < SINK) | (keys >= offset - RECENT)
            allowed = causal[None, None, :, :] & (query_full | visible.view(1, 1, 1, end))
            expanded_k = k.repeat_interleave(G, dim=1)
            expanded_v = v.repeat_interleave(G, dim=1)
            scores = (q @ expanded_k.transpose(-1, -2)) / math.sqrt(D)
            probs = torch.softmax(scores.masked_fill(~allowed, -torch.inf), dim=-1)
            context = (probs @ expanded_v).transpose(1, 2).reshape(B, n, W)
            x = x + context @ state[a + 'o_proj.weight'].T
            h = norm(x, state[p + 'post_attention_layernorm.weight'])
            gate = h @ state[p + 'mlp.gate_proj.weight'].T
            up = h @ state[p + 'mlp.up_proj.weight'].T
            x = x + ((gate * torch.sigmoid(gate)) * up) @ state[p + 'mlp.down_proj.weight'].T

            keep = (keys < SINK) | (keys >= end - RECENT)
            for tensor in (k, v):
                output.append(tensor[:, ~full][:, :, keep, :].transpose(1, 2).contiguous())
            if end == TOTAL:
                for tensor in (k, v):
                    output.append(tensor[:, full].transpose(1, 2).contiguous())

        last = norm(x[:, -1, :], state['model.norm.weight'])
        logits = last @ state['lm_head.weight'].T
        output.append(logits)
        next_id = logits.argmax(dim=-1, keepdim=True)
        if step >= len(CHUNKS) - 1:
            output.append(next_id.to(DT))
        offset = end
    assert offset == TOTAL
    return _pack(output)


@torch.no_grad()
def candidate(seed):
    from transformers import LlamaConfig, LlamaForCausalLM
    from duo_attn.patch.llama import enable_llama_duo_attention_static_kv_cache_eval
    from duo_attn.patch.static_kv_cache import DuoAttentionStaticKVCache

    state, prompt = _inputs(seed)
    config = LlamaConfig(
        vocab_size=V,
        hidden_size=W,
        intermediate_size=M,
        num_hidden_layers=LAYERS,
        num_attention_heads=H,
        num_key_value_heads=K,
        head_dim=D,
        hidden_act='silu',
        max_position_embeddings=4096,
        rms_norm_eps=EPS,
        rope_parameters={'rope_type': 'default', 'rope_theta': THETA},
        attention_bias=False,
        mlp_bias=False,
        attention_dropout=0.0,
        tie_word_embeddings=False,
        use_cache=True,
    )
    with torch.random.fork_rng(devices=[]):
        with torch.device('cpu'):
            model = LlamaForCausalLM(config).double()
    model.load_state_dict(state, strict=True)
    model = model.eval().to(device='cuda', dtype=DT)
    heads = [list(row) for row in PATTERN]
    enable_llama_duo_attention_static_kv_cache_eval(model, heads)
    cache = DuoAttentionStaticKVCache(
        model, heads, batch_size=B, max_size=TOTAL,
        sink_size=SINK, recent_size=RECENT,
    )
    prompt = prompt.to('cuda')
    output = []
    offset = 0
    next_id = None
    for step, n in enumerate(CHUNKS + (1,) * DECODE):
        end = offset + n
        ids = prompt[:, offset:end] if step < len(CHUNKS) else next_id
        result = model(
            input_ids=ids,
            past_key_values=cache,
            use_cache=True,
            output_attentions=False,
            output_hidden_states=False,
            return_dict=True,
        )
        assert result.past_key_values is cache
        assert cache.kv_seq_len == end
        assert cache.streaming_kv_seq_len == min(end, SINK + RECENT)
        for layer in range(LAYERS):
            fk, fv, sk, sv = cache.get(layer)
            nf = sum(PATTERN[layer])
            ns = K - nf
            assert fk.shape == fv.shape == (B, end, nf, D)
            assert sk.shape == sv.shape == (B, min(end, SINK + RECENT), ns, D)
            assert fk.is_cuda and fv.is_cuda and sk.is_cuda and sv.is_cuda
            output.extend((sk.clone(), sv.clone()))
            if end == TOTAL:
                output.extend((fk.clone(), fv.clone()))
        logits = result.logits[:, -1, :]
        assert logits.is_cuda and logits.shape == (B, V)
        output.append(logits)
        next_id = logits.argmax(dim=-1, keepdim=True)
        if step >= len(CHUNKS) - 1:
            output.append(next_id.to(DT))
        offset = end
    assert offset == TOTAL
    result = _pack(output)
    assert result.is_cuda
    return result
