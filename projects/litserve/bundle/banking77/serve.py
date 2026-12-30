"""Pinned ticket classifier running inside a real LitServe worker."""

import argparse
import json
import os
from pathlib import Path

import litserve as ls
from pydantic import BaseModel, Field
import torch
from transformers import AutoModelForSequenceClassification, AutoTokenizer


class Request(BaseModel):
    text: str = Field(min_length=1, max_length=5000)


class TicketRouting(ls.LitAPI):
    def __init__(self, model_path, batch_size, wait):
        super().__init__(max_batch_size=batch_size, batch_timeout=wait)
        self.model_path = model_path

    def setup(self, device):
        torch.set_num_threads(4)
        torch.backends.cuda.matmul.allow_tf32 = False
        self.model_device = torch.device(device)
        self.tokenizer = AutoTokenizer.from_pretrained(self.model_path, local_files_only=True)
        self.model = AutoModelForSequenceClassification.from_pretrained(
            self.model_path, dtype=torch.float32, attn_implementation="eager", use_safetensors=True, local_files_only=True
        ).eval().to(self.model_device)

    def decode_request(self, request: Request):
        return request.text

    @torch.inference_mode()
    def predict(self, batch):
        tokens = self.tokenizer(batch, padding=True, truncation=True, max_length=512, return_tensors="pt").to(self.model_device)
        logits = self.model(**tokens).logits
        return [{"token_id": int(row.argmax()), "label": self.model.config.id2label[int(row.argmax())],
                 "logits": row.tolist(), "tensor_device": str(logits.device), "model_device": str(next(self.model.parameters()).device),
                 "batch_size": len(batch), "batch_width": tokens.input_ids.shape[-1],
                 "input_tokens": int(tokens.attention_mask[i].sum()), "worker_pid": os.getpid()}
                for i, row in enumerate(logits)]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model")
    parser.add_argument("fixture", type=Path)
    parser.add_argument("accelerator", choices=("auto", "cpu"))
    parser.add_argument("port", type=int)
    args = parser.parse_args()
    fixture = json.loads(args.fixture.read_text(encoding="utf-8"))
    server = ls.LitServer(TicketRouting(args.model, fixture["max_batch_size"], fixture["batch_wait_seconds"]),
                          accelerator=args.accelerator, devices="auto")
    server.run(host="127.0.0.1", port=args.port, generate_client_file=False, api_server_worker_type="thread")
