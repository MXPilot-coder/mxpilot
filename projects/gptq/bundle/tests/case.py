import io
from types import SimpleNamespace

import torch
import torch.nn.functional as F


D = 256
FF = 512
HEADS = 4
LAYERS = 2
VOCAB = 2048
SEQ = 64
BATCH = 16
STEPS = 12
DAMP = 0.1
PROJECTIONS = ('self_attn.q_proj', 'self_attn.k_proj', 'self_attn.v_proj', 'self_attn.out_proj', 'fc1', 'fc2')


def _prefix(i):
    return 'model.decoder.layers.%d.' % i


def _names():
    return [_prefix(i) + p for i in range(LAYERS) for p in PROJECTIONS]


def _embed(weights, ids):
    word = weights['model.decoder.embed_tokens.weight'][ids]
    pos = weights['model.decoder.embed_positions.weight'][2:2 + ids.shape[1]]
    return word + pos.unsqueeze(0)


def _norm(x, weights, name):
    return F.layer_norm(x, (D,), weights[name + '.weight'], weights[name + '.bias'], 1e-5)


def _cpu_block(x, weights, index):
    prefix = _prefix(index)
    captured = {}

    def linear(name, a):
        captured[name] = a
        key = prefix + name
        return a @ weights[key + '.weight'].t() + weights[key + '.bias']

    b, t, _ = x.shape
    head_dim = D // HEADS
    a = _norm(x, weights, prefix + 'self_attn_layer_norm')

    def split_heads(name):
        return linear('self_attn.' + name + '_proj', a).reshape(b, t, HEADS, head_dim).transpose(1, 2)

    q = split_heads('q')
    k = split_heads('k')
    v = split_heads('v')
    scores = (q @ k.transpose(-1, -2)) * (head_dim ** -0.5)
    future = torch.ones((t, t), dtype=torch.bool, device='cpu').triu(1)
    probability = scores.masked_fill(future, float('-inf')).softmax(dim=-1)
    context = (probability @ v).transpose(1, 2).contiguous().reshape(b, t, D)
    x = x + linear('self_attn.out_proj', context)
    a = _norm(x, weights, prefix + 'final_layer_norm')
    x = x + linear('fc2', torch.relu(linear('fc1', a)))
    return x, captured


def _cpu_feedback(activation):
    rows = activation.reshape(-1, activation.shape[-1]).double()
    gram = (rows.t() @ rows) * (2.0 / activation.shape[0])
    diagonal = gram.diagonal()
    dead = diagonal == 0
    diagonal[dead] = 1.0
    diagonal.add_(DAMP * diagonal.mean())
    reverse = torch.linalg.cholesky(gram.flip((0, 1))).flip((0, 1))
    identity = torch.eye(gram.shape[0], dtype=torch.float64, device='cpu')
    upper = torch.linalg.solve_triangular(reverse, identity, upper=True)
    return upper / upper.diagonal().unsqueeze(1), dead


def _draw_rows(generator, count, width, feedback):
    # Deterministic rejection sampling of Gaussian input rows. Decisions use
    # only distance to a rounding boundary, never a candidate result.
    ratios, dead = feedback
    selected = []
    provisional = []
    remaining = count
    for attempt in range(12):
        size = max(64, remaining * (4 if width == FF else 2))
        bank = torch.randn((size, width), generator=generator, dtype=torch.float32, device='cpu') * 0.02
        low = bank.amin(1).clamp_max(0)
        high = bank.amax(1).clamp_min(0)
        scale = (high - low) / 7.0
        zp = -low / scale
        zero = zp.round().double()
        distance = (zp - zp.round()).abs().double()
        normalized = bank.double() / scale.double().unsqueeze(1)
        normalized[:, dead] = 0
        provisional_bank = torch.empty_like(normalized)
        for j in range(width):
            u = normalized[:, j]
            nearest = u.round()
            distance = torch.maximum(distance, (u - nearest).abs())
            level = (nearest + zero).clamp(0, 7) - zero
            provisional_bank[:, j] = level
            if j + 1 < width:
                normalized[:, j + 1:].addr_(u - level, ratios[j, j + 1:], alpha=-1.0)
        keep = torch.nonzero(distance < 0.499, as_tuple=False).flatten()[:remaining]
        if keep.numel():
            selected.append(bank.index_select(0, keep))
            provisional.append(provisional_bank.index_select(0, keep) * scale.index_select(0, keep).double().unsqueeze(1))
            remaining -= keep.numel()
        if remaining == 0:
            return torch.cat(selected, dim=0), torch.cat(provisional, dim=0)
    raise RuntimeError('Could not generate numerically separated Gaussian inputs')


def _generate_inputs(seed):
    g = torch.Generator(device='cpu')
    g.manual_seed(int(seed))

    def normal(shape, std):
        return torch.randn(shape, generator=g, device='cpu', dtype=torch.float32) * std

    weights = {}
    root = 'model.decoder.'
    weights[root + 'embed_tokens.weight'] = normal((VOCAB, D), 0.02)
    weights[root + 'embed_tokens.weight'][1].zero_()
    weights[root + 'embed_positions.weight'] = normal((SEQ + 2, D), 0.008)
    weights['lm_head.weight'] = weights[root + 'embed_tokens.weight']

    def norm(name):
        weights[name + '.weight'] = 1.0 + normal((D,), 0.015)
        weights[name + '.bias'] = normal((D,), 0.003)

    norm(root + 'final_layer_norm')
    for i in range(LAYERS):
        prefix = _prefix(i)
        norm(prefix + 'self_attn_layer_norm')
        norm(prefix + 'final_layer_norm')
        for p in PROJECTIONS:
            n_out = FF if p == 'fc1' else D
            weights[prefix + p + '.bias'] = normal((n_out,), 0.004)
    calibration = torch.randint(3, VOCAB, (BATCH, SEQ), generator=g, device='cpu')
    tokens = torch.randint(3, VOCAB, (1, STEPS), generator=g, device='cpu')

    # Construct the dense input model in dependency order. The temporary
    # trajectory is discarded. Both tested algorithms start from raw weights.
    temporary = {k: v.double() for k, v in weights.items()}
    activation = _embed(temporary, calibration)
    for i in range(LAYERS):
        prefix = _prefix(i)
        pending = {}

        def draw(name, inputs, feedback=None):
            key = prefix + name
            n_out = FF if name == 'fc1' else D
            if feedback is None:
                feedback = _cpu_feedback(inputs)
            raw, provisional = _draw_rows(g, n_out, inputs.shape[-1], feedback)
            weights[key + '.weight'] = raw
            pending[key + '.weight'] = provisional
            return inputs @ raw.double().t() + temporary[key + '.bias']

        a = _norm(activation, temporary, prefix + 'self_attn_layer_norm')
        shared = _cpu_feedback(a)
        q, k, v = [draw('self_attn.' + p + '_proj', a, shared).reshape(BATCH, SEQ, HEADS, D // HEADS).transpose(1, 2) for p in ('q', 'k', 'v')]
        scores = (q @ k.transpose(-1, -2)) * ((D // HEADS) ** -0.5)
        future = torch.ones((SEQ, SEQ), dtype=torch.bool, device='cpu').triu(1)
        probability = scores.masked_fill(future, float('-inf')).softmax(-1)
        context = (probability @ v).transpose(1, 2).contiguous().reshape(BATCH, SEQ, D)
        residual = activation + draw('self_attn.out_proj', context)
        a = _norm(residual, temporary, prefix + 'final_layer_norm')
        intermediate = torch.relu(draw('fc1', a))
        draw('fc2', intermediate)
        temporary.update(pending)
        if i + 1 < LAYERS:
            activation, _ = _cpu_block(activation, temporary, i)
    return weights, calibration, tokens


def _inputs(seed):
    previous_threads = torch.get_num_threads()
    try:
        torch.set_num_threads(1)
        return _generate_inputs(seed)
    finally:
        torch.set_num_threads(previous_threads)


def _cpu_quantize(weight, feedback):
    ratios, dead = feedback
    source = weight.float()
    low = source.amin(dim=1).clamp_max(0)
    high = source.amax(dim=1).clamp_min(0)
    empty = (low == 0) & (high == 0)
    low[empty] = -1.0
    high[empty] = 1.0
    scale32 = (high - low) / 7.0
    zero32 = (-low / scale32).round()
    scale = scale32.double()
    zero = zero32.double()
    work = weight.double().clone()
    work[:, dead] = 0
    codes = torch.empty_like(work, dtype=torch.int64)
    result = torch.empty_like(work)
    for j in range(work.shape[1]):
        current = work[:, j]
        code = ((current / scale).round() + zero).clamp(0, 7)
        quantized = (code - zero) * scale
        codes[:, j] = code.long()
        result[:, j] = quantized
        if j + 1 < work.shape[1]:
            residual = current - quantized
            work[:, j + 1:].addr_(residual, ratios[j, j + 1:], alpha=-1.0)
    nearest = ((weight / scale.unsqueeze(1)).round() + zero.unsqueeze(1)).clamp(0, 7)
    if not torch.any(codes != nearest):
        raise RuntimeError('Calibration did not exercise GPTQ error feedback')
    return result, codes, scale, (zero32 * scale32).double()


def _cpu_pack_bytes(codes):
    groups = codes.reshape(codes.shape[0], -1, 8)
    shift = torch.arange(8, dtype=torch.int64, device='cpu') * 3
    stream = (groups << shift).sum(dim=-1)
    offsets = torch.tensor([0, 8, 16], dtype=torch.int64, device='cpu')
    return ((stream.unsqueeze(-1) >> offsets) & 255).reshape(-1).double()


def _cpu_reference(seed):
    initial, calibration, tokens = _inputs(seed)
    weights = {name: value.double() for name, value in initial.items()}
    activation = _embed(weights, calibration)
    parts = []
    for i in range(LAYERS):
        _, captured = _cpu_block(activation, weights, i)
        factors = {}
        for p in PROJECTIONS:
            name = _prefix(i) + p
            data = captured[p]
            key = id(data)
            if key not in factors:
                factors[key] = _cpu_feedback(data)
            quantized, codes, scales, zeros = _cpu_quantize(weights[name + '.weight'], factors[key])
            weights[name + '.weight'] = quantized
            parts.extend((_cpu_pack_bytes(codes), scales, zeros, weights[name + '.bias']))
        activation, _ = _cpu_block(activation, weights, i)
        del captured, factors
    hidden = _embed(weights, tokens)
    for i in range(LAYERS):
        hidden, _ = _cpu_block(hidden, weights, i)
    hidden = _norm(hidden, weights, 'model.decoder.final_layer_norm')
    logits = hidden @ weights['lm_head.weight'].t()
    parts.append(logits.reshape(-1))
    result = torch.cat(parts)
    if result.numel() != 428544 or not torch.isfinite(result).all():
        raise RuntimeError('Invalid CPU reference output')
    return result


@torch.no_grad()
def reference(seed):
    previous_threads = torch.get_num_threads()
    try:
        torch.set_num_threads(1)
        return _cpu_reference(seed)
    finally:
        torch.set_num_threads(previous_threads)


def _new_opt():
    from transformers import OPTConfig, OPTForCausalLM
    config = OPTConfig(
        vocab_size=VOCAB,
        hidden_size=D,
        word_embed_proj_dim=D,
        ffn_dim=FF,
        num_hidden_layers=LAYERS,
        num_attention_heads=HEADS,
        max_position_embeddings=SEQ,
        activation_function='relu',
        do_layer_norm_before=True,
        layer_norm_elementwise_affine=True,
        enable_bias=True,
        dropout=0.0,
        attention_dropout=0.0,
        layerdrop=0.0,
        use_cache=True,
        tie_word_embeddings=True,
        pad_token_id=1,
        bos_token_id=2,
        eos_token_id=2,
    )
    config._attn_implementation = 'eager'
    model = OPTForCausalLM(config).float().eval()
    model.seqlen = SEQ
    return model


@torch.no_grad()
def candidate(seed):
    import opt
    import quant
    import modelutils

    device = torch.device('cuda', torch.cuda.current_device())
    weights, calibration, tokens = _inputs(seed)
    model = _new_opt()
    model.load_state_dict(weights, strict=True)
    del weights
    batches = [(calibration[j:j + 1],) for j in range(BATCH)]
    names = _names()
    had_args = hasattr(opt, 'args')
    previous_args = getattr(opt, 'args', None)
    opt.args = SimpleNamespace(
        nsamples=BATCH, wbits=3, sym=False, trits=False,
        percdamp=DAMP, groupsize=-1, act_order=False,
        static_groups=False, faster_kernel=False,
    )
    try:
        quantizers = opt.opt_sequential(model, batches, device)
        if set(quantizers) != set(names):
            raise RuntimeError('Incomplete OPT calibration coverage')
        for name in names:
            if not quantizers[name].scale.is_cuda:
                raise RuntimeError('Expected GPU calibration: ' + name)
        model = opt.opt_pack3(model.cpu(), quantizers)
    finally:
        if had_args:
            opt.args = previous_args
        else:
            del opt.args

    checkpoint = io.BytesIO()
    torch.save(model.state_dict(), checkpoint)
    del model, quantizers, batches
    checkpoint.seek(0)
    restored = _new_opt()
    quant.make_quant3(restored, set(names), faster=False)
    state = torch.load(checkpoint, map_location='cpu', weights_only=True)
    for name in names:
        if name + '.weight' in state or name + '.qweight' not in state:
            raise RuntimeError('Invalid compressed checkpoint: ' + name)
    restored.load_state_dict(state, strict=True)
    del state
    checkpoint.close()
    restored = restored.eval().to(device)
    compressed = modelutils.find_layers(restored, [quant.Quant3Linear])
    if set(compressed) != set(names):
        raise RuntimeError('Compressed layers were not restored')

    parts = []
    for name in names:
        layer = compressed[name]
        n_in = FF if name.endswith('.fc2') else D
        n_out = FF if name.endswith('.fc1') else D
        if layer.qweight.dtype != torch.int32 or tuple(layer.qweight.shape) != (n_in // 32 * 3, n_out):
            raise RuntimeError('Invalid packed layout: ' + name)
        if hasattr(layer, 'weight') or not layer.qweight.is_cuda:
            raise RuntimeError('Expected compressed GPU storage: ' + name)
        raw = layer.qweight.t().contiguous().view(torch.uint8).reshape(-1)
        parts.extend((raw.double(), layer.scales.reshape(-1).double(),
                      layer.zeros.reshape(-1).double(), layer.bias.reshape(-1).double()))

    tokens = tokens.to(device)
    mask = torch.ones_like(tokens)
    cache = None
    decoded = []
    for j in range(STEPS):
        output = restored(
            input_ids=tokens[:, j:j + 1].contiguous(),
            attention_mask=mask[:, :j + 1],
            past_key_values=cache,
            use_cache=True,
            return_dict=True,
        )
        cache = output.past_key_values
        if cache is None:
            raise RuntimeError('OPT did not return a KV cache')
        if hasattr(cache, 'get_seq_length'):
            length = int(cache.get_seq_length())
        else:
            length = int(cache[0][0].shape[-2])
        if length != j + 1:
            raise RuntimeError('Incorrect incremental cache length')
        decoded.append(output.logits[0, -1].double())
        del output
    parts.append(torch.stack(decoded).reshape(-1))
    result = torch.cat(parts)
    if not result.is_cuda or result.numel() != 428544 or not torch.isfinite(result).all():
        raise RuntimeError('Invalid GPU candidate output')
    return result
