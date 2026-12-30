#!/usr/bin/env python3
"""Capture a real, idle Claude Code startup on POSIX; submit no prompt."""
import argparse
import fcntl
import os
from pathlib import Path
import pty
import select
import signal
import struct
import subprocess
import termios
import time


def capture(output, theme=None, seconds=5, columns=100, rows=28):
    root = Path(__file__).resolve().parents[1]
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, columns, 0, 0))
    env = dict(os.environ, TERM="xterm-256color", COLORTERM="truecolor", FORCE_COLOR="3")
    env.pop("NO_COLOR", None)
    command = ["claude"]
    if theme:
        import json
        command += ["--settings", json.dumps({"theme": theme})]
    process = subprocess.Popen(command, cwd=root, env=env, stdin=slave, stdout=slave,
                               stderr=slave, start_new_session=True)
    os.close(slave)
    chunks = []
    try:
        deadline = time.monotonic()+seconds
        while time.monotonic() < deadline and process.poll() is None:
            if select.select([master], [], [], .2)[0]:
                try:
                    chunk = os.read(master, 65536)
                except OSError:
                    break
                chunks.append(chunk)
                if b"\x1b[6n" in chunk:
                    os.write(master, b"\x1b[1;1R")
        Path(output).write_bytes(b"".join(chunks))
    finally:
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGTERM)
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
        os.close(master)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--theme", help="Session-only native theme override")
    args = parser.parse_args()
    capture(args.output, args.theme)
    print(f"Captured startup to {args.output}; no prompt submitted")
