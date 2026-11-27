"""Word-timing helpers shared by providers (from ~/Downloads/transcriber)."""
import re

_NAME_TO_CODE = {"english": "en", "hindi": "hi", "gujarati": "gu", "marathi": "mr", "bengali": "bn",
                 "tamil": "ta", "telugu": "te", "kannada": "kn", "malayalam": "ml", "punjabi": "pa",
                 "urdu": "ur", "nepali": "ne", "sanskrit": "sa", "sindhi": "sd", "assamese": "as",
                 "french": "fr", "german": "de", "spanish": "es", "arabic": "ar", "chinese": "zh",
                 "japanese": "ja", "russian": "ru", "portuguese": "pt", "italian": "it"}


def lang_code(v):
    if not v:
        return None
    v = v.strip().lower()
    if len(v) <= 3:
        return v
    return _NAME_TO_CODE.get(v, v[:2])


def norm(t):
    return re.sub(r"[\W_]+", "", t.lower())


def align(toks, words, k, a, b):
    """Give each token of a segment's text the timing of the matching provider word(s)."""
    out = []
    for t in toks:
        n, start, end, j, acc = norm(t), None, None, k, ""
        while n and j < len(words) and len(acc) < len(n):
            wn = norm(words[j]["word"])
            if not (acc + wn) or not n.startswith(acc + wn):
                break
            acc += wn
            start = words[j]["start"] if start is None else start
            end = words[j]["end"]
            j += 1
        if n and acc == n:
            out.append(dict(w=t, s=start, e=end, p=1.0)); k = j
        else:
            out.append(dict(w=t, s=None, e=None, p=0.4))
    for i, w in enumerate(out):
        if w["s"] is None:
            prev = next((x["e"] for x in reversed(out[:i]) if x["e"] is not None), a)
            nxt = next((x["s"] for x in out[i + 1:] if x["s"] is not None), b)
            gap = []
            for x in out[i:]:
                if x["s"] is not None:
                    break
                gap.append(x)
            step = max(0.05, (nxt - prev) / (len(gap) + 1))
            for m, x in enumerate(gap):
                x["s"] = prev + step * m; x["e"] = prev + step * (m + 1)
    return out, k


def spread(toks, a, b, silences=()):
    """Spread words over [a, b] skipping silent gaps, weighted by length (phrase-level timings)."""
    speech, cur = [], a
    for s0, s1 in sorted(silences):
        if s1 <= cur or s0 >= b:
            continue
        if s0 > cur:
            speech.append((cur, s0))
        cur = max(cur, s1)
    if cur < b:
        speech.append((cur, b))
    if not speech:
        speech = [(a, b)]
    total = sum(e - s for s, e in speech)
    weights = [len(norm(t)) + 2 for t in toks]
    unit = total / max(1, sum(weights))

    def at(x):
        for s, e in speech:
            if x <= e - s:
                return s + x
            x -= e - s
        return speech[-1][1]
    out, pos = [], 0.0
    for t, w in zip(toks, weights):
        out.append(dict(w=t, s=at(pos + 1e-6), e=at(pos + w * unit), p=0.9))
        pos += w * unit
    return out


def sentences(ws):
    """Split a word list into sentence-sized segments."""
    segs, cur = [], []
    for w in ws:
        cur.append(w)
        if re.search(r"[.?!।॥]$", w["w"]) or len(cur) >= 40:
            segs.append((" ".join(x["w"] for x in cur), cur)); cur = []
    if cur:
        segs.append((" ".join(x["w"] for x in cur), cur))
    return segs
