import sys
import math
from types import SimpleNamespace
import torch
import torch.nn as nn


_DIMS = (64, 256, 64, 16)
_DTYPE = torch.float64


def _data(seed):
    gen = torch.Generator(device='cpu').manual_seed(int(seed))
    x = torch.randn((48, _DIMS[0]), generator=gen, device='cpu', dtype=_DTYPE)
    x[0].zero_()
    params = []
    for din, dout in zip(_DIMS[:-1], _DIMS[1:]):
        w = torch.randn((dout, din), generator=gen, device='cpu', dtype=_DTYPE)
        w *= math.sqrt(2.0 / din)
        b = torch.randn((dout,), generator=gen, device='cpu', dtype=_DTYPE) * 0.05
        params.append((w, b))
    return x, params


def _explicit_hadamard(n):
    assert n > 0 and (n & (n - 1)) == 0
    h = torch.ones((1, 1), dtype=_DTYPE, device='cpu')
    base = torch.tensor([[1.0, 1.0], [1.0, -1.0]], dtype=_DTYPE, device='cpu')
    while h.shape[0] < n:
        h = torch.kron(h, base)
    return h / math.sqrt(n)


def _cpu_int4_roundtrip(t, weight):
    peak = t.abs().amax(dim=-1, keepdim=True)
    if weight:
        step = peak.clamp_min(1e-5) / 7.0
    else:
        step = torch.where(peak == 0, torch.ones_like(peak), peak / 7.0)
    codes = torch.round(t / step).clamp(-8, 7)
    return codes * step


@torch.no_grad()
def reference(seed):
    x, params = _data(seed)
    for i, (w, b) in enumerate(params):
        h = _explicit_hadamard(w.shape[1])
        rotated_w = w @ h
        rotated_x = x @ h
        qw = _cpu_int4_roundtrip(rotated_w, True)
        qx = _cpu_int4_roundtrip(rotated_x, False)
        x = qx @ qw.T + b
        if i + 1 < len(params):
            x = x * torch.sigmoid(x)
    return x.contiguous()


def _upstream():
    sys.path.insert(0, 'src/fake_quant')
    try:
        import hadamard_utils
        import quant_utils
        import gptq_utils
    finally:
        sys.path.pop(0)
    return hadamard_utils, quant_utils, gptq_utils


@torch.no_grad()
def candidate(seed):
    had, quant, gptq = _upstream()
    device = torch.device('cuda')
    x, params = _data(seed)
    blocks = nn.Sequential()
    for i, (w, b) in enumerate(params):
        dout, din = w.shape
        linear = nn.Linear(din, dout, bias=True, device=device, dtype=_DTYPE)
        linear.weight.copy_(w)
        linear.bias.copy_(b)
        had.apply_exact_had_to_linear(linear, had_dim=-1, output=False)
        block = nn.Sequential(linear)
        if i + 1 < len(params):
            block.append(nn.SiLU())
        blocks.append(block)

    net = nn.Sequential()
    net.add_module('model', nn.Sequential())
    net.model.add_module('layers', blocks)
    net.eval()
    args = SimpleNamespace(w_groupsize=-1, w_bits=4, w_asym=False, w_clip=False, int8_down_proj=False)
    quantizers = gptq.rtn_fwrd(net, device, args)
    if len(quantizers) != len(params):
        raise RuntimeError('RTN did not quantize every classifier layer')

    for block in net.model.layers:
        linear = block[0]
        wrapper = quant.ActQuantWrapper(linear)
        wrapper.had_K, wrapper.K = had.get_hadK(linear.in_features)
        if wrapper.K != 1:
            raise RuntimeError('Expected power-of-two Hadamard rotation')
        wrapper.online_full_had = True
        wrapper.fp32_had = True
        wrapper.quantizer.configure(bits=4, groupsize=-1, sym=True, clip_ratio=1.0)
        block[0] = wrapper

    net.to(device).eval()
    logits = net(x.to(device))
    if not logits.is_cuda or logits.dtype != _DTYPE:
        raise RuntimeError('Expected double-precision GPU logits')
    return logits.contiguous()
