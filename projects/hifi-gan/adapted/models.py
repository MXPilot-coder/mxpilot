import torch
import torch.nn.functional as F
import torch.nn as nn
from torch.nn import Conv1d, ConvTranspose1d, AvgPool1d, Conv2d
from torch.nn.utils import weight_norm, remove_weight_norm, spectral_norm
from utils import init_weights, get_padding

LRELU_SLOPE = 0.1


def _c550_double(x):
    return (x.dtype == torch.float64 and x.is_cuda and
            torch.cuda.get_device_name(x.device).upper().split()[:2] == ['METAX', 'C550'])


@torch.no_grad()
def _remove_vocoder_weight_norm(layer):
    v = layer.weight_v
    if not _c550_double(v):
        remove_weight_norm(layer)
        return

    # All generator layers use weight_norm with dim=0, including the
    # transposed convolutions whose first dimension is the input channel.
    g = layer.weight_g
    squared_norm = v.flatten(1).square().sum(1, dtype=torch.float64)
    scale = g / squared_norm.sqrt().reshape_as(g)
    weight = v * scale
    # Keep PyTorch's parameter registration and hook removal semantics.
    remove_weight_norm(layer)
    layer.weight.copy_(weight)


def _double_filter(x, weight, padding, dilation):
    # Contract channels and taps together using explicit FP64 products.
    # Keep batch and time vectorized, bounding the temporary product size.
    outputs, channels, taps = weight.shape
    width = 1 + (taps - 1) * dilation
    padded = F.pad(x, (padding, padding))
    frames = padded.unfold(-1, width, 1)[..., ::dilation].transpose(1, 2)
    capacity = max(1, (1 << 22) // (max(1, x.size(0)) * channels * taps))
    output_tile = min(outputs, capacity)
    time_tile = max(1, capacity // output_tile)
    filters = weight.split(output_tile, dim=0)
    parts = []
    for segment in frames.split(time_tile, dim=1):
        bands = []
        for bank in filters:
            products = segment[:, None] * bank[:, None]
            bands.append(products.sum(dim=(-2, -1), dtype=torch.float64))
            del products
        parts.append(torch.cat(bands, dim=1))
    return torch.cat(parts, dim=2)


def _vocoder_conv(layer, x):
    if (layer.training or x.ndim != 3 or not _c550_double(x) or
            hasattr(layer, 'weight_g') or layer.weight.dtype != x.dtype or
            layer.groups != 1 or layer.padding_mode != 'zeros'):
        return layer(x)

    padding = layer.padding[0]
    stride = layer.stride[0]
    dilation = layer.dilation[0]
    weight = layer.weight
    if isinstance(layer, ConvTranspose1d):
        if dilation != 1 or layer.output_padding[0] != 0:
            return layer(x)
        # Phase r uses taps r, r + stride, ... in reverse correlation
        # order. Filtering all phases together avoids zero insertion.
        kernel = weight.size(-1)
        taps = (kernel + stride - 1) // stride
        phases = F.pad(weight, (0, taps * stride - kernel))
        phases = phases.unflatten(-1, (taps, stride))
        phases = phases.permute(1, 3, 0, 2).flip(-1).flatten(0, 1)
        y = _double_filter(x, phases, taps - 1, 1)
        y = y.unflatten(1, (layer.out_channels, stride))
        y = y.transpose(2, 3).flatten(2)
        length = (x.size(-1) - 1) * stride + kernel - 2 * padding
        y = y[..., padding:padding + length]
    else:
        if stride != 1:
            return layer(x)
        y = _double_filter(x, weight, padding, dilation)
    if layer.bias is not None:
        y = y + layer.bias[None, :, None]
    return y


def _padding_mask(x, lengths):
    positions = torch.arange(x.size(-1), device=x.device)
    return positions >= lengths[:, None, None]


def _mask_padding(x, padding_mask):
    if padding_mask is None:
        return x
    return x.masked_fill(padding_mask, 0.0)


class ResBlock1(torch.nn.Module):
    def __init__(self, h, channels, kernel_size=3, dilation=(1, 3, 5)):
        super(ResBlock1, self).__init__()
        self.h = h
        self.convs1 = nn.ModuleList([
            weight_norm(Conv1d(channels, channels, kernel_size, 1, dilation=dilation[0],
                               padding=get_padding(kernel_size, dilation[0]))),
            weight_norm(Conv1d(channels, channels, kernel_size, 1, dilation=dilation[1],
                               padding=get_padding(kernel_size, dilation[1]))),
            weight_norm(Conv1d(channels, channels, kernel_size, 1, dilation=dilation[2],
                               padding=get_padding(kernel_size, dilation[2])))
        ])
        self.convs1.apply(init_weights)

        self.convs2 = nn.ModuleList([
            weight_norm(Conv1d(channels, channels, kernel_size, 1, dilation=1,
                               padding=get_padding(kernel_size, 1))),
            weight_norm(Conv1d(channels, channels, kernel_size, 1, dilation=1,
                               padding=get_padding(kernel_size, 1))),
            weight_norm(Conv1d(channels, channels, kernel_size, 1, dilation=1,
                               padding=get_padding(kernel_size, 1)))
        ])
        self.convs2.apply(init_weights)

    def forward(self, x, padding_mask=None):
        for c1, c2 in zip(self.convs1, self.convs2):
            xt = F.leaky_relu(x, LRELU_SLOPE)
            xt = _mask_padding(_vocoder_conv(c1, xt), padding_mask)
            xt = F.leaky_relu(xt, LRELU_SLOPE)
            xt = _vocoder_conv(c2, xt)
            x = _mask_padding(xt + x, padding_mask)
        return x

    def remove_weight_norm(self):
        for l in self.convs1:
            _remove_vocoder_weight_norm(l)
        for l in self.convs2:
            _remove_vocoder_weight_norm(l)


class ResBlock2(torch.nn.Module):
    def __init__(self, h, channels, kernel_size=3, dilation=(1, 3)):
        super(ResBlock2, self).__init__()
        self.h = h
        self.convs = nn.ModuleList([
            weight_norm(Conv1d(channels, channels, kernel_size, 1, dilation=dilation[0],
                               padding=get_padding(kernel_size, dilation[0]))),
            weight_norm(Conv1d(channels, channels, kernel_size, 1, dilation=dilation[1],
                               padding=get_padding(kernel_size, dilation[1])))
        ])
        self.convs.apply(init_weights)

    def forward(self, x, padding_mask=None):
        for c in self.convs:
            xt = F.leaky_relu(x, LRELU_SLOPE)
            xt = _vocoder_conv(c, xt)
            x = _mask_padding(xt + x, padding_mask)
        return x

    def remove_weight_norm(self):
        for l in self.convs:
            _remove_vocoder_weight_norm(l)


class Generator(torch.nn.Module):
    def __init__(self, h):
        super(Generator, self).__init__()
        self.h = h
        self.num_kernels = len(h.resblock_kernel_sizes)
        self.num_upsamples = len(h.upsample_rates)
        self.conv_pre = weight_norm(Conv1d(80, h.upsample_initial_channel, 7, 1, padding=3))
        resblock = ResBlock1 if h.resblock == '1' else ResBlock2

        self.ups = nn.ModuleList()
        for i, (u, k) in enumerate(zip(h.upsample_rates, h.upsample_kernel_sizes)):
            self.ups.append(weight_norm(
                ConvTranspose1d(h.upsample_initial_channel//(2**i), h.upsample_initial_channel//(2**(i+1)),
                                k, u, padding=(k-u)//2)))

        self.resblocks = nn.ModuleList()
        for i in range(len(self.ups)):
            ch = h.upsample_initial_channel//(2**(i+1))
            for j, (k, d) in enumerate(zip(h.resblock_kernel_sizes, h.resblock_dilation_sizes)):
                self.resblocks.append(resblock(h, ch, k, d))

        self.conv_post = weight_norm(Conv1d(ch, 1, 7, 1, padding=3))
        self.ups.apply(init_weights)
        self.conv_post.apply(init_weights)

    def forward(self, x, lengths=None):
        """Generate waveforms from optionally right-padded mel batches.

        lengths is a device-local integer tensor of shape (batch,) giving
        valid mel frame counts in [1, x.size(-1)]. Output samples beyond
        each independently upsampled length are zero.
        """
        padding_mask = None
        if lengths is not None:
            if x.ndim != 3 or lengths.ndim != 1 or lengths.size(0) != x.size(0):
                raise ValueError('Expected batched mels and one length per sample')
            if lengths.device != x.device:
                raise ValueError('lengths and mels must be on the same device')
            if lengths.dtype not in (torch.int32, torch.int64):
                raise TypeError('lengths must contain integer frame counts')
            lengths = lengths.to(dtype=torch.long)
            padding_mask = _padding_mask(x, lengths)
            x = _mask_padding(x, padding_mask)

        x = _mask_padding(_vocoder_conv(self.conv_pre, x), padding_mask)
        for i in range(self.num_upsamples):
            x = F.leaky_relu(x, LRELU_SLOPE)
            up = self.ups[i]
            input_size = x.size(-1)
            x = _vocoder_conv(up, x)
            if lengths is not None:
                # Each omitted input frame removes exactly one output stride.
                lengths = x.size(-1) - (input_size - lengths) * up.stride[0]
                padding_mask = _padding_mask(x, lengths)
                x = _mask_padding(x, padding_mask)
            xs = None
            for j in range(self.num_kernels):
                block = self.resblocks[i*self.num_kernels+j]
                branch = block(x) if padding_mask is None else block(x, padding_mask)
                if xs is None:
                    xs = branch
                else:
                    xs += branch
            x = xs / self.num_kernels
        x = F.leaky_relu(x)
        x = _vocoder_conv(self.conv_post, x)
        x = torch.tanh(x)

        return _mask_padding(x, padding_mask)

    def remove_weight_norm(self):
        print('Removing weight norm...')
        for l in self.ups:
            _remove_vocoder_weight_norm(l)
        for l in self.resblocks:
            l.remove_weight_norm()
        _remove_vocoder_weight_norm(self.conv_pre)
        _remove_vocoder_weight_norm(self.conv_post)


class DiscriminatorP(torch.nn.Module):
    def __init__(self, period, kernel_size=5, stride=3, use_spectral_norm=False):
        super(DiscriminatorP, self).__init__()
        self.period = period
        norm_f = weight_norm if use_spectral_norm == False else spectral_norm
        self.convs = nn.ModuleList([
            norm_f(Conv2d(1, 32, (kernel_size, 1), (stride, 1), padding=(get_padding(5, 1), 0))),
            norm_f(Conv2d(32, 128, (kernel_size, 1), (stride, 1), padding=(get_padding(5, 1), 0))),
            norm_f(Conv2d(128, 512, (kernel_size, 1), (stride, 1), padding=(get_padding(5, 1), 0))),
            norm_f(Conv2d(512, 1024, (kernel_size, 1), (stride, 1), padding=(get_padding(5, 1), 0))),
            norm_f(Conv2d(1024, 1024, (kernel_size, 1), 1, padding=(2, 0))),
        ])
        self.conv_post = norm_f(Conv2d(1024, 1, (3, 1), 1, padding=(1, 0)))

    def forward(self, x):
        fmap = []

        # 1d to 2d
        b, c, t = x.shape
        if t % self.period != 0: # pad first
            n_pad = self.period - (t % self.period)
            x = F.pad(x, (0, n_pad), "reflect")
            t = t + n_pad
        x = x.view(b, c, t // self.period, self.period)

        for l in self.convs:
            x = l(x)
            x = F.leaky_relu(x, LRELU_SLOPE)
            fmap.append(x)
        x = self.conv_post(x)
        fmap.append(x)
        x = torch.flatten(x, 1, -1)

        return x, fmap


class MultiPeriodDiscriminator(torch.nn.Module):
    def __init__(self):
        super(MultiPeriodDiscriminator, self).__init__()
        self.discriminators = nn.ModuleList([
            DiscriminatorP(2),
            DiscriminatorP(3),
            DiscriminatorP(5),
            DiscriminatorP(7),
            DiscriminatorP(11),
        ])

    def forward(self, y, y_hat):
        y_d_rs = []
        y_d_gs = []
        fmap_rs = []
        fmap_gs = []
        for i, d in enumerate(self.discriminators):
            y_d_r, fmap_r = d(y)
            y_d_g, fmap_g = d(y_hat)
            y_d_rs.append(y_d_r)
            fmap_rs.append(fmap_r)
            y_d_gs.append(y_d_g)
            fmap_gs.append(fmap_g)

        return y_d_rs, y_d_gs, fmap_rs, fmap_gs


class DiscriminatorS(torch.nn.Module):
    def __init__(self, use_spectral_norm=False):
        super(DiscriminatorS, self).__init__()
        norm_f = weight_norm if use_spectral_norm == False else spectral_norm
        self.convs = nn.ModuleList([
            norm_f(Conv1d(1, 128, 15, 1, padding=7)),
            norm_f(Conv1d(128, 128, 41, 2, groups=4, padding=20)),
            norm_f(Conv1d(128, 256, 41, 2, groups=16, padding=20)),
            norm_f(Conv1d(256, 512, 41, 4, groups=16, padding=20)),
            norm_f(Conv1d(512, 1024, 41, 4, groups=16, padding=20)),
            norm_f(Conv1d(1024, 1024, 41, 1, groups=16, padding=20)),
            norm_f(Conv1d(1024, 1024, 5, 1, padding=2)),
        ])
        self.conv_post = norm_f(Conv1d(1024, 1, 3, 1, padding=1))

    def forward(self, x):
        fmap = []
        for l in self.convs:
            x = l(x)
            x = F.leaky_relu(x, LRELU_SLOPE)
            fmap.append(x)
        x = self.conv_post(x)
        fmap.append(x)
        x = torch.flatten(x, 1, -1)

        return x, fmap


class MultiScaleDiscriminator(torch.nn.Module):
    def __init__(self):
        super(MultiScaleDiscriminator, self).__init__()
        self.discriminators = nn.ModuleList([
            DiscriminatorS(use_spectral_norm=True),
            DiscriminatorS(),
            DiscriminatorS(),
        ])
        self.meanpools = nn.ModuleList([
            AvgPool1d(4, 2, padding=2),
            AvgPool1d(4, 2, padding=2)
        ])

    def forward(self, y, y_hat):
        y_d_rs = []
        y_d_gs = []
        fmap_rs = []
        fmap_gs = []
        for i, d in enumerate(self.discriminators):
            if i != 0:
                y = self.meanpools[i-1](y)
                y_hat = self.meanpools[i-1](y_hat)
            y_d_r, fmap_r = d(y)
            y_d_g, fmap_g = d(y_hat)
            y_d_rs.append(y_d_r)
            fmap_rs.append(fmap_r)
            y_d_gs.append(y_d_g)
            fmap_gs.append(fmap_g)

        return y_d_rs, y_d_gs, fmap_rs, fmap_gs


def feature_loss(fmap_r, fmap_g):
    loss = 0
    for dr, dg in zip(fmap_r, fmap_g):
        for rl, gl in zip(dr, dg):
            loss += torch.mean(torch.abs(rl - gl))

    return loss*2


def discriminator_loss(disc_real_outputs, disc_generated_outputs):
    loss = 0
    r_losses = []
    g_losses = []
    for dr, dg in zip(disc_real_outputs, disc_generated_outputs):
        r_loss = torch.mean((1-dr)**2)
        g_loss = torch.mean(dg**2)
        loss += (r_loss + g_loss)
        r_losses.append(r_loss.item())
        g_losses.append(g_loss.item())

    return loss, r_losses, g_losses


def generator_loss(disc_outputs):
    loss = 0
    gen_losses = []
    for dg in disc_outputs:
        l = torch.mean((1-dg)**2)
        gen_losses.append(l)
        loss += l

    return loss, gen_losses

