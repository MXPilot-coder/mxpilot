"""Check inter-process MACA GPU memory transfer over Mooncake TCP loopback."""

import argparse
import hashlib
import json
import multiprocessing
import os
from pathlib import Path


SHAPE = (2, 128, 8, 128)


def fixture(torch):
    count = 2 * 128 * 8 * 128
    return (torch.arange(count, dtype=torch.int32) % 251).reshape(SHAPE).to(torch.float16)


def initialize():
    import torch
    from engine import TransferEngine

    gpu = torch.cuda.get_device_properties(0)
    if "MetaX C500" not in gpu.name:
        raise RuntimeError(f"Unexpected GPU {gpu.name}")
    engine = TransferEngine()
    code = engine.initialize("127.0.0.1:0", "P2PHANDSHAKE", "tcp", "")
    if code or not engine.get_rpc_port():
        raise RuntimeError(f"Mooncake TCP initialization returned {code}")
    return torch, engine, gpu.name


def step(role, pipe, storage, host_staging, peer=None):
    try:
        torch, engine, device = initialize()
        expected = fixture(torch)
        data = expected.to(storage) if role == "prefill" else torch.full(SHAPE, -1, dtype=torch.float16, device=storage)
        torch.cuda.synchronize()
        size = data.numel() * data.element_size()
        wire = torch.empty(SHAPE, dtype=torch.float16, pin_memory=True) if host_staging else data
        if host_staging and role == "prefill":
            wire.copy_(data)
        address = wire.data_ptr()
        if engine.register_memory(address, size):
            raise RuntimeError("GPU registration failed")
        try:
            if role == "prefill":
                pipe.send({"server": f"127.0.0.1:{engine.get_rpc_port()}", "address": address, "size": size,
                           "pid": os.getpid(), "device": device})
                if not pipe.poll(90) or pipe.recv() != "done":
                    raise TimeoutError("Sender did not receive completion")
            else:
                if peer["size"] != size or torch.equal(data.cpu(), expected):
                    raise RuntimeError("Invalid destination or sender buffer")
                code = engine.transfer_sync_read(peer["server"], address, peer["address"], size)
                if code == 0 and host_staging:
                    data.copy_(wire)
                torch.cuda.synchronize()
                result = data.cpu()
                pipe.send({"pid": os.getpid(), "device": device, "transfer_code": code, "bytes": size,
                           "passed": code == 0 and torch.equal(result, expected),
                           "different_values": int(torch.count_nonzero(result != expected)),
                           "first_values": result.flatten()[:16].tolist(),
                           "sha256": hashlib.sha256(result.numpy().tobytes()).hexdigest(),
                           "expected_sha256": hashlib.sha256(expected.numpy().tobytes()).hexdigest()})
        finally:
            engine.unregister_memory(address)
    except Exception as error:
        pipe.send({"error": str(error)})
    finally:
        pipe.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--sender-device", choices=("cpu", "cuda"), default="cuda")
    parser.add_argument("--receiver-device", choices=("cpu", "cuda"), default="cuda")
    parser.add_argument("--host-staging", action="store_true")
    args = parser.parse_args()
    if args.host_staging and (args.sender_device != "cuda" or args.receiver_device != "cuda"):
        parser.error("Host staging requires GPU buffers at both ends")
    os.environ.update(MC_FORCE_TCP="1", MC_TCP_BIND_ADDRESS="127.0.0.1", GLOG_logtostderr="1")
    context = multiprocessing.get_context("spawn")
    send, parent = context.Pipe()
    receiver, parent_rx = context.Pipe()
    producer = context.Process(target=step, args=("prefill", send, args.sender_device, args.host_staging))
    consumer = None
    report = {"passed": False, "transport": "tcp_loopback", "model": None, "shape": list(SHAPE), "dtype": "float16",
              "sender_memory": args.sender_device, "receiver_memory": args.receiver_device, "host_staging": args.host_staging}
    try:
        producer.start()
        if not parent.poll(45):
            raise TimeoutError("Sender not ready")
        peer = parent.recv()
        if "error" in peer:
            raise RuntimeError(peer["error"])
        consumer = context.Process(target=step, args=("decode", receiver, args.receiver_device, args.host_staging, peer))
        consumer.start()
        if not parent_rx.poll(45):
            raise TimeoutError("Receiver did not complete")
        observed = parent_rx.recv()
        report.update(observed=observed, sender_pid=peer["pid"], sender_device=peer["device"])
        report["passed"] = observed.get("passed") is True and peer["pid"] != observed["pid"]
        parent.send("done")
    except (RuntimeError, OSError) as error:
        report["error"] = str(error)
    finally:
        exits = {}
        for role, process in (("decode", consumer), ("prefill", producer)):
            if process is None or process.pid is None:
                continue
            process.join(timeout=20)
            if process.is_alive():
                process.terminate()
                process.join(timeout=5)
            report["passed"] &= process.exitcode == 0
            exits[role] = process.exitcode
        report["worker_exit_codes"] = exits
        args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
