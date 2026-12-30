"""Bounded public-source HTTP client with conditional cache and truthful fallback."""
import hashlib
import json
from pathlib import Path
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from .store import now

ALLOWED_HOSTS = {"api.github.com", "export.arxiv.org", "huggingface.co"}


class PublicHTTP:
    def __init__(self, cache, timeout=18):
        self.cache = Path(cache)
        self.cache.mkdir(parents=True, exist_ok=True)
        self.timeout = timeout
        self.observations = []

    def get(self, url, accept="application/json", max_bytes=1_500_000, ttl=900):
        if urlsplit(url).hostname not in ALLOWED_HOSTS or urlsplit(url).scheme != "https":
            raise ValueError("Public research URL is outside configured providers")
        key = hashlib.sha256(url.encode()).hexdigest()
        path = self.cache/(key+".json")
        try:
            saved = json.loads(path.read_text())
        except (OSError, ValueError):
            saved = None
        if saved and time.time()-saved["saved_epoch"] < ttl:
            self.observations.append({"url": url, "status": "cache", "observed_at": saved["observed_at"], "cache_age_seconds": round(time.time()-saved["saved_epoch"])})
            return saved["body"]
        headers = {"User-Agent": "MXPilot-public-research/0.2 (+local migration evaluation)", "Accept": accept}
        if saved and saved.get("etag"):
            headers["If-None-Match"] = saved["etag"]
        try:
            with urlopen(Request(url, headers=headers), timeout=self.timeout) as response:
                if urlsplit(response.url).hostname not in ALLOWED_HOSTS:
                    raise ValueError("Unexpected research redirect")
                raw = response.read(max_bytes+1)
                if len(raw) > max_bytes:
                    raise ValueError("Public response exceeds byte budget")
                body = raw.decode("utf-8")
                entry = {"body": body, "observed_at": now(), "saved_epoch": time.time(), "etag": response.headers.get("ETag")}
                path.write_text(json.dumps(entry))
                self.observations.append({"url": url, "status": "live", "observed_at": entry["observed_at"], "bytes": len(raw),
                                          "rate_remaining": response.headers.get("X-RateLimit-Remaining")})
                return body
        except HTTPError as exc:
            if exc.code == 304 and saved:
                saved["saved_epoch"] = time.time()
                path.write_text(json.dumps(saved))
                self.observations.append({"url": url, "status": "revalidated", "observed_at": saved["observed_at"], "checked_at": now()})
                return saved["body"]
            error = f"HTTP {exc.code}"
            if exc.code in [403, 429]:
                error += "; provider rate limit or access policy"
        except (OSError, URLError, ValueError) as exc:
            error = type(exc).__name__+": "+str(exc)[:180]
        self.observations.append({"url": url, "status": "stale-cache" if saved else "failed", "error": error,
                                  "observed_at": saved["observed_at"] if saved else None, "checked_at": now()})
        if saved:
            return saved["body"]
        raise RuntimeError(error)

    def json(self, url, **kwargs):
        return json.loads(self.get(url, **kwargs))
