import torch
import torch.nn.functional as F
from mmagic.models.editors.basicvsr.basicvsr_net import BasicVSRNet


def _new_model(seed):
    with torch.random.fork_rng(devices=[]):
        torch.manual_seed(int(seed))
        model = BasicVSRNet(mid_channels=4, num_blocks=1,
                            spynet_pretrained=None)
    return model.eval()


def _frames(seed):
    generator = torch.Generator(device='cpu')
    generator.manual_seed(int(seed) + 104729)
    return torch.rand((1, 3, 3, 64, 65), generator=generator)


def _finite(tensor):
    if not torch.isfinite(tensor).all().item():
        raise RuntimeError('BasicVSR output contains non-finite values')
    return tensor


def _conv(conv, x):
    return F.conv2d(x, conv.weight, conv.bias, conv.stride,
                    conv.padding, conv.dilation, conv.groups)


def _warp_cpu(x, flow, padding_mode):
    n, _, h, w = x.shape
    ys = torch.arange(h, dtype=x.dtype, device=x.device)
    xs = torch.arange(w, dtype=x.dtype, device=x.device)
    yy, xx = torch.meshgrid(ys, xs, indexing='ij')
    base = torch.stack((xx, yy), dim=-1).unsqueeze(0)
    coords = base + flow.permute(0, 2, 3, 1)
    if w > 1:
        gx = 2.0 * coords[..., 0] / (w - 1) - 1.0
    else:
        gx = torch.zeros_like(coords[..., 0])
    if h > 1:
        gy = 2.0 * coords[..., 1] / (h - 1) - 1.0
    else:
        gy = torch.zeros_like(coords[..., 1])
    grid = torch.stack((gx, gy), dim=-1)
    return F.grid_sample(x, grid, mode='bilinear',
                         padding_mode=padding_mode, align_corners=True)


def _spynet_basic_cpu(module, x):
    layers = module.basic_module
    for index, layer in enumerate(layers):
        x = _conv(layer.conv, x)
        if index < 4:
            x = F.relu(x)
    return x


def _spynet_cpu(spynet, ref, supp):
    n, _, h, w = ref.shape
    h_up = h if h % 32 == 0 else 32 * (h // 32 + 1)
    w_up = w if w % 32 == 0 else 32 * (w // 32 + 1)
    ref = F.interpolate(ref, size=(h_up, w_up), mode='bilinear',
                         align_corners=False)
    supp = F.interpolate(supp, size=(h_up, w_up), mode='bilinear',
                         align_corners=False)
    mean = spynet.mean.to(dtype=ref.dtype, device=ref.device)
    std = spynet.std.to(dtype=ref.dtype, device=ref.device)
    ref_levels = [(ref - mean) / std]
    supp_levels = [(supp - mean) / std]
    for _ in range(5):
        ref_levels.append(F.avg_pool2d(ref_levels[-1], 2, 2,
                                       count_include_pad=False))
        supp_levels.append(F.avg_pool2d(supp_levels[-1], 2, 2,
                                        count_include_pad=False))
    ref_levels.reverse()
    supp_levels.reverse()
    flow = ref.new_zeros((n, 2, h_up // 32, w_up // 32))
    for level in range(len(ref_levels)):
        if level == 0:
            flow_up = flow
        else:
            flow_up = F.interpolate(flow, scale_factor=2, mode='bilinear',
                                    align_corners=True) * 2.0
        warped = _warp_cpu(supp_levels[level], flow_up, 'border')
        net_input = torch.cat((ref_levels[level], warped, flow_up), dim=1)
        flow = flow_up + _spynet_basic_cpu(spynet.basic_module[level],
                                          net_input)
    flow = F.interpolate(flow, size=(h, w), mode='bilinear',
                         align_corners=False)
    flow[:, 0] *= float(w) / float(w_up)
    flow[:, 1] *= float(h) / float(h_up)
    return flow


def _residual_input_cpu(block, feat):
    feat = _conv(block.main[0], feat)
    feat = F.leaky_relu(feat, negative_slope=0.1)
    for residual_block in block.main[2]:
        residual = _conv(residual_block.conv1, feat)
        residual = F.relu(residual)
        residual = _conv(residual_block.conv2, residual)
        feat = feat + residual * residual_block.res_scale
    return feat


def _pixel_shuffle_cpu(module, feat):
    feat = _conv(module.upsample_conv, feat)
    return F.pixel_shuffle(feat, module.scale_factor)


def _basicvsr_cpu(model, lrs):
    n, t, c, h, w = lrs.shape
    lrs_1 = lrs[:, :-1].reshape(-1, c, h, w)
    lrs_2 = lrs[:, 1:].reshape(-1, c, h, w)
    flows_backward = _spynet_cpu(model.spynet, lrs_1, lrs_2)
    flows_backward = flows_backward.view(n, t - 1, 2, h, w)
    flows_forward = _spynet_cpu(model.spynet, lrs_2, lrs_1)
    flows_forward = flows_forward.view(n, t - 1, 2, h, w)

    backward_outputs = []
    feat_prop = lrs.new_zeros((n, model.mid_channels, h, w))
    for i in range(t - 1, -1, -1):
        if i < t - 1:
            feat_prop = _warp_cpu(feat_prop, flows_backward[:, i], 'zeros')
        feat_prop = torch.cat((lrs[:, i], feat_prop), dim=1)
        feat_prop = _residual_input_cpu(model.backward_resblocks, feat_prop)
        backward_outputs.append(feat_prop)
    outputs = backward_outputs[::-1]

    feat_prop = torch.zeros_like(feat_prop)
    for i in range(t):
        lr_curr = lrs[:, i]
        if i > 0:
            feat_prop = _warp_cpu(feat_prop, flows_forward[:, i - 1], 'zeros')
        feat_prop = torch.cat((lr_curr, feat_prop), dim=1)
        feat_prop = _residual_input_cpu(model.forward_resblocks, feat_prop)
        out = torch.cat((outputs[i], feat_prop), dim=1)
        out = F.leaky_relu(_conv(model.fusion, out), negative_slope=0.1)
        out = F.leaky_relu(_pixel_shuffle_cpu(model.upsample1, out),
                           negative_slope=0.1)
        out = F.leaky_relu(_pixel_shuffle_cpu(model.upsample2, out),
                           negative_slope=0.1)
        out = F.leaky_relu(_conv(model.conv_hr, out), negative_slope=0.1)
        out = _conv(model.conv_last, out)
        base = F.interpolate(lr_curr, size=(h * 4, w * 4), mode='bilinear',
                             align_corners=False)
        outputs[i] = out + base
    return torch.stack(outputs, dim=1)


def reference(seed):
    model = _new_model(seed).to(device='cpu', dtype=torch.float64)
    frames = _frames(seed).to(dtype=torch.float64)
    with torch.no_grad():
        result = _basicvsr_cpu(model, frames)
    return _finite(result)


def candidate(seed):
    model = _new_model(seed).to('cuda')
    frames = _frames(seed).to('cuda')
    with torch.inference_mode():
        result = model(frames)
    return _finite(result)
