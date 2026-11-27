"""Attach speaker names to words/segments.

Bot recordings: speakers.jsonl from the Meet bot = {t: ms since recording start, name, on}.
We turn it into speaking intervals, give every word the speaker active at that moment,
then split segments where the speaker changes.
"""
import json
import os


def load_intervals(path, offset=-0.25, total=None):
    if not path or not os.path.exists(path):
        return {}
    open_at, out = {}, {}
    with open(path) as f:
        for line in f:
            try:
                ev = json.loads(line)
            except ValueError:
                continue
            t, name = ev["t"] / 1000 + offset, ev["name"]
            if ev.get("on"):
                open_at.setdefault(name, t)
            elif name in open_at:
                out.setdefault(name, []).append((open_at.pop(name), t + 0.4))  # glow fades slightly early
    end = total if total is not None else 1e9
    for name, t in open_at.items():
        out.setdefault(name, []).append((t, end))
    return out


def speaker_at(intervals, a, b):
    best, best_ov = None, 0.0
    for name, ivs in intervals.items():
        ov = sum(max(0.0, min(b, e) - max(a, s)) for s, e in ivs)
        if ov > best_ov:
            best, best_ov = name, ov
    if best:
        return best
    # nothing overlaps: nearest interval within 2 s
    mid, near, dist = (a + b) / 2, None, 2.0
    for name, ivs in intervals.items():
        for s, e in ivs:
            d = 0 if s <= mid <= e else min(abs(mid - s), abs(mid - e))
            if d < dist:
                near, dist = name, d
    return near


def assign(segments, intervals):
    """Split/label segments by speaker. Segments keep their structure otherwise."""
    if not intervals:
        return segments
    out = []
    for seg in segments:
        if seg.get("speaker"):
            out.append(seg); continue
        labels = [speaker_at(intervals, w["s"], w["e"]) for w in seg["words"]]
        # smooth: runs shorter than 3 words take the previous label
        for i in range(1, len(labels)):
            if labels[i] != labels[i - 1]:
                j = i
                while j < len(labels) and labels[j] == labels[i]:
                    j += 1
                if j - i < 3 and j < len(labels):
                    for k in range(i, j):
                        labels[k] = labels[i - 1]
        run = []
        for w, lab in zip(seg["words"], labels):
            if run and lab != run[-1][1]:
                out.append(_mk(seg, run)); run = []
            run.append((w, lab))
        if run:
            out.append(_mk(seg, run))
    return out


def _mk(seg, run):
    ws = [w for w, _ in run]
    return {**seg, "speaker": run[0][1], "words": ws, "text": " ".join(w["w"] for w in ws),
            "s": ws[0]["s"], "e": ws[-1]["e"]}
