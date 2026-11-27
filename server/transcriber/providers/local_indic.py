"""Optional offline Indic model for Gujarati (experimental).

Stock Whisper is weak on Gujarati. Point LOCAL_INDIC_MODEL at a CTranslate2-converted Gujarati/Indic
Whisper fine-tune (e.g. converted from AI4Bharat Vistaar / a Hugging Face Gujarati Whisper) and it is
used through faster-whisper. Convert with:
    ct2-transformers-converter --model <hf-model> --output_dir models/indic-gu --quantization int8
"""
import os
from .local_whisper import LocalWhisper


class LocalIndic(LocalWhisper):
    name = "indic"
    label = "Indic Gujarati model (offline, experimental)"
    languages = {"gu", "hi", "mr"}

    def available(self):
        path = os.environ.get("LOCAL_INDIC_MODEL", "")
        if not path or not os.path.isdir(path):
            return False, "set LOCAL_INDIC_MODEL to a CTranslate2 Gujarati/Indic Whisper model folder"
        return super().available()

    def transcribe(self, piece, lang, ctx):
        return super().transcribe(piece, lang, {**ctx, "whisper_model": os.environ["LOCAL_INDIC_MODEL"]})
