"""Sarvam AI saaras (cloud). Best for Gujarati, Hindi and code-mixed Indian speech.

REST /speech-to-text takes ≤30 s per request → 28 s chunks.
Batch API (≤2 h/file) adds speaker diarization → used for in-person recordings.
"""
import json
import os
import time
import urllib.request
from .http import post_multipart, request_json, ProviderError
from .text import spread, sentences

BASE = "https://api.sarvam.ai"
LANGS = {"as", "bn", "brx", "doi", "en", "gu", "hi", "kn", "kok", "ks", "mai", "ml", "mni",
         "mr", "ne", "or", "pa", "sa", "sat", "sd", "ta", "te", "ur"}


def sarvam_code(lang):
    return {"or": "od-IN"}.get(lang, f"{lang}-IN") if lang else "unknown"


def from_sarvam(code, fallback=None):
    c = (code or "").split("-")[0].lower() or fallback
    return {"od": "or"}.get(c, c)


class Sarvam:
    name = "sarvam"
    label = "Sarvam saaras:v4"
    max_chunk = 28.0
    languages = LANGS
    model = "saaras:v4"

    def key(self):
        return os.environ.get("SARVAM_API_KEY", "").strip()

    def available(self):
        return (True, "") if self.key() else (False, "SARVAM_API_KEY not set")

    def transcribe(self, piece, lang, ctx):
        if not self.key():
            raise ProviderError("Sarvam", "no API key", retryable=False)
        fields = [("model", self.model), ("language_code", sarvam_code(lang if lang in LANGS else None)),
                  ("with_timestamps", "true")]
        terms = [t.strip()[:64] for t in (ctx.get("prompt") or "").split(",") if t.strip()]
        if len(terms) > 1:
            fields.append(("keyterms", json.dumps(terms[:50])))
        r = post_multipart(f"{BASE}/speech-to-text", {"api-subscription-key": self.key()}, fields, piece,
                           "Sarvam", ctx.get("on_msg"))
        code = from_sarvam(r.get("language_code"), lang)
        sil = ctx.get("piece_silences") or []
        dur = ctx.get("piece_duration") or 28.0
        ts = r.get("timestamps") or {}
        phrases = list(zip(ts.get("words") or [], ts.get("start_time_seconds") or [], ts.get("end_time_seconds") or []))
        if not phrases and (r.get("transcript") or "").strip():
            phrases = [(r["transcript"], 0.0, dur)]
        segs = []
        for text, p0, p1 in phrases:
            toks = text.split()
            if toks:
                segs += sentences(spread(toks, p0, p1, sil))
        return code, segs

    # ---- batch + diarization (in-person) -------------------------------------------------
    def diarize(self, wav_path, lang, num_speakers=None, on_msg=None):
        """Run a Sarvam batch job with diarization. Returns (lang, [(speaker, text, s, e)])."""
        h = {"api-subscription-key": self.key()}
        params = {"model": self.model, "language_code": sarvam_code(lang if lang in LANGS else None),
                  "with_diarization": True, "with_timestamps": True}
        if num_speakers:
            params["num_speakers"] = int(num_speakers)
        job = request_json(f"{BASE}/speech-to-text/job/v1", h, {"job_parameters": params})
        jid = job["job_id"]
        name = os.path.basename(wav_path)
        up = request_json(f"{BASE}/speech-to-text/job/v1/upload-files", h, {"job_id": jid, "files": [name]})
        url = (up.get("upload_urls") or {}).get(name, {}).get("file_url")
        if not url:
            raise ProviderError("Sarvam", f"no upload URL in {list(up)}", retryable=False)
        with open(wav_path, "rb") as f:
            req = urllib.request.Request(url, data=f.read(), method="PUT",
                                         headers={"x-ms-blob-type": "BlockBlob", "Content-Type": "audio/wav"})
            urllib.request.urlopen(req, timeout=600).read()
        request_json(f"{BASE}/speech-to-text/job/v1/{jid}/start", h, {})
        deadline = time.time() + 3600
        while time.time() < deadline:
            st = request_json(f"{BASE}/speech-to-text/job/v1/{jid}/status", h, method="GET")
            state = st.get("job_state")
            if on_msg:
                on_msg(f"Sarvam diarization: {state}")
            if state == "Completed":
                outs = [o["file_name"] for d in st.get("job_details", []) for o in d.get("outputs", [])]
                dl = request_json(f"{BASE}/speech-to-text/job/v1/download-files", h, {"job_id": jid, "files": outs})
                res = []
                out_lang = lang
                for _, info in (dl.get("download_urls") or {}).items():
                    data = json.loads(urllib.request.urlopen(info["file_url"], timeout=120).read())
                    out_lang = from_sarvam(data.get("language_code"), lang)
                    for e in (data.get("diarized_transcript") or {}).get("entries", []):
                        res.append((f"Speaker {int(e.get('speaker_id', 0)) + 1}", e["transcript"],
                                    float(e["start_time_seconds"]), float(e["end_time_seconds"])))
                return out_lang, res
            if state == "Failed":
                raise ProviderError("Sarvam", f"batch job failed: {json.dumps(st)[:300]}", retryable=False)
            time.sleep(5)
        raise ProviderError("Sarvam", "batch job timed out")
