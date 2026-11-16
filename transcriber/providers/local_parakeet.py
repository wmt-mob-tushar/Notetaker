"""Offline NVIDIA Parakeet-TDT 0.6B v2 (English) / v3 (European) via onnx-asr (ONNX Runtime, int8).

Very fast on CPU. NOT Hindi/Gujarati — those go to Sarvam.
Weights: CC-BY-4.0 (NVIDIA).
"""
import threading
from .text import sentences

_models, _lock = {}, threading.Lock()
LANGS = {"en", "de", "fr", "es", "it", "pt", "nl", "pl", "ru", "uk", "cs", "sk", "ro", "hu", "bg", "hr",
         "sl", "sv", "da", "fi", "et", "lv", "lt", "el", "mt"}


def get(model_name):
    import onnx_asr
    with _lock:
        if model_name not in _models:
            _models[model_name] = onnx_asr.load_model(model_name, quantization="int8").with_timestamps()
        return _models[model_name]


def words_from_tokens(tokens, stamps, end):
    """Merge SentencePiece tokens (word starts begin with a space/▁) into timed words."""
    words = []
    for i, (tok, t) in enumerate(zip(tokens, stamps)):
        nxt = stamps[i + 1] if i + 1 < len(stamps) else end
        starts = tok.startswith((" ", "▁")) or not words
        piece = tok.replace("▁", " ")
        if starts:
            words.append(dict(w=piece.strip(), s=float(t), e=float(nxt), p=0.95))
        else:
            words[-1]["w"] += piece.strip()
            words[-1]["e"] = float(nxt)
    return [w for w in words if w["w"]]


class LocalParakeet:
    """v2 = English-only (best English accuracy); v3 = 25 European languages."""
    max_chunk = 28.0
    concurrency = 2

    def __init__(self, version="v2"):
        self.version = version
        self.name = "parakeet" if version == "v2" else "parakeet3"
        self.model_name = f"nemo-parakeet-tdt-0.6b-{version}"
        self.languages = {"en"} if version == "v2" else LANGS
        self.label = f"Parakeet TDT 0.6B {version} (offline" + (", English)" if version == "v2" else ", European)")

    def available(self):
        try:
            import onnx_asr  # noqa: F401
            return True, ""
        except ImportError:
            return False, "onnx-asr not installed (pip install 'onnx-asr[cpu,hub]')"

    def transcribe(self, piece, lang, ctx):
        r = get(self.model_name).recognize(piece)
        if not (r.text or "").strip():
            return lang or "en", []
        if r.tokens and r.timestamps:
            ws = words_from_tokens(r.tokens, r.timestamps, ctx.get("piece_duration") or r.timestamps[-1] + 0.5)
        else:
            from .text import spread
            ws = spread(r.text.split(), 0.0, ctx.get("piece_duration") or 28.0)
        return lang or "en", sentences(ws)
