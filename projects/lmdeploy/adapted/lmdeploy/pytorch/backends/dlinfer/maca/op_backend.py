# Copyright (c) OpenMMLab. All rights reserved.

import torch

from lmdeploy.pytorch.config import BackendConfig, CacheConfig, ModelConfig
from lmdeploy.utils import get_logger

from ..op_backend import DlinferOpsBackend

logger = get_logger('lmdeploy')


class MacaOpsBackend(DlinferOpsBackend):
    """Maca layer backend."""
    total_slots = None

    @staticmethod
    def get_name() -> str:
        """Backend name."""
        return 'maca'

    @staticmethod
    def get_k_block_shape(
        block_size: int,
        num_heads: int,
        head_size: int,
        dtype: torch.dtype,
    ) -> tuple[int, ...]:
        return (block_size, num_heads, head_size)

    @staticmethod
    def get_v_block_shape(
        block_size: int,
        num_heads: int,
        head_size: int,
        dtype: torch.dtype,
    ) -> tuple[int, ...]:
        return (block_size, num_heads, head_size)

    @classmethod
    def update_step_context(cls, step_context):
        """Update step context."""

        def get_total_slots():
            if cls.total_slots is None:
                cls.total_slots = torch.arange(block_num * block_size,
                                               dtype=torch.long,
                                               device=step_context.block_offsets.device)
                cls.total_slots = cls.total_slots.view(block_num, block_size)
            return cls.total_slots

        kv_start_indices, attention_mask = [], []
        block_num, block_size, _, _ = step_context.kv_caches[0][1].shape

        is_prefill_no_cache = False
        if not step_context.is_decoding:
            is_prefill_no_cache = \
               all((step_context.q_seqlens ==
                    step_context.kv_seqlens).tolist())
        q_start_loc = step_context.q_start_loc
        cu_seqlens = torch.cat((q_start_loc, step_context.q_seqlens.sum().unsqueeze(0))).int()

        q_seqlens = step_context.q_seqlens.int()
        kv_seqlens = step_context.kv_seqlens.int()

        if step_context.is_decoding:
            # max_q_seq_len, max_kv_seq_len is not used in decoding stage
            max_q_seq_len = -1
            max_kv_seq_len = -1

            # collect kv_start_indices without using a for-loop,
            # (fill kv-cache for just ONE token during the decoding phase)
            idx = (step_context.kv_seqlens - 1) % block_size
            b_num = (step_context.kv_seqlens - 1) // block_size
            last_block = step_context.block_offsets.gather(1, b_num.view(-1, 1)).view(-1)
            kv_start_indices = (last_block * block_size + idx).reshape((-1, 1))
        else:
            max_q_seq_len = torch.max(q_seqlens).cpu().item()
            max_kv_seq_len = torch.max(kv_seqlens).cpu().item()

            for i in range(step_context.q_start_loc.size(0)):
                q_seq_len = int(step_context.q_seqlens[i])
                kv_seq_len = int(step_context.kv_seqlens[i])
                # collect kv start indices during the prefill phase.
                history_length = kv_seq_len - q_seq_len
                total_slots = get_total_slots()
                slot_tables = total_slots[step_context.block_offsets[i]].view(-1)
                slots = slot_tables[history_length:kv_seq_len]
                kv_start_indices.append(slots)
            kv_start_indices = torch.cat(kv_start_indices)

        attn_meta_cls = cls.get_attention_metadata_cls()
        attn_metadata = attn_meta_cls(
            step_context.is_decoding,
            step_context.block_offsets.int(),
            q_start_loc=cu_seqlens[:-1],
            q_seqlens=q_seqlens,
            kv_seqlens=kv_seqlens,
            cu_seqlens_q=cu_seqlens,
            cu_seqlens_q_cpu=cu_seqlens.cpu(),
            kv_seqlens_cpu=kv_seqlens.cpu(),
            kv_start_indices=kv_start_indices,
            block_size=block_size,
            attention_mask=attention_mask,
            is_prefill_no_cache=is_prefill_no_cache,
            max_q_seqlen=max_q_seq_len,
            max_kv_seq_len=max_kv_seq_len,
        )

        step_context.attn_metadata = attn_metadata
        return step_context

    @staticmethod
    def build_graph_runner(model: torch.nn.Module, model_config: ModelConfig, cache_config: CacheConfig,
                           backend_config: BackendConfig, device: torch.device):
        """Build graph runner."""
        from lmdeploy.pytorch.backends.cuda.graph_runner import CUDAGraphRunner
        return CUDAGraphRunner(model, model_config, cache_config, backend_config, device)

    @staticmethod
    def support_ray():
        """Support ray."""
        return True


def maca_fill_kv_cache(key, value, k_cache, v_cache, kv_start_indices,
                       k_scales_zeros=None, v_scales_zeros=None, quant_bits=0):
    """Write packed tokens into the contiguous MACA block layout."""
    if quant_bits or k_scales_zeros or v_scales_zeros:
        raise NotImplementedError('Quantized MACA cache requires dlinfer')
    if not k_cache.is_cuda or not v_cache.is_cuda:
        raise RuntimeError('MACA cache must reside on GPU')
    slots = kv_start_indices.reshape(-1).long()
    for cache, states in ((k_cache, key), (v_cache, value)):
        if not cache.is_contiguous():
            raise ValueError('MACA requires contiguous KV cache tensors')
        token_shape = cache.shape[2:]
        cache.view(-1, *token_shape).index_copy_(0, slots, states.reshape(-1, *token_shape))
    return k_cache, v_cache


def maca_paged_attention_fwd(query_states, key_states, value_states, attn_output,
                             key_cache, value_cache, block_offsets, *, block_size,
                             num_heads, num_kv_heads, softmax_scale, cu_seqlens_q_cpu,
                             kv_seqlens_cpu, **kwargs):
    """Run GPU SDPA over each request's logical sequence of physical pages."""
    from torch.nn.attention import SDPBackend, sdpa_kernel
    from torch.nn.functional import scaled_dot_product_attention

    if not query_states.is_cuda or not block_offsets.is_cuda:
        raise RuntimeError('MACA attention requires GPU query and page table')
    if num_heads % num_kv_heads:
        raise ValueError('Query heads must be divisible by KV heads')
    starts = cu_seqlens_q_cpu.tolist()
    totals = kv_seqlens_cpu.tolist()
    groups = num_heads // num_kv_heads
    query = query_states.view(-1, num_heads, query_states.size(-1))
    output = attn_output.view(-1, num_heads, attn_output.size(-1))
    with sdpa_kernel(SDPBackend.MATH):
        for i, total in enumerate(totals):
            begin, end = starts[i], starts[i + 1]
            count = end - begin
            if count == 0:
                continue
            if total < count or total > block_offsets.size(1) * block_size:
                raise ValueError('Invalid MACA paged sequence length')
            pages = block_offsets[i, :(total + block_size - 1) // block_size].long()
            k = key_cache.index_select(0, pages).flatten(0, 1)[:total]
            v = value_cache.index_select(0, pages).flatten(0, 1)[:total]
            q = query[begin:end].transpose(0, 1).unflatten(0, (num_kv_heads, groups))
            k = k.transpose(0, 1).unsqueeze(1)
            v = v.transpose(0, 1).unsqueeze(1)
            # Queries follow the cached prefix. Decode can attend to every valid slot.
            mask = None
            if 1 < count < total:
                mask = torch.ones((count, total), dtype=torch.bool, device=q.device)
                mask.tril_(diagonal=total - count)
            result = scaled_dot_product_attention(
                q.float(), k.float(), v.float(), attn_mask=mask,
                is_causal=(count == total), scale=softmax_scale)
            output[begin:end].copy_(result.flatten(0, 1).transpose(0, 1))
    return attn_output
