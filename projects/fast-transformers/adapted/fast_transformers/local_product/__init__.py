#
# Copyright (c) 2020 Idiap Research Institute, http://www.idiap.ch/
# Written by Angelos Katharopoulos <angelos.katharopoulos@idiap.ch>
#

import torch

try:
    from .local_product_cpu import (
        local_dot_product as local_dot_product_cpu,
        local_dot_backward as local_dot_backward_cpu,
        local_weighted_average as local_weighted_average_cpu,
        local_weighted_average_backward as local_weighted_average_backward_cpu,
    )
except ModuleNotFoundError as exc:
    if exc.name != __name__ + '.local_product_cpu':
        raise

    def _missing_cpu_extension(*args):
        raise RuntimeError('The local_product_cpu extension is unavailable')

    local_dot_product_cpu = _missing_cpu_extension
    local_dot_backward_cpu = _missing_cpu_extension
    local_weighted_average_cpu = _missing_cpu_extension
    local_weighted_average_backward_cpu = _missing_cpu_extension

try:
    from .local_product_cuda import \
        local_dot_product as local_dot_product_cuda, \
        local_dot_backward as local_dot_backward_cuda, \
        local_weighted_average as local_weighted_average_cuda, \
        local_weighted_average_backward as local_weighted_average_backward_cuda
except ImportError:
    local_dot_product_cuda = None
    local_dot_backward_cuda = None
    local_weighted_average_cuda = None
    local_weighted_average_backward_cuda = None


class LocalDotProduct(torch.autograd.Function):
    """Compute the dot product of the queries and keys but only consider a
    local neighborhood of each query."""
    dot = {
        "cpu": local_dot_product_cpu,
        "cuda": local_dot_product_cuda
    }
    dot_backward = {
        "cpu": local_dot_backward_cpu,
        "cuda": local_dot_backward_cuda
    }

    @staticmethod
    def forward(ctx, queries, keys, attn_mask, key_lengths, local_context):
        # Save the inputs for the gradient computation
        ctx.save_for_backward(queries, keys, key_lengths)
        ctx.local_context = local_context

        return LocalDotProduct.dot[queries.device.type](
            queries,
            keys,
            attn_mask,
            key_lengths,
            local_context
        )

    @staticmethod
    def backward(ctx, grad_input):
        queries, keys, key_lengths = ctx.saved_tensors
        local_context = ctx.local_context

        grads = LocalDotProduct.dot_backward[queries.device.type](
            queries,
            keys,
            key_lengths,
            grad_input,
            local_context
        )

        # plus 3 None for masks and local_context
        return grads + (None, None, None)


class LocalWeightedAverage(torch.autograd.Function):
    """Compute the weighted average of the values with the local attention."""
    avg = {
        "cpu": local_weighted_average_cpu,
        "cuda": local_weighted_average_cuda
    }
    avg_backward = {
        "cpu": local_weighted_average_backward_cpu,
        "cuda": local_weighted_average_backward_cuda
    }

    @staticmethod
    def forward(ctx, A, V):
        # Save the inputs for the gradient computation
        ctx.save_for_backward(A, V)

        return LocalWeightedAverage.avg[A.device.type](A, V)

    @staticmethod
    def backward(ctx, grad_input):
        A, V = ctx.saved_tensors
        return LocalWeightedAverage.avg_backward[A.device.type](
            A, V, grad_input
        )


def _local_windows(x, length, width):
    # The native window starts at query_index - floor(width / 2).
    left = width // 2
    right = max(0, length - x.size(2) + width - 1 - left)
    padded = torch.nn.functional.pad(x, (0, 0, left, right))
    # Shape: batch, heads, query positions, features, window.
    return padded.unfold(2, width, 1)[:, :, :length]


def _use_torch_backend(x, native_op):
    # The CUDA extension uses float accessors and cannot accept doubles.
    return x.is_cuda and (
        x.dtype == torch.float64 or
        (x.dtype == torch.float32 and native_op is None)
    )


def local_dot_product(queries, keys, attn_mask, key_lengths, local_context):
    if not _use_torch_backend(queries, local_dot_product_cuda):
        return LocalDotProduct.apply(
            queries, keys, attn_mask, key_lengths, local_context
        )

    length = queries.size(2)
    source_length = keys.size(2)
    windows = _local_windows(keys, length, local_context)
    scores = torch.matmul(queries.unsqueeze(-2), windows).squeeze(-2)
    if source_length == 0:
        return scores.masked_fill(torch.ones_like(scores, dtype=torch.bool), -1e24)

    rows = torch.arange(length, device=queries.device)[:, None]
    offsets = torch.arange(local_context, device=queries.device)[None, :]
    positions = rows + offsets - local_context // 2
    valid = (positions >= 0) & (positions < source_length)
    valid = valid[None, :, :] & (positions[None, :, :] < key_lengths[:, None, None])
    bias = attn_mask.gather(1, positions.clamp(0, source_length - 1))
    scores = scores + bias.to(dtype=scores.dtype)[None, None, :, :]
    return scores.masked_fill(~valid[:, None, :, :], -1e24)


def local_weighted_average(A, V):
    if not _use_torch_backend(A, local_weighted_average_cuda):
        return LocalWeightedAverage.apply(A, V)

    windows = _local_windows(V, A.size(2), A.size(3))
    return torch.matmul(windows, A.unsqueeze(-1)).squeeze(-1)
