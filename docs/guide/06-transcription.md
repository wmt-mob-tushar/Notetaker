# Transcription

The Python **transcriber** (`server/transcriber/`, port 8766) is started by core when it boots. Core submits a job per meeting and polls its progress. Results are written to the meeting folder.

<!-- diagram:stt -->

## Routing

1. **Detect the language.** Groq Whisper turbo runs on up to 3 short speech samples, and the majority wins. (Offline mode uses local Whisper language ID instead.)
2. **Pick an engine per language:**

| Detected | Hybrid (default) | Cloud only | Offline only |
|---|---|---|---|
| English | Parakeet v2 (local, free) | Groq large-v3 | Parakeet v2 |
| Other European | Parakeet v3 (local) | Groq large-v3 | Parakeet v3 |
| Hindi, Gujarati, other Indian | **Sarvam saaras:v4** | Sarvam | Indic model / Whisper |
| Anything else | Groq Whisper turbo | Groq large-v3 | Whisper large-v3-turbo |

3. **Mixed language.** With *Language = Mixed*, or when the samples disagree, the audio is split into ~2-minute sections, and each section is detected and routed on its own.
4. **Fallback chains** run per chunk:
   - Parakeet → Groq → local Whisper
   - Sarvam → Groq large-v3 → local Whisper
5. **Parallel chunks** with a rate limiter. Chunks are cut at silences (Sarvam takes ≤ 30 s per request; Groq takes long chunks).
6. **Vocabulary.** Settings → *Vocabulary* (e.g. "WebMob, WMT") is passed as a prompt to engines that support it.

## Speakers

| Recording | How names are assigned (`server/transcriber/speakers.py`) |
|---|---|
| Bot | Each word gets the speaker who was speaking at that time in `speakers.jsonl`. Runs shorter than 3 words are smoothed. Segments split when the speaker changes |
| Local capture | Track names: `Me` (mic) and `Others` (system audio) |
| In-person / upload | Sarvam batch diarization → `Speaker 1..N` |

## Output

`transcript.json` contains:

- `segments[]`, each with `start`, `end`, `text`, `speaker`, `lang`, `words[]` (word, start, end, confidence) and `engine`;
- `speakers`, `language`, `engines_used`, `warnings`.

Core imports it into the `transcripts` table and the full-text index. The dashboard player highlights each word as the video plays, and dotted underlines mark low-confidence words.

## API (local only)

| Endpoint | Purpose |
|---|---|
| `POST /jobs` | `{out_dir, tracks:[{file, speaker?, speakers_file?, diarize?}], mode, language, prompt, local_fallback}` → `{id}` |
| `GET /jobs/<id>` | status, progress, ETA, message, engines used, warnings |
| `GET /engines` | which engines are available (keys set / models installed) |
| `GET /estimate?duration=<sec>` | estimated time per engine, from measured benchmarks |
