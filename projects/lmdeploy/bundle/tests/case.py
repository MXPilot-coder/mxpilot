import math
from pathlib import Path
from types import SimpleNamespace

import torch


BLOCK = 64
PAGES = 8
HEADS = 8
KV_HEADS = 2
DIM = 128
SCALE = 1.0 / math.sqrt(DIM)


def _workload(seed):
    g = torch.Generator(device='cpu').manual_seed(int(seed))
    p = (torch.randperm(PAGES - 1, generator=g, device='cpu') + 1).tolist()
    routes = {'a': (p[0], p[1], p[2]), 'x': (p[3], p[4])}
    projection = torch.randn(HEADS * DIM, 32, generator=g, device='cpu', dtype=torch.float32) / math.sqrt(HEADS * DIM)
    schedule = (
        (False, (('a', 64), ('x', 62))),
        (False, (('b', 63), ('a', 62))),
        (True, (('x', 1), ('a', 1), ('b', 1))),
        (False, (('d', 9), ('e', 9))),
        (True, (('d', 1), ('x', 1), ('a', 1), ('e', 1))),
        (True, (('a', 1), ('e', 1), ('x', 1), ('d', 1))),
    )
    for step, (decode, batch) in enumerate(schedule):
        if step == 1:
            routes['b'] = (routes['a'][0], p[5])
        if step == 3:
            released = routes.pop('b')
            routes['d'] = (released[1],)
            routes['e'] = (p[6],)
        names = [name for name, _ in batch]
        lengths = [n for _, n in batch]
        table = torch.zeros((len(batch), 3), dtype=torch.long, device='cpu')
        for i, name in enumerate(names):
            r = routes[name]
            table[i, :len(r)] = torch.tensor(r, dtype=torch.long, device='cpu')
        inputs = {}
        for name, n in batch:
            if name == 'e':
                continue
            inputs[name] = tuple((torch.randn(n, h, DIM, generator=g, device='cpu', dtype=torch.float32) * amplitude).half() for h, amplitude in ((HEADS, 0.75), (KV_HEADS, 0.75), (KV_HEADS, 0.25)))
        if 'e' in names:
            inputs['e'] = tuple(t.clone() for t in inputs['d'])
        q, k, v = (torch.cat([inputs[name][j] for name in names], dim=0) for j in range(3))
        yield step, decode, names, lengths, table, q, k, v, projection


def _snapshot(table, slots, output, logits, kc, vc):
    return torch.cat([t.reshape(-1).to(dtype=torch.float64) for t in (table, slots, output, logits, kc, vc)])


@torch.no_grad()
def reference(seed):
    kc = torch.zeros((PAGES, BLOCK, KV_HEADS, DIM), dtype=torch.float64, device='cpu')
    vc = torch.zeros_like(kc)
    history = {}
    records = []
    for step, decode, names, lengths, table, q, k, v, projection in _workload(seed):
        if step == 1:
            history['b'] = tuple(t.clone() for t in history['a'])
        if step == 3:
            del history['b']
        q, k, v = q.double(), k.double(), v.double()
        outputs = []
        slots = []
        last = []
        offset = 0
        for i, (name, n) in enumerate(zip(names, lengths)):
            qi = q[offset:offset + n]
            ki = k[offset:offset + n]
            vi = v[offset:offset + n]
            if name in history:
                old_k, old_v = history[name]
                past = old_k.size(0)
                full_k = torch.cat((old_k, ki), dim=0)
                full_v = torch.cat((old_v, vi), dim=0)
            else:
                past = 0
                full_k, full_v = ki.clone(), vi.clone()
            history[name] = (full_k, full_v)
            for j in range(n):
                logical_page, within = divmod(past + j, BLOCK)
                physical_page = int(table[i, logical_page])
                if physical_page == 0:
                    raise RuntimeError('Unallocated logical page')
                slots.append(physical_page * BLOCK + within)
                kc[physical_page, within].copy_(ki[j])
                vc[physical_page, within].copy_(vi[j])
            dense_k = full_k.repeat_interleave(HEADS // KV_HEADS, dim=1)
            dense_v = full_v.repeat_interleave(HEADS // KV_HEADS, dim=1)
            scores = torch.einsum('thd,shd->hts', qi, dense_k) * SCALE
            positions = torch.arange(past, past + n, device='cpu')
            keys = torch.arange(past + n, device='cpu')
            future = keys.unsqueeze(0) > positions.unsqueeze(1)
            scores.masked_fill_(future.unsqueeze(0), float('-inf'))
            weights = torch.softmax(scores, dim=-1)
            out = torch.einsum('hts,shd->thd', weights, dense_v)
            outputs.append(out)
            last.append(out[-1].reshape(-1))
            offset += n
        logits = torch.stack(last) @ projection.double()
        records.append(_snapshot(table, torch.tensor(slots, dtype=torch.long, device='cpu'), torch.cat(outputs), logits, kc, vc))
    result = torch.cat(records)
    if result.numel() > 4194304 or not torch.isfinite(result).all().item():
        raise RuntimeError('Invalid CPU reference')
    return result


@torch.no_grad()
def candidate(seed):
    from lmdeploy.pytorch.backends import selector
    from lmdeploy.pytorch.devices import DeviceContext, get_device_manager

    if not Path(selector.__file__).resolve().is_relative_to(Path('src').resolve()):
        raise RuntimeError('LMDeploy selector did not load from the pinned source tree')
    device = torch.device('cuda')
    records = []
    positions = {}
    with get_device_manager().context(DeviceContext('maca')):
        backend = selector.get_backend()
        if backend.get_name() != 'maca':
            raise RuntimeError('Unexpected device backend')
        backend.init()
        from lmdeploy.pytorch.backends.dlinfer.attention import DlinferAttentionImpl

        k_shape = backend.get_k_block_shape(BLOCK, KV_HEADS, DIM, torch.float16)
        v_shape = backend.get_v_block_shape(BLOCK, KV_HEADS, DIM, torch.float16)
        kc = torch.zeros((PAGES, *k_shape), device=device, dtype=torch.float16)
        vc = torch.zeros((PAGES, *v_shape), device=device, dtype=torch.float16)
        attention = None
        live_pages = None
        for step, decode, names, lengths, table, q, k, v, projection in _workload(seed):
            if step == 1:
                positions['b'] = positions['a']
            if step == 3:
                del positions['b']
                saved_k = kc.index_select(0, live_pages)
                saved_v = vc.index_select(0, live_pages)
            totals = []
            for name, n in zip(names, lengths):
                positions[name] = positions.get(name, 0) + n
                totals.append(positions[name])
            q_len = torch.tensor(lengths, dtype=torch.long, device=device)
            kv_len = torch.tensor(totals, dtype=torch.long, device=device)
            q_start = q_len.cumsum(0) - q_len
            blocks = table.to(device=device)
            if step == 2:
                live_pages = blocks[:2].reshape(-1)
            ctx = SimpleNamespace(is_decoding=decode, block_offsets=blocks, q_start_loc=q_start, q_seqlens=q_len, kv_seqlens=kv_len, kv_caches=[(kc, vc)])
            ctx = backend.update_step_context(ctx)
            meta = ctx.attn_metadata
            if attention is None:
                attention = DlinferAttentionImpl(num_heads=HEADS, head_size=DIM, num_kv_heads=KV_HEADS, v_head_size=DIM, scale=SCALE, causal=True)
            out = attention.forward(query=q.to(device=device), key=k.to(device=device), value=v.to(device=device), k_cache=kc, v_cache=vc, attn_metadata=meta, inplace=False)
            torch.cuda.synchronize()
            if not out.is_cuda or tuple(out.shape) != (sum(lengths), HEADS, DIM):
                raise RuntimeError('Unexpected attention output device or shape')
            if step == 3:
                if not torch.equal(saved_k, kc.index_select(0, live_pages)) or not torch.equal(saved_v, vc.index_select(0, live_pages)):
                    raise RuntimeError('Cache reuse corrupted another active request')
            if 'd' in names:
                chunks = out.split(lengths, dim=0)
                torch.testing.assert_close(chunks[names.index('d')].double(), chunks[names.index('e')].double(), rtol=0.001, atol=0.0001, msg='Reclaimed-page request diverged from identical fresh-page request')
            ends = q_start + q_len - 1
            last = out.index_select(0, ends).reshape(len(names), -1)
            logits = last.float() @ projection.to(device=device)
            records.append(_snapshot(meta.block_offsets, meta.kv_start_indices, out, logits, kc, vc))
    result = torch.cat(records)
    if not result.is_cuda or result.numel() > 4194304 or not torch.isfinite(result).all().item():
        raise RuntimeError('Invalid upstream GPU result')
    return result
