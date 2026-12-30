"""Run the MXPilot toolchain setup on one connected Linux host."""

import base64
from contextlib import contextmanager
import fcntl
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


PACKAGES = {
    "codex": {
        "version": "0.167.2",
        "version_text": "codex-cli 0.167.2",
        "url": "https://registry.npmjs.org/@openai/codex/-/codex-0.167.2-linux-x64.tgz",
        "archive_digest": "2Rw3VkWonMxwCSgOw+NkiKLOuOzyoQNWmxU7x8GniesdMfhKc4asNqOzTgQwJLKCrSlPc4/6fYTaH7fYcuGWGQ==",
        "binary_digest": "a9672d0fa0dd8fcf8cad136fa0d056b914bc046f5ac3d78f4a5cf390655af56b",
    },
    "claude": {
        "version": "2.1.322",
        "version_text": "2.1.322 (Claude Code)",
        "url": "https://registry.npmjs.org/@anthropic-ai/claude-code-linux-x64/-/claude-code-linux-x64-2.1.322.tgz",
        "archive_digest": "0DoaNAXLWCYYIGachWBCkTUsS8dOOgvk4R2fFKdrLejO9XlRTwaWUMD9ONdDmv0csdpwxj4qLUN6zWMaG2Sz6g==",
        "binary_digest": "bfb3703ad5380242328459bc62ada4bde8ae7ba57c6e1eeadb9c00e08874c478",
    },
}
CODEX_RUNTIME = {
    "codex-code-mode-host": "007c62795a7215c27ee85486ecb95e714b33118a2d18c6d7b09b0d9793c72ff4",
    "bwrap": "7df960565a0dece99240ea4b9d0e011307817f9f3b73176c7b71fda44fe84765",
    "rg": "e62198eb19b136b88c330af83647b5a962cb99b6b1f066758568f12de1974849",
}
INPUT_LIMIT = 8192
ARCHIVE_LIMIT = 250_000_000
BINARY_LIMIT = 350_000_000
RESPONSE_LIMIT = 256_000
MARKER = "MXPILOT_OK"
PROMPT = "Reply with exactly MXPILOT_OK and nothing else."
CODEX_REASONING_EFFORT = "high"


class SetupError(Exception):
    """A known error with a credential-free machine-readable code."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


@contextmanager
def deadline(seconds, code):
    def expired(*_):
        raise SetupError(code)

    original = signal.signal(signal.SIGALRM, expired)
    signal.alarm(seconds)
    try:
        yield
    finally:
        signal.alarm(0)
        signal.signal(signal.SIGALRM, original)


def safe_url(value, provider):
    if not isinstance(value, str) or len(value) > 512 or not re.fullmatch(r"[\x21-\x7e]+", value):
        raise SetupError("TOOLCHAIN_INPUT_INVALID")
    try:
        parsed = urlsplit(value)
        port = parsed.port
    except ValueError as error:
        raise SetupError("TOOLCHAIN_INPUT_INVALID") from error
    if (parsed.scheme != "https" or not parsed.hostname or not parsed.netloc
            or parsed.username is not None or parsed.password is not None
            or parsed.query or parsed.fragment or "?" in value or "#" in value
            or not re.fullmatch(r"[A-Za-z0-9.:[\]-]+", parsed.netloc)
            or not re.fullmatch(r"(?:/[A-Za-z0-9._~/-]*)?", parsed.path)
            or {"..", "."}.intersection(parsed.path.split("/"))
            or port == 0):
        raise SetupError("TOOLCHAIN_INPUT_INVALID")
    path = parsed.path.rstrip("/")
    if provider == "claude" and path.endswith("/v1"):
        path = path[:-3]
    if provider == "codex" and not path:
        path = "/v1"
    return urlunsplit(("https", parsed.netloc.lower(), path, "", ""))


def valid_key(value):
    return isinstance(value, str) and re.fullmatch(r"[\x21-\x7e]{8,2048}", value) is not None


def hash_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_version(binary, package):
    with tempfile.TemporaryFile() as output:
        verified = subprocess.run(
            [str(binary), "--version"], stdout=output, stderr=subprocess.DEVNULL, timeout=10,
        )
        output.seek(0)
        return verified.returncode == 0 and output.read(256).strip() == package["version_text"].encode()


def download_package(package, archive):
    try:
        with deadline(120, "TOOLCHAIN_DOWNLOAD_TIMEOUT"):
            url = Request(package["url"], headers={"User-Agent": "MXPilot-toolchain/1"})
            with build_opener(NoRedirect).open(url, timeout=25) as source, archive.open("wb") as target:
                digest = hashlib.sha512()
                received = 0
                for chunk in iter(lambda: source.read(1024 * 1024), b""):
                    received += len(chunk)
                    if received > ARCHIVE_LIMIT:
                        raise SetupError("TOOLCHAIN_ARCHIVE_INVALID")
                    target.write(chunk)
                    digest.update(chunk)
                if base64.b64encode(digest.digest()).decode("ascii") != package["archive_digest"]:
                    raise SetupError("TOOLCHAIN_HASH_MISMATCH")
    except (URLError, TimeoutError) as error:
        raise SetupError("TOOLCHAIN_DOWNLOAD_FAILED") from error


def install(root, provider, package):
    binary = root / provider
    files = {provider: package["binary_digest"]}
    if provider == "codex":
        files.update(CODEX_RUNTIME)
    if (all((root / name).is_file() and not (root / name).is_symlink()
            and os.access(root / name, os.X_OK) and hash_file(root / name) == digest
            for name, digest in files.items()) and verify_version(binary, package)):
        return binary
    with tempfile.TemporaryDirectory(prefix="install-", dir=root) as temporary:
        temp = Path(temporary)
        archive = temp / "package.tgz"
        candidate = temp / provider
        download_package(package, archive)
        with deadline(20, "TOOLCHAIN_ARCHIVE_TIMEOUT"):
            with tarfile.open(archive, "r:gz") as bundle:
                extracted = set()
                for member in bundle:
                    name = Path(member.name).name
                    if name not in files:
                        continue
                    if name in extracted or not member.isfile() or not 0 < member.size <= BINARY_LIMIT:
                        raise SetupError("TOOLCHAIN_ARCHIVE_INVALID")
                    target_path = temp / name
                    with bundle.extractfile(member) as source, target_path.open("xb") as target:
                        shutil.copyfileobj(source, target)
                    if hash_file(target_path) != files[name]:
                        raise SetupError("TOOLCHAIN_HASH_MISMATCH")
                    target_path.chmod(0o700)
                    extracted.add(name)
                if extracted != set(files):
                    raise SetupError("TOOLCHAIN_ARCHIVE_INVALID")
        if not verify_version(candidate, package):
            raise SetupError("TOOLCHAIN_VERSION_UNVERIFIED")
        for name in files.keys() - {provider}:
            (temp / name).replace(root / name)
        candidate.replace(binary)
    return binary


def read_object(path):
    try:
        if path.is_symlink() or path.stat().st_size > RESPONSE_LIMIT:
            return {}
        result = json.loads(path.read_text(encoding="utf-8"))
        return result if isinstance(result, dict) else {}
    except (OSError, ValueError):
        return {}


def atomic_text(path, content):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as temporary:
        temporary.write(content)
    Path(temporary.name).replace(path)


def managed_dir(path):
    if path.is_symlink():
        raise SetupError("TOOLCHAIN_PROFILE_PATH_INVALID")
    path.mkdir(parents=True, exist_ok=True)
    path.chmod(0o700)


def previous_codex_url(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > RESPONSE_LIMIT:
        return None
    text = path.read_text(encoding="utf-8")
    provider = re.search(r'^model_provider\s*=\s*"custom"\s*$', text, re.MULTILINE)
    table = re.search(r"^\[model_providers\.custom\][^\r\n]*\r?\n([^\[]*)", text, re.MULTILINE)
    if provider and table:
        value = re.search(r'^base_url\s*=\s*("[^"\r\n]+")\s*$', table[1], re.MULTILINE)
        if value:
            return json.loads(value[1])
    return None


def reuse_key(profile, provider, endpoint):
    if provider == "codex":
        previous = previous_codex_url(profile / "config.toml")
        key = read_object(profile / "auth.json").get("OPENAI_API_KEY")
    else:
        environment = read_object(profile / "settings.json").get("env")
        environment = environment if isinstance(environment, dict) else {}
        previous = environment.get("ANTHROPIC_BASE_URL")
        key = environment.get("ANTHROPIC_AUTH_TOKEN") or environment.get("ANTHROPIC_API_KEY")
    if not valid_key(key) or not previous:
        raise SetupError("TOOLCHAIN_CREDENTIAL_REQUIRED")
    if safe_url(previous, provider) != endpoint:
        raise SetupError("TOOLCHAIN_CREDENTIAL_REQUIRED")
    return key


def configure_codex(binary, profile, endpoint, model, key, supplied_key):
    config = (
        'model_provider = "custom"\n'
        f"model = {json.dumps(model)}\n"
        f"review_model = {json.dumps(model)}\n"
        f"model_reasoning_effort = {json.dumps(CODEX_REASONING_EFFORT)}\n"
        'disable_response_storage = true\n'
        'cli_auth_credentials_store = "file"\n\n'
        '[model_providers.custom]\n'
        'name = "OpenAI"\n'
        f"base_url = {json.dumps(endpoint)}\n"
        'wire_api = "responses"\n'
        'requires_openai_auth = true\n'
    )
    # Import into a staging profile so the current credentials survive login failure.
    with tempfile.TemporaryDirectory(prefix="configure-", dir=profile.parent) as directory:
        staging = Path(directory)
        atomic_text(staging / "config.toml", config)
        env = {**os.environ, "CODEX_HOME": directory}
        env.pop("OPENAI_API_KEY", None)
        if supplied_key:
            login = subprocess.run(
                [str(binary), "login", "--with-api-key"], cwd=directory, env=env,
                input=key + "\n", text=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20,
            )
            if login.returncode:
                raise SetupError("TOOLCHAIN_CREDENTIAL_IMPORT_FAILED")
        else:
            atomic_text(staging / "auth.json", (profile / "auth.json").read_text(encoding="utf-8"))
        auth = read_object(staging / "auth.json")
        status = subprocess.run(
            [str(binary), "login", "status"], cwd=directory, env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10,
        )
        if status.returncode or auth.get("OPENAI_API_KEY") != key:
            raise SetupError("TOOLCHAIN_CONFIG_UNVERIFIED")
        # Remove the old auth before changing endpoints so interruption cannot send it to a new host.
        if supplied_key:
            (profile / "auth.json").unlink(missing_ok=True)
        (staging / "config.toml").replace(profile / "config.toml")
        if supplied_key:
            (staging / "auth.json").replace(profile / "auth.json")


def claude_key_field(endpoint):
    return "ANTHROPIC_API_KEY" if urlsplit(endpoint).hostname == "api.anthropic.com" else "ANTHROPIC_AUTH_TOKEN"


def configure_claude(profile, endpoint, model, key):
    settings = {
        "model": model,
        "env": {
            "ANTHROPIC_BASE_URL": endpoint,
            claude_key_field(endpoint): key,
            "DISABLE_NON_ESSENTIAL_MODEL_CALLS": "1",
        },
    }
    path = profile / "settings.json"
    atomic_text(path, json.dumps(settings, indent=2) + "\n")
    if read_object(path) != settings:
        raise SetupError("TOOLCHAIN_CONFIG_UNVERIFIED")


def response_text(provider, payload):
    if provider == "codex":
        return "".join(
            chunk["text"] for item in payload["output"] if item["type"] == "message"
            for chunk in item["content"] if chunk["type"] == "output_text"
        )
    return "".join(chunk["text"] for chunk in payload["content"] if chunk["type"] == "text")


def stream_text(response):
    remaining = RESPONSE_LIMIT
    event_data = []
    deltas = []
    while remaining > 0:
        raw = response.readline(remaining + 1)
        remaining -= len(raw)
        if not raw or remaining < 0:
            break
        line = raw.rstrip(b"\r\n")
        if line.startswith(b"data:"):
            event_data.append(line[5:].lstrip(b" "))
        elif not line and event_data:
            event = json.loads(b"\n".join(event_data))
            event_data.clear()
            if event["type"] == "response.output_text.delta":
                deltas.append(event["delta"])
            elif event["type"] == "response.completed":
                payload = event["response"]
                return response_text("codex", payload) if payload.get("output") else "".join(deltas)
            elif event["type"] in ("response.failed", "response.incomplete", "error"):
                raise SetupError("TOOLCHAIN_MODEL_REJECTED")
    raise SetupError("TOOLCHAIN_MODEL_RESPONSE_INVALID")


def model_probe(provider, endpoint, model, key):
    headers = {"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "MXPilot-toolchain/1"}
    if provider == "codex":
        url = endpoint + "/responses"
        headers["Authorization"] = "Bearer " + key
        headers["Accept"] = "text/event-stream, application/json"
        body = {"model": model, "input": PROMPT, "store": False, "stream": True,
                "reasoning": {"effort": CODEX_REASONING_EFFORT}, "max_output_tokens": 1024}
    else:
        url = endpoint + "/v1/messages"
        headers["anthropic-version"] = "2023-06-01"
        if claude_key_field(endpoint) == "ANTHROPIC_API_KEY":
            headers["x-api-key"] = key
        else:
            headers["Authorization"] = "Bearer " + key
        body = {"model": model, "messages": [{"role": "user", "content": PROMPT}], "max_tokens": 64}
    try:
        request = Request(url, data=json.dumps(body).encode("utf-8"), headers=headers)
        with deadline(50, "TOOLCHAIN_MODEL_TIMEOUT"):
            with build_opener(NoRedirect).open(request, timeout=40) as response:
                if provider == "codex" and response.headers.get_content_type() == "text/event-stream":
                    text = stream_text(response)
                else:
                    answer = response.read(RESPONSE_LIMIT + 1)
                    if len(answer) > RESPONSE_LIMIT:
                        raise SetupError("TOOLCHAIN_MODEL_RESPONSE_INVALID")
                    text = response_text(provider, json.loads(answer))
    except HTTPError as error:
        if error.code in {401, 403}:
            code = "TOOLCHAIN_MODEL_AUTH_REJECTED"
        elif error.code == 429 or 500 <= error.code <= 599:
            code = "TOOLCHAIN_MODEL_UNAVAILABLE"
        else:
            code = "TOOLCHAIN_MODEL_REJECTED"
        raise SetupError(code) from error
    except (TimeoutError, URLError) as error:
        code = "TOOLCHAIN_MODEL_TIMEOUT" if isinstance(error, TimeoutError) or isinstance(
            getattr(error, "reason", None), TimeoutError,
        ) else "TOOLCHAIN_MODEL_NETWORK_ERROR"
        raise SetupError(code) from error
    except (ValueError, TypeError, KeyError, AttributeError) as error:
        raise SetupError("TOOLCHAIN_MODEL_RESPONSE_INVALID") from error
    if text.strip() != MARKER:
        raise SetupError("TOOLCHAIN_MODEL_RESPONSE_INVALID")


def run_setup(request, result):
    if not isinstance(request, dict) or set(request) - {"provider", "base_url", "model", "api_key"}:
        raise SetupError("TOOLCHAIN_INPUT_INVALID")
    provider = request.get("provider")
    model = request.get("model")
    key = request.get("api_key")
    if (provider not in ("codex", "claude") or not isinstance(model, str)
            or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:/@+\-]{0,127}", model)
            or (key is not None and not valid_key(key))):
        raise SetupError("TOOLCHAIN_INPUT_INVALID")
    endpoint = safe_url(request.get("base_url"), provider)
    result.update(provider=provider, model=model)
    if (platform.system(), platform.machine()) != ("Linux", "x86_64"):
        raise SetupError("TOOLCHAIN_HOST_UNSUPPORTED")
    os.umask(0o077)
    parent = Path.home() / ".local/share/mxpilot"
    managed_dir(parent)
    root = parent / provider
    managed_dir(root)
    lock_fd = os.open(root / "bootstrap.lock", os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(lock_fd, "a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise SetupError("TOOLCHAIN_BUSY") from error
        package = PACKAGES[provider]
        binary = install(root, provider, package)
        result.update(installed=True, version=package["version"])
        profile = root / "profile"
        managed_dir(profile)
        supplied_key = key is not None
        if not supplied_key:
            key = reuse_key(profile, provider, endpoint)
        if provider == "codex":
            configure_codex(binary, profile, endpoint, model, key, supplied_key)
        else:
            configure_claude(profile, endpoint, model, key)
        result["configured"] = True
        model_probe(provider, endpoint, model, key)
        result["model_verified"] = True


def main():
    result = {"provider": None, "version": None, "installed": False, "configured": False,
              "model_verified": False, "model": None}
    try:
        raw = sys.stdin.buffer.read(INPUT_LIMIT + 1)
        if len(raw) > INPUT_LIMIT:
            raise SetupError("TOOLCHAIN_INPUT_INVALID")
        run_setup(json.loads(raw), result)
    except SetupError as error:
        result["code"] = str(error)
    except subprocess.TimeoutExpired:
        result["code"] = "TOOLCHAIN_CLI_TIMEOUT"
    except (ValueError, TypeError, RecursionError):
        result["code"] = "TOOLCHAIN_INPUT_INVALID"
    except (OSError, EOFError, tarfile.TarError):
        result["code"] = "TOOLCHAIN_SETUP_FAILED"
    print(json.dumps(result, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
