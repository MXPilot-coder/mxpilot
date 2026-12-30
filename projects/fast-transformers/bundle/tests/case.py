import importlib.util
import math
import sys
from pathlib import Path

import torch
import torch.nn.functional as F


D = 64
H = 4
E = D // H
FF = 128
CLASSES = 7
WINDOWS = (9, 16, 33)
DTYPE = torch.float64


def _inputs(seed):
    g = torch.Generator(device='cpu').manual_seed(int(seed))

    def rand(*shape):
        return torch.randn(*shape, generator=g, dtype=DTYPE, device='cpu')

    params = {}

    def linear(name, out_dim, in_dim):
        params[name + '.weight'] = rand(out_dim, in_dim) * (0.8 / math.sqrt(in_dim))
        params[name + '.bias'] = rand(out_dim) * 0.025

    for i in range(len(WINDOWS)):
        prefix = 'layers.' + str(i) + '.'
        for name in ('query_projection', 'key_projection', 'value_projection', 'out_projection'):
            linear(prefix + 'attention.' + name, D, D)
        linear(prefix + 'linear1', FF, D)
        linear(prefix + 'linear2', D, FF)
        for name in ('norm1', 'norm2'):
            params[prefix + name + '.weight'] = 1.0 + 0.08 * rand(D)
            params[prefix + name + '.bias'] = 0.03 * rand(D)

    head_w = rand(CLASSES, D) / math.sqrt(D)
    head_b = rand(CLASSES) * 0.04
    batches = []
    for lengths, causal in (((129, 96, 35, 12, 1), False),
                            ((127, 64, 33, 16, 7), True)):
        lengths = torch.tensor(lengths, dtype=torch.long, device='cpu')
        size = int(lengths.max())
        x = rand(len(lengths), size, D)
        pos = torch.arange(size, dtype=DTYPE, device='cpu')[:, None]
        freq = torch.exp(-math.log(10000.0) * torch.arange(0, D, 2, dtype=DTYPE, device='cpu') / D)
        pe = torch.zeros(size, D, dtype=DTYPE, device='cpu')
        pe[:, 0::2] = torch.sin(pos * freq)
        pe[:, 1::2] = torch.cos(pos * freq)
        x = x + 0.25 * pe
        padding = torch.arange(size, device='cpu')[None, :] >= lengths[:, None]
        x[padding] = 3.0 * x[padding] + 2.0
        batches.append((x, lengths, causal))
    return params, head_w, head_b, batches


@torch.no_grad()
def reference(seed):
    params, head_w, head_b, batches = _inputs(seed)
    outputs = []

    def project(x, name):
        return x @ params[name + '.weight'].T + params[name + '.bias']

    def normalize(x, name):
        centered = x - x.mean(dim=-1, keepdim=True)
        variance = centered.square().mean(dim=-1, keepdim=True)
        return centered * torch.rsqrt(variance + 1e-5) * params[name + '.weight'] + params[name + '.bias']

    for data, lengths, causal in batches:
        logits = []
        for b, length in enumerate(lengths.tolist()):
            x = data[b, :length].clone()
            index = torch.arange(length, device='cpu')
            delta = index[None, :] - index[:, None]
            for i, window in enumerate(WINDOWS):
                prefix = 'layers.' + str(i) + '.'
                attention = prefix + 'attention.'
                q, k, v = [project(x, attention + name + '_projection').reshape(length, H, E).transpose(0, 1)
                           for name in ('query', 'key', 'value')]
                allowed = (delta >= -(window // 2)) & (delta < window - window // 2)
                if causal:
                    allowed = allowed & (delta <= 0)
                scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(E)
                scores = scores.masked_fill(~allowed[None, :, :], -torch.inf)
                weights = torch.softmax(scores, dim=-1)
                context = torch.matmul(weights, v).transpose(0, 1).reshape(length, D)
                x = normalize(x + project(context, attention + 'out_projection'), prefix + 'norm1')
                hidden = project(x, prefix + 'linear1')
                hidden = 0.5 * hidden * (1.0 + torch.erf(hidden / math.sqrt(2.0)))
                x = normalize(x + project(hidden, prefix + 'linear2'), prefix + 'norm2')
            logits.append(x.mean(dim=0) @ head_w.T + head_b)
        outputs.append(torch.stack(logits))
    return torch.stack(outputs)


def _load_attention(stem):
    name = 'fast_transformers.attention.' + stem
    path = Path('src') / 'fast_transformers' / 'attention' / (stem + '.py')
    if name in sys.modules:
        module = sys.modules[name]
        if Path(module.__file__).resolve() != path.resolve():
            raise ImportError('Unexpected module source: ' + name)
        return module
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
    return module


@torch.no_grad()
def candidate(seed):
    from fast_transformers.transformers import TransformerEncoder, TransformerEncoderLayer
    from fast_transformers.masking import FullMask, LengthMask, TriangularCausalMask

    AttentionLayer = _load_attention('attention_layer').AttentionLayer
    LocalAttention = _load_attention('local_attention').LocalAttention
    params, head_w, head_b, batches = _inputs(seed)
    device = torch.device('cuda')
    layers = []
    for window in WINDOWS:
        inner = LocalAttention(local_context=window, attention_dropout=0.0)
        attention = AttentionLayer(inner, d_model=D, n_heads=H, d_keys=E, d_values=E)
        layers.append(TransformerEncoderLayer(attention, d_model=D, d_ff=FF,
                                              dropout=0.0, activation='gelu'))
    encoder = TransformerEncoder(layers).to(dtype=DTYPE)
    encoder.load_state_dict(params, strict=True)
    encoder = encoder.to(device).eval()
    classifier = torch.nn.Linear(D, CLASSES, dtype=DTYPE)
    classifier.load_state_dict({'weight': head_w, 'bias': head_b}, strict=True)
    classifier = classifier.to(device).eval()
    outputs = []
    for data, lengths, causal in batches:
        x = data.to(device)
        lengths = lengths.to(device)
        size = x.shape[1]
        length_mask = LengthMask(lengths, max_len=size, device=device)
        if causal:
            attention_mask = TriangularCausalMask(size, device=device)
        else:
            attention_mask = FullMask(size, device=device)
        encoded = encoder(x, attn_mask=attention_mask, length_mask=length_mask)
        valid = length_mask.bool_matrix.unsqueeze(-1)
        pooled = encoded.masked_fill(~valid, 0.0).sum(dim=1) / lengths[:, None].to(DTYPE)
        outputs.append(classifier(pooled))
    return torch.stack(outputs)
