import importlib.util
import math
import sys
from functools import lru_cache
from pathlib import Path
from types import SimpleNamespace

import torch
import torch.nn.functional as F


B, N, H, D = 3, 1024, 3, 16
C = H * D
WINDOWS = (16, 8)
DILATIONS = (2, 3)
NCLASS = 9
DTYPE = torch.float64
PROJECTIONS = ('query', 'key', 'value', 'query_global', 'key_global', 'value_global')


@lru_cache(maxsize=1)
def _upstream():
    root = Path('src') / 'longformer'
    old_flag = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    try:
        for leaf in ('diagonaled_mm_tvm', 'sliding_chunks', 'longformer'):
            name = 'longformer.' + leaf
            path = root / (leaf + '.py')
            spec = importlib.util.spec_from_file_location(name, path)
            if spec is None or spec.loader is None:
                raise ImportError(str(path))
            module = importlib.util.module_from_spec(spec)
            sys.modules[name] = module
            try:
                spec.loader.exec_module(module)
            except BaseException:
                sys.modules.pop(name, None)
                raise
        return module.LongformerSelfAttention
    finally:
        sys.dont_write_bytecode = old_flag


def _fixture(seed):
    gen = torch.Generator(device='cpu')
    gen.manual_seed(int(seed))

    def randn(*shape):
        return torch.randn(*shape, generator=gen, device='cpu', dtype=DTYPE)

    def linear(out_dim, in_dim):
        return (randn(out_dim, in_dim) / math.sqrt(in_dim), randn(out_dim) * 0.025)

    lengths = torch.tensor([1024, 917, 743], dtype=torch.long, device='cpu')
    positions = torch.arange(N, device='cpu')
    mask = torch.zeros((B, N), dtype=torch.long, device='cpu')
    mask[positions[None, :] >= lengths[:, None]] = -1
    mask[0, [0, 317, 1023]] = 1
    mask[1, [211]] = 1
    mask[1, 500:505] = -1
    mask[2, 126:130] = -1
    ids = torch.randint(1, 1024, (B, N), generator=gen, device='cpu')
    ids[mask < 0] = 0
    token_table = randn(1024, C) * 0.8
    position_table = randn(N, C) * 0.35
    layers = []
    for _ in WINDOWS:
        projections = {name: linear(C, C) for name in PROJECTIONS}
        layers.append((projections, linear(C, C), linear(2 * C, C), linear(C, 2 * C)))
    classifier = linear(NCLASS, 3 * C)
    return ids, mask, lengths, token_table, position_table, layers, classifier


def _cpu_linear(x, params):
    weight, bias = params
    return x @ weight.t() + bias


def _cpu_norm(x):
    centered = x - x.mean(dim=-1, keepdim=True)
    return centered * torch.rsqrt(centered.square().mean(dim=-1, keepdim=True) + 1e-5)


def _dense_attention(x, mask, params, window, dilation):
    n = x.shape[0]
    positions = torch.arange(n, device='cpu')
    distance = (positions[:, None] - positions[None, :]).abs()
    local = (distance <= window * dilation) & (distance.remainder(dilation) == 0)
    valid = mask >= 0
    global_keys = mask > 0
    allowed = (local | global_keys[None, :]) & valid[None, :]
    allowed[~valid] = valid

    def project(name):
        return _cpu_linear(x, params[name]).reshape(n, H, D).permute(1, 0, 2)

    q = project('query')
    k = project('key')
    v = project('value')
    scores = torch.matmul(q, k.transpose(-1, -2)) / math.sqrt(D)
    scores.masked_fill_(~allowed[None, :, :], -torch.inf)
    context = torch.matmul(torch.softmax(scores, dim=-1), v)
    global_rows = torch.where(global_keys)[0]
    if global_rows.numel():
        qg = project('query_global')[:, global_rows, :]
        kg = project('key_global')
        vg = project('value_global')
        gs = torch.matmul(qg, kg.transpose(-1, -2)) / math.sqrt(D)
        gs.masked_fill_(~valid[None, None, :], -torch.inf)
        context[:, global_rows, :] = torch.matmul(torch.softmax(gs, dim=-1), vg)
    context[:, ~valid, :] = 0
    return context.transpose(0, 1).reshape(n, C)


@torch.no_grad()
def reference(seed):
    ids, mask, lengths, tokens, positions, layers, classifier = _fixture(seed)
    outputs = []
    for batch in range(B):
        x = tokens[ids[batch]] + positions
        for i, (projections, output, expand, contract) in enumerate(layers):
            context = _dense_attention(x, mask[batch], projections, WINDOWS[i], DILATIONS[i])
            x = _cpu_norm(x + _cpu_linear(context, output))
            hidden = _cpu_linear(x, expand)
            hidden = 0.5 * hidden * (1.0 + torch.erf(hidden / math.sqrt(2.0)))
            x = _cpu_norm(x + _cpu_linear(hidden, contract))
        valid = mask[batch] >= 0
        pooled = torch.cat((x[0], x[int(lengths[batch]) - 1], x[valid].mean(dim=0)))
        outputs.append(_cpu_linear(pooled, classifier))
    return torch.stack(outputs, dim=0)


@torch.no_grad()
def candidate(seed):
    attention_type = _upstream()
    ids, mask, lengths, tokens, positions, layers, classifier = _fixture(seed)
    device = torch.device('cuda')
    config = SimpleNamespace(
        hidden_size=C,
        num_attention_heads=H,
        attention_probs_dropout_prob=0.0,
        attention_window=list(WINDOWS),
        attention_dilation=list(DILATIONS),
        attention_mode='tvm',
        autoregressive=False,
    )
    ids = ids.to(device)
    mask = mask.to(device)
    lengths = lengths.to(device)
    x = F.embedding(ids, tokens.to(device)) + positions.to(device).unsqueeze(0)
    attention_mask = mask[:, None, None, :]

    def gpu_linear(tensor, params):
        return F.linear(tensor, params[0].to(device), params[1].to(device))

    for i, (projections, output, expand, contract) in enumerate(layers):
        attention = attention_type(config, layer_id=i).to(device=device, dtype=DTYPE).eval()
        state = {}
        for name, (weight, bias) in projections.items():
            state[name + '.weight'] = weight
            state[name + '.bias'] = bias
        attention.load_state_dict(state, strict=True)
        context = attention(hidden_states=x, attention_mask=attention_mask)[0]
        x = F.layer_norm(x + gpu_linear(context, output), (C,), eps=1e-5)
        hidden = F.gelu(gpu_linear(x, expand), approximate='none')
        x = F.layer_norm(x + gpu_linear(hidden, contract), (C,), eps=1e-5)
    valid = (mask >= 0).unsqueeze(-1)
    mean = (x * valid).sum(dim=1) / valid.sum(dim=1).to(x.dtype)
    last = x[torch.arange(B, device=device), lengths - 1]
    pooled = torch.cat((x[:, 0], last, mean), dim=-1)
    return gpu_linear(pooled, classifier)
