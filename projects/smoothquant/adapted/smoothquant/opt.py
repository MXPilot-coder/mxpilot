import torch
from torch import nn
from transformers.models.opt.modeling_opt import (
    OPTConfig,
    OPTForCausalLM,
    OPTModel,
    OPTPreTrainedModel,
    OPTLearnedPositionalEmbedding,
    OPTAttention,
    OPTDecoderLayer,
    OPTDecoder,
    BaseModelOutputWithPast,
)
from typing import Optional, Tuple, List
from transformers.utils import logging

try:
    from torch_int.nn.linear import W8A8BFP32OFP32Linear, W8A8B8O8Linear, W8A8B8O8LinearReLU
    from torch_int.nn.fused import LayerNormQ
    from torch_int.nn.bmm import BMM_S8T_S8N_S8T, BMM_S8T_S8N_F32T
except ModuleNotFoundError as error:
    if error.name != 'torch_int':
        raise

    def _s8(x):
        return x.round().clamp(-128, 127).to(torch.int8)

    def _quantize_tensor(x):
        x = x.detach().float()
        scale = x.abs().amax().clamp_min(1e-5) / 127.0
        return _s8(x / scale), scale

    def _s8_dot_transposed(left, right):
        # Both operands store the reduction dimension last. Keep products and
        # reductions integral even on devices without a native INT8 GEMM.
        if left.dtype != torch.int8 or right.dtype != torch.int8:
            raise TypeError('Expected signed INT8 operands')
        if not left.is_cuda or left.device != right.device:
            raise ValueError('INT8 operands must share a GPU')
        if left.size(-1) != right.size(-1):
            raise ValueError('Incompatible reduction dimensions')
        k = left.size(-1)
        if k > 131071:
            raise OverflowError('Reduction may overflow INT32')
        batch = left.numel() // max(1, left.size(-2) * k)
        cols = min(128, max(1, right.size(-2)))
        rows = max(1, (1 << 22) // max(1, batch * cols * k))
        outputs = []
        for a in left.split(rows, dim=-2):
            a = a.to(torch.int32).unsqueeze(-2)
            tiles = []
            for b in right.split(cols, dim=-2):
                b = b.to(torch.int32).unsqueeze(-3)
                tiles.append((a * b).sum(dim=-1, dtype=torch.int32))
            outputs.append(torch.cat(tiles, dim=-1))
        return torch.cat(outputs, dim=-2)

    class LayerNormQ(nn.LayerNorm):
        def __init__(self, normalized_shape, eps=1e-5, device=None):
            super().__init__(normalized_shape, eps=eps, device=device)
            self.register_buffer('output_scale', torch.ones((), device=device))

        @classmethod
        @torch.no_grad()
        def from_float(cls, module, output_scale):
            layer = cls(module.normalized_shape, module.eps, module.weight.device)
            layer.weight.copy_(module.weight)
            layer.bias.copy_(module.bias)
            layer.output_scale.fill_(output_scale)
            return layer

        def forward(self, x):
            return _s8(super().forward(x.float()) / self.output_scale)

    class W8A8BFP32OFP32Linear(nn.Module):
        quantized_output = False
        relu = False

        def __init__(self, in_features, out_features, device=None):
            super().__init__()
            self.in_features = in_features
            self.out_features = out_features
            self.register_buffer('weight', torch.zeros(out_features, in_features, dtype=torch.int8, device=device))
            bias_dtype = torch.int8 if self.quantized_output else torch.float32
            self.register_buffer('bias', torch.zeros(out_features, dtype=bias_dtype, device=device))
            self.register_buffer('acc_scale', torch.ones((), device=device))
            self.register_buffer('bias_scale', torch.ones((), device=device))
            self.register_buffer('output_scale', torch.ones((), device=device))

        @classmethod
        @torch.no_grad()
        def from_float(cls, module, input_scale, output_scale=None):
            layer = cls(module.in_features, module.out_features, module.weight.device)
            layer.weight, weight_scale = _quantize_tensor(module.weight)
            layer.acc_scale = weight_scale * input_scale
            if cls.quantized_output:
                if output_scale is None or output_scale <= 0:
                    raise ValueError('Expected a positive output scale')
                layer.output_scale.fill_(output_scale)
                if module.bias is not None:
                    layer.bias, layer.bias_scale = _quantize_tensor(module.bias)
            elif module.bias is not None:
                layer.bias.copy_(module.bias)
            return layer

        def forward(self, x):
            shape = x.shape[:-1] + (self.out_features,)
            acc = _s8_dot_transposed(x.reshape(-1, self.in_features), self.weight)
            y = acc.reshape(shape).float() * self.acc_scale
            y = y + self.bias.float() * self.bias_scale
            if self.relu:
                y = torch.relu(y)
            if self.quantized_output:
                return _s8(y / self.output_scale)
            return y

    class W8A8B8O8Linear(W8A8BFP32OFP32Linear):
        quantized_output = True

    class W8A8B8O8LinearReLU(W8A8B8O8Linear):
        relu = True

    class BMM_S8T_S8N_F32T(nn.Module):
        def __init__(self, alpha):
            super().__init__()
            self.register_buffer('alpha', torch.as_tensor(alpha, dtype=torch.float32))

        @classmethod
        def from_scale(cls, left_scale, right_scale):
            return cls(left_scale * right_scale)

        def forward(self, left, right):
            return _s8_dot_transposed(left, right).float() * self.alpha

    class BMM_S8T_S8N_S8T(BMM_S8T_S8N_F32T):
        @classmethod
        def from_scale(cls, left_scale, right_scale, output_scale):
            return cls(left_scale * right_scale / output_scale)

        def forward(self, left, right):
            return _s8(super().forward(left, right))

logger = logging.get_logger(__name__)


class Int8OPTAttention(nn.Module):
    """Multi-headed attention from 'Attention Is All You Need' paper"""

    def __init__(
        self,
        embed_dim: int,
        num_heads: int,
    ):
        super().__init__()
        self.embed_dim = embed_dim
        self.num_heads = num_heads
        self.head_dim = embed_dim // num_heads

        if (self.head_dim * num_heads) != self.embed_dim:
            raise ValueError(
                f"embed_dim must be divisible by num_heads (got `embed_dim`: {self.embed_dim}"
                f" and `num_heads`: {num_heads})."
            )

        self.attention_weight_scale = 1.0

        self.qk_bmm = BMM_S8T_S8N_F32T(1.0)
        self.pv_bmm = BMM_S8T_S8N_S8T(1.0)

        self.k_proj = W8A8B8O8Linear(embed_dim, embed_dim)
        self.v_proj = W8A8B8O8Linear(embed_dim, embed_dim)
        self.q_proj = W8A8B8O8Linear(embed_dim, embed_dim)
        self.out_proj = W8A8BFP32OFP32Linear(embed_dim, embed_dim)

    @staticmethod
    @torch.no_grad()
    def from_float(
        module: OPTAttention,
        input_scale: float,
        q_output_scale: float,
        k_output_scale: float,
        v_output_scale: float,
        out_input_scale: float,
    ):
        int8_module = Int8OPTAttention(module.embed_dim, module.num_heads)
        # Fuse the scaling into the q_proj output scale
        q_output_scale = q_output_scale * module.scaling
        module.q_proj.weight *= module.scaling
        module.q_proj.bias *= module.scaling
        int8_module.q_proj = W8A8B8O8Linear.from_float(
            module.q_proj, input_scale, q_output_scale
        )
        int8_module.k_proj = W8A8B8O8Linear.from_float(
            module.k_proj, input_scale, k_output_scale
        )
        int8_module.v_proj = W8A8B8O8Linear.from_float(
            module.v_proj, input_scale, v_output_scale
        )
        int8_module.out_proj = W8A8BFP32OFP32Linear.from_float(
            module.out_proj, out_input_scale
        )
        int8_module.qk_bmm = BMM_S8T_S8N_F32T.from_scale(q_output_scale, k_output_scale)

        # alpha = s_prob * s_v / s_out, where s_prob = 1 / 127
        int8_module.pv_bmm = BMM_S8T_S8N_S8T.from_scale(
            1.0 / 127, v_output_scale, out_input_scale
        )
        return int8_module

    def _shape(self, tensor: torch.Tensor, seq_len: int, bsz: int):
        return (
            tensor.view(bsz, seq_len, self.num_heads, self.head_dim)
            .transpose(1, 2)
            .contiguous()
        )

    @torch.no_grad()
    def forward(
        self,
        hidden_states: torch.Tensor,
        key_value_states: Optional[torch.Tensor] = None,
        past_key_value: Optional[Tuple[torch.Tensor]] = None,
        attention_mask: Optional[torch.Tensor] = None,
        layer_head_mask: Optional[torch.Tensor] = None,
        output_attentions: bool = False,
    ) -> Tuple[torch.Tensor, Optional[torch.Tensor], Optional[Tuple[torch.Tensor]]]:
        """Input shape: Batch x Time x Channel"""
        # if key_value_states are provided this layer is used as a cross-attention layer
        # for the decoder
        is_cross_attention = key_value_states is not None

        bsz, tgt_len, _ = hidden_states.size()

        # get query proj
        query_states = self.q_proj(hidden_states)
        # get key, value proj
        if is_cross_attention and past_key_value is not None:
            # reuse k,v, cross_attentions
            key_states = past_key_value[0]
            value_states = past_key_value[1]
        elif is_cross_attention:
            # cross_attentions
            key_states = self._shape(self.k_proj(key_value_states), -1, bsz)
            value_states = self._shape(self.v_proj(key_value_states), -1, bsz)
        elif past_key_value is not None:
            # reuse k, v, self_attention
            key_states = self._shape(self.k_proj(hidden_states), -1, bsz)
            value_states = self._shape(self.v_proj(hidden_states), -1, bsz)
            key_states = torch.cat([past_key_value[0], key_states], dim=2)
            value_states = torch.cat([past_key_value[1], value_states], dim=2)
        else:
            # self_attention
            key_states = self._shape(self.k_proj(hidden_states), -1, bsz)
            value_states = self._shape(self.v_proj(hidden_states), -1, bsz)

        past_key_value = (key_states, value_states)

        proj_shape = (bsz * self.num_heads, -1, self.head_dim)
        query_states = self._shape(query_states, tgt_len, bsz).view(*proj_shape)
        key_states = key_states.view(*proj_shape)
        value_states = value_states.view(*proj_shape)

        src_len = key_states.size(1)
        attn_weights = self.qk_bmm(query_states, key_states)

        if attn_weights.size() != (bsz * self.num_heads, tgt_len, src_len):
            raise ValueError(
                f"Attention weights should be of size {(bsz * self.num_heads, tgt_len, src_len)}, but is"
                f" {attn_weights.size()}"
            )

        if attention_mask is not None:
            if attention_mask.size() != (bsz, 1, tgt_len, src_len):
                raise ValueError(
                    f"Attention mask should be of size {(bsz, 1, tgt_len, src_len)}, but is {attention_mask.size()}"
                )
            attn_weights = (
                attn_weights.view(bsz, self.num_heads, tgt_len, src_len)
                + attention_mask
            )
            attn_weights = torch.max(
                attn_weights, torch.tensor(torch.finfo(attn_weights.dtype).min)
            )
            attn_weights = attn_weights.view(bsz * self.num_heads, tgt_len, src_len)

        attn_probs = nn.functional.softmax(attn_weights, dim=-1)

        if layer_head_mask is not None:
            if layer_head_mask.size() != (self.num_heads,):
                raise ValueError(
                    f"Head mask for a single layer should be of size {(self.num_heads,)}, but is"
                    f" {layer_head_mask.size()}"
                )
            attn_probs = layer_head_mask.view(1, -1, 1, 1) * attn_probs.view(
                bsz, self.num_heads, tgt_len, src_len
            )
            attn_probs = attn_probs.view(bsz * self.num_heads, tgt_len, src_len)

        if output_attentions:
            # this operation is a bit awkward, but it's required to
            # make sure that attn_weights keeps its gradient.
            # In order to do so, attn_weights have to be reshaped
            # twice and have to be reused in the following
            attn_probs_reshaped = attn_probs.view(bsz, self.num_heads, tgt_len, src_len)
            attn_probs = attn_probs_reshaped.view(
                bsz * self.num_heads, tgt_len, src_len
            )
        else:
            attn_probs_reshaped = None

        # (A_row V_row)_row = (A_row V_col ^T)_row
        attn_probs.mul_(127).round_()
        attn_probs = attn_probs.to(torch.int8)

        value_states = value_states.transpose(1, 2).contiguous()
        attn_output = self.pv_bmm(attn_probs, value_states)

        if attn_output.size() != (bsz * self.num_heads, tgt_len, self.head_dim):
            raise ValueError(
                f"`attn_output` should be of size {(bsz, self.num_heads, tgt_len, self.head_dim)}, but is"
                f" {attn_output.size()}"
            )

        attn_output = attn_output.view(bsz, self.num_heads, tgt_len, self.head_dim)
        attn_output = attn_output.transpose(1, 2)

        # Use the `embed_dim` from the config (stored in the class) rather than `hidden_state` because `attn_output` can be
        # partitioned aross GPUs when using tensor-parallelism.
        attn_output = attn_output.reshape(bsz, tgt_len, self.embed_dim).contiguous()
        attn_output = self.out_proj(attn_output)

        return attn_output, attn_probs_reshaped, past_key_value


class Int8OPTDecoderLayer(nn.Module):
    def __init__(self, embed_dim, num_attention_heads, ffn_dim):
        super().__init__()
        self.embed_dim = embed_dim
        self.self_attn = Int8OPTAttention(
            embed_dim=self.embed_dim, num_heads=num_attention_heads
        )

        self.self_attn_layer_norm = LayerNormQ(self.embed_dim)
        self.fc1 = W8A8B8O8LinearReLU(self.embed_dim, ffn_dim)
        self.fc2 = W8A8BFP32OFP32Linear(ffn_dim, self.embed_dim)
        self.final_layer_norm = LayerNormQ(self.embed_dim)

    @staticmethod
    def from_float(
        module: OPTDecoderLayer,
        attn_input_scale: float,
        q_output_scale: float,
        k_output_scale: float,
        v_output_scale: float,
        out_input_scale: float,
        fc1_input_scale: float,
        fc2_input_scale: float,
    ):
        int8_module = Int8OPTDecoderLayer(
            module.embed_dim, module.self_attn.num_heads, module.fc1.out_features
        )
        int8_module.self_attn_layer_norm = LayerNormQ.from_float(
            module.self_attn_layer_norm, attn_input_scale
        )
        int8_module.self_attn = Int8OPTAttention.from_float(
            module.self_attn,
            attn_input_scale,
            q_output_scale,
            k_output_scale,
            v_output_scale,
            out_input_scale,
        )
        int8_module.final_layer_norm = LayerNormQ.from_float(
            module.final_layer_norm, fc1_input_scale
        )
        int8_module.fc1 = W8A8B8O8LinearReLU.from_float(
            module.fc1, fc1_input_scale, fc2_input_scale
        )
        int8_module.fc2 = W8A8BFP32OFP32Linear.from_float(module.fc2, fc2_input_scale)
        return int8_module

    def forward(
        self,
        hidden_states: torch.Tensor,
        attention_mask: Optional[torch.Tensor] = None,
        layer_head_mask: Optional[torch.Tensor] = None,
        output_attentions: Optional[bool] = False,
        use_cache: Optional[bool] = False,
        past_key_value: Optional[Tuple[torch.Tensor]] = None,
    ) -> Tuple[
        torch.FloatTensor, Optional[Tuple[torch.FloatTensor, torch.FloatTensor]]
    ]:
        """
        Args:
            hidden_states (`torch.Int8Tensor`): the output of previous layer's layernorm in INT8
            attention_mask (`torch.FloatTensor`, *optional*): attention mask of size
                `(batch, 1, tgt_len, src_len)` where padding elements are indicated by very large negative values.
            layer_head_mask (`torch.FloatTensor`, *optional*): mask for attention heads in a given layer of size
                `(encoder_attention_heads,)`.
            output_attentions (`bool`, *optional*):
                Whether or not to return the attentions tensors of all attention layers. See `attentions` under
                returned tensors for more detail.
            use_cache (`bool`, *optional*):
                If set to `True`, `past_key_values` key value states are returned and can be used to speed up decoding
                (see `past_key_values`).
            past_key_value (`Tuple(torch.FloatTensor)`, *optional*): cached past key and value projection states
        """

        # Self Attention
        residual = hidden_states
        hidden_states = self.self_attn_layer_norm(hidden_states)

        hidden_states, self_attn_weights, present_key_value = self.self_attn(
            hidden_states=hidden_states,
            past_key_value=past_key_value,
            attention_mask=attention_mask,
            layer_head_mask=layer_head_mask,
            output_attentions=output_attentions,
        )

        residual.add_(hidden_states.to(residual.dtype))

        hidden_states = self.final_layer_norm(residual)

        hidden_states = self.fc1(hidden_states)

        hidden_states = self.fc2(hidden_states)

        residual.add_(hidden_states.to(residual.dtype))

        outputs = (residual,)

        if output_attentions:
            outputs += (self_attn_weights,)

        if use_cache:
            outputs += (present_key_value,)

        return outputs


class Int8OPTDecoder(OPTPreTrainedModel):
    """
    Transformer decoder consisting of *config.num_hidden_layers* layers. Each layer is a [`Int8OPTDecoderLayer`]

    """

    def __init__(self, config):
        super().__init__(config)
        self.padding_idx = config.pad_token_id
        self.max_target_positions = config.max_position_embeddings
        self.vocab_size = config.vocab_size

        self.embed_tokens = nn.Embedding(
            config.vocab_size, config.word_embed_proj_dim, self.padding_idx
        )
        self.embed_positions = OPTLearnedPositionalEmbedding(
            config.max_position_embeddings, config.hidden_size
        )

        if config.word_embed_proj_dim != config.hidden_size:
            self.project_out = nn.Linear(
                config.hidden_size, config.word_embed_proj_dim, bias=False
            )
        else:
            self.project_out = None

        if config.word_embed_proj_dim != config.hidden_size:
            self.project_in = nn.Linear(
                config.word_embed_proj_dim, config.hidden_size, bias=False
            )
        else:
            self.project_in = None

        # Note that the only purpose of `config._remove_final_layer_norm` is to keep backward compatibility
        # with checkpoints that have been fine-tuned before transformers v4.20.1
        # see https://github.com/facebookresearch/metaseq/pull/164
        if config.do_layer_norm_before and not getattr(config, '_remove_final_layer_norm', False):
            self.final_layer_norm = nn.LayerNorm(config.hidden_size)
        else:
            self.final_layer_norm = None

        self.layers = nn.ModuleList(
            [
                Int8OPTDecoderLayer(
                    config.hidden_size, config.num_attention_heads, config.ffn_dim
                )
                for _ in range(config.num_hidden_layers)
            ]
        )

        self.gradient_checkpointing = False
        # Initialize weights and apply final processing
        self.post_init()

    get_input_embeddings = OPTDecoder.get_input_embeddings
    set_input_embeddings = OPTDecoder.set_input_embeddings
    if hasattr(OPTDecoder, '_prepare_decoder_attention_mask'):
        _prepare_decoder_attention_mask = OPTDecoder._prepare_decoder_attention_mask
        old_forward = OPTDecoder.forward
    else:
        # New OPT decoders use a different layer and cache protocol. Retain
        # SmoothQuant's tuple-based INT8 layers and their key/value tensors.
        def old_forward(self, input_ids, attention_mask=None, head_mask=None,
                        past_key_values=None, inputs_embeds=None, use_cache=None,
                        output_attentions=None, output_hidden_states=None,
                        position_ids=None):
            if inputs_embeds is None:
                inputs_embeds = self.embed_tokens(input_ids)
            batch, length = inputs_embeds.shape[:2]
            device = inputs_embeds.device
            past_len = 0
            if past_key_values is not None:
                if hasattr(past_key_values, 'to_legacy_cache'):
                    past_key_values = past_key_values.to_legacy_cache()
                if len(past_key_values):
                    past_len = past_key_values[0][0].size(2)
                else:
                    past_key_values = None
            total = past_len + length
            if attention_mask is None:
                attention_mask = torch.ones((batch, total), dtype=torch.long, device=device)
            if attention_mask.ndim != 2 or attention_mask.shape != (batch, total):
                raise ValueError('Expected a 2D OPT attention mask covering all tokens')
            valid = attention_mask.bool()
            if position_ids is None:
                position_ids = (valid.long().cumsum(-1) * valid.long() - 1)[:, past_len:]
            positions = nn.functional.embedding(
                position_ids + self.embed_positions.offset, self.embed_positions.weight
            )
            if self.project_in is not None:
                inputs_embeds = self.project_in(inputs_embeds)
            hidden = inputs_embeds + positions.to(inputs_embeds.dtype)
            keys = torch.arange(total, device=device)
            queries = torch.arange(past_len, total, device=device)
            blocked = (keys[None, :] > queries[:, None])[None, None] | ~valid[:, None, None, :]
            mask = torch.zeros((batch, 1, length, total), device=device, dtype=torch.float32)
            mask.masked_fill_(blocked, torch.finfo(mask.dtype).min)
            use_cache = self.config.use_cache if use_cache is None else use_cache
            states = () if output_hidden_states else None
            attentions = () if output_attentions else None
            cache = () if use_cache else None
            for index, layer in enumerate(self.layers):
                if output_hidden_states:
                    states += (hidden.clone(),)
                outputs = layer(
                    hidden, attention_mask=mask,
                    layer_head_mask=None if head_mask is None else head_mask[index],
                    past_key_value=None if past_key_values is None else past_key_values[index],
                    use_cache=use_cache, output_attentions=output_attentions,
                )
                hidden = outputs[0]
                if output_attentions:
                    attentions += (outputs[1],)
                if use_cache:
                    cache += (outputs[-1],)
            if self.final_layer_norm is not None:
                hidden = self.final_layer_norm(hidden)
            if self.project_out is not None:
                hidden = self.project_out(hidden)
            if output_hidden_states:
                states += (hidden,)
            return BaseModelOutputWithPast(last_hidden_state=hidden, past_key_values=cache,
                                           hidden_states=states, attentions=attentions)

    @staticmethod
    def from_float(module, decoder_layer_scales):
        int8_module = Int8OPTDecoder(module.config)
        int8_module.embed_tokens = module.embed_tokens
        int8_module.embed_positions = module.embed_positions
        int8_module.project_in = getattr(module, 'project_in', None)
        int8_module.project_out = getattr(module, 'project_out', None)
        int8_module.final_layer_norm = module.final_layer_norm
        for i, layer in enumerate(module.layers):
            int8_module.layers[i] = Int8OPTDecoderLayer.from_float(
                layer, **decoder_layer_scales[i]
            )
        return int8_module

    def forward(
        self,
        input_ids: torch.LongTensor,
        attention_mask: Optional[torch.Tensor] = None,
        head_mask: Optional[torch.Tensor] = None,
        past_key_values: Optional[List[torch.FloatTensor]] = None,
        inputs_embeds: Optional[torch.FloatTensor] = None,
        use_cache: Optional[bool] = None,
        output_attentions: Optional[bool] = None,
        output_hidden_states: Optional[bool] = None,
        return_dict: Optional[bool] = None,
        position_ids: Optional[torch.LongTensor] = None,
        **kwargs,
    ) -> BaseModelOutputWithPast:
        if not hasattr(OPTDecoder, '_prepare_decoder_attention_mask'):
            output = self.old_forward(
                input_ids=input_ids, attention_mask=attention_mask, head_mask=head_mask,
                past_key_values=past_key_values, inputs_embeds=inputs_embeds,
                use_cache=use_cache, output_attentions=output_attentions,
                output_hidden_states=output_hidden_states, position_ids=position_ids,
            )
            return output.to_tuple() if return_dict is False else output
        # pad the input to the multiple of 16
        input_len = input_ids.shape[1]
        from torch.nn.functional import pad

        if input_len % 16 != 0:
            # <pad> is 1
            padding_len = 16 - input_len % 16
            input_ids = pad(input_ids, (0, padding_len), value=1)
            if attention_mask is not None:
                attention_mask = pad(attention_mask, (0, padding_len), value=0)
        output = self.old_forward(
            input_ids=input_ids,
            attention_mask=attention_mask,
            head_mask=head_mask,
            past_key_values=past_key_values,
            inputs_embeds=inputs_embeds,
            use_cache=use_cache,
            output_attentions=output_attentions,
            output_hidden_states=output_hidden_states,
        )
        # slice the output to the original length
        if input_len % 16 != 0:
            output.last_hidden_state = output.last_hidden_state[:, :input_len, :]
        return output


class Int8OPTModel(OPTPreTrainedModel):
    def __init__(self, config: OPTConfig):
        super().__init__(config)
        self.decoder = Int8OPTDecoder(config)
        # Initialize weights and apply final processing
        self.post_init()

    get_input_embeddings = OPTModel.get_input_embeddings
    set_input_embeddings = OPTModel.set_input_embeddings
    def get_decoder(self):
        return self.decoder

    forward = OPTModel.forward

    @staticmethod
    def from_float(module, decoder_layer_scales):
        int8_module = Int8OPTModel(module.config)
        int8_module.decoder = Int8OPTDecoder.from_float(
            module.decoder, decoder_layer_scales
        )
        return int8_module


class Int8OPTForCausalLM(OPTPreTrainedModel):
    _keys_to_ignore_on_load_missing = [r"lm_head.weight"]

    def __init__(self, config):
        super().__init__(config)
        self.model = Int8OPTModel(config)

        # the lm_head weight is automatically tied to the embed tokens weight
        self.lm_head = nn.Linear(
            config.word_embed_proj_dim, config.vocab_size, bias=False
        )

        # Initialize weights and apply final processing
        self.post_init()

    @staticmethod
    def from_float(module, decoder_layer_scales):
        int8_module = Int8OPTForCausalLM(module.config)
        int8_module.model = Int8OPTModel.from_float(module.model, decoder_layer_scales)
        int8_module.lm_head = module.lm_head
        return int8_module

    get_input_embeddings = OPTForCausalLM.get_input_embeddings
    set_input_embeddings = OPTForCausalLM.set_input_embeddings
    get_output_embeddings = OPTForCausalLM.get_output_embeddings
    set_output_embeddings = OPTForCausalLM.set_output_embeddings

    def set_decoder(self, decoder):
        self.model.decoder = decoder

    def get_decoder(self):
        return self.model.decoder

    forward = OPTForCausalLM.forward
    if hasattr(OPTForCausalLM, 'prepare_inputs_for_generation'):
        prepare_inputs_for_generation = OPTForCausalLM.prepare_inputs_for_generation
    if hasattr(OPTForCausalLM, '_reorder_cache'):
        _reorder_cache = OPTForCausalLM._reorder_cache
