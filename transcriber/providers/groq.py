"""Groq Whisper (cloud). Best for English + Hindi. ~$0.111/h (large-v3), $0.04/h (turbo)."""
import os
from .http import post_multipart, ProviderError
from .text import align, lang_code, norm

URL = "https://api.groq.com/openai/v1/audio/transcriptions"


class Groq:
    max_chunk = 600.0          # 10-min FLAC mono 16k ≈ 10 MB < 25 MB limit
    languages = None

    def __init__(self, name="groq_turbo", model="whisper-large-v3-turbo", label="Groq Whisper turbo"):
        self.name, self.model, self.label = name, model, label

    def key(self):
        return os.environ.get("GROQ_API_KEY", "").strip()

    def available(self):
        return (True, "") if self.key() else (False, "GROQ_API_KEY not set")

    def transcribe(self, piece, lang, ctx):
        if not self.key():
            raise ProviderError("Groq", "no API key", retryable=False)
        fields = [("model", self.model), ("temperature", "0"),
                  ("response_format", "verbose_json"),
                  ("timestamp_granularities[]", "word"), ("timestamp_granularities[]", "segment")]
        if lang:
            fields.append(("language", lang))
        if ctx.get("prompt"):
            fields.append(("prompt", ctx["prompt"][:400]))
        r = post_multipart(URL, {"Authorization": f"Bearer {self.key()}"}, fields, piece, "Groq", ctx.get("on_msg"))
        out_lang = lang_code(r.get("language")) or lang
        words = [w for w in (r.get("words") or []) if norm(w["word"])]
        segs, k = [], 0
        for s in r.get("segments") or []:
            toks = s["text"].split()
            ws, k = align(toks, words, k, s["start"], s["end"])
            if s.get("no_speech_prob", 0) > 0.7 and s.get("avg_logprob", 0) < -1.0:
                continue
            if ws:
                segs.append((s["text"].strip(), ws))
        return out_lang, segs
