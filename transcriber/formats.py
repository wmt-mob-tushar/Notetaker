"""Transcript exports (ported from the transcriber's index.html)."""


def stamp(t, sep):
    h, m, s, ms = int(t // 3600), int(t % 3600 // 60), int(t % 60), int(round((t % 1) * 1000)) % 1000
    return f"{h:02d}:{m:02d}:{s:02d}{sep}{ms:03d}"


def clock(t):
    return f"{int(t // 3600)}:{int(t % 3600 // 60):02d}:{int(t % 60):02d}" if t >= 3600 else f"{int(t // 60)}:{int(t % 60):02d}"


def who(s):
    return f"{s['speaker']}: " if s.get("speaker") else ""


def to_txt(segs):
    return "\n".join(f"[{clock(s['s'])}] {who(s)}{s['text']}" for s in segs)


def to_srt(segs):
    return "\n".join(f"{i + 1}\n{stamp(s['s'], ',')} --> {stamp(s['e'], ',')}\n{who(s)}{s['text']}\n"
                     for i, s in enumerate(segs))


def to_vtt(segs):
    return "WEBVTT\n\n" + "\n".join(
        f"{stamp(s['s'], '.')} --> {stamp(s['e'], '.')}\n" + (f"<v {s['speaker']}>" if s.get("speaker") else "") + f"{s['text']}\n"
        for s in segs)


EXPORTS = {"txt": to_txt, "srt": to_srt, "vtt": to_vtt}
