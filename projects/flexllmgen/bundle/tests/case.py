import tempfile
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import torch


H = 64
HEADS = 4
LAYERS = 2
VOCAB = 128
MAX_LEN = 32
PAD = 1
BATCH = 4
RUNS = ((8, 5), (6, 4))


def _data(seed):
    rng = np.random.default_rng(int(seed))
    weights = {}

    def normal(name, shape, scale, center=0.0):
        weights[name] = rng.normal(center, scale, shape).astype(np.float16)

    def norm(prefix):
        normal(prefix + '.weight', (H,), 0.025, 1.0)
        normal(prefix + '.bias', (H,), 0.012)

    def linear(prefix, out_dim, in_dim, scale):
        normal(prefix + '.weight', (out_dim, in_dim), scale)
        normal(prefix + '.bias', (out_dim,), 0.012)

    normal('decoder.embed_tokens.weight', (VOCAB, H), 0.075)
    normal('decoder.embed_positions.weight', (MAX_LEN + 2, H), 0.085)
    norm('decoder.layer_norm')
    for layer in range(LAYERS):
        p = f'decoder.layers.{layer}.'
        for proj in ('q_proj', 'k_proj', 'v_proj', 'out_proj'):
            linear(p + 'self_attn.' + proj, H, H, 0.075)
        norm(p + 'self_attn_layer_norm')
        linear(p + 'fc1', 4 * H, H, 0.065)
        linear(p + 'fc2', H, 4 * H, 0.045)
        norm(p + 'final_layer_norm')

    prompts = []
    for length, steps in RUNS:
        ids = rng.integers(2, VOCAB, size=(BATCH, length), dtype=np.int32)
        for row in range(BATCH):
            ids[row, :row % 3] = PAD
        prompts.append((ids, steps))
    return weights, prompts


def reference(seed):
    print('CPU reference start', seed, flush=True)
    raw, prompts = _data(seed)
    w = {name: value.astype(np.float64) for name, value in raw.items()}
    head_dim = H // HEADS

    def fp16(x):
        return x.astype(np.float16).astype(np.float64)

    def norm(x, prefix):
        centered = x - x.mean(axis=-1, keepdims=True)
        variance = np.mean(centered * centered, axis=-1, keepdims=True)
        normalized = centered / np.sqrt(variance + 1e-5)
        return fp16(normalized * w[prefix + '.weight'] + w[prefix + '.bias'])

    def linear(x, prefix):
        product = np.einsum('...i,oi->...o', x, w[prefix + '.weight'], optimize=False)
        return fp16(product + w[prefix + '.bias'])

    def next_token(ids, valid):
        batch, length = ids.shape
        positions = np.where(valid, np.cumsum(valid, axis=1), 0) + 1
        tokens = w['decoder.embed_tokens.weight']
        x = fp16(tokens[ids] + w['decoder.embed_positions.weight'][positions])
        causal = np.tri(length, length, dtype=bool)
        allowed = causal[None, None, :, :] & valid[:, None, None, :]
        for layer in range(LAYERS):
            p = f'decoder.layers.{layer}.'
            z = norm(x, p + 'self_attn_layer_norm')

            def project(name):
                a = linear(z, p + 'self_attn.' + name)
                return a.reshape(batch, length, HEADS, head_dim).transpose(0, 2, 1, 3)

            q = fp16(project('q_proj') / np.sqrt(head_dim))
            k = project('k_proj')
            v = project('v_proj')
            scores = fp16(np.einsum('bhid,bhjd->bhij', q, k, optimize=False))
            scores = np.where(allowed, scores, -10000.0)
            exp_scores = np.exp(scores - scores.max(axis=-1, keepdims=True))
            probs = fp16(exp_scores / exp_scores.sum(axis=-1, keepdims=True))
            context = fp16(np.einsum('bhij,bhjd->bhid', probs, v, optimize=False))
            context = context.transpose(0, 2, 1, 3).reshape(batch, length, H)
            x = fp16(x + linear(context, p + 'self_attn.out_proj'))
            z = norm(x, p + 'final_layer_norm')
            z = np.maximum(linear(z, p + 'fc1'), 0.0)
            x = fp16(x + linear(z, p + 'fc2'))
        last = norm(x[:, -1, :], 'decoder.layer_norm')
        logits = fp16(np.einsum('bi,vi->bv', last, tokens, optimize=False))
        if not np.isfinite(logits).all():
            raise FloatingPointError('CPU logits 非有限')
        return logits.argmax(axis=-1).astype(np.int32)

    outputs = []
    for prompt, steps in prompts:
        ids = prompt.copy()
        valid = ids != PAD
        generated = []
        for _ in range(steps):
            token = next_token(ids, valid)
            generated.append(token)
            ids = np.concatenate((ids, token[:, None]), axis=1)
            valid = np.concatenate((valid, np.ones((BATCH, 1), dtype=bool)), axis=1)
        outputs.append(np.stack(generated, axis=1))
    result = torch.from_numpy(np.concatenate(outputs, axis=1).astype(np.float64))
    if not torch.isfinite(result).all().item():
        raise FloatingPointError('CPU 输出非有限')
    print('CPU reference complete', seed, flush=True)
    return result


@torch.no_grad()
def candidate(seed):
    print('GPU candidate import', seed, flush=True)
    from flexllmgen import flex_opt as opt

    if Path(opt.__file__).resolve() != Path('src/flexllmgen/flex_opt.py').resolve():
        raise RuntimeError('未加载固定提交的 flex_opt.py')
    print('GPU candidate imported', seed, flush=True)

    class ObservedOptLM(opt.OptLM):
        def init_weight(self, j):
            print('GPU weight initialization start', j, type(self.layers[j]).__name__, flush=True)
            super().init_weight(j)
            print('GPU weight initialization complete', j, flush=True)

        def store_hidden(self, i, j, k):
            super().store_hidden(i, j, k)
            if k == -1:
                k = self.num_gpu_batches - 1
                j -= 1
            if j == -1:
                j = self.num_layers - 1
                i -= 1
            if i < 0 or j == self.num_layers - 1:
                return
            value = self.hidden[i][j][k].val
            if value is not None:
                if value.device is not self.env.cpu or value.data.device.type != 'cpu':
                    raise RuntimeError('中间激活未卸载至 CPU')
                if not value.data.is_pinned():
                    raise RuntimeError('卸载激活未使用固定内存')
                self.observed_offloads += 1

        def compute_layer(self, i, j, k):
            attention = isinstance(self.layers[j], opt.SelfAttention)
            key = (j, k)
            if j == 0 and k == 0:
                print('GPU generation step', i, flush=True)
            if not self.hidden[i][j][k].val.data.is_cuda:
                raise RuntimeError('计算层输入未位于 GPU')
            if attention and i > 0:
                previous = self.observed_kv[key]
                if len(previous) != i:
                    raise RuntimeError('KV 历史步数错误')
                read = self.cache_read_buf[j][k].val
                length = self.task.prompt_len + i - 1
                for side in range(2):
                    actual = read[side][0].data
                    expected = torch.cat([pair[side] for pair in previous], dim=0)
                    if not actual.is_cuda or expected.shape[0] != length:
                        raise RuntimeError('KV 缓存位置或长度错误')
                    if actual[:length].shape != expected.shape:
                        raise RuntimeError('KV 读取形状错误')
                    self.observed_checks.append((actual[:length] == expected).all())

            super().compute_layer(i, j, k)

            if attention:
                pair = tuple(t.data.detach() for t in self.cache_write_buf[j][k].val)
                expected_length = self.task.prompt_len if i == 0 else 1
                for tensor in pair:
                    if not tensor.is_cuda or tuple(tensor.shape) != (expected_length, self.policy.gpu_batch_size * HEADS, H // HEADS):
                        raise RuntimeError('KV 写入形状错误')
                    self.observed_checks.append(torch.isfinite(tensor).all())
                self.observed_kv.setdefault(key, []).append(pair)

            if j == self.num_layers - 1:
                ids = self.hidden[i][j][k].val.data.detach()
                if not ids.is_cuda or tuple(ids.shape) != (self.policy.gpu_batch_size, 1):
                    raise RuntimeError('输出层未生成 GPU token')
                self.observed_ids[i, k] = ids.clone()

    weights, prompts = _data(seed)
    config = SimpleNamespace(name='mxpilot-tiny-opt', input_dim=H, n_head=HEADS,
                             num_hidden_layers=LAYERS, vocab_size=VOCAB,
                             max_seq_len=MAX_LEN, pad_token_id=PAD, dtype=np.float16)
    policy = opt.Policy(gpu_batch_size=2, num_gpu_batches=2,
                        w_gpu_percent=50, w_cpu_percent=50,
                        cache_gpu_percent=100, cache_cpu_percent=0,
                        act_gpu_percent=0, act_cpu_percent=100,
                        overlap=True, sep_layer=True, pin_weight=True,
                        cpu_cache_compute=False, attn_sparsity=1.0,
                        compress_weight=False, comp_weight_config=None,
                        compress_cache=False, comp_cache_config=None)
    if any((policy.w_disk_percent, policy.cache_disk_percent, policy.act_disk_percent)):
        raise RuntimeError('零线程配置不能用于磁盘卸载')
    device_id = torch.cuda.current_device()
    gpu = opt.TorchDevice(f'cuda:{device_id}')
    cpu = opt.TorchDevice('cpu')
    outputs = []

    with tempfile.TemporaryDirectory(dir='temp', prefix='opt-baseline-') as tmp:
        root = Path(tmp).resolve()
        folder = root / (config.name + '-np')
        if opt.DUMMY_WEIGHT in str(folder):
            raise RuntimeError('禁止占位权重路径')
        folder.mkdir()
        for name, value in weights.items():
            with (folder / name).open('wb') as stream:
                np.save(stream, value, allow_pickle=False)
        if not (folder / 'decoder.embed_positions.weight').is_file():
            raise RuntimeError('缺少本地位置权重')

        print('GPU disk initialization without copy workers', flush=True)
        disk = opt.TorchDisk(str(root / 'offload'), cuda_id=device_id, num_copy_threads=0)
        model = None
        try:
            env = opt.ExecutionEnv(gpu=gpu, cpu=cpu, disk=disk,
                                   mixed=opt.TorchMixedDevice([gpu, cpu, disk]))
            print('GPU model initialization', flush=True)
            model = ObservedOptLM(config, env, str(root), policy)
            homes = [t for holder in model.weight_home for t in holder.val]
            cpu_weights = [t for t in homes if t.device is cpu]
            gpu_weights = [t for t in homes if t.device is gpu]
            if not cpu_weights or not gpu_weights or len(cpu_weights) + len(gpu_weights) != len(homes):
                raise RuntimeError('权重分层放置未生效')
            if not all(t.data.is_pinned() for t in cpu_weights):
                raise RuntimeError('CPU 权重未使用固定内存')
            if model.act_home is not cpu:
                raise RuntimeError('激活卸载未生效')
            print('GPU model ready', len(cpu_weights), len(gpu_weights), flush=True)

            for prompt, steps in prompts:
                model.observed_ids = {}
                model.observed_kv = {}
                model.observed_checks = []
                model.observed_offloads = 0
                print('GPU generate start', prompt.shape, steps, flush=True)
                result = model.generate(prompt, max_new_tokens=steps, do_sample=False)
                model.sync()
                print('GPU generate complete', steps, flush=True)
                if result.shape != (BATCH, prompt.shape[1] + steps):
                    raise RuntimeError('生成长度错误')
                if not np.array_equal(result[:, :prompt.shape[1]], prompt):
                    raise RuntimeError('输入前缀被修改')
                if len(model.observed_ids) != steps * policy.num_gpu_batches:
                    raise RuntimeError('生成步数不完整')
                if model.observed_offloads == 0:
                    raise RuntimeError('未观察到实际激活卸载')
                if len(model.observed_kv) != LAYERS * policy.num_gpu_batches:
                    raise RuntimeError('缺少分层 KV 缓存')
                if any(len(history) != steps for history in model.observed_kv.values()):
                    raise RuntimeError('KV 更新步数不完整')
                if not torch.stack(model.observed_checks).all().item():
                    raise RuntimeError('KV 缓存内容不一致或非有限')
                for buffers in (model.cache_home, model.cache_read_buf, model.cache_write_buf):
                    if any(holder.val is not None for row in buffers for holder in row):
                        raise RuntimeError('生成后 KV 缓存未释放')
                if any(holder.val is not None for holder in model.weight_read_buf):
                    raise RuntimeError('权重读取缓冲未清空')
                columns = [torch.cat([model.observed_ids[i, k] for k in range(policy.num_gpu_batches)], dim=0)
                           for i in range(steps)]
                generated = torch.cat(columns, dim=1)
                if not np.array_equal(generated.cpu().numpy(), result[:, prompt.shape[1]:]):
                    raise RuntimeError('GPU 输出与上游批量生成结果不一致')
                outputs.append(generated)
                model.observed_kv.clear()
                model.observed_checks.clear()
                model.observed_ids.clear()
            output = torch.cat(outputs, dim=1).to(torch.float64)
            if not output.is_cuda or not torch.isfinite(output).all().item():
                raise RuntimeError('无效 GPU 输出')
            return output
        finally:
            print('GPU cleanup start', flush=True)
            try:
                torch.cuda.synchronize()
            finally:
                del model
                disk.close_copy_threads()
            print('GPU cleanup complete', flush=True)


def check(seeds=(17, 2026)):
    for seed in seeds:
        expected = reference(seed)
        actual = candidate(seed)
        if expected.device.type != 'cpu' or not actual.is_cuda:
            raise RuntimeError('测试设备错误')
        if expected.shape != actual.shape or expected.numel() > 4194304:
            raise RuntimeError('输出尺寸错误')
        if expected.dtype != torch.float64 or actual.dtype != torch.float64:
            raise RuntimeError('检查精度错误')
        if not torch.isfinite(expected).all().item() or not torch.isfinite(actual).all().item():
            raise FloatingPointError('输出非有限')
        torch.testing.assert_close(actual.cpu(), expected, rtol=0.001, atol=0.0001)
