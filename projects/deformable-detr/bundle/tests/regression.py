import math
import torch
from torch import nn
import torch.nn.functional as F

B, D, HEADS, POINTS = 2, 32, 4, 3
LEVELS, QUERIES, CLASSES, FF = 2, 10, 5, 64
SHAPES = ((8, 12), (4, 6))
DT = torch.float64


def _data(seed):
    g = torch.Generator(device='cpu').manual_seed(int(seed))
    def rand(*shape):
        return torch.randn(*shape, generator=g, dtype=DT, device='cpu')

    image = rand(B, 3, 16, 24)
    mask = torch.ones(B, 16, 24, dtype=torch.bool, device='cpu')
    mask[0] = False
    mask[1, :12, :16] = False
    image = image.masked_fill(mask[:, None], 0.0)
    p = {}

    def linear(name, ni, no, gain=0.9, bias=0.04):
        p[name + '.weight'] = rand(no, ni) * (gain / math.sqrt(ni))
        p[name + '.bias'] = rand(no) * bias

    def conv(name, ni, no, k):
        p[name + '.weight'] = rand(no, ni, k, k) / math.sqrt(ni * k * k)
        p[name + '.bias'] = rand(no) * 0.03

    def norm(name):
        p[name + '.weight'] = 1.0 + rand(D) * 0.04
        p[name + '.bias'] = rand(D) * 0.03

    def sparse(name):
        linear(name + '.value_proj', D, D)
        linear(name + '.output_proj', D, D)
        linear(name + '.sampling_offsets', D, HEADS * LEVELS * POINTS * 2, 0.38, 0.75)
        linear(name + '.attention_weights', D, HEADS * LEVELS * POINTS, 0.65, 0.12)

    conv('backbone.0.convs.0', 3, 8, 3)
    conv('backbone.0.convs.1', 8, 16, 3)
    p['backbone.1.table'] = rand(8, 12, D) * 0.3
    for i, channels in enumerate((8, 16)):
        conv(f'input_proj.{i}.0', channels, D, 1)
        norm(f'input_proj.{i}.1')
    p['transformer.level_embed'] = rand(LEVELS, D) * 0.25
    p['query_embed.weight'] = rand(QUERIES, 2 * D) * 0.55
    linear('transformer.reference_points', D, 2, 0.75)

    enc = 'transformer.encoder.layers.0'
    sparse(enc + '.self_attn')
    linear(enc + '.linear1', D, FF)
    linear(enc + '.linear2', FF, D)
    norm(enc + '.norm1')
    norm(enc + '.norm2')
    for i in range(2):
        dec = f'transformer.decoder.layers.{i}'
        sparse(dec + '.cross_attn')
        sa = dec + '.self_attn'
        p[sa + '.in_proj_weight'] = rand(3 * D, D) * (0.8 / math.sqrt(D))
        p[sa + '.in_proj_bias'] = rand(3 * D) * 0.03
        linear(sa + '.out_proj', D, D)
        linear(dec + '.linear1', D, FF)
        linear(dec + '.linear2', FF, D)
        for j in (1, 2, 3):
            norm(dec + f'.norm{j}')
        linear(f'class_embed.{i}', D, CLASSES)
        for j, no in enumerate((D, D, 4)):
            name = f'bbox_embed.{i}.layers.{j}'
            linear(name, D, no, 0.85)
            if j == 2 and i == 0:
                p[name + '.bias'][2:] -= 1.2
            for suffix in ('.weight', '.bias'):
                p['transformer.decoder.' + name + suffix] = p[name + suffix]
    return image, mask, p


def _linear(x, p, name):
    return x @ p[name + '.weight'].T + p[name + '.bias']


def _norm(x, p, name):
    centered = x - x.mean(-1, keepdim=True)
    y = centered * torch.rsqrt(centered.square().mean(-1, keepdim=True) + 1e-5)
    return y * p[name + '.weight'] + p[name + '.bias']


def _ffn(x, p, name, norm_id):
    hidden = _linear(x, p, name + '.linear1').clamp_min(0)
    return _norm(x + _linear(hidden, p, name + '.linear2'), p, name + f'.norm{norm_id}')


def _conv_cpu(x, p, name, stride, padding):
    weight = p[name + '.weight']
    k = weight.shape[-1]
    h = (x.shape[-2] + 2 * padding - k) // stride + 1
    w = (x.shape[-1] + 2 * padding - k) // stride + 1
    patches = F.unfold(x, k, padding=padding, stride=stride)
    result = weight.flatten(1) @ patches + p[name + '.bias'][None, :, None]
    return result.reshape(B, weight.shape[0], h, w)


def _features_cpu(image, mask, p):
    src, positions, masks, valid_sizes, centers = [], [], [], [], []
    x = image
    for i, (h, w) in enumerate(SHAPES):
        x = _conv_cpu(x, p, f'backbone.0.convs.{i}', 2, 1).clamp_min(0)
        y = _conv_cpu(x, p, f'input_proj.{i}.0', 1, 0)
        y = y - y.mean((2, 3), keepdim=True)
        y = y * torch.rsqrt(y.square().mean((2, 3), keepdim=True) + 1e-5)
        gn = f'input_proj.{i}.1'
        y = y * p[gn + '.weight'][None, :, None, None] + p[gn + '.bias'][None, :, None, None]
        src.append(y.permute(0, 2, 3, 1).reshape(B, h * w, D))
        pos = p['backbone.1.table'][:h, :w] + p['transformer.level_embed'][i]
        positions.append(pos.reshape(1, h * w, D).expand(B, -1, -1))
        stride = 2 ** (i + 1)
        m = mask[:, ::stride, ::stride]
        masks.append(m.reshape(B, -1))
        valid = torch.stack(((~m[:, 0, :]).sum(1), (~m[:, :, 0]).sum(1)), -1).double()
        valid_sizes.append(valid)
        ids = torch.arange(h * w, device='cpu')
        xy = torch.stack((ids % w, ids // w), -1).double() + 0.5
        centers.append(xy[None] / valid[:, None])
    sizes = torch.tensor([[w, h] for h, w in SHAPES], dtype=DT, device='cpu')
    ratios = torch.stack(valid_sizes, 1) / sizes[None]
    refs = torch.cat(centers, 1)[:, :, None, :] * ratios[:, None, :, :]
    return torch.cat(src, 1), torch.cat(positions, 1), torch.cat(masks, 1), ratios, refs


def _sparse_cpu(query, source, padding, refs, p, name):
    length = query.shape[1]
    width = D // HEADS
    values = _linear(source, p, name + '.value_proj')
    values = values.masked_fill(padding[..., None], 0.0).reshape(B, -1, HEADS, width)
    offsets = _linear(query, p, name + '.sampling_offsets').reshape(B, length, HEADS, LEVELS, POINTS, 2)
    scores = _linear(query, p, name + '.attention_weights').reshape(B, length, HEADS, LEVELS * POINTS)
    scores = (scores - scores.amax(-1, keepdim=True)).exp()
    weights = (scores / scores.sum(-1, keepdim=True)).reshape(B, length, HEADS, LEVELS, POINTS)
    result = torch.zeros(B, length, HEADS, width, dtype=DT, device='cpu')
    batch_index = torch.arange(B, device='cpu')[:, None, None, None]
    head_index = torch.arange(HEADS, device='cpu')[None, None, :, None]
    start = 0
    for level, (h, w) in enumerate(SHAPES):
        scale = torch.tensor([w, h], dtype=DT, device='cpu')
        ref = refs[:, :, None, level, None, :]
        delta = offsets[:, :, :, level]
        if ref.shape[-1] == 4:
            delta = delta * ref[..., 2:] * scale / (2 * POINTS)
        xy = ref[..., :2] * scale - 0.5 + delta
        x, y = xy.unbind(-1)
        x0, y0 = x.floor().long(), y.floor().long()
        fx, fy = x - x0, y - y0
        for dx, wx in ((0, 1.0 - fx), (1, fx)):
            for dy, wy in ((0, 1.0 - fy), (1, fy)):
                ix, iy = x0 + dx, y0 + dy
                inside = (ix >= 0) & (ix < w) & (iy >= 0) & (iy < h)
                index = start + iy.clamp(0, h - 1) * w + ix.clamp(0, w - 1)
                pixel = values[batch_index, index, head_index]
                coeff = wx * wy * inside * weights[:, :, :, level]
                result += (pixel * coeff[..., None]).sum(-2)
        start += h * w
    aggregate = result.reshape(B, length, D)
    return _linear(aggregate, p, name + '.output_proj'), aggregate


def _self_attention_cpu(tgt, pos, p, name):
    weights = p[name + '.in_proj_weight'].chunk(3, 0)
    biases = p[name + '.in_proj_bias'].chunk(3, 0)
    parts = []
    for x, weight, bias in zip((tgt + pos, tgt + pos, tgt), weights, biases):
        z = x @ weight.T + bias
        parts.append(z.reshape(B, QUERIES, HEADS, D // HEADS).transpose(1, 2))
    q, k, v = parts
    scores = (q @ k.transpose(-1, -2)) / math.sqrt(D // HEADS)
    probs = (scores - scores.amax(-1, keepdim=True)).exp()
    probs = probs / probs.sum(-1, keepdim=True)
    context = (probs @ v).transpose(1, 2).reshape(B, QUERIES, D)
    return _linear(context, p, name + '.out_proj')


@torch.no_grad()
def reference(seed):
    image, mask, p = _data(seed)
    src, pos, padding, ratios, refs = _features_cpu(image, mask, p)
    enc = 'transformer.encoder.layers.0'
    update, aggregate = _sparse_cpu(src + pos, src, padding, refs, p, enc + '.self_attn')
    samples = [aggregate.reshape(-1)]
    memory = _ffn(_norm(src + update, p, enc + '.norm1'), p, enc, 2)
    qpos, tgt = p['query_embed.weight'].chunk(2, -1)
    qpos = qpos[None].expand(B, -1, -1)
    tgt = tgt[None].expand(B, -1, -1)
    ref = _linear(qpos, p, 'transformer.reference_points').sigmoid()
    predictions = []
    for i in range(2):
        dec = f'transformer.decoder.layers.{i}'
        update = _self_attention_cpu(tgt, qpos, p, dec + '.self_attn')
        tgt = _norm(tgt + update, p, dec + '.norm2')
        factor = ratios if ref.shape[-1] == 2 else torch.cat((ratios, ratios), -1)
        cross_refs = ref[:, :, None, :] * factor[:, None, :, :]
        update, aggregate = _sparse_cpu(tgt + qpos, memory, padding, cross_refs, p, dec + '.cross_attn')
        samples.append(aggregate.reshape(-1))
        tgt = _ffn(_norm(tgt + update, p, dec + '.norm1'), p, dec, 3)
        logits = _linear(tgt, p, f'class_embed.{i}')
        delta = tgt
        for j in range(3):
            delta = _linear(delta, p, f'bbox_embed.{i}.layers.{j}')
            if j < 2:
                delta = delta.clamp_min(0)
        prior = torch.log(ref.clamp_min(1e-5)) - torch.log((1.0 - ref).clamp_min(1e-5))
        if prior.shape[-1] == 2:
            prior = torch.cat((prior, torch.zeros_like(prior)), -1)
        ref = (delta + prior).sigmoid()
        predictions.extend((logits.reshape(-1), ref.reshape(-1)))
    output = torch.cat(samples + predictions)
    assert output.numel() == 9320 and output.dtype == DT and output.device.type == 'cpu'
    assert torch.isfinite(output).all().item()
    return output


@torch.no_grad()
def candidate(seed):
    from models.deformable_detr import DeformableDETR
    from models.deformable_transformer import DeformableTransformer
    from models.backbone import Joiner
    from util.misc import NestedTensor

    class TinyPyramid(nn.Module):
        def __init__(self):
            super().__init__()
            self.strides = [2, 4]
            self.num_channels = [8, 16]
            self.convs = nn.ModuleList([nn.Conv2d(3, 8, 3, stride=2, padding=1), nn.Conv2d(8, 16, 3, stride=2, padding=1)])

        def forward(self, samples):
            x = samples.tensors
            features = {}
            for i, conv in enumerate(self.convs):
                x = F.relu(conv(x))
                stride = self.strides[i]
                m = samples.mask[:, ::stride, ::stride].contiguous()
                features[str(i)] = NestedTensor(x, m)
            return features

    class LearnedPosition(nn.Module):
        def __init__(self):
            super().__init__()
            self.table = nn.Parameter(torch.empty(8, 12, D))

        def forward(self, feature):
            n, _, h, w = feature.tensors.shape
            return self.table[:h, :w].permute(2, 0, 1)[None].expand(n, -1, -1, -1)

    image, mask, params = _data(seed)
    with torch.random.fork_rng(devices=[]):
        with torch.device('cpu'):
            backbone = Joiner(TinyPyramid(), LearnedPosition())
            transformer = DeformableTransformer(d_model=D, nhead=HEADS, num_encoder_layers=1, num_decoder_layers=2, dim_feedforward=FF, dropout=0.0, activation='relu', return_intermediate_dec=True, num_feature_levels=LEVELS, dec_n_points=POINTS, enc_n_points=POINTS, two_stage=False)
            model = DeformableDETR(backbone, transformer, num_classes=CLASSES, num_queries=QUERIES, num_feature_levels=LEVELS, aux_loss=True, with_box_refine=True, two_stage=False).double()
            model.load_state_dict(params, strict=True)
    model = model.eval().to(device='cuda', dtype=DT)
    captured = []
    def capture(module, args):
        captured.append(args[0].detach().clone().reshape(-1))

    attention = [model.transformer.encoder.layers[0].self_attn]
    attention.extend(layer.cross_attn for layer in model.transformer.decoder.layers)
    hooks = [module.output_proj.register_forward_pre_hook(capture) for module in attention]
    try:
        inputs = NestedTensor(image.to('cuda'), mask.to('cuda'))
        result = model(inputs)
    finally:
        for hook in hooks:
            hook.remove()
    assert len(captured) == 3
    assert [x.numel() for x in captured] == [7680, 640, 640]
    assert len(result['aux_outputs']) == 1
    predictions = []
    for layer in [result['aux_outputs'][0], result]:
        logits, boxes = layer['pred_logits'], layer['pred_boxes']
        assert logits.shape == (B, QUERIES, CLASSES)
        assert boxes.shape == (B, QUERIES, 4)
        predictions.extend((logits.reshape(-1), boxes.reshape(-1)))
    output = torch.cat(captured + predictions)
    assert output.is_cuda and output.dtype == DT and output.numel() == 9320
    assert torch.isfinite(output).all().item()
    return output
