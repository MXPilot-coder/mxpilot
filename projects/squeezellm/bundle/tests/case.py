import numpy as np
import torch
import torch.nn as nn


_DIMS = (512, 1024, 512, 256)
_NAMES = ('fc1', 'fc2', 'fc3')
_BATCH = 16


def _data(seed):
    rng = np.random.default_rng(int(seed) & ((1 << 64) - 1))
    x = rng.standard_normal((_BATCH, _DIMS[0])).astype(np.float32)
    base = np.array([-25, -19, -15, -12, -9, -6, -4, -2, 1, 3, 5, 8, 11, 14, 18, 24], dtype=np.float64)
    layers = []
    for n, m in zip(_DIMS[:-1], _DIMS[1:]):
        scale = rng.uniform(0.85, 1.15, (m, 1)) / (10.0 * np.sqrt(n))
        centers = (base[None, :] * scale).astype(np.float32)
        order = rng.random((m, 16)).argsort(axis=1)
        lut = np.take_along_axis(centers, order, axis=1).copy()
        codes = rng.integers(0, 16, size=(m, n), dtype=np.int8)
        mask = rng.random((m, n)) < 0.012
        mask[::19, :] = False
        mask[1::23, :] |= rng.random(mask[1::23, :].shape) < 0.025
        rr, cc = np.nonzero(mask)
        zero_code = np.abs(lut).argmin(axis=1)
        codes[rr, cc] = zero_code[rr]
        signs = rng.choice([-1.0, 1.0], size=rr.size)
        values = (signs * rng.uniform(3.0, 5.0, rr.size) / np.sqrt(n)).astype(np.float32)
        bias = rng.normal(0.0, 0.035, m).astype(np.float32)
        digits = codes.reshape(m, n // 8, 8).astype(np.uint64)
        powers = np.array([16 ** k for k in range(8)], dtype=np.uint64)
        words = (digits @ powers).astype(np.uint32).T.copy().view(np.int32)
        layers.append((lut, codes, words, rr, cc, values, bias))
    return x, layers


def _results(single, batch, dense):
    sparse = torch.cat((single.reshape(1, -1), batch), dim=0)
    control = torch.cat((dense[:1], dense), dim=0)
    labels = sparse.argmax(dim=-1, keepdim=True)
    return torch.cat((sparse.double(), control.double(), labels.double()), dim=1).contiguous()


@torch.no_grad()
def reference(seed):
    x, layers = _data(seed)
    sparse = torch.from_numpy(x).double()
    dense = sparse.clone()
    for index, (lut, _, words, rr, cc, values, bias) in enumerate(layers):
        m = lut.shape[0]
        unsigned = words.T.copy().view(np.uint32).astype(np.uint64)
        decoded = np.empty((m, unsigned.shape[1] * 8), dtype=np.int64)
        for k in range(8):
            decoded[:, k::8] = (unsigned // (16 ** k)) % 16
        weight = torch.from_numpy(lut[np.arange(m)[:, None], decoded]).double()
        b = torch.from_numpy(bias).double()
        dense = dense @ weight.T + b
        weight[torch.from_numpy(rr), torch.from_numpy(cc)] = torch.from_numpy(values).double()
        sparse = sparse @ weight.T + b
        if index + 1 < len(layers):
            dense = torch.relu(dense)
            sparse = torch.relu(sparse)
    if torch.equal(sparse, dense):
        raise RuntimeError('Sparse outliers made no contribution')
    return _results(sparse[0], sparse, dense)


class _Classifier(nn.Module):
    def __init__(self):
        super().__init__()
        for name, n, m in zip(_NAMES, _DIMS[:-1], _DIMS[1:]):
            setattr(self, name, nn.Linear(n, m, bias=True, device='cpu', dtype=torch.float32))

    def forward(self, x):
        x = torch.relu(self.fc1(x))
        x = torch.relu(self.fc2(x))
        return self.fc3(x)


@torch.no_grad()
def candidate(seed):
    from squeezellm.quant import QuantLinearLUT, make_quant_lut

    x, layers = _data(seed)
    model = _Classifier().eval()
    original = {name: getattr(model, name) for name in _NAMES}
    make_quant_lut(model, set(_NAMES), 4, include_sparse=True, topX=0, balanced=False)
    for name, data in zip(_NAMES, layers):
        lut, codes, words, rr, cc, values, bias = data
        linear = original.pop(name)
        linear.bias.copy_(torch.from_numpy(bias))
        quant = getattr(model, name)
        if not isinstance(quant, QuantLinearLUT):
            raise RuntimeError('Upstream layer replacement failed')
        table = [[(lut[i].copy(), codes[i].copy())] for i in range(lut.shape[0])]
        coords = torch.from_numpy(np.stack((rr, cc))).long()
        outliers = torch.sparse_coo_tensor(coords, torch.from_numpy(values), size=codes.shape, device='cpu').coalesce()
        quant.pack2(linear, (table, outliers), include_sparse=True)
        if not torch.equal(quant.qweight, torch.from_numpy(words)):
            raise RuntimeError('Unexpected upstream 4-bit packing')
        if quant.vals.numel() != values.size or quant.rows[-1].item() != values.size:
            raise RuntimeError('Unexpected upstream CSR structure')
        del linear, table, coords, outliers
    del layers, data, lut, codes, words, rr, cc, values, bias
    model = model.to('cuda').eval()
    inputs = torch.from_numpy(x).to('cuda')
    single = model(inputs[0].contiguous())
    batch = model(inputs)
    for name in _NAMES:
        getattr(model, name).include_sparse = False
    dense = model(inputs)
    return _results(single, batch, dense)
