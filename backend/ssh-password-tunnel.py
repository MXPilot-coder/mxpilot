"""Start a loopback SSH tunnel and execute fixed MXPilot node operations."""

import base64
import binascii
import datetime
import hmac
import json
import logging
import os
import queue
import re
import shlex
import socket
import sys
import threading
import time
from pathlib import Path

logging.disable(logging.CRITICAL)

try:
    import paramiko
except ImportError:
    print("SSH_PASSWORD_CLIENT_UNAVAILABLE", file=sys.stderr, flush=True)
    raise SystemExit(1) from None


class TunnelError(Exception):
    pass


def control_lines():
    # The daemon reader can still be blocked at shutdown. Avoid holding a
    # buffered stdin lock after transferring ownership to that reader.
    pending = b""
    while chunk := os.read(sys.stdin.fileno(), 4096):
        pending += chunk
        del chunk
        while b"\n" in pending:
            line, pending = pending.split(b"\n", 1)
            yield line
            del line
        if len(pending) > 32768:
            return


def read_request(lines):
    line = next(lines, b"")
    if not line or len(line) > 32768:
        raise TunnelError("SSH_INPUT_INVALID")
    try:
        request = json.loads(line)
        host, username, password = (request[name] for name in ("host", "username", "password"))
        if not re.fullmatch(r"[a-zA-Z0-9.:\[\]_-]{1,253}", host) or host.startswith("-"):
            raise ValueError
        if not re.fullmatch(r"[a-zA-Z0-9_.+\-]{1,128}", username):
            raise ValueError
        if not isinstance(password, str) or not 1 <= len(password.encode("utf-8")) <= 4096 or "\x00" in password:
            raise ValueError
        for name, minimum in (("port", 1), ("localPort", 0), ("targetPort", 1)):
            if type(request[name]) is not int or not minimum <= request[name] <= 65535:
                raise ValueError
        algorithm, encoded = request["hostKey"].split()
        expected = base64.b64decode(encoded, validate=True)
        if not expected or len(expected) > 8192:
            raise ValueError
    except (AttributeError, KeyError, TypeError, ValueError, UnicodeError, binascii.Error):
        raise TunnelError("SSH_INPUT_INVALID") from None
    return request, algorithm, expected


def read_control(stopped, observations, toolchains, batches, lines):
    # EOF means the caller closed the pipe or exited. Requests carry no shell input.
    try:
        for line in lines:
            match = re.fullmatch(rb"OBSERVE_NODE ([a-f0-9]{32})", line)
            setup = re.fullmatch(rb"SETUP_TOOLCHAIN ([a-f0-9]{32}) (.{1,8192})", line) if not match else None
            batch = re.fullmatch(rb"SSH_BATCH ([a-f0-9]{32}) (.{1,32000})", line) if not match and not setup else None
            if not match and not setup and not batch:
                return
            try:
                if match:
                    observations.put_nowait(match[1].decode("ascii"))
                elif setup:
                    toolchains.put_nowait((setup[1].decode("ascii"), setup[2]))
                else:
                    batches.put_nowait((batch[1].decode("ascii"), batch[2]))
            except queue.Full:
                continue
    except OSError:
        pass
    finally:
        stopped.set()


OBSERVE_COMMAND = """export LC_ALL=C
printf '\\n__MXPILOT_GPU_BEGIN__\\n'
if command -v timeout >/dev/null 2>&1 && command -v mx-smi >/dev/null 2>&1; then
  timeout 4s mx-smi 2>/dev/null
fi
printf '\\n__MXPILOT_GPU_END__\\n'
if [ -x "$HOME/.local/share/mxpilot/codex/codex" ]; then
  codex_bin="$HOME/.local/share/mxpilot/codex/codex"
else
  codex_bin=$(command -v codex)
fi
if [ -n "$codex_bin" ]; then
  printf '\\n__MXPILOT_CODEX_FOUND__\\n'
  if command -v timeout >/dev/null 2>&1; then timeout 3s "$codex_bin" --version 2>/dev/null; fi
else
  printf '\\n__MXPILOT_CODEX_MISSING__\\n'
fi
printf '\\n__MXPILOT_OBSERVATION_END__\\n'"""


def read_node_output(transport, stopped):
    with transport.open_session(timeout=3) as channel:
        # exec_command can wait for an SSH request acknowledgement. Closing the
        # separate observation channel bounds that wait without closing the tunnel.
        deadline = time.monotonic() + 11
        timer = threading.Timer(11, channel.close)
        timer.daemon = True
        timer.start()
        try:
            channel.set_combine_stderr(True)
            channel.exec_command(OBSERVE_COMMAND)
            output = bytearray()
            while not stopped.is_set() and time.monotonic() < deadline:
                if channel.recv_ready():
                    output.extend(channel.recv(4096))
                    if len(output) > 16384:
                        raise TunnelError("SSH_NODE_OBSERVATION_TOO_LARGE")
                elif channel.exit_status_ready() or channel.closed:
                    return output.decode("utf-8", "replace")
                else:
                    stopped.wait(0.05)
            raise TunnelError("SSH_NODE_OBSERVATION_TIMEOUT")
        finally:
            timer.cancel()


def node_observation(output):
    output = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", output).replace("\r", "")
    gpu = re.search(r"^__MXPILOT_GPU_BEGIN__\n([\s\S]*?)^__MXPILOT_GPU_END__$", output, re.M)
    codex = re.search(r"^__MXPILOT_CODEX_(FOUND|MISSING)__\n([\s\S]*?)^__MXPILOT_OBSERVATION_END__$", output, re.M)
    if not gpu or not codex:
        raise TunnelError("SSH_NODE_OBSERVATION_INVALID")

    gpu_output = gpu[1]
    # Only pair values from a single unambiguous device row. Multi-GPU hosts
    # need per-card evidence rather than a sum presented as one device.
    units = re.findall(r"^\|\s*\d+\s+([a-zA-Z0-9 ._+()-]+?)\s*\|[^\n]*?\|\s*(\d{1,3})%[^\n]*\n\|[^\n]*?\|\s*(\d+)\s*/\s*(\d+)\s*MiB\b", gpu_output, re.M)
    name, utilization, used, total = units[0] if len(units) == 1 else (None, None, None, None)
    maca = re.search(r"\bMACA Version:\s*([0-9.]+)", gpu_output)
    driver = re.search(r"\b(?:Kernel Mode )?Driver Version:\s*([0-9.]+)", gpu_output)
    version = re.search(r"(?im)^codex(?:-cli)?\s+([0-9][a-zA-Z0-9._+-]*)\s*$", codex[2])
    return {
        "observed_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds"),
        "source": "ssh_mx_smi",
        "gpu_name": name,
        "memory_total_mib": int(total) if total else None,
        "memory_used_mib": int(used) if used else None,
        "gpu_utilization_pct": int(utilization) if utilization else None,
        "codex_installed": codex[1] == "FOUND",
        "codex_version": version[1] if version else None,
        "maca_version": maca[1] if maca else None,
        "driver_version": driver[1] if driver else None,
    }


def observe_requests(transport, stopped, requests):
    while not stopped.is_set() and transport.is_active():
        try:
            request_id = requests.get(timeout=0.5)
        except queue.Empty:
            continue
        try:
            response = node_observation(read_node_output(transport, stopped))
        except (OSError, EOFError, ValueError, TunnelError, paramiko.SSHException):
            response = {"error": "SSH_NODE_OBSERVATION_FAILED"}
        print(f"SSH_OBSERVATION {request_id} {json.dumps(response)}", flush=True)


def run_node_json(transport, stopped, payload, args, timeout, max_output):
    with transport.open_session(timeout=5) as channel:
        deadline = time.monotonic() + timeout
        timer = threading.Timer(timeout, channel.close)
        timer.daemon = True
        timer.start()
        try:
            channel.settimeout(5)
            channel.exec_command(shlex.join(args))
            channel.sendall(payload)
            channel.shutdown_write()
            output = bytearray()
            while not stopped.is_set() and time.monotonic() < deadline:
                if channel.recv_stderr_ready():
                    channel.recv_stderr(4096)
                if channel.recv_ready():
                    output.extend(channel.recv(4096))
                    if len(output) > max_output:
                        raise TunnelError("SSH_NODE_RESPONSE_TOO_LARGE")
                elif channel.exit_status_ready() or channel.closed:
                    if channel.recv_exit_status():
                        raise TunnelError("SSH_NODE_EXEC_FAILED")
                    value = json.loads(output)
                    if not isinstance(value, dict):
                        raise TunnelError("SSH_NODE_RESPONSE_INVALID")
                    return value
                else:
                    stopped.wait(0.05)
            raise TunnelError("SSH_NODE_RPC_TIMEOUT")
        finally:
            timer.cancel()


def toolchain_requests(transport, stopped, requests):
    while not stopped.is_set() and transport.is_active():
        try:
            request_id, payload = requests.get(timeout=0.5)
        except queue.Empty:
            continue
        try:
            program = Path(__file__).with_name("remote-toolchain.py").read_text(encoding="utf-8")
            response = run_node_json(transport, stopped, payload, ["python3","-I","-c",program], 245, 4096)
        except (OSError, EOFError, ValueError, TunnelError, paramiko.SSHException):
            response = {"error": "SSH_TOOLCHAIN_FAILED"}
        finally:
            del payload
        print(f"SSH_TOOLCHAIN {request_id} {json.dumps(response)}", flush=True)


def batch_requests(transport, stopped, requests):
    program = Path(__file__).with_name("remote-ssh-batch.py").read_text(encoding="utf-8")
    args = ["python3", "-I", "-c", program, program]
    while not stopped.is_set() and transport.is_active():
        try:
            request_id, payload = requests.get(timeout=0.5)
        except queue.Empty:
            continue
        try:
            response = run_node_json(transport, stopped, payload, args, 18, 1_010_000)
        except (OSError, EOFError, ValueError, TunnelError, paramiko.SSHException):
            response = {"error":"SSH_BATCH_RPC_FAILED"}
        print(f"SSH_BATCH_RESULT {request_id} {json.dumps(response)}", flush=True)


def relay(source, destination):
    try:
        while data := source.recv(65536):
            destination.sendall(data)
    except (OSError, EOFError, paramiko.SSHException):
        pass
    finally:
        try:
            destination.shutdown(socket.SHUT_WR)
        except (OSError, EOFError, paramiko.SSHException):
            pass


def forward(client, source_address, transport, target_port, slots):
    try:
        with client, transport.open_channel(
            "direct-tcpip", ("127.0.0.1", target_port), source_address, timeout=8
        ) as channel:
            upload = threading.Thread(target=relay, args=(client, channel), daemon=True)
            upload.start()
            relay(channel, client)
    except (OSError, EOFError, paramiko.SSHException):
        pass
    finally:
        slots.release()


def authenticate(transport, username, password):
    try:
        transport.auth_password(username, password, fallback=False)
    except paramiko.BadAuthenticationType:
        raise TunnelError("SSH_PASSWORD_AUTH_UNSUPPORTED") from None
    except paramiko.AuthenticationException:
        raise TunnelError("SSH_AUTH_FAILED" if transport.is_active() else "SSH_TRANSPORT_CLOSED") from None
    except paramiko.SSHException:
        raise TunnelError("SSH_CONNECT_FAILED" if transport.is_active() else "SSH_TRANSPORT_CLOSED") from None
    finally:
        # Paramiko's authentication handler keeps the string unless it is cleared.
        handler = transport.auth_handler
        if handler is not None:
            handler.password = None
    if not transport.is_authenticated():
        raise TunnelError("SSH_AUTH_FAILED")


def restrict_host_algorithm(transport, algorithm):
    options = transport.get_security_options()
    # RSA SHA-2 signature negotiation still returns an ssh-rsa key blob.
    acceptable = {"rsa-sha2-256", "rsa-sha2-512"} if algorithm == "ssh-rsa" else {algorithm}
    options.key_types = tuple(key for key in options.key_types if key in acceptable)
    if not options.key_types:
        raise TunnelError("SSH_HOST_KEY_UNSUPPORTED")


def run():
    lines = control_lines()
    request, algorithm, expected = read_request(lines)
    stopped = threading.Event()
    requests = queue.Queue(maxsize=1)
    toolchains = queue.Queue(maxsize=1)
    batches = queue.Queue(maxsize=1)
    threading.Thread(target=read_control, args=(stopped, requests, toolchains, batches, lines), daemon=True).start()
    with socket.create_connection((request["host"].strip("[]"), request["port"]), timeout=6) as upstream:
        with paramiko.Transport(upstream) as transport:
            transport.banner_timeout = 6
            transport.handshake_timeout = 6
            transport.auth_timeout = 8
            restrict_host_algorithm(transport, algorithm)
            transport.start_client(timeout=7)
            if not transport.initial_kex_done:
                raise TunnelError("SSH_CONNECT_TIMEOUT")
            key = transport.get_remote_server_key()
            if key.get_name() != algorithm or not hmac.compare_digest(key.asbytes(), expected):
                raise TunnelError("SSH_HOST_KEY_CHANGED")
            if stopped.is_set():
                return
            authenticate(transport, request["username"], request.pop("password"))
            if stopped.is_set():
                return
            transport.set_keepalive(20)
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
                if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                    listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
                listener.bind(("127.0.0.1", request["localPort"]))
                listener.listen(16)
                listener.settimeout(0.5)
                print(f"SSH_READY {listener.getsockname()[1]}", flush=True)
                threading.Thread(target=observe_requests, args=(transport, stopped, requests), daemon=True).start()
                threading.Thread(target=toolchain_requests, args=(transport, stopped, toolchains), daemon=True).start()
                threading.Thread(target=batch_requests, args=(transport, stopped, batches), daemon=True).start()
                slots = threading.BoundedSemaphore(32)
                while not stopped.is_set() and transport.is_active():
                    try:
                        client, source_address = listener.accept()
                    except TimeoutError:
                        continue
                    if not slots.acquire(blocking=False):
                        client.close()
                        continue
                    threading.Thread(
                        target=forward, args=(client, source_address, transport, request["targetPort"], slots), daemon=True
                    ).start()
            if not stopped.is_set():
                raise TunnelError("SSH_TRANSPORT_CLOSED")


if __name__ == "__main__":
    try:
        run()
    except Exception as error:
        if isinstance(error, TunnelError):
            code = str(error)
        elif isinstance(error, TimeoutError):
            code = "SSH_CONNECT_TIMEOUT"
        elif isinstance(error, ConnectionRefusedError):
            code = "SSH_CONNECTION_REFUSED"
        elif isinstance(error, (ConnectionResetError, EOFError)):
            code = "SSH_TRANSPORT_CLOSED"
        else:
            code = "SSH_CONNECT_FAILED"
        print(code, file=sys.stderr, flush=True)
        raise SystemExit(1) from None
