import os
import json
import math
from pathlib import Path
from types import SimpleNamespace
import torch

D = 32
H = 2
F = 64
V = 96
T = 16
N = 4
P = 64
Q = 'self_attn.q_proj'
K = 'self_attn.k_proj'
VAL = 'self_attn.v_proj'
O = 'self_attn.out_proj'
A = 'fc1'
B = 'fc2'
L1 = 'self_attn_layer_norm'
L2 = 'final_layer_norm'
LINEARS = (Q, K, VAL, O, A, B)
SCALE_KEYS = ('attn_input_scale', 'q_output_scale', 'k_output_scale', 'v_output_scale', 'out_input_scale', 'fc1_input_scale', 'fc2_input_scale')
PREFIX = 'model.decoder.layers.0.'


def _inputs(seed):
    g = torch.Generator(device='cpu').manual_seed(int(seed))
    def normal(*shape):
        return torch.randn(shape, generator=g, dtype=torch.float32, device='cpu')
    p = {}
    p['tokens'] = normal(V, D) * 0.18
    p['tokens'][1].zero_()
    p['positions'] = normal(P + 2, D) * 0.08
    for name in (L1, L2, 'last'):
        p[name + '.weight'] = 1.0 + normal(D) * 0.14
        p[name + '.bias'] = normal(D) * 0.025
    for name in LINEARS:
        ni = F if name == B else D
        no = F if name == A else D
        w = normal(no, ni) * (0.65 / math.sqrt(ni))
        w[:, 0] *= 1.75
        p[name + '.weight'] = w
        if name in (Q, K, VAL, A):
            p[name + '.bias'] = torch.randint(-1, 2, (no,), generator=g, device='cpu').float() / 64.0
        else:
            p[name + '.bias'] = normal(no) * 0.015
    ids = torch.randint(3, V, (N + 1, T), generator=g, device='cpu')
    ids[:, 0] = 2
    return p, ids[:N], ids[N:]


def _pack(parts):
    return torch.cat([t.detach().reshape(-1).to(torch.float64) for t in parts]).contiguous()


def _heads(x):
    return x.reshape(x.shape[0], x.shape[1], H, D // H).transpose(1, 2)


def _merge(x):
    return x.transpose(1, 2).contiguous().reshape(x.shape[0], x.shape[2], D)


@torch.no_grad()
def reference(seed):
    params, cal, test = _inputs(seed)
    p = {k: v.double() for k, v in params.items()}
    causal = torch.ones((T, T), dtype=torch.bool, device='cpu').triu(1)
    factor = (D // H) ** -0.5

    def embed(ids):
        return p['tokens'][ids] + p['positions'][2:2 + ids.shape[1]]

    def norm(x, name):
        z = x - x.mean(dim=-1, keepdim=True)
        z = z / torch.sqrt((z * z).mean(dim=-1, keepdim=True) + 1e-5)
        return z * p[name + '.weight'] + p[name + '.bias']

    def linear(x, name):
        return x @ p[name + '.weight'].T + p[name + '.bias']

    def probabilities(scores):
        scores = scores.masked_fill(causal, -torch.inf)
        e = (scores - scores.amax(dim=-1, keepdim=True)).exp()
        return e / e.sum(dim=-1, keepdim=True)

    def calibrate(ids):
        x = embed(ids)
        u = norm(x, L1)
        q, k, v = [linear(u, name) for name in (Q, K, VAL)]
        score = (_heads(q) @ _heads(k).transpose(-1, -2)) * factor
        context = _merge(probabilities(score) @ _heads(v))
        x = x + linear(context, O)
        f = norm(x, L2)
        relu = linear(f, A).clamp_min(0)
        inputs = (u, u, u, context, f, relu)
        channels = [z.abs().amax(dim=(0, 1)) for z in inputs]
        scales = [z.abs().amax() / 127.0 for z in (u, q, k, v, context, f, relu)]
        return channels, scales

    channels, _ = calibrate(cal)
    result = list(channels)
    for ln, names, acts in ((L1, (Q, K, VAL), channels[0]), (L2, (A,), channels[4])):
        maxima = torch.cat([p[n + '.weight'] for n in names], dim=0).abs().amax(dim=0).clamp_min(1e-5)
        s = torch.sqrt(acts / maxima).clamp_min(1e-5)
        p[ln + '.weight'] = p[ln + '.weight'] / s
        p[ln + '.bias'] = p[ln + '.bias'] / s
        for name in names:
            p[name + '.weight'] = p[name + '.weight'] * s
    for name in (L1, L2):
        result.extend([p[name + '.weight'], p[name + '.bias']])
    result.extend([p[n + '.weight'] for n in (Q, K, VAL, A)])
    _, scales = calibrate(cal)
    result.append(torch.stack(scales))
    su, sq, sk, sv, so, sf, sr = scales
    p[Q + '.weight'] = p[Q + '.weight'] * factor
    p[Q + '.bias'] = p[Q + '.bias'] * factor
    sq = sq * factor

    def quant(x, scale):
        return torch.round(x / scale).clamp(-128, 127).to(torch.int64)

    weights = {}
    wscale = {}
    for name in LINEARS:
        w = p[name + '.weight']
        wscale[name] = w.abs().max().clamp_min(1e-5) / 127.0
        weights[name] = quant(w, wscale[name])
        result.append(weights[name])

    def integer_linear(x, name, sx, sy=None, relu=False):
        acc = x @ weights[name].T
        y = acc.double() * (sx * wscale[name])
        bias = p[name + '.bias']
        if sy is not None:
            sb = bias.abs().max().clamp_min(1e-5) / 127.0
            bias = quant(bias, sb).double() * sb
        y = y + bias
        if relu:
            y = y.clamp_min(0)
        return y if sy is None else quant(y, sy)

    x = embed(test)
    u = quant(norm(x, L1), su)
    q = integer_linear(u, Q, su, sq)
    k = integer_linear(u, K, su, sk)
    v = integer_linear(u, VAL, su, sv)
    qk_acc = _heads(q) @ _heads(k).transpose(-1, -2)
    scores = qk_acc.double() * (sq * sk)
    prob = torch.round(probabilities(scores) * 127.0).to(torch.int64)
    pv_acc = prob @ _heads(v)
    pv = quant(pv_acc.double() * (sv / 127.0), so)
    out = integer_linear(_merge(pv), O, so)
    x = x + out
    f = quant(norm(x, L2), sf)
    r = integer_linear(f, A, sf, sr, relu=True)
    fc2 = integer_linear(r, B, sr)
    x = x + fc2
    logits = norm(x, 'last') @ p['tokens'].T
    result.extend([u, q, k, v, scores, prob, pv, out, f, r, fc2, logits])
    return _pack(result)


class _TokenReader:
    def __call__(self, text, return_tensors, max_length, truncation):
        ids = [int(word) for word in text.split()][:max_length]
        return SimpleNamespace(input_ids=torch.tensor([ids], dtype=torch.long, device='cpu'))


@torch.no_grad()
def candidate(seed):
    root = Path('temp').absolute()
    root.mkdir(exist_ok=True)
    os.environ['HF_HUB_OFFLINE'] = '1'
    os.environ['HF_DATASETS_OFFLINE'] = '1'
    os.environ['HF_HUB_DISABLE_TELEMETRY'] = '1'
    os.environ['HF_HOME'] = str(root / 'hf')
    os.environ['HF_DATASETS_CACHE'] = str(root / 'datasets')
    os.environ['HF_MODULES_CACHE'] = str(root / 'modules')
    os.environ['HF_HUB_CACHE'] = str(root / 'hub')
    os.environ['TMPDIR'] = str(root)
    from smoothquant.opt import Int8OPTForCausalLM
    from smoothquant.smooth import smooth_lm
    from smoothquant.calibration import get_act_scales, get_static_decoder_layer_scales
    from transformers.models.opt.modeling_opt import OPTConfig, OPTForCausalLM

    device = torch.device('cuda', torch.cuda.current_device())
    p, cal, test = _inputs(seed)
    config = OPTConfig(vocab_size=V, hidden_size=D, word_embed_proj_dim=D, num_hidden_layers=1, num_attention_heads=H, ffn_dim=F, max_position_embeddings=P, do_layer_norm_before=True, activation_function='relu', dropout=0.0, attention_dropout=0.0, layerdrop=0.0, enable_bias=True, layer_norm_elementwise_affine=True, pad_token_id=1, bos_token_id=2, eos_token_id=2, use_cache=False, tie_word_embeddings=True)
    config._attn_implementation = 'eager'
    model = OPTForCausalLM(config).float().eval()
    dec = model.model.decoder
    layer = dec.layers[0]
    dec.embed_tokens.weight.copy_(p['tokens'])
    dec.embed_positions.weight.copy_(p['positions'])
    model.lm_head.weight.copy_(p['tokens'])
    for name in (L1, L2) + LINEARS:
        m = layer.get_submodule(name)
        m.weight.copy_(p[name + '.weight'])
        m.bias.copy_(p[name + '.bias'])
    dec.final_layer_norm.weight.copy_(p['last.weight'])
    dec.final_layer_norm.bias.copy_(p['last.bias'])
    model.to(device)
    dataset = root / ('smoothquant_cal_' + str(int(seed)) + '.jsonl')
    with dataset.open('w', encoding='utf-8') as stream:
        for row in cal.tolist():
            stream.write(json.dumps({'text': ' '.join(map(str, row))}) + '\n')
    tokenizer = _TokenReader()
    acts = get_act_scales(model, tokenizer, str(dataset), num_samples=N, seq_len=T)
    result = [acts[PREFIX + n].to(device).clone() for n in LINEARS]
    smooth_lm(model, acts, alpha=0.5)
    for name in (L1, L2):
        m = layer.get_submodule(name)
        result.extend([m.weight.detach().clone(), m.bias.detach().clone()])
    result.extend([layer.get_submodule(n).weight.detach().clone() for n in (Q, K, VAL, A)])
    scales, _ = get_static_decoder_layer_scales(model, tokenizer, str(dataset), num_samples=N, seq_len=T)
    result.append(torch.tensor([scales[0][k] for k in SCALE_KEYS], dtype=torch.float64, device=device))
    quantized = Int8OPTForCausalLM.from_float(model, scales).to(device).eval()
    block = quantized.model.decoder.layers[0]
    captured = {}
    handles = []

    def require_int8(t, name):
        if not isinstance(t, torch.Tensor) or t.device != device or t.dtype != torch.int8:
            raise AssertionError(name + ' must be an on-device INT8 tensor')

    def linear_hook(name):
        def hook(module, args, output):
            require_int8(args[0], name + '.input')
            if name in (Q, K, VAL, A):
                require_int8(output, name + '.output')
            elif not output.is_cuda or not output.is_floating_point():
                raise AssertionError(name + ' must produce floating GPU output')
            captured[name] = output.detach().clone()
            if name in (Q, A):
                captured[name + '.input'] = args[0].detach().clone()
        return hook

    def bmm_hook(name):
        def hook(module, args, output):
            require_int8(args[0], name + '.left')
            require_int8(args[1], name + '.right')
            if name == 'pv':
                require_int8(output, 'pv.output')
                captured['prob'] = args[0].detach().clone()
            elif not output.is_cuda or not output.is_floating_point():
                raise AssertionError('QK must produce floating GPU scores')
            captured[name] = output.detach().clone()
        return hook

    try:
        for name in LINEARS:
            m = block.get_submodule(name)
            require_int8(m.weight, name + '.weight')
            result.append(m.weight.detach().clone())
            handles.append(m.register_forward_hook(linear_hook(name)))
        handles.append(block.self_attn.qk_bmm.register_forward_hook(bmm_hook('qk')))
        handles.append(block.self_attn.pv_bmm.register_forward_hook(bmm_hook('pv')))
        inputs = test.to(device)
        logits = quantized(input_ids=inputs, attention_mask=torch.ones_like(inputs), use_cache=False, return_dict=True).logits
    finally:
        for handle in handles:
            handle.remove()
    if logits.device != device or tuple(logits.shape) != (1, T, V):
        raise AssertionError('Unexpected OPT logits')
    result.extend([captured[Q + '.input'], captured[Q], captured[K], captured[VAL], captured['qk'], captured['prob'], captured['pv'], captured[O], captured[A + '.input'], captured[A], captured[B], logits])
    return _pack(result)
