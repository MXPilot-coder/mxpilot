import sys
import importlib.util
import io
from pathlib import Path
import numpy as np
import torch

F = 8
R = 16
C = 8
A = 16
T = 39
HOP = 4
TARGET = 24
OVERLAP = 9
STRIDE = TARGET + OVERLAP
L = TARGET + 2 * OVERLAP
B = (T * HOP - OVERLAP + STRIDE - 1) // STRIDE
RATE = 16000


def _inputs(seed):
    rng = np.random.default_rng(int(seed) % (2**64))
    def rand(shape, scale, center=0.):
        return (center + rng.uniform(-scale, scale, shape)).astype(np.float32)
    mel = rand((T, F), .42, .5)
    mel[1:] = .7 * mel[1:] + .3 * mel[:-1]
    w = {}
    def linear(name, n, m):
        w[name + '.weight'] = rand((n, m), .23)
        w[name + '.bias'] = rand((n,), .1)
    def bn(name):
        for k, s, c in [('weight', .15, 1.), ('bias', .08, 0.),
                        ('running_mean', .1, 0.), ('running_var', .2, 1.)]:
            w[name + '.' + k] = rand((C,), s, c)
    p = 'upsample.resnet.'
    w[p + 'conv_in.weight'] = rand((C, F, 3), .18)
    bn(p + 'batch_norm')
    for j in (1, 2):
        q = p + 'layers.0.'
        w[q + 'conv' + str(j) + '.weight'] = rand((C, C, 1), .24)
        bn(q + 'batch_norm' + str(j))
    w[p + 'conv_out.weight'] = rand((A, C, 1), .25)
    w[p + 'conv_out.bias'] = rand((A,), .1)
    linear('I', R, F + A // 4 + 1)
    for j, n in [(1, R), (2, R + A // 4)]:
        q = 'rnn' + str(j) + '.'
        for side, size in [('ih', n), ('hh', R)]:
            w[q + 'weight_' + side + '_l0'] = rand((3 * R, size), .2)
            w[q + 'bias_' + side + '_l0'] = rand((3 * R,), .09)
    linear('fc1', R, R + A // 4)
    linear('fc2', R, R + A // 4)
    linear('fc3', 30, R)
    w['fc3.bias'][10:20] = rand((10,), .36)
    w['fc3.bias'][20:] = rand((10,), .25, -1.45)
    draws = []
    for i in range(L):
        draws.append(rng.uniform(1e-5, 1. - 1e-5, (1, B, 10)).astype(np.float32))
        draws.append(rng.uniform(1e-5, 1. - 1e-5, (1, B)).astype(np.float32))
    return mel, w, draws


def _reference_features(mel, w):
    p = 'upsample.resnet.'
    padded = np.pad(mel, ((1, 1), (0, 0)))
    def norm(x, name):
        return ((x - w[name + '.running_mean']) /
                np.sqrt(w[name + '.running_var'] + 1e-5) *
                w[name + '.weight'] + w[name + '.bias'])
    kernel = w[p + 'conv_in.weight']
    x = sum(padded[k:k + T] @ kernel[:, :, k].T for k in range(3))
    x = np.maximum(0., norm(x, p + 'batch_norm'))
    residual = x.copy()
    for j in (1, 2):
        q = p + 'layers.0.'
        x = x @ w[q + 'conv' + str(j) + '.weight'][:, :, 0].T
        x = norm(x, q + 'batch_norm' + str(j))
        if j == 1:
            x = np.maximum(x, 0.)
    x += residual
    aux = x @ w[p + 'conv_out.weight'][:, :, 0].T + w[p + 'conv_out.bias']
    aux = np.repeat(aux, HOP, axis=0)
    m = padded
    for _ in range(2):
        m = np.repeat(m, 2, axis=0)
        z = np.pad(m, ((2, 2), (0, 0)))
        m = sum(z[k:k + len(m)] for k in range(5)) * float(np.float32(.2))
        m = m.astype(np.float32).astype(np.float64)
    return m[HOP:-HOP], aux


def _fold(x):
    indices = np.arange(B)[:, None] * STRIDE + np.arange(L)[None, :]
    padded = np.pad(x, ((0, B * STRIDE + OVERLAP - len(x)), (0, 0)))
    return padded[indices]


def _mix(samples):
    n = B * STRIDE + OVERLAP
    out = np.zeros(n, dtype=np.float64)
    warm = OVERLAP // 2
    fade = OVERLAP - warm
    for b in range(B):
        for j in range(L):
            gain = 1.
            if j < OVERLAP:
                gain = 0. if j < warm else np.sqrt((j - warm) / (fade - 1))
            elif j >= L - OVERLAP:
                k = j - (L - OVERLAP)
                if k >= warm:
                    gain = np.sqrt((OVERLAP - 1 - k) / (fade - 1))
            out[b * STRIDE + j] += samples[b, j] * gain
    return out


def reference(seed):
    mel, raw, draws = _inputs(seed)
    w = {k: v.astype(np.float64) for k, v in raw.items()}
    m, a = _reference_features(mel.astype(np.float64), w)
    fm, fa = _fold(m), _fold(a)
    def linear(x, name):
        return x @ w[name + '.weight'].T + w[name + '.bias']
    def gru(x, h, j):
        q = 'rnn' + str(j) + '.'
        gi = x @ w[q + 'weight_ih_l0'].T + w[q + 'bias_ih_l0']
        gh = h @ w[q + 'weight_hh_l0'].T + w[q + 'bias_hh_l0']
        ir, iz, inn = np.split(gi, 3, axis=1)
        hr, hz, hn = np.split(gh, 3, axis=1)
        reset = 1. / (1. + np.exp(-ir - hr))
        update = 1. / (1. + np.exp(-iz - hz))
        new = np.tanh(inn + reset * hn)
        return new + update * (h - new)
    h1 = np.zeros((B, R), dtype=np.float64)
    h2 = np.zeros_like(h1)
    x = np.zeros((B, 1), dtype=np.float64)
    logits, states1, states2, samples = [], [], [], []
    for i in range(L):
        a1, a2, a3, a4 = np.split(fa[:, i], 4, axis=1)
        z = linear(np.concatenate((x, fm[:, i], a1), axis=1), 'I')
        h1 = gru(z, h1, 1)
        z = z + h1
        h2 = gru(np.concatenate((z, a2), axis=1), h2, 2)
        z = z + h2
        z = np.maximum(0., linear(np.concatenate((z, a3), axis=1), 'fc1'))
        z = np.maximum(0., linear(np.concatenate((z, a4), axis=1), 'fc2'))
        y = linear(z, 'fc3')
        logits.append(y)
        states1.append(h1)
        states2.append(h2)
        u = draws[2 * i][0].astype(np.float64)
        comp = np.argmax(y[:, :10] - np.log(-np.log(u)), axis=1)
        row = np.arange(B)
        location = y[row, 10 + comp]
        scale = np.exp(np.maximum(y[row, 20 + comp], np.log(1e-14)))
        v = draws[2 * i + 1][0].astype(np.float64)
        sample = np.clip(location + scale * (np.log(v) - np.log1p(-v)), -1., 1.)
        samples.append(sample)
        x = sample[:, None]
    samples = np.stack(samples, axis=1)
    mixed = _mix(samples)
    wave = mixed[:(T - 1) * HOP].copy()
    count = 20 * HOP
    wave[-count:] *= (count - 1 - np.arange(count)) / (count - 1)
    stored = wave.astype(np.float32).astype(np.float64)
    pcm = np.trunc(np.clip(stored * 32768., -32768., 32767.)) / 32768.
    parts = [m, a, fm, fa, np.stack(logits), np.stack(states1),
             np.stack(states2), samples, mixed, wave, pcm]
    result = np.concatenate([v.reshape(-1) for v in parts])
    if not np.isfinite(result).all():
        raise ArithmeticError('Non-finite reference waveform')
    return torch.from_numpy(result)


def _load_upstream():
    root = Path('src').resolve()
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
    name = '_mxpilot_fatchord_original'
    spec = importlib.util.spec_from_file_location(name, root / 'models' / 'fatchord_version.py')
    if spec is None or spec.loader is None:
        raise ImportError('WaveRNN source unavailable')
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    try:
        spec.loader.exec_module(mod)
    except BaseException:
        sys.modules.pop(name, None)
        raise
    from utils import dsp, distribution
    for module, filename in [(dsp, 'dsp.py'), (distribution, 'distribution.py')]:
        if Path(module.__file__).resolve() != root / 'utils' / filename:
            raise ImportError('Unexpected upstream module location')
    if mod.sample_from_discretized_mix_logistic is not distribution.sample_from_discretized_mix_logistic:
        raise RuntimeError('Unexpected sampler')
    return mod, dsp


class _FixedUniforms(torch.overrides.TorchFunctionMode):
    def __init__(self, draws):
        super().__init__()
        self.draws = draws
        self.pos = 0

    def __torch_function__(self, func, types, args=(), kwargs=None):
        if kwargs is None:
            kwargs = {}
        if func is torch.Tensor.uniform_ and args[0].is_cuda:
            if len(args) != 3 or args[1] != 1e-5 or args[2] != 1. - 1e-5:
                raise RuntimeError('Unexpected GPU random operation')
            if self.pos >= len(self.draws):
                raise RuntimeError('Excess sampler draws')
            dst = args[0]
            src = self.draws[self.pos]
            if dst.shape != src.shape or dst.dtype != src.dtype or dst.device != src.device:
                raise RuntimeError('Sampler allocation mismatch')
            self.pos += 1
            return dst.copy_(src)
        return func(*args, **kwargs)


def candidate(seed):
    from scipy.io import wavfile
    if not torch.cuda.is_available():
        raise RuntimeError('C550 GPU required')
    mod, dsp = _load_upstream()
    dev = torch.device('cuda', torch.cuda.current_device())
    mel, weights, draws = _inputs(seed)
    fixed = _FixedUniforms([torch.from_numpy(v).to(dev) for v in draws])
    seen = {'states': [[], []], 'logits': [], 'folds': []}
    def check_device(x):
        if x.device != dev or x.dtype != torch.float32:
            raise RuntimeError('Unexpected tensor device or dtype')
    class ObservedWaveRNN(mod.WaveRNN):
        def get_gru_cell(self, gru):
            cell = super().get_gru_cell(gru)
            j = 0 if gru is self.rnn1 else 1
            for param in cell.parameters():
                check_device(param)
            def record(cell, args, out):
                check_device(args[0])
                check_device(args[1])
                check_device(out)
                if not seen['states'][j]:
                    if torch.count_nonzero(args[1]).item() != 0:
                        raise RuntimeError('Nonzero initial recurrent state')
                seen['states'][j].append(out.detach())
            cell.register_forward_hook(record)
            return cell

        def fold_with_overlap(self, x, target, overlap):
            result = super().fold_with_overlap(x, target, overlap)
            check_device(result)
            if result.shape[:2] != (B, L):
                raise RuntimeError('Incorrect fold layout')
            seen['folds'].append(result.detach())
            return result

        def xfade_and_unfold(self, y, target, overlap):
            if y.shape != (B, L) or y.dtype != np.float64:
                raise RuntimeError('Unexpected generated sample layout')
            seen['samples'] = y.copy()
            result = super().xfade_and_unfold(y, target, overlap)
            seen['mixed'] = result.copy()
            return result

    old_alias = 'cumproduct' in vars(np)
    if not old_alias:
        np.cumproduct = np.cumprod
    try:
        with torch.random.fork_rng(devices=[]):
            torch.random.default_generator.manual_seed(int(seed) % (2**63))
            model = ObservedWaveRNN(R, R, 8, 1, [2, 2], F, C, A, 1, HOP, RATE, mode='MOL')
    finally:
        if not old_alias:
            del np.cumproduct
    state = model.state_dict()
    expected = {k for k in state if k != 'step' and not k.endswith('num_batches_tracked')
                and not k.startswith('upsample.up_layers.')}
    if expected != set(weights):
        raise RuntimeError('Unexpected model state')
    with torch.no_grad():
        for k, v in weights.items():
            state[k].copy_(torch.from_numpy(v))
    model.load_state_dict(state, strict=True)
    model = model.to(dev)
    def up_hook(module, args, out):
        for v in out:
            check_device(v)
        seen['up'] = tuple(v.detach() for v in out)
    def logit_hook(module, args, out):
        check_device(out)
        seen['logits'].append(out.detach())
    model.upsample.register_forward_hook(up_hook)
    model.fc3.register_forward_hook(logit_hook)
    sink = io.BytesIO()
    def save_memory(x, path):
        if path is not sink or x.shape != ((T - 1) * HOP,):
            raise RuntimeError('Unexpected output waveform')
        pcm = dsp.encode_16bits(x.astype(np.float32))
        if pcm.dtype != np.int16:
            raise RuntimeError('Incorrect PCM storage')
        wavfile.write(path, RATE, pcm)
    original_save = mod.save_wav
    mod.save_wav = save_memory
    try:
        condition = torch.from_numpy(mel.T.copy()).unsqueeze(0).to(dev)
        with torch.no_grad(), fixed:
            wave = model.generate(condition, sink, True, TARGET, OVERLAP, False)
    finally:
        mod.save_wav = original_save
    if fixed.pos != 2 * L or len(seen['folds']) != 2:
        raise RuntimeError('Incomplete batched sampling')
    if any(len(v) != L for v in [seen['logits']] + seen['states']):
        raise RuntimeError('Incomplete recurrent trace')
    if not model.training or wave[-1] != 0.:
        raise RuntimeError('Generation finalization failed')
    sink.seek(0)
    sr, pcm = wavfile.read(sink)
    if sr != RATE or pcm.shape != wave.shape or pcm.dtype != np.int16:
        raise RuntimeError('WAV round trip failed')
    def gpu_array(v):
        return torch.from_numpy(np.array(v, dtype=np.float64, copy=True)).to(dev)
    parts = [seen['up'][0][0], seen['up'][1][0], *seen['folds'],
             torch.stack(seen['logits']), torch.stack(seen['states'][0]),
             torch.stack(seen['states'][1]), gpu_array(seen['samples']),
             gpu_array(seen['mixed']), gpu_array(wave), gpu_array(pcm) / 32768.]
    result = torch.cat([v.reshape(-1).double() for v in parts])
    if result.device != dev or not torch.isfinite(result).all().item():
        raise ArithmeticError('Invalid GPU result')
    print(flush=True)
    return result
