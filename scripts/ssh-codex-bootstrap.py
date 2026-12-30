"""Install and verify the MXPilot Codex profile over a pinned SSH connection."""

import argparse
import getpass
from pathlib import Path
import shlex
import sys
from urllib.parse import urlsplit
from uuid import uuid4

import paramiko


REMOTE_BOOTSTRAP = r'''
import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
from datetime import datetime, timezone

VERSION = "0.167.2"
MODEL = "gpt-6.2-sol"
BASE_URL = sys.argv[3]
PACKAGE = "https://registry.npmjs.org/@openai/codex/-/codex-0.167.2-linux-x64.tgz"
SHA512 = "2Rw3VkWonMxwCSgOw+NkiKLOuOzyoQNWmxU7x8GniesdMfhKc4asNqOzTgQwJLKCrSlPc4/6fYTaH7fYcuGWGQ=="


def emit(stage, status, **details):
    print(json.dumps({
        "stage": stage, "status": status,
        "observed_at": datetime.now(timezone.utc).isoformat(),
        **details,
    }), flush=True)


def invoke(args, **options):
    return subprocess.run(args, capture_output=True, text=True, **options)


def install(binary, archive_path):
    if binary.is_file():
        check = invoke([binary, "--version"], timeout=15)
        if check.returncode == 0 and check.stdout.strip() == f"codex-cli {VERSION}":
            return
    with tempfile.TemporaryDirectory(prefix="install-", dir=binary.parent) as temp:
        if archive_path:
            archive = Path(archive_path)
        else:
            archive = Path(temp) / "codex.tgz"
            download = invoke([
                "curl", "--fail", "--silent", "--show-error", "--proto", "=https",
                "--max-time", "180", "--output", archive, PACKAGE,
            ], timeout=185)
            if download.returncode:
                emit("install", "diagnostic", downloader_exit_code=download.returncode)
                raise RuntimeError("CODEX_DOWNLOAD_FAILED")
        digest = hashlib.sha512()
        with archive.open("rb") as handle:
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                digest.update(chunk)
        if base64.b64encode(digest.digest()).decode() != SHA512:
            raise RuntimeError("CODEX_ARCHIVE_DIGEST_MISMATCH")
        candidate = Path(temp) / "codex"
        with tarfile.open(archive, "r:gz") as package:
            matches = [
                member for member in package.getmembers()
                if member.isfile() and Path(member.name).name == "codex"
            ]
            if len(matches) != 1:
                raise RuntimeError("CODEX_ARCHIVE_LAYOUT_INVALID")
            with package.extractfile(matches[0]) as source, candidate.open("wb") as target:
                shutil.copyfileobj(source, target)
        candidate.chmod(0o700)
        check = invoke([candidate, "--version"], timeout=15)
        if check.returncode or check.stdout.strip() != f"codex-cli {VERSION}":
            raise RuntimeError("CODEX_VERSION_UNVERIFIED")
        candidate.replace(binary)


def bootstrap(key, yolo, archive_path):
    if (platform.system(), platform.machine()) != ("Linux", "x86_64"):
        raise RuntimeError("CODEX_HOST_UNSUPPORTED")
    if not key or "\n" in key:
        raise RuntimeError("CODEX_API_KEY_MISSING")
    os.umask(0o077)
    root = Path.home() / ".local/share/mxpilot/codex"
    root.mkdir(parents=True, exist_ok=True)
    with (root / "bootstrap.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        configure(root, key, yolo, archive_path)


def configure(root, key, yolo, archive_path):
    binary = root / "codex"
    profile = root / "profile"
    profile.mkdir(exist_ok=True)
    env = dict(os.environ, CODEX_HOME=str(profile))
    env.pop("OPENAI_API_KEY", None)
    emit("install", "running", expected_version=VERSION)
    install(binary, archive_path)
    emit("install", "succeeded", version=VERSION, path=str(binary))
    profile_config = profile / "config.toml"
    with tempfile.NamedTemporaryFile(mode="w", dir=profile, delete=False) as config:
        config.write(f"""model_provider = "custom"
model = "{MODEL}"
review_model = "{MODEL}"
model_reasoning_effort = "high"
disable_response_storage = true
cli_auth_credentials_store = "file"

[model_providers.custom]
name = "OpenAI"
base_url = "{BASE_URL}"
wire_api = "responses"
requires_openai_auth = true

[sandbox_workspace_write]
network_access = true
""")
    Path(config.name).replace(profile_config)
    login = invoke([binary, "login", "--with-api-key"], input=key + "\n", env=env, timeout=20)
    if login.returncode:
        raise RuntimeError("CODEX_KEY_IMPORT_FAILED")
    status = invoke([binary, "login", "status"], env=env, timeout=15)
    if status.returncode:
        raise RuntimeError("CODEX_LOGIN_STATUS_UNVERIFIED")
    emit("configure", "succeeded", model=MODEL, base_url=BASE_URL,
         path=str(profile_config), auth="api_key_imported")
    with tempfile.TemporaryDirectory(prefix="smoke-", dir=root) as workspace:
        path = Path(workspace)
        result = path / "reply.txt"
        mode = "yolo" if yolo else "workspace-write"
        flags = ["--yolo"] if yolo else ["--sandbox", "workspace-write"]
        command = [
            binary, "exec", *flags, "--ephemeral", "--skip-git-repo-check",
            "-m", MODEL, "-c", "model_providers.custom.request_max_retries=0",
            "-c", "model_providers.custom.stream_max_retries=0",
            "--output-last-message", result,
            "Create a file named mxpilot-smoke.txt in the current directory "
            "containing exactly MXPILOT_CODEX_OK followed by a newline. "
            "Do not read other files. Then reply with only MXPILOT_CODEX_OK.",
        ]
        emit("smoke", "running", mode=mode, timeout_seconds=65)
        try:
            run = invoke(command, env=env, cwd=workspace, timeout=65)
        except subprocess.TimeoutExpired:
            emit("smoke", "failed", mode=mode, code="CODEX_SMOKE_TIMEOUT", retryable=True)
            raise SystemExit(2)
        if run.returncode:
            diagnostic = run.stderr.lower()
            if "401" in diagnostic or "403" in diagnostic or "unauthorized" in diagnostic:
                code = "CODEX_GATEWAY_AUTH_REJECTED"
            elif "503" in diagnostic or "429" in diagnostic:
                code = "CODEX_GATEWAY_UNAVAILABLE"
            elif "error sending request" in diagnostic or "timed out" in diagnostic:
                code = "CODEX_GATEWAY_NETWORK_ERROR"
            else:
                code = "CODEX_EXEC_FAILED"
            emit("smoke", "failed", mode=mode, code=code, cli_exit_code=run.returncode,
                 retryable=code in {"CODEX_GATEWAY_UNAVAILABLE", "CODEX_GATEWAY_NETWORK_ERROR"})
            raise SystemExit(2)
        marker = path / "mxpilot-smoke.txt"
        expected = b"MXPILOT_CODEX_OK\n"
        if not marker.is_file() or marker.read_bytes() != expected or not result.is_file() or result.read_bytes().strip() != expected.strip():
            raise RuntimeError("CODEX_SMOKE_PROOF_MISSING")
        emit("smoke", "succeeded", mode=mode, model=MODEL,
             marker_sha256=hashlib.sha256(expected).hexdigest())


try:
    bootstrap(sys.stdin.read(1024).strip(), sys.argv[1] == "yolo", sys.argv[2])
except BlockingIOError:
    emit("bootstrap", "failed", code="CODEX_BOOTSTRAP_BUSY", retryable=True)
    raise SystemExit(1)
except RuntimeError as error:
    emit("bootstrap", "failed", code=str(error))
    raise SystemExit(1)
except (OSError, subprocess.TimeoutExpired, tarfile.TarError) as error:
    emit("bootstrap", "failed", code="CODEX_BOOTSTRAP_ERROR", error_type=type(error).__name__)
    raise SystemExit(1)
'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("host")
    parser.add_argument("username")
    parser.add_argument("--port", type=int, default=22)
    parser.add_argument("--known-hosts", required=True, type=Path)
    parser.add_argument("--base-url", required=True, help="Trusted HTTPS Responses API endpoint without credentials.")
    parser.add_argument("--archive", type=Path, help="Upload an official npm archive for remote SHA-512 verification.")
    parser.add_argument("--yolo", action="store_true")
    args = parser.parse_args()
    base = urlsplit(args.base_url)
    if (base.scheme != "https" or not base.hostname or base.username is not None or base.password is not None
            or base.query or base.fragment or any(ord(char) <= 32 or char in '"\\' for char in args.base_url)):
        parser.error("--base-url must be an HTTPS URL without credentials, query, fragment, quotes, or whitespace")
    if args.archive and not args.archive.is_file():
        parser.error("the specified archive is not a file")

    password = getpass.getpass("SSH password: ")
    api_key = getpass.getpass("Codex gateway API key: ")
    try:
        with paramiko.SSHClient() as client:
            client.load_host_keys(str(args.known_hosts))
            client.connect(
                args.host, port=args.port, username=args.username, password=password,
                timeout=12, auth_timeout=15, banner_timeout=12,
                allow_agent=False, look_for_keys=False,
            )
            print('{"stage":"ssh","status":"succeeded"}', flush=True)
            if not args.archive:
                return run_bootstrap(client, api_key, args.yolo, "", args.base_url)
            with client.open_sftp() as sftp:
                sftp.get_channel().settimeout(45)
                archive_path = f"/tmp/mxpilot-codex-{uuid4().hex}.tgz"
                try:
                    print('{"stage":"upload_archive","status":"running"}', flush=True)
                    sftp.put(str(args.archive), archive_path)
                    print('{"stage":"upload_archive","status":"succeeded"}', flush=True)
                    return run_bootstrap(client, api_key, args.yolo, archive_path, args.base_url)
                finally:
                    try:
                        sftp.remove(archive_path)
                    except FileNotFoundError:
                        pass
    except (paramiko.SSHException, OSError) as error:
        print(f'{{"stage":"ssh","status":"failed","error_type":"{type(error).__name__}"}}', flush=True)
        return 1


def run_bootstrap(client, api_key, yolo, archive_path, base_url):
    command = shlex.join(["python3", "-c", REMOTE_BOOTSTRAP, "yolo" if yolo else "default", archive_path, base_url])
    stdin, stdout, stderr = client.exec_command(command, timeout=220)
    stdin.write(api_key + "\n")
    stdin.flush()
    stdin.channel.shutdown_write()
    for line in stdout:
        print(line.rstrip(), flush=True)
    if stderr.read():
        print('{"stage":"bootstrap","status":"diagnostic","remote_stderr_omitted":true}', flush=True)
    return stdout.channel.recv_exit_status()


if __name__ == "__main__":
    sys.exit(main())
