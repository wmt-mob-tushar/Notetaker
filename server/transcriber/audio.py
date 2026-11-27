"""ffmpeg helpers + silence-aware chunk planning (from ~/Downloads/transcriber, generalised)."""
import re
import subprocess


def ffmpeg(*args):
    return subprocess.run(["ffmpeg", "-hide_banner", "-nostdin", "-y", *args], capture_output=True, text=True)


def duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                          "-of", "csv=p=0", path], capture_output=True, text=True).stdout
    try:
        return float(out.strip() or 0)
    except ValueError:
        return 0.0


def prepare(src, dst):
    """Mono 16 kHz WAV, high-passed and loudness-normalised (what every engine wants)."""
    r = ffmpeg("-i", src, "-ac", "1", "-ar", "16000", "-af", "highpass=f=80,loudnorm", dst)
    if r.returncode != 0:
        tail = (r.stderr.strip().splitlines() or ["unknown error"])[-1]
        raise RuntimeError(f"Could not read audio {src}: {tail}")
    return dst


def silences(path):
    log = ffmpeg("-i", path, "-af", "silencedetect=n=-35dB:d=0.6", "-f", "null", "-").stderr
    starts = [float(x) for x in re.findall(r"silence_start: ([\d.]+)", log)]
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", log)]
    return list(zip(starts, ends))


def plan_chunks(a, b, max_chunk, sil):
    """Cut [a, b] at pauses so no chunk exceeds max_chunk seconds."""
    cuts = [(s + e) / 2 for s, e in sil]
    bounds, cur = [a], a
    while b - cur > max_chunk:
        options = [c for c in cuts if cur + min(3, max_chunk / 4) < c <= cur + max_chunk]
        cur = options[-1] if options else cur + max_chunk
        bounds.append(cur)
    bounds.append(b)
    return list(zip(bounds, bounds[1:]))


def speech_ratio(a, b, sil):
    """Fraction of [a, b] that is not silence."""
    quiet = sum(max(0.0, min(e, b) - max(s, a)) for s, e in sil)
    return 1 - quiet / max(1e-6, b - a)


def cut(src, a, b, dst):
    ffmpeg("-ss", f"{a:.3f}", "-to", f"{b:.3f}", "-i", src, dst)
    return dst


def fmt(t):
    return f"{int(t // 60)}:{int(t % 60):02d}"
