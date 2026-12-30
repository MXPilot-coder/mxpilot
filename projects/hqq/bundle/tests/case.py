import math
from pathlib import Path
import torch


_GROUP = 32
_DIMS = (128, 192, 96, 32)
_BATCH = 48


def _inputs(seed):
    gen = torch.Generator(device='cpu')
    gen.manual_seed(int(seed))

    def normal(shape):
        return torch.randn(shape, generator=gen, device='cpu', dtype=torch.float32)

    x = normal((_BATCH, _DIMS[0])).half()
    layers = []
    for k, n in zip(_DIMS[:-1], _DIMS[1:]):
        w = (normal((n, k)) / math.sqrt(k)).half()
        b = (normal((n,)) * 0.025).half()
        layers.append((w, b))
    return x, layers


def _half_round(x):
    return x.to(torch.float16).to(torch.float64)


def _cpu_quantize(weight):
    # 独立实现分组仿射量化和默认近端迭代。
    groups = weight.reshape(-1, _GROUP).double()
    low = groups.amin(dim=1, keepdim=True)
    high = groups.amax(dim=1, keepdim=True)
    span = (high - low).float()
    gain32 = torch.where(span.abs() <= 1e-4, torch.ones_like(span), 15.0 / span)
    gain32 = gain32.clamp_max(20000.0)
    zero = _half_round(torch.round(-low.float() * gain32))
    gain = _half_round(gain32)
    samples = _half_round(groups)
    best = math.inf
    beta = 10.0

    for _ in range(20):
        scaled = _half_round(samples * gain)
        levels = _half_round(scaled + zero).round().clamp(0, 15)
        reconstructed = _half_round(_half_round(levels - zero) / gain)
        residual = _half_round(samples - reconstructed)
        magnitude = residual.abs()
        safe = torch.where(magnitude == 0, torch.ones_like(magnitude), magnitude)
        penalty = _half_round(_half_round(safe.pow(-0.3)) / beta)
        shrunk = residual.sign() * _half_round(magnitude - penalty).clamp_min(0)
        adjusted = _half_round(_half_round(samples - shrunk) * gain)
        zero = _half_round(_half_round(levels - adjusted).mean(dim=1, keepdim=True))
        error = float(_half_round(magnitude.mean()))
        if error >= best:
            break
        best = error
        beta *= 1.01

    codes = (groups.float() * gain.float() + zero.float()).round().clamp(0, 15).to(torch.int64)
    scale = _half_round(gain.reciprocal())
    restored = _half_round(_half_round(codes.double() - zero) * scale).reshape_as(weight)
    upper, lower = codes.chunk(2, dim=0)
    packed = (upper * 16 + lower).to(torch.uint8)
    return packed, codes.reshape_as(weight), scale, zero, restored


def _cpu_linear(x, weight, bias):
    # 独立计算半精度操作数的乘积，并以 FP32 归约。
    # 矩阵乘法输出和随后独立的偏置加法分别舍入到 FP16。
    lhs = x.to(torch.float16).float()
    rhs = weight.to(torch.float16).float()
    products = lhs[:, None, :] * rhs[None, :, :]
    accumulated = products.sum(dim=-1, dtype=torch.float32)
    product = accumulated.to(torch.float16)
    return _half_round(product.float() + bias.float())


def _result(parts):
    result = torch.cat([p.reshape(-1).to(torch.float64) for p in parts])
    if result.numel() > 4194304:
        raise RuntimeError('输出元素超限')
    if not bool(torch.isfinite(result).all()):
        raise RuntimeError('出现非有限结果')
    return result


@torch.no_grad()
def reference(seed):
    x, layers = _inputs(seed)
    x = x.double()
    parts = []
    for index, (weight, bias) in enumerate(layers):
        packed, codes, scale, zero, restored = _cpu_quantize(weight)
        parts.extend((packed, codes, scale, zero, restored))
        x = _cpu_linear(x, restored, bias)
        if index + 1 < len(layers):
            x = x.clamp_min(0)
        parts.append(x)
    return _result(parts)


@torch.no_grad()
def candidate(seed):
    import hqq.core.quantize as hq

    expected = Path('src/hqq/core/quantize.py').resolve()
    if Path(hq.__file__).resolve() != expected:
        raise RuntimeError('未加载固定提交的 HQQ 源码')

    device = torch.device('cuda', torch.cuda.current_device())
    x, weights = _inputs(seed)
    config = hq.hqq_base_quant_config(
        nbits=4, group_size=_GROUP, axis=1,
        quant_zero=False, quant_scale=False,
        offload_meta=False, view_as_float=False,
    )
    params = config['weight_quant_params']
    if not (params['optimize'] and params['round_zero'] and params['channel_wise']):
        raise RuntimeError('未启用完整的分组量化及近端优化')

    previous = hq.HQQLinear.backend
    try:
        hq.HQQLinear.set_backend(hq.HQQBackend.PYTORCH_FORWARD)
        layers = []
        for index, (weight, bias) in enumerate(weights):
            # 第一层保留上游压缩权重迁移路径，后两层直接在 GPU 量化和打包。
            source = weight if index == 0 else weight.to(device)
            layer = hq.HQQLinear.from_weights(
                weight=source, bias=bias, quant_config=config,
                compute_dtype=torch.float16, device=device, del_orig=True,
            ).eval()
            if not layer.ready or not layer.is_initialized():
                raise RuntimeError('HQQLinear 初始化失败')
            meta = layer.meta
            packed = layer.W_q
            rows = weight.numel() // _GROUP
            if (meta['nbits'] != 4 or meta['packing'] != '4bit_u8'
                    or meta['axis'] != 1 or meta['group_size'] != _GROUP
                    or tuple(meta['shape']) != tuple(weight.shape)
                    or meta['view_as_float'] or meta['quant_zero'] or meta['quant_scale']):
                raise RuntimeError('量化元数据异常')
            if (packed.device != device or packed.dtype != torch.uint8
                    or tuple(packed.shape) != (rows // 2, _GROUP)
                    or packed.numel() * 2 != weight.numel()
                    or packed.requires_grad or not packed.is_contiguous()):
                raise RuntimeError('未获得真实的 GPU 4 位压缩权重')
            for name in ('scale', 'zero'):
                value = meta[name]
                if (value.device != device or value.dtype != torch.float16
                        or tuple(value.shape) != (rows, 1)):
                    raise RuntimeError('量化参数迁移异常')
            if layer.bias.device != device or layer.bias.dtype != torch.float16:
                raise RuntimeError('偏置迁移异常')
            layers.append(layer)

        x = x.to(device)
        parts = []
        for index, layer in enumerate(layers):
            codes = layer.unpack(reshape=True, dtype=torch.uint8)
            restored = layer.dequantize()
            shape = tuple(weights[index][0].shape)
            if (codes.device != device or codes.dtype != torch.uint8
                    or tuple(codes.shape) != shape or bool((codes > 15).any())):
                raise RuntimeError('GPU 解包异常')
            if (restored.device != device or restored.dtype != torch.float16
                    or tuple(restored.shape) != shape):
                raise RuntimeError('GPU 反量化异常')
            parts.extend((layer.W_q.detach(), codes, layer.meta['scale'],
                          layer.meta['zero'], restored))
            # 上游前向重新解包、反量化并执行半精度矩阵乘法。
            x = layer(x)
            if (x.device != device or x.dtype != torch.float16
                    or tuple(x.shape) != (_BATCH, _DIMS[index + 1])):
                raise RuntimeError('批量推理输出异常')
            if index + 1 < len(layers):
                x = torch.relu(x)
            parts.append(x)
        return _result(parts)
    finally:
        hq.HQQLinear.set_backend(previous)
