"""Multipart POST with polite retries (from ~/Downloads/transcriber)."""
import json
import os
import time
import urllib.error
import urllib.request
import uuid


class ProviderError(RuntimeError):
    def __init__(self, provider, msg, retryable=True):
        super().__init__(f"{provider}: {msg}")
        self.retryable = retryable


def request_json(url, headers, data=None, method="POST", timeout=120):
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(url, data=body, method=method,
                                 headers={**headers, "Content-Type": "application/json", "User-Agent": "wmt-notetaker/0.1"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read() or b"{}")


def post_multipart(url, headers, fields, file_path, provider, on_msg=None, attempts=4):
    boundary = uuid.uuid4().hex
    body = [f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields]
    ext = os.path.splitext(file_path)[1].lstrip(".")
    with open(file_path, "rb") as f:
        data = f.read()
    body.append(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.{ext}"\r\n'
                f'Content-Type: audio/{ext}\r\n\r\n'.encode() + data + b"\r\n")
    body.append(f"--{boundary}--\r\n".encode())
    payload = b"".join(body)
    for attempt in range(attempts):
        req = urllib.request.Request(url, data=payload, method="POST", headers={
            **headers, "Content-Type": f"multipart/form-data; boundary={boundary}", "User-Agent": "wmt-notetaker/0.1"})
        try:
            with urllib.request.urlopen(req, timeout=600) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            text = e.read().decode(errors="replace")
            try:
                err = json.loads(text).get("error") or {}
                text = err.get("message", text) if isinstance(err, dict) else str(err)
            except Exception:
                pass
            if e.code in (401, 403):
                raise ProviderError(provider, f"API key rejected ({e.code})", retryable=False)
            if e.code == 413:
                raise ProviderError(provider, "file too large", retryable=False)
            if e.code == 429 or e.code >= 500:
                if attempt == attempts - 1:
                    raise ProviderError(provider, f"busy/rate-limited ({e.code}): {text[:200]}")
                wait = float(e.headers.get("retry-after") or 0) or min(30, 4 * 2 ** attempt)
                if on_msg:
                    on_msg(f"{provider} rate-limited — retrying in {wait:.0f}s")
                time.sleep(wait)
                continue
            raise ProviderError(provider, f"error {e.code}: {text[:300]}", retryable=False)
        except urllib.error.URLError as e:
            if attempt == attempts - 1:
                raise ProviderError(provider, f"unreachable: {e.reason}")
            time.sleep(3)
    raise ProviderError(provider, "failed")
