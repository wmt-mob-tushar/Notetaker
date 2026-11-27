"""Offline Whisper via faster-whisper (CTranslate2, int8). Multilingual; the local route for Hindi."""
import os
import threading

_models, _lock = {}, threading.Lock()


def model(name):
    from faster_whisper import WhisperModel
    with _lock:
        if name not in _models:
            _models[name] = WhisperModel(name, device="auto", compute_type="int8",
                                         cpu_threads=max(4, (os.cpu_count() or 8) // 2))
        return _models[name]


class LocalWhisper:
    name = "whisper"
    label = "Whisper large-v3-turbo (offline)"
    max_chunk = 28.0
    languages = None
    default_model = os.environ.get("LOCAL_WHISPER_MODEL", "large-v3-turbo")
    concurrency = 1           # one heavy model at a time on CPU

    def available(self):
        try:
            import faster_whisper  # noqa: F401
            return True, ""
        except ImportError:
            return False, "faster-whisper not installed"

    def detect_language(self, wav, candidates=None):
        """(lang, probability), restricted to plausible languages so Indian English isn't called Welsh."""
        m = model(os.environ.get("LOCAL_LID_MODEL", "small"))
        _, info = m.transcribe(wav, beam_size=1, vad_filter=True)
        probs = [(l, p) for l, p in (info.all_language_probs or []) if not candidates or l in candidates]
        return max(probs, key=lambda x: x[1]) if probs else (info.language, info.language_probability)

    def transcribe(self, piece, lang, ctx):
        m = model(ctx.get("whisper_model") or self.default_model)
        segs, info = m.transcribe(piece, language=lang, beam_size=5, vad_filter=False, word_timestamps=True,
                                  condition_on_previous_text=False, no_speech_threshold=0.9,
                                  initial_prompt=ctx.get("prompt") or None)
        out = []
        for s in segs:
            if not s.words or (s.no_speech_prob > 0.7 and s.avg_logprob < -1.0):
                continue
            ws = [dict(w=w.word.strip(), s=w.start, e=w.end, p=w.probability) for w in s.words if w.word.strip()]
            if ws:
                out.append((s.text.strip(), ws))
        return lang or info.language, out
