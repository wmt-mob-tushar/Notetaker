"""WMT Notetaker transcriber service (127.0.0.1:8766). Started by the core.

POST /jobs        {out_dir, tracks:[{file, speaker?, speakers_file?, diarize?, num_speakers?}],
                   mode: cloud|local, language: auto|mixed|<code>, prompt?, local_fallback?}  → {id}
GET  /jobs/<id>   status, progress, eta, engines_used, warnings
GET  /engines     availability of groq / sarvam / parakeet / whisper / indic
GET  /estimate?duration=<sec>   seconds each engine would take (from measured benchmarks)
"""
import json
import os
import re
import shutil
import sys
import threading
import uuid
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


def _load_env(path):
    try:
        with open(path) as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    except FileNotFoundError:
        pass


_load_env(os.path.join(HERE, ".env"))
_load_env(os.path.expanduser("~/WMT-Notetaker/.env"))

import router  # noqa: E402
from providers import PROVIDERS  # noqa: E402

JOBS = {}
_sema = threading.Semaphore(int(os.environ.get("MAX_PARALLEL_JOBS", 2)))


def run(job):
    with _sema:
        router.run(job)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body):
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/health":
            return self.send(200, {"ok": True})
        if u.path == "/engines":
            out = {}
            for name, p in PROVIDERS.items():
                ok, why = p.available()
                out[name] = {"label": p.label, "available": ok, "reason": why,
                             "languages": sorted(p.languages) if p.languages else "many",
                             "offline": name not in ("groq", "sarvam")}
            return self.send(200, out)
        if u.path == "/estimate":
            d = float(parse_qs(u.query).get("duration", ["0"])[0] or 0)
            return self.send(200, {"duration": d, "seconds": router.estimate(d), "measured": os.path.exists(router.BENCH)})
        m = re.fullmatch(r"/jobs/([\w-]+)", u.path)
        if m and m.group(1) in JOBS:
            return self.send(200, JOBS[m.group(1)].view())
        self.send(404, {"error": "not found"})

    def do_POST(self):
        u = urlparse(self.path)
        if u.path != "/jobs":
            return self.send(404, {"error": "not found"})
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0)) or 2) or b"{}")
        except ValueError:
            return self.send(400, {"error": "bad json"})
        if not body.get("out_dir") or not body.get("tracks"):
            return self.send(400, {"error": "out_dir and tracks are required"})
        jid = uuid.uuid4().hex[:12]
        job = router.Job(jid, body)
        JOBS[jid] = job
        threading.Thread(target=run, args=(job,), daemon=True).start()
        self.send(200, {"id": jid})


if __name__ == "__main__":
    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg is required")
    port = int(os.environ.get("TRANSCRIBER_PORT", 8766))
    print(f"WMT transcriber on http://127.0.0.1:{port}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
