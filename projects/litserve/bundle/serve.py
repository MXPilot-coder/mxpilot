"""Run the frozen next-token workload through the real LitServe worker."""

import argparse
import os

import litserve as ls
from pydantic import BaseModel, Field
import torch
from transformers import AutoModelForCausalLM, AutoTokenizer


class Request(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    logit_ids: list[int] = Field(default_factory=list, max_length=8)


class NextToken(ls.LitAPI):
    def __init__(self, model_path, suite):
        super().__init__(max_batch_size=suite["max_batch_size"], batch_timeout=suite["batch_wait_seconds"])
        self.model_path = model_path

    def setup(self, device):
        torch.set_num_threads(4)
        torch.backends.cuda.matmul.allow_tf32 = False
        self.model_device = torch.device(device)
        self.tokenizer = AutoTokenizer.from_pretrained(self.model_path, padding_side="left", local_files_only=True)
        self.model = AutoModelForCausalLM.from_pretrained(
            self.model_path, dtype=torch.float32, attn_implementation="eager", local_files_only=True
        ).eval().to(self.model_device)

    def decode_request(self, request: Request):
        return request

    @torch.inference_mode()
    def predict(self, batch):
        encoding = self.tokenizer([request.text for request in batch], return_tensors="pt", padding=True).to(self.model_device)
        position_ids = encoding.attention_mask.long().cumsum(-1) - 1
        position_ids.masked_fill_(encoding.attention_mask == 0, 0)
        logits = self.model(**encoding, position_ids=position_ids, logits_to_keep=1, use_cache=False).logits[:, -1]
        result = []
        for index, (request, row) in enumerate(zip(batch, logits)):
            ids = request.logit_ids or row.topk(5).indices.tolist()
            result.append({
                "token_id": int(row.argmax()), "logit_ids": ids, "logits": row[ids].tolist(),
                "input_tokens": int(encoding.attention_mask[index].sum()), "batch_size": len(batch),
                "batch_width": encoding.input_ids.shape[-1], "worker_pid": os.getpid(),
                "tensor_device": str(logits.device), "model_device": str(next(self.model.parameters()).device),
                "gpu_memory_bytes": torch.cuda.memory_allocated(self.model_device) if self.model_device.type == "cuda" else 0,
            })
        return result


if __name__ == "__main__":
    import json
    from pathlib import Path

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model")
    parser.add_argument("fixture", type=Path)
    parser.add_argument("accelerator", choices=("auto", "cpu"))
    parser.add_argument("port", type=int)
    args = parser.parse_args()
    server = ls.LitServer(NextToken(args.model, json.loads(args.fixture.read_text(encoding="utf-8"))),
                          accelerator=args.accelerator, devices="auto")
    server.run(host="127.0.0.1", port=args.port, generate_client_file=False, api_server_worker_type="thread")
