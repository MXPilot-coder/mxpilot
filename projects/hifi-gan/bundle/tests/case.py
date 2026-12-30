import math
import inspect
import numpy as np
import torch


DTYPE = torch.float64
RATES = (8, 8, 2, 2)
UP_KERNELS = (16, 16, 4, 4)
KERNELS = (3, 7, 11)
DILATIONS = ((1, 3, 5), (1, 3, 5), (1, 3, 5))
INITIAL = 32
HOP = math.prod(RATES)


def _inputs(seed):
    rng = torch.Generator(device='cpu')
    rng.manual_seed(int(seed))

    def normal(*shape):
        return torch.randn(*shape, generator=rng, dtype=DTYPE, device='cpu')

    def uniform(*shape):
        return torch.rand(*shape, generator=rng, dtype=DTYPE, device='cpu')

    mels = []
    freq = torch.linspace(0.0, 1.0, 80, dtype=DTYPE, device='cpu')[:, None]
    for frames in (19, 8, 13):
        time = torch.linspace(0.0, 1.0, frames, dtype=DTYPE, device='cpu')[None, :]
        phase = uniform(1, 1) * (2.0 * math.pi)
        envelope = 0.35 + 0.65 * torch.sin(math.pi * time).square()
        center = 0.18 + 0.08 * torch.sin(2.0 * math.pi * time + phase)
        low = torch.exp(-((freq - center) / 0.10).square())
        high = torch.exp(-((freq - 0.57 - 0.04 * torch.cos(4.0 * math.pi * time + phase)) / 0.14).square())
        magnitude = (0.025 + 0.12 * uniform(80, frames) + 0.68 * low + 0.32 * high) * envelope
        mels.append(torch.log(magnitude.clamp_min(1e-5)).contiguous())

    state = {}

    def layer(name, shape, outputs, gain):
        state[name + '.weight_v'] = normal(*shape)
        state[name + '.weight_g'] = gain * (0.85 + 0.30 * uniform(shape[0], 1, 1))
        state[name + '.bias'] = 0.025 * normal(outputs)

    layer('conv_pre', (INITIAL, 80, 7), INITIAL, 0.55)
    channels = INITIAL
    for i, (stride, size) in enumerate(zip(RATES, UP_KERNELS)):
        out_channels = channels // 2
        layer(f'ups.{i}', (channels, out_channels, size), out_channels, 0.90 * math.sqrt(stride))
        for j, (kernel, dilations) in enumerate(zip(KERNELS, DILATIONS)):
            block = f'resblocks.{i * len(KERNELS) + j}'
            for q in range(len(dilations)):
                for group in ('convs1', 'convs2'):
                    layer(f'{block}.{group}.{q}', (out_channels, out_channels, kernel), out_channels, 0.70)
        channels = out_channels
    layer('conv_post', (1, channels, 7), 1, 0.48)
    return mels, state


def _cpu_parameters(state):
    params = {}
    for key, v in state.items():
        if key.endswith('.weight_v'):
            name = key[:-len('.weight_v')]
            g = state[name + '.weight_g']
            norm = torch.sqrt((v * v).sum(dim=(1, 2), keepdim=True))
            params[name] = (v * (g / norm), state[name + '.bias'])
    return params


def _cpu_conv(x, params, dilation=1):
    weight, bias = params
    channels, length = x.shape
    outputs, inputs, kernel = weight.shape
    assert inputs == channels
    span = (kernel - 1) * dilation + 1
    padding = (span - 1) // 2
    padded = x.new_zeros((channels, length + 2 * padding))
    padded[:, padding:padding + length] = x
    windows = padded.unfold(1, span, 1)[:, :, ::dilation]
    columns = windows.permute(0, 2, 1).reshape(channels * kernel, length)
    return weight.reshape(outputs, channels * kernel).matmul(columns) + bias[:, None]


def _cpu_transpose(x, params, stride):
    weight, bias = params
    inputs, outputs, kernel = weight.shape
    length = x.shape[1]
    assert inputs == x.shape[0]
    padding = (kernel - stride) // 2
    full_length = (length - 1) * stride + kernel
    contributions = x.transpose(0, 1).matmul(weight.reshape(inputs, outputs * kernel))
    contributions = contributions.reshape(length, outputs, kernel).permute(1, 0, 2)
    result = x.new_zeros((outputs, full_length))
    for tap in range(kernel):
        result[:, tap:tap + length * stride:stride].add_(contributions[:, :, tap])
    return result[:, padding:full_length - padding] + bias[:, None]


def _activate(x, slope=0.1):
    return torch.where(x >= 0.0, x, x * slope)


def _cpu_wave(mel, params):
    x = _cpu_conv(mel, params['conv_pre'])
    for i, stride in enumerate(RATES):
        x = _cpu_transpose(_activate(x), params[f'ups.{i}'], stride)
        branches = []
        for j, dilations in enumerate(DILATIONS):
            name = f'resblocks.{i * len(KERNELS) + j}'
            residual = x
            for q, dilation in enumerate(dilations):
                z = _cpu_conv(_activate(residual), params[f'{name}.convs1.{q}'], dilation)
                z = _cpu_conv(_activate(z), params[f'{name}.convs2.{q}'])
                residual = residual + z
            branches.append(residual)
        x = torch.stack(branches, dim=0).mean(dim=0)
    logits = _cpu_conv(_activate(x, 0.01), params['conv_post'])
    wave = torch.tanh(logits[0])
    assert wave.numel() == mel.shape[1] * HOP
    return wave


def _cpu_record(wave):
    codes = torch.trunc(wave * (1 << 15)).to(torch.int64)
    pcm = ((codes + 32768).remainder(65536) - 32768).to(DTYPE)
    stats = torch.stack((wave.new_tensor(wave.numel()), wave.new_tensor(pcm.numel()),
                         wave.abs().max(), torch.sqrt((wave * wave).mean()), wave.mean()))
    return torch.cat((stats, wave, pcm))


def _gpu_record(wave):
    assert wave.is_cuda and wave.dtype == DTYPE and wave.ndim == 1
    raw = (wave * 32768.0).detach().cpu().numpy().astype('<i2').tobytes()
    samples = np.frombuffer(raw, dtype='<i2').copy()
    pcm = torch.from_numpy(samples).to(device=wave.device, dtype=DTYPE)
    stats = torch.stack((wave.new_tensor(wave.shape[0]), wave.new_tensor(len(raw) // 2),
                         torch.amax(torch.abs(wave)), torch.linalg.vector_norm(wave) / math.sqrt(wave.numel()),
                         torch.mean(wave)))
    return torch.cat((stats, wave, pcm))


@torch.no_grad()
def reference(seed):
    mels, state = _inputs(seed)
    params = _cpu_parameters(state)
    waves = [_cpu_wave(mel, params) for mel in mels]
    records = [_cpu_record(waves[1])]
    records.extend(_cpu_record(wave) for wave in waves)
    result = torch.cat(records)
    assert result.device.type == 'cpu' and result.dtype == DTYPE
    assert result.numel() <= 4194304 and bool(torch.isfinite(result).all())
    return result


@torch.no_grad()
def candidate(seed):
    from env import AttrDict
    from models import Generator

    device = torch.device('cuda', torch.cuda.current_device())
    mels, state = _inputs(seed)
    config = AttrDict({
        'resblock': '1',
        'upsample_initial_channel': INITIAL,
        'upsample_rates': list(RATES),
        'upsample_kernel_sizes': list(UP_KERNELS),
        'resblock_kernel_sizes': list(KERNELS),
        'resblock_dilation_sizes': [list(d) for d in DILATIONS],
        'sampling_rate': 22050,
        'hop_size': HOP,
        'num_mels': 80
    })
    generator = Generator(config).to(device=device, dtype=DTYPE)
    generator.load_state_dict(state, strict=True)
    generator.train(False)
    generator.remove_weight_norm()
    if any(name.endswith(('.weight_g', '.weight_v')) for name, _ in generator.named_parameters()):
        raise RuntimeError('Weight normalization was not fully removed')

    short = mels[1].unsqueeze(0).to(device=device, dtype=DTYPE)
    single = generator(short)
    assert single.shape == (1, 1, short.shape[-1] * HOP)
    records = [_gpu_record(single[0, 0])]

    frames = [mel.shape[1] for mel in mels]
    padded = torch.nn.utils.rnn.pad_sequence([mel.transpose(0, 1) for mel in mels],
                                             batch_first=True, padding_value=0.0)
    batch = padded.transpose(1, 2).contiguous().to(device=device, dtype=DTYPE)
    if 'lengths' in inspect.signature(generator.forward).parameters:
        lengths = torch.tensor(frames, dtype=torch.long, device=device)
        generated = generator(batch, lengths=lengths)
    else:
        generated = generator(batch)
    assert generated.is_cuda and generated.dtype == DTYPE
    assert generated.shape == (len(mels), 1, max(frames) * HOP)
    for index, length in enumerate(frames):
        valid = generated[index, 0, :length * HOP].contiguous()
        records.append(_gpu_record(valid))
    result = torch.cat(records)
    assert result.is_cuda and result.dtype == DTYPE
    assert result.numel() <= 4194304 and bool(torch.isfinite(result).all())
    return result
