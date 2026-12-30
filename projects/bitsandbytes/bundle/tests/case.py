import io
from pathlib import Path
import torch


N = 192
K = 256
BLOCK = 64


def _inputs(seed):
    g = torch.Generator(device='cpu').manual_seed(int(seed))
    def normal(*shape):
        return torch.randn(*shape, generator=g, device='cpu', dtype=torch.float32)
    w = (normal(N, K) / K**0.5).to(torch.bfloat16).float()
    b = normal(N) / K**0.5
    x = normal(2, 8, K)
    token = normal(1, 1, K)
    return w, b, x, token


def _result(*parts):
    result = torch.cat([t.reshape(-1).to(torch.float64) for t in parts])
    if result.numel() != 77776:
        raise RuntimeError(f'Unexpected result size {result.numel()}')
    if not torch.isfinite(result).all().item():
        raise FloatingPointError('Non-finite NF4 result')
    return result


def _cpu_nf4_code():
    def quantiles(count):
        p = torch.linspace(0.9677083, 0.5, count, dtype=torch.float32, device='cpu').double()
        return torch.erfinv(2.0 * p - 1.0) * (2.0**0.5)
    negative = -quantiles(8)[:-1]
    positive = quantiles(9).flip(0)
    levels = torch.cat((negative, positive))
    return levels / levels[-1]


def reference(seed):
    w, b, x, token = _inputs(seed)
    code = _cpu_nf4_code()
    blocks = w.double().reshape(-1, BLOCK)
    scales = blocks.abs().amax(dim=1)
    denom = torch.where(scales == 0, torch.ones_like(scales), scales)
    normalized = blocks / denom[:, None]
    distance = (normalized.unsqueeze(-1) - code).abs()
    indices = distance.argmin(dim=-1).reshape(-1)
    packed = (indices[0::2] * 16 + indices[1::2]).to(torch.uint8)
    raw = packed.long()
    decoded_indices = torch.stack((raw // 16, raw % 16), dim=1).reshape(-1, BLOCK)
    decoded = (code[decoded_indices] * scales[:, None]).reshape(N, K)
    batch_out = x.double() @ decoded.t() + b.double()
    token_out = token.double() @ decoded.t() + b.double()
    return _result(packed, scales, code, decoded, batch_out, token_out)


def _trace(stage, **info):
    print('NF4', stage, info, flush=True)


def _check_device(device, **tensors):
    for name, value in tensors.items():
        if not isinstance(value, torch.Tensor) or value.device != device:
            raise RuntimeError(f'{name} expected on {device}, got {getattr(value, "device", None)}')
    _trace('device', **{k: (str(v.device), str(v.dtype), tuple(v.shape)) for k, v in tensors.items()})


def _check_state(layer, device):
    p = layer.weight
    q = p.quant_state
    if not p.bnb_quantized or p.dtype != torch.uint8 or tuple(p.shape) != (N * K // 2, 1):
        raise RuntimeError('Invalid packed NF4 weight')
    if q is None or q.quant_type != 'nf4' or q.nested or q.blocksize != BLOCK:
        raise RuntimeError('Invalid NF4 quantization metadata')
    if tuple(q.shape) != (N, K) or q.dtype != torch.float32:
        raise RuntimeError('Invalid original weight metadata')
    if q.absmax.numel() != N * K // BLOCK or q.code.numel() != 16:
        raise RuntimeError('Invalid NF4 scale or codebook length')
    if q.absmax.dtype != torch.float32 or q.code.dtype != torch.float32:
        raise RuntimeError('Unexpected NF4 state dtype')
    _check_device(device, packed=p.data, scales=q.absmax, code=q.code, bias=layer.bias)
    return q


def _exact(a, b, name):
    if a.shape != b.shape or a.dtype != b.dtype or a.device != b.device:
        raise RuntimeError(f'{name} metadata changed after reload')
    left = a.detach().contiguous().reshape(-1).view(torch.uint8)
    right = b.detach().contiguous().reshape(-1).view(torch.uint8)
    if not torch.equal(left, right):
        raise RuntimeError(f'{name} bytes changed after reload')


@torch.no_grad()
def candidate(seed):
    stage = 'device initialization'
    try:
        device = torch.device('cuda', torch.cuda.current_device())
        _trace(stage, seed=int(seed), device=str(device), name=torch.cuda.get_device_name(device), torch_version=str(torch.__version__))
        stage = 'upstream import'
        _trace(stage)
        import bitsandbytes as bnb
        from bitsandbytes import cextension as ce
        expected = Path('src/bitsandbytes/__init__.py').resolve()
        if Path(bnb.__file__).resolve() != expected:
            raise RuntimeError(f'Unexpected bitsandbytes source {bnb.__file__}')
        _trace('native library', source=str(bnb.__file__), backend=ce.BNB_BACKEND, library=type(ce.lib).__name__, compiled_with_cuda=ce.lib.compiled_with_cuda, load_error=vars(ce.lib).get('error_msg'))
        stage = 'dispatch registration'
        registered = {}
        for op in ('quantize_4bit', 'dequantize_4bit', 'gemv_4bit', 'gemm_4bit'):
            if hasattr(torch.ops.bitsandbytes, op):
                registered[op] = torch._C._dispatch_has_kernel_for_dispatch_key('bitsandbytes::' + op, 'CUDA')
            else:
                registered[op] = 'schema missing'
        _trace(stage, cuda=registered)
        w, b, x, token = _inputs(seed)
        x = x.to(device)
        token = token.to(device)
        _check_device(device, batch=x, token=token)

        def make_layer():
            return bnb.nn.Linear4bit(K, N, bias=True, compute_dtype=torch.float32, compress_statistics=False, quant_type='nf4', quant_storage=torch.uint8, device='meta').eval()

        stage = 'Linear4bit weight quantization'
        _trace(stage, weight_shape=tuple(w.shape), target=str(device), blocksize=BLOCK)
        layer = make_layer()
        layer.weight = bnb.nn.Params4bit(data=w, requires_grad=False, blocksize=BLOCK, compress_statistics=False, quant_type='nf4', quant_storage=torch.uint8, module=layer)
        layer.bias = torch.nn.Parameter(b, requires_grad=False)
        layer = layer.to(device)
        torch.cuda.synchronize(device)
        q = _check_state(layer, device)

        stage = 'upstream NF4 dequantization'
        _trace(stage)
        decoded = torch.ops.bitsandbytes.dequantize_4bit.default(layer.weight.data, q.absmax, q.blocksize, q.quant_type, list(q.shape), q.dtype)
        torch.cuda.synchronize(device)
        _check_device(device, decoded=decoded)
        if tuple(decoded.shape) != (N, K) or decoded.dtype != torch.float32:
            raise RuntimeError('Invalid dequantized weight')

        stage = 'original batched Linear4bit forward'
        _trace(stage)
        batch_out = layer(x)
        torch.cuda.synchronize(device)
        stage = 'original single-token Linear4bit forward'
        _trace(stage)
        token_out = layer(token)
        torch.cuda.synchronize(device)
        _check_device(device, batch_out=batch_out, token_out=token_out)
        if tuple(batch_out.shape) != (2, 8, N) or tuple(token_out.shape) != (1, 1, N):
            raise RuntimeError('Invalid Linear4bit output shape')

        stage = 'packed state serialization'
        _trace(stage)
        original = layer.state_dict()
        required = {'weight', 'bias', 'weight.absmax', 'weight.quant_map', 'weight.quant_state.bitsandbytes__nf4'}
        if not required.issubset(original):
            raise RuntimeError(f'Missing state keys {required.difference(original)}')
        buffer = io.BytesIO()
        torch.save(original, buffer)
        _trace(stage, keys=sorted(original), checkpoint_bytes=buffer.tell())
        buffer.seek(0)
        saved = torch.load(buffer, map_location='cpu', weights_only=True)

        stage = 'Params4bit.from_prequantized reload'
        _trace(stage)
        restored = make_layer()
        packed = saved.pop('weight')
        bias = saved.pop('bias')
        restored.weight = bnb.nn.Params4bit.from_prequantized(data=packed, quantized_stats=saved, requires_grad=False, device=device, module=restored)
        restored.bias = torch.nn.Parameter(bias.to(device), requires_grad=False)
        q2 = _check_state(restored, device)
        if restored.weight.data.data_ptr() == layer.weight.data.data_ptr():
            raise RuntimeError('Reload unexpectedly shares packed weight storage')
        reserialized = restored.state_dict()
        if original.keys() != reserialized.keys():
            raise RuntimeError('State keys changed after reload')
        for key in original:
            _exact(original[key], reserialized[key], key)

        stage = 'reloaded NF4 dequantization'
        _trace(stage)
        decoded2 = torch.ops.bitsandbytes.dequantize_4bit.default(restored.weight.data, q2.absmax, q2.blocksize, q2.quant_type, list(q2.shape), q2.dtype)
        torch.cuda.synchronize(device)
        _exact(decoded, decoded2, 'decoded weight')
        stage = 'reloaded batched Linear4bit forward'
        _trace(stage)
        batch2 = restored(x)
        torch.cuda.synchronize(device)
        stage = 'reloaded single-token Linear4bit forward'
        _trace(stage)
        token2 = restored(token)
        torch.cuda.synchronize(device)
        _check_device(device, decoded2=decoded2, batch2=batch2, token2=token2)
        _exact(batch_out, batch2, 'batch output')
        _exact(token_out, token2, 'single-token output')
        stage = 'GPU result assembly'
        result = _result(restored.weight.data, q2.absmax, q2.code, decoded2, batch2, token2)
        _check_device(device, result=result)
        return result
    except Exception as exc:
        _trace('failure', stage_name=stage, error_type=type(exc).__name__, error=str(exc))
        exc.add_note(f'NF4 upstream baseline failed at {stage}, seed={seed}')
        raise
