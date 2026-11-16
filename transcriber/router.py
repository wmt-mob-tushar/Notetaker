"""Hybrid language-aware routing with per-chunk fallback, parallel chunks and live ETA.

Detection: Groq turbo on up to three short speech samples, majority vote (fractions of a cent;
more reliable than local Whisper LID, which mislabels Indian English e.g. as Welsh).
Local mode uses offline Whisper LID restricted to plausible languages.

  mode=hybrid (default)                     mode=cloud                 mode=local (offline)
  en            → Parakeet v2 (local)       Groq large-v3              Parakeet v2
  European      → Parakeet v3 (local)       Groq large-v3              Parakeet v3
  hi / Indian   → Sarvam saaras:v4          Sarvam                     Indic model (gu) / Whisper
  anything else → Groq turbo                Groq large-v3              Whisper

language=mixed (or samples disagree): the audio is split into ~2-minute sections and each
section is detected and routed on its own.
"""
import json
import os
import shutil
import tempfile
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed

import audio
import speakers
from providers import PROVIDERS, CLOUD
from providers.http import ProviderError
from providers.sarvam import LANGS as SARVAM_LANGS
from providers.local_parakeet import LANGS as PARAKEET3_LANGS

HERE = os.path.dirname(os.path.abspath(__file__))
BENCH = os.path.join(HERE, "benchmarks.json")
INDIC = SARVAM_LANGS - {"en"}
EURO = PARAKEET3_LANGS - {"en"}
LID_CANDIDATES = {"en", "hi", "gu", "mr", "ta", "te", "bn", "kn", "ml", "pa", "ur"} | EURO
SECTION = 120.0  # seconds per section in mixed mode
# Default real-time factors (processing seconds per audio second) on a ~16-core CPU, no GPU.
DEFAULT_RTF = {"groq_turbo": 0.015, "groq": 0.02, "sarvam": 0.06, "parakeet": 0.04, "parakeet3": 0.045,
               "whisper": 0.35, "indic": 0.45}
LIMITS = {"groq_turbo": 4, "groq": 4, "sarvam": 4, "parakeet": 2, "parakeet3": 2, "whisper": 1, "indic": 1}
_slots = {k: threading.Semaphore(v) for k, v in LIMITS.items()}


def load_bench():
    try:
        with open(BENCH) as f:
            return {**DEFAULT_RTF, **json.load(f)}
    except (OSError, ValueError):
        return dict(DEFAULT_RTF)


def save_bench(engine, rtf):
    b = load_bench()
    b[engine] = round(0.5 * b.get(engine, rtf) + 0.5 * rtf, 4)
    with open(BENCH, "w") as f:
        json.dump(b, f, indent=1)


def estimate(duration):
    b = load_bench()
    return {k: round(duration * v + (20 if k in ("whisper", "indic") else 8 if k.startswith("parakeet") else 3))
            for k, v in b.items()}


def ok(name):
    return PROVIDERS[name].available()[0]


class Job:
    def __init__(self, jid, opts):
        self.id, self.opts = jid, opts
        self.status, self.progress, self.message = "queued", 0.0, "Queued"
        self.eta, self.engines_used, self.warnings = None, {}, []
        self.detected, self.segments, self.error = None, [], None
        self.started, self.finished = None, None
        self.lock = threading.Lock()

    def view(self):
        return {k: getattr(self, k) for k in ("id", "status", "progress", "message", "eta", "engines_used",
                                              "warnings", "detected", "error", "started", "finished")} | \
               {"segment_count": len(self.segments), "options": dict(self.opts)}

    def msg(self, m):
        self.message = m

    def warn(self, w):
        with self.lock:
            if w not in self.warnings:
                self.warnings.append(w)


# ---- language detection ------------------------------------------------------------------
def detect(job, wav, starts, total, tmp, tag=""):
    """Detect the language of short samples starting at `starts`. Returns a list of codes ('?' = unknown)."""
    mode = job.opts.get("mode", "hybrid")
    out = []
    for i, a in enumerate(starts):
        piece = audio.cut(wav, a, min(total, a + 20), os.path.join(tmp, f"lid{tag}{i}.flac"))
        try:
            if mode != "local" and ok("groq_turbo"):
                lg, _ = PROVIDERS["groq_turbo"].transcribe(piece, None, {"on_msg": job.msg})
            elif mode != "local" and ok("sarvam"):
                lg, _ = PROVIDERS["sarvam"].transcribe(piece, None, {"on_msg": job.msg, "piece_duration": 20})
            elif ok("whisper"):
                lg = PROVIDERS["whisper"].detect_language(piece, LID_CANDIDATES)[0]
            else:
                lg = "?"
            out.append(lg or "?")
        except Exception as e:  # noqa: BLE001 — detection failures are not fatal
            job.warn(f"language detection sample failed: {e}")
            out.append("?")
        finally:
            if os.path.exists(piece):
                os.remove(piece)
    return out


def majority(langs):
    known = [x for x in langs if x != "?"]
    if not known:
        return None, False
    (top, n), = Counter(known).most_common(1)
    agreed = n >= 2 or len(known) == 1
    return top, not agreed


def sample_starts(a, b, sil, n=3):
    picks = []
    for frac in ((0.15, 0.5, 0.8) if n == 3 else (0.1,)):
        x = max(a, min(b - 20, a + (b - a) * frac))
        if audio.speech_ratio(x, x + 20, sil) > 0.3:
            picks.append(x)
    if not picks:  # fall back to the most speech-dense window
        cands = [a + k * 10 for k in range(max(1, int((b - a - 20) // 10) + 1))]
        picks = [max(cands, key=lambda x: audio.speech_ratio(x, x + 20, sil))]
    return picks


# ---- routing -----------------------------------------------------------------------------
def route(job, lang):
    """Primary engine for a language under the job's mode."""
    mode = job.opts.get("mode", "hybrid")
    if mode == "local":
        if lang == "en" and ok("parakeet"):
            return "parakeet"
        if lang in EURO and ok("parakeet3"):
            return "parakeet3"
        if lang in INDIC and ok("indic") and lang in PROVIDERS["indic"].languages:
            return "indic"
        if lang == "gu":
            job.warn("Gujarati detected but no offline Indic model is installed — using Whisper (low accuracy). "
                     "Hybrid mode (Sarvam) is much better for Gujarati.")
        return "whisper"
    if mode == "cloud":
        if lang in INDIC and ok("sarvam"):
            return "sarvam"
        return "groq" if ok("groq") else "sarvam"
    # hybrid
    if lang == "en" and ok("parakeet"):
        return "parakeet"
    if lang in EURO and ok("parakeet3"):
        return "parakeet3"
    if (lang in INDIC or lang is None) and ok("sarvam"):
        return "sarvam"
    return "groq_turbo" if ok("groq_turbo") else "sarvam"


FALLBACK = {
    "parakeet": ["groq_turbo", "whisper"],
    "parakeet3": ["groq_turbo", "whisper"],
    "sarvam": ["groq", "whisper"],
    "groq_turbo": ["sarvam", "groq", "whisper"],
    "groq": ["sarvam", "whisper"],
    "indic": ["whisper"],
    "whisper": [],
}


def chain_for(job, primary, lang):
    mode = job.opts.get("mode", "hybrid")
    chain = [primary] + FALLBACK.get(primary, [])
    if mode == "local":
        chain = [p for p in chain if p not in CLOUD]
    elif not job.opts.get("local_fallback", True):
        chain = [p for p in chain if p in CLOUD or p == primary]
    if lang and lang not in SARVAM_LANGS:
        chain = [p for p in chain if p != "sarvam"] or chain
    out = []
    for p in chain:
        if p not in out and ok(p):
            out.append(p)
    return out


def units_for_track(job, wav, total, sil, tmp):
    """Plan work units (a, b, lang, chain) for one track."""
    language = job.opts.get("language", "auto")
    if language not in ("auto", "mixed"):
        lang, mixed = language, False
        job.detected = {"language": lang, "forced": True}
    else:
        job.status, job.message = "detecting", "Detecting language…"
        langs = detect(job, wav, sample_starts(0.0, total, sil), total, tmp)
        lang, disagree = majority(langs)
        mixed = language == "mixed" or disagree
        job.detected = {"samples": langs, "language": "mixed" if mixed else (lang or "unknown")}
    if not mixed:
        primary = route(job, lang)
        chain = chain_for(job, primary, lang)
        if not chain:
            raise RuntimeError("No transcription engine available — add GROQ_API_KEY / SARVAM_API_KEY "
                               "or install the offline models (transcriber/setup.sh).")
        rs = audio.plan_chunks(0.0, total, PROVIDERS[chain[0]].max_chunk, sil)
        return [(a, b, lang, chain) for a, b in rs if audio.speech_ratio(a, b, sil) >= 0.03]
    # mixed: detect + route each section on its own
    units, sections = [], [r for r in audio.plan_chunks(0.0, total, SECTION, sil) if audio.speech_ratio(*r, sil) >= 0.03]
    per = []
    for k, (a, b) in enumerate(sections):
        job.message = f"Detecting language per section ({k + 1}/{len(sections)})…"
        lg = detect(job, wav, sample_starts(a, b, sil, n=1), total, tmp, tag=f"s{k}")[0]
        lg = None if lg == "?" else lg
        per.append(lg or "?")
        chain = chain_for(job, route(job, lg), lg)
        if not chain:
            raise RuntimeError("No transcription engine available")
        for x, y in audio.plan_chunks(a, b, PROVIDERS[chain[0]].max_chunk, sil):
            units.append((x, y, lg, chain))
    job.detected["sections"] = per
    return units


def transcribe_range(job, wav, a, b, sil, chain, lang, tmp):
    """Transcribe [a, b] with the first engine in the chain that succeeds (re-chunked per engine)."""
    last = None
    for name in chain:
        prov = PROVIDERS[name]
        try:
            with _slots[name]:
                segs = []
                for (x, y) in audio.plan_chunks(a, b, prov.max_chunk, sil):
                    if audio.speech_ratio(x, y, sil) < 0.03:
                        continue
                    piece = audio.cut(wav, x, y, os.path.join(tmp, f"{name}_{x:.2f}.{'flac' if name in CLOUD else 'wav'}"))
                    rel = [(s0 - x, s1 - x) for s0, s1 in sil if s1 > x and s0 < y]
                    ctx = {"on_msg": job.msg, "prompt": job.opts.get("prompt"), "piece_duration": y - x, "piece_silences": rel}
                    hint = lang if (not prov.languages or lang in prov.languages) else None
                    out_lang, res = prov.transcribe(piece, hint, ctx)
                    os.remove(piece)
                    for text, ws in res:
                        words = [dict(w=w["w"], s=round(w["s"] + x, 2), e=round(w["e"] + x, 2), p=round(w["p"], 2)) for w in ws]
                        if words:
                            segs.append(dict(lang=out_lang or lang, text=text, words=words, s=words[0]["s"], e=words[-1]["e"],
                                             engine=name, speaker=None))
            with job.lock:
                job.engines_used[name] = job.engines_used.get(name, 0) + 1
            return segs
        except Exception as e:  # noqa: BLE001 — ProviderError or engine crash → next engine
            last = e
            job.warn(f"{e if isinstance(e, ProviderError) else f'{name} failed: {e}'}" + (" — falling back" if name != chain[-1] else ""))
    raise RuntimeError(f"All engines failed for {audio.fmt(a)}–{audio.fmt(b)}: {last}")


def run(job):
    job.started = time.time()
    tmp = tempfile.mkdtemp(prefix="wmtstt_")
    try:
        out_dir = job.opts["out_dir"]
        tracks = job.opts["tracks"]
        all_segs, total_all = [], 0.0
        for ti, tr in enumerate(tracks):
            job.status, job.message = "preparing", f"Preparing audio ({ti + 1}/{len(tracks)})…"
            src = tr["file"] if os.path.isabs(tr["file"]) else os.path.join(out_dir, tr["file"])
            wav = audio.prepare(src, os.path.join(tmp, f"track{ti}.wav"))
            total = audio.duration(wav)
            total_all += total
            sil = audio.silences(wav)
            # In-person: diarize with Sarvam batch when asked (and audio ≤ 2 h).
            if tr.get("diarize") and ok("sarvam") and total <= 7200 and job.opts.get("mode", "hybrid") != "local":
                try:
                    lang = job.opts.get("language") if job.opts.get("language") not in ("auto", "mixed") else None
                    job.status, job.message = "transcribing", "Sarvam: transcribing with speaker diarization…"
                    dl, entries = PROVIDERS["sarvam"].diarize(wav, lang, tr.get("num_speakers"), job.msg)
                    from providers.text import spread
                    for spk, text, s0, e0 in entries:
                        ws = spread(text.split(), s0, e0)
                        if ws:
                            all_segs.append(dict(lang=dl, text=text, words=[{**w, "s": round(w["s"], 2), "e": round(w["e"], 2)} for w in ws],
                                                 s=round(s0, 2), e=round(e0, 2), engine="sarvam-batch", speaker=spk))
                    job.engines_used["sarvam-batch"] = 1
                    job.progress = (ti + 1) / len(tracks)
                    continue
                except Exception as e:  # noqa: BLE001
                    job.warn(f"Diarization failed ({e}); transcribing without speaker labels")

            units = units_for_track(job, wav, total, sil, tmp)
            used = sorted({u[3][0] for u in units}, key=lambda n: -sum(1 for u in units if u[3][0] == n))
            job.status = "transcribing"
            job.message = "Transcribing with " + " + ".join(PROVIDERS[n].label for n in used)
            t_start, done_audio, track_segs = time.time(), 0.0, []
            span = sum(u[1] - u[0] for u in units) or 1
            with ThreadPoolExecutor(max_workers=6) as ex:
                futs = {ex.submit(transcribe_range, job, wav, a0, b0, sil, chain, lang, tmp): (a0, b0) for a0, b0, lang, chain in units}
                for f in as_completed(futs):
                    a0, b0 = futs[f]
                    track_segs += f.result()
                    done_audio += b0 - a0
                    frac = done_audio / span
                    job.progress = (ti + frac) / len(tracks)
                    el = time.time() - t_start
                    job.eta = round(el / frac - el) if frac > 0 else None
            if len(used) == 1 and used[0] not in CLOUD and done_audio > 30:
                save_bench(used[0], (time.time() - t_start) / done_audio)
            track_segs.sort(key=lambda s: s["s"])
            if tr.get("speaker"):
                for s in track_segs:
                    s["speaker"] = tr["speaker"]
            elif tr.get("speakers_file"):
                sp = tr["speakers_file"] if os.path.isabs(tr["speakers_file"]) else os.path.join(out_dir, tr["speakers_file"])
                track_segs = speakers.assign(track_segs, speakers.load_intervals(sp, total=total))
            all_segs += track_segs
        all_segs.sort(key=lambda s: s["s"])
        job.segments = all_segs
        result = {"version": 1, "duration": round(total_all if len(tracks) == 1 else max(s["e"] for s in all_segs) if all_segs else 0, 2),
                  "detected": job.detected, "engines": job.engines_used, "warnings": job.warnings,
                  "mode": job.opts.get("mode", "hybrid"), "segments": all_segs,
                  "speakers": sorted({s["speaker"] for s in all_segs if s.get("speaker")})}
        with open(os.path.join(out_dir, "transcript.json"), "w") as f:
            json.dump(result, f, ensure_ascii=False)
        from formats import EXPORTS
        for ext, fn in EXPORTS.items():
            with open(os.path.join(out_dir, f"transcript.{ext}"), "w") as f:
                f.write(fn(all_segs))
        job.status, job.progress, job.message, job.eta = "done", 1.0, "Done", 0
    except Exception as e:  # noqa: BLE001
        job.status, job.error, job.message = "error", str(e), str(e)
    finally:
        job.finished = time.time()
        shutil.rmtree(tmp, ignore_errors=True)
