"""A single-device reference for DeepInfer's bounded consumer replay semantics."""

import torch
from transformers import AutoModelForCausalLM, DynamicCache


def check_bound(window, keep, max_backtrack, rollback):
    if window <= 0 or max_backtrack < 0 or keep < window + max_backtrack or not 0 <= rollback <= max_backtrack:
        raise ValueError("Unsafe consumer replay budget")


def visibility(query_positions, key_positions, window, retained_start, valid_start=0):
    # The absolute lower bound is the same as DeepInfer's yoco_swa_visibility.
    query = query_positions[:, None]
    key = key_positions[None, :]
    lower = torch.maximum(query - window + 1, torch.full_like(query, max(retained_start, valid_start, 0)))
    return (key <= query) & (key >= lower)


class QwenConsumer:
    """Keep all producer layers intact and run a local-window final consumer."""

    def __init__(self, model_path):
        self.model = AutoModelForCausalLM.from_pretrained(model_path, local_files_only=True,
            dtype=torch.float32, attn_implementation="eager", use_safetensors=True).eval().to("cuda")
        self.producer = self.model.model
        self.layer = self.producer.layers[-1]
        self.producer.layers = self.producer.layers[:-1]
        self.norm = self.producer.norm
        self.producer.norm = torch.nn.Identity()
        self.depth = len(self.producer.layers)

    def produce(self, input_ids, cache=None):
        return self.producer(input_ids=input_ids, past_key_values=cache, use_cache=True)

    def consume(self, hidden, query_positions, key_positions, cache, window, retained_start):
        active = visibility(query_positions, key_positions, window, retained_start)
        bias = torch.zeros(active.shape, dtype=hidden.dtype, device=hidden.device)
        bias.masked_fill_(~active, torch.finfo(hidden.dtype).min)
        positions = query_positions.unsqueeze(0)
        result = self.layer(hidden, attention_mask=bias[None, None], position_ids=positions, past_key_values=cache,
                            cache_position=query_positions, use_cache=True,
                            position_embeddings=self.producer.rotary_emb(hidden, positions))
        return self.model.lm_head(self.norm(result[:, -1:]))[0, -1]

    def restore(self, tensors, count):
        result = DynamicCache(config=self.model.config)
        for layer in range(count):
            result.update(tensors[f"k{layer}"].to("cuda"), tensors[f"v{layer}"].to("cuda"), layer)
        return result


def cache_to_cpu(cache, count):
    tensors = {}
    for index, layer in enumerate(cache.layers[:count]):
        tensors[f"k{index}"] = layer.keys.contiguous().cpu()
        tensors[f"v{index}"] = layer.values.contiguous().cpu()
    return tensors
