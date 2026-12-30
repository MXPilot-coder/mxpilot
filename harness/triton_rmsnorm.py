"""Small, explicit Triton RMSNorm port for the installed MetaX Triton backend.

No NVIDIA-specific PTX, architecture flags or fixed warp-size assumptions.
Reference semantics: FP32 reduction, epsilon 1e-6, FP16 output, no affine weight.
"""
import torch
import triton
import triton.language as tl


@triton.jit
def _rmsnorm(X, Y, N: tl.constexpr, BLOCK: tl.constexpr):
    row = tl.program_id(0)
    offsets = tl.arange(0, BLOCK)
    values = tl.load(X + row * N + offsets, offsets < N, other=0).to(tl.float32)
    variance = tl.sum(values * values, axis=0) / N
    normalized = values * tl.rsqrt(variance + 1.0e-6)
    tl.store(Y + row * N + offsets, normalized, offsets < N)


def rmsnorm(x):
    if x.ndim != 2 or not x.is_contiguous() or x.dtype != torch.float16:
        raise ValueError("RMSNorm port expects a contiguous two-dimensional FP16 tensor")
    y = torch.empty_like(x)
    _rmsnorm[(x.shape[0],)](x, y, x.shape[1], triton.next_power_of_2(x.shape[1]), num_warps=4)
    return y
