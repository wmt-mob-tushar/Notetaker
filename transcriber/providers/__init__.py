"""Speech-to-text providers.

Every provider exposes:
    name, label, max_chunk (s per request), languages (set or None = many)
    available() -> (bool, reason)
    transcribe(piece_path, lang, ctx) -> (lang_code, [(text, [{w, s, e, p}])])   # times relative to piece
"""
from .groq import Groq
from .sarvam import Sarvam
from .local_whisper import LocalWhisper
from .local_parakeet import LocalParakeet
from .local_indic import LocalIndic

PROVIDERS = {p.name: p for p in (
    Groq("groq_turbo", "whisper-large-v3-turbo", "Groq Whisper large-v3-turbo"),
    Groq("groq", "whisper-large-v3", "Groq Whisper large-v3"),
    Sarvam(),
    LocalParakeet("v2"),
    LocalParakeet("v3"),
    LocalWhisper(),
    LocalIndic(),
)}
CLOUD = ("groq_turbo", "groq", "sarvam")
LOCAL = ("parakeet", "parakeet3", "whisper", "indic")
