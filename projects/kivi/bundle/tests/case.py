import math
import torch

H = 2
D = 64
M = H * D
G = 32
R = 64
BITS = 2
P = 126
STEPS = 7
T = P + STEPS
THETA = 10000.0


def _inputs(seed):
    gen = torch.Generator(device='cpu').manual_seed(int(seed))
    def draw(lo, hi, shape):
        return torch.randint(lo, hi, shape, generator=gen, device='cpu').double()
    x = draw(-8, 9, (1, T, M)) / 32
    weights = [draw(-1, 2, (M, M)) * a for a in (0.5, 0.5, 0.0625, 0.125)]
    return x, weights


def _half_precision(x):
    return x.to(torch.float16).double()


def _cpu_quantize(x):
    z = x.reshape(*x.shape[:-1], x.shape[-1] // G, G)
    low = z.amin(-1)
    high = z.amax(-1)
    scale = _half_precision(_half_precision(high - low) / ((1 << BITS) - 1))
    if not bool((scale > 0).all()):
        raise ValueError('Degenerate quantization group')
    offset = _half_precision(z - low.unsqueeze(-1))
    levels = _half_precision(offset / scale.unsqueeze(-1)).round().clamp(0, (1 << BITS) - 1)
    restored = _half_precision(_half_precision(levels * scale.unsqueeze(-1)) + low.unsqueeze(-1))
    return restored.reshape_as(x), levels.reshape_as(x), scale, low


def _cpu_rotary(x):
    freq = 1.0 / (THETA ** (torch.arange(0, D, 2, dtype=torch.float32, device='cpu') / D))
    phase = torch.arange(T, dtype=torch.float32, device='cpu')[:, None] * freq[None, :]
    c = _half_precision(phase.cos())[None, None, :, :]
    s = _half_precision(phase.sin())[None, None, :, :]
    a, b = x.chunk(2, dim=-1)
    left = _half_precision(_half_precision(a * c) - _half_precision(b * s))
    right = _half_precision(_half_precision(b * c) + _half_precision(a * s))
    return torch.cat((left, right), dim=-1)


def _result(parts):
    return torch.cat([p.reshape(-1).double() for p in parts])


@torch.no_grad()
def reference(seed):
    x, weights = _inputs(seed)
    def project(w):
        y = _half_precision(x @ w.T)
        return y.reshape(1, T, H, D).transpose(1, 2).contiguous()
    q = _cpu_rotary(project(weights[0]))
    k = _cpu_rotary(project(weights[1]))
    v = project(weights[2])
    def output(z):
        y = z.transpose(1, 2).reshape(1, -1, M)
        return _half_precision(y @ weights[3].T)
    def probabilities(scores):
        logits = _half_precision(scores / math.sqrt(D))
        return _half_precision(torch.softmax(logits, dim=-1))
    scores = _half_precision(q[:, :, :P] @ k[:, :, :P].transpose(-1, -2))
    future = torch.ones((P, P), dtype=torch.bool, device='cpu').triu(1)
    scores = scores.masked_fill(future, -torch.inf)
    parts = [output(_half_precision(probabilities(scores) @ v[:, :, :P]))]
    for pos in range(P, T):
        # Reconstruct the cache from the complete CPU history before this token.
        nk = (pos // R) * R
        nv = max(0, pos - R)
        query = q[:, :, pos:pos + 1]
        old_keys = _cpu_quantize(k[:, :, :nk].transpose(-1, -2).contiguous())[0]
        old_values = _cpu_quantize(v[:, :, :nv].contiguous())[0]
        older = _half_precision(query @ old_keys)
        recent = _half_precision(query @ k[:, :, nk:pos + 1].transpose(-1, -2))
        prob = probabilities(torch.cat((older, recent), dim=-1))
        old_out = _half_precision(prob[..., :nv] @ old_values)
        new_out = _half_precision(prob[..., nv:] @ v[:, :, nv:pos + 1])
        parts.append(output(_half_precision(old_out + new_out)))
    nk = (T // R) * R
    nv = T - R
    _, kc, ks, km = _cpu_quantize(k[:, :, :nk].transpose(-1, -2).contiguous())
    _, vc, vs, vm = _cpu_quantize(v[:, :, :nv].contiguous())
    parts.extend((kc, ks, km, k[:, :, nk:], vc, vs, vm, v[:, :, nv:]))
    return _result(parts)


def _check_cache(cache, length):
    if not isinstance(cache, tuple) or len(cache) != 9 or cache[8] != length:
        raise AssertionError('Invalid KIVI cache length')
    kc, kr, ks, km, vc, vr, vs, vm, _ = cache
    nk = (length // R) * R
    nv = max(0, length - R)
    factor = 32 // BITS
    expected = ((kc, (1, H, D, nk // factor)),
                (ks, (1, H, D, nk // G)),
                (km, (1, H, D, nk // G)),
                (vc, (1, H, nv, D // factor)),
                (vs, (1, H, nv, D // G)),
                (vm, (1, H, nv, D // G)),
                (vr, (1, H, length - nv, D)))
    for tensor, shape in expected:
        if tensor is None or tuple(tensor.shape) != shape or not tensor.is_cuda:
            raise AssertionError('Invalid compressed cache layout')
    if kc.dtype != torch.int32 or vc.dtype != torch.int32:
        raise AssertionError('Expected packed int32 cache')
    if length == nk:
        if kr is not None:
            raise AssertionError('Key residual must be flushed at the window boundary')
    elif kr is None or tuple(kr.shape) != (1, H, length - nk, D) or not kr.is_cuda:
        raise AssertionError('Invalid key residual')


@torch.no_grad()
def candidate(seed):
    from models.llama_kivi import LlamaAttention_KIVI
    from quant.new_pack import unpack_tensor
    from transformers.models.llama.configuration_llama import LlamaConfig

    x, weights = _inputs(seed)
    device = torch.device('cuda', torch.cuda.current_device())
    cfg = LlamaConfig(hidden_size=M, intermediate_size=2 * M,
                      num_hidden_layers=1, num_attention_heads=H,
                      num_key_value_heads=H, max_position_embeddings=512,
                      attention_dropout=0.0, attention_bias=False,
                      vocab_size=256)
    cfg.pretraining_tp = 1
    cfg.rope_theta = THETA
    cfg.k_bits = BITS
    cfg.v_bits = BITS
    cfg.group_size = G
    cfg.residual_length = R
    # Required by the upstream constructor. Instantiate the non-Flash class directly.
    cfg.use_flash = True
    layer = LlamaAttention_KIVI(config=cfg).eval()
    for proj, w in zip((layer.q_proj, layer.k_proj, layer.v_proj, layer.o_proj), weights):
        proj.to(dtype=torch.float16)
        proj.weight.copy_(w)
    layer.to(device=device)
    x = x.to(device=device, dtype=torch.float16)
    positions = torch.arange(T, device=device, dtype=torch.long).unsqueeze(0)
    mask = torch.full((1, 1, P, P), -torch.inf, dtype=x.dtype, device=device).triu(1)
    y, _, cache = layer(hidden_states=x[:, :P].contiguous(), attention_mask=mask,
                        position_ids=positions[:, :P], use_cache=True)
    _check_cache(cache, P)
    parts = [y]
    for pos in range(P, T):
        y, _, cache = layer(hidden_states=x[:, pos:pos + 1].contiguous(),
                            position_ids=positions[:, pos:pos + 1],
                            past_key_value=cache, use_cache=True)
        _check_cache(cache, pos + 1)
        parts.append(y)
    kc, kr, ks, km, vc, vr, vs, vm, _ = cache
    # Compare every individual packed level without losing low bits in a float cast.
    parts.extend((unpack_tensor(kc, BITS, pack_dim=3), ks, km, kr,
                  unpack_tensor(vc, BITS, pack_dim=3), vs, vm, vr))
    result = _result(parts)
    if not result.is_cuda or not bool(torch.isfinite(result).all()):
        raise AssertionError('Expected a finite GPU result')
    return result
