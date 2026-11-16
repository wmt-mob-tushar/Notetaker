# WMT Notetaker — Research Report

*Our own AI meeting assistant to replace MeetGeek · prepared 2026-11-13*

---

## 1. Executive summary

**Feasible: yes.** The hardest part is the platform integrations, not the AI. In 2026 every serious notetaker, from Otter and MeetGeek to Fireflies, Recall.ai and Vexa, joins Google Meet the same way: a **real Chrome browser**, controlled by a script, logs into the meeting as a participant, and the screen and audio are recorded. Google has no supported API for this. Its *Meet Media API* never left Developer Preview, was **deprecated on 2026-10-28, and shuts down on 2027-01-15**.

Recommended build: a **hybrid desktop app**.

- **A bot (Docker container)** named **"WMT Notetaker"** joins Google Meet on its own when a meeting starts on the calendar. It records **1080p video + audio to our own disk**.
- **Hybrid transcription after the meeting:** **Parakeet** (local, free) for English and European languages, **Sarvam** for Hindi, Gujarati and code-mixed speech, **Groq turbo** for everything else, plus an **offline-only** mode.
- **Summaries, MOM and action items** are produced by **local Claude Code** (`claude -p`). It reads the transcript through our own **MCP server** and writes structured results back.
- **A dashboard** shows meetings, video, a synced transcript, summaries, action items and email recaps.
- **Two more capture modes** use the same pipeline: **local capture** (Meetily-style: mic + system audio, no bot) and **in-person** (mic).

| | Estimate |
|---|---|
| POC: Google Meet + Google Calendar + Gmail + dashboard | **2–3 weeks**, 1 developer |
| Production v1: + Zoom + Teams + Outlook, hardening, multi-user server | **10–14 weeks**, 2 developers |
| Running cost | Groq ≈ **$0.11 / meeting-hour**, Sarvam ≈ **₹30 / hour**, offline = ₹0. No per-seat fee. |

---

## 2. What MeetGeek gives us today, and its limits

Sources: [meetgeek.ai/pricing](https://meetgeek.ai/pricing), [support: in-person](https://support.meetgeek.ai/en/articles/8833535-in-person-meetings), [FAQ](https://support.meetgeek.ai/en/articles/6021876-frequently-asked-questions-faq), [Google Meet guide](https://support.meetgeek.ai/en/articles/11649887-getting-started-with-google-meet)

| Plan | Price / user / mo | Transcription | Video kept | Max meeting |
|---|---|---|---|---|
| Basic | Free | 3 h / month | **none** | 2 h |
| Pro | $15.99 ($9.99 yearly) | 20 h, then $0.50/h | **none** | 2 h |
| Business | $27 ($17 yearly) | Unlimited | 12 months | 3 h |
| Enterprise | Custom | Unlimited | Custom | 4 h |

How MeetGeek's bot behaves:
- It joins at the scheduled start time as a participant.
- It waits up to 10 minutes for a non-bot participant.
- If nobody admits it, it leaves.

Where it falls short:
- **Video:** needs Business or higher.
- **Meeting length:** capped at 2–4 hours.
- **Concurrency:** limited number of meetings at once.
- **Retention:** depends on the plan.
- **Languages:** quality for Hindi and Gujarati, and for code-mixed speech, is not documented.
- **Data control:** our recordings live on their cloud.
- **Features held back by plan:** follow-up emails and automation are paid add-ons.

**Feature-parity target (all in scope):** calendar auto-join · reminders · video/audio recording · transcript with timestamps · summaries · key points · decisions · action items · MOM · email recap · in-person recording · multilingual (en/hi/gu + code-switching) · meeting history and search · Google and Outlook calendars · web and desktop access.

---

## 3. How the bots actually join Google Meet

### 3.1 The landscape

| Product / project | License | Join method | Video? | Notes |
|---|---|---|---|---|
| **MeetGeek, Otter, Fireflies** | proprietary | Cloud bot (headless browser) joins as a named guest | MeetGeek: Business+ | Waits in the lobby to be admitted; Otter also has a Chrome extension |
| **Recall.ai** | proprietary API | Cloud browser bots; **signed-in bots** | yes | Documents that a signed-in bot **whose email is on the invite skips the waiting room** ([docs](https://docs.recall.ai/docs/google-meet-login-getting-started)) |
| **[Vexa](https://github.com/Vexa-ai/vexa)** v0.12.28 | **Apache-2.0** | Playwright + headful Chrome on Xvfb, **real X11 input via xdotool** | **audio only** | Best open reference for Meet internals; heavy (~10 services, 7 GB image) |
| [Attendee](https://github.com/attendee-labs/attendee) | Elastic 2.0 (source-available, not OSS) | Selenium + Chrome + Xvfb + GStreamer | yes | License blocks reuse in a product |
| [screenapp meeting-bot](https://github.com/screenappai/meeting-bot) | MIT | Playwright, guest / CDP / signed-in profile | **yes (.webm)** | Good video ideas, smaller project |
| [MeetingBot](https://github.com/meetingbot/meetingbot) | LGPL-3.0 | Browser automation, AWS | yes | Activity is slowing down |
| **[Meetily](https://github.com/Zackriya-Solutions/meetily)** v0.4.1 | **MIT** | **No bot**: records mic + system audio on your PC | no | Tauri/Rust; Whisper + Parakeet offline |
| Anarlog (ex-Hyprnote/Char) | MIT | No bot, local capture | no | Rust/Tauri |
| Amurex | AGPL-3.0 | Chrome extension | no | Stale since 2025-05 |
| Scriberr | MIT | Files only | n/a | WhisperX + pyannote reference |

### 3.2 Vexa reverse-engineered (Google Meet path)

From reading `core/meetings/modules/join/src/googlemeet/*` and `gmeet-capture/*`:

1. **Environment.**
   - Xvfb `:99` at 1920×1080, the fluxbox window manager, and PulseAudio with virtual sinks.
   - Playwright `launchPersistentContext` with **`headless:false`**.
   - Launch flags: `--use-fake-ui-for-media-stream`, `--autoplay-policy=no-user-gesture-required`, `--disable-blink-features=AutomationControlled`, `--lang=en-US`, plus `?hl=en` appended to the URL so selectors always see English text.
2. **Anti-bot-detection.** Meet now **rejects synthetic CDP clicks** (`isTrusted=false`). Vexa moves the real X11 pointer with `xdotool` along recorded human mouse paths and pastes text through `xclip`.
3. **Join.** It fills the name, turns off the mic and camera, and clicks *Ask to join* / *Join now*. Several selector fallbacks are tried, ending with a structural `button[jsname]` match.
4. **Admission detection.** It counts real `[data-participant-id]` tiles that show a name. The self-preview tile is a phantom and is ignored, and a visible waiting-room text overrides any other signal.
5. **Refusals.** Meet often returns gRPC 403 *"You can't join this video call"*. Vexa logs **48–64% of guest knocks refused** and knocks again up to 10 times. A captcha means bot detection, not a rejection.
6. **End detection.** It polls for *Meeting ended / You left / Removed* dialogs. It also leaves after a silence window ("alone").
7. **Audio.** Meet plays each remote speaker through its own `<audio>` element. Vexa taps each one's `srcObject` into an AudioWorklet and sends 16 kHz PCM to Node.
8. **Speaker names.** It polls tiles every 250 ms for the obfuscated "speaking glow" CSS classes and links each audio channel to a tile by correlating loudness.
9. **Pain points.**
   - Workspace meetings set to *signed-in users only* block guest bots.
   - Datacenter IPs get refused more often.
   - The obfuscated class names break when Meet updates.
   - Two bots on one X display fight over the mouse.

**What we take.** The patterns: launch flags, selector lists, admission/refusal/removal logic, real X11 input, and tile-based speaker detection. We rewrite them in a lean single-container bot and credit Vexa under Apache-2.0.

**What we change.**
- We record **video** (ffmpeg x11grab) as well as audio.
- We transcribe **after** the meeting instead of during it.
- Each meeting runs in **one container with its own X display**.

### 3.3 Meetily reverse-engineered (local-capture flow)

From reading `frontend/src-tauri/src/audio/*`, `summary/*`, `migrations/*`:

```
Record (manual) → cpal mic + system loopback (macOS CoreAudio tap / Win WASAPI / Linux ALSA "monitor")
  → per-stream resample 48k, HPF 80 Hz, RNNoise, EBU-R128
  → MIX mic+system into one track          ← who-said-what is lost here
  ├→ 30 s checkpoints → ffmpeg AAC → audio.mp4
  └→ Silero VAD → serial worker → whisper.cpp | Parakeet-TDT-0.6b-v3 (ONNX int8) → live transcript → SQLite
Generate summary → JSON template → Ollama/Claude/Groq/OpenAI (map-reduce chunks for local LLMs) → Markdown
```

- **Good ideas we reuse** (MIT, credited):
  - Offline Whisper + Parakeet with a model manager.
  - VAD segmentation. We cap segments at 25 s to fix their issue #756, where speech segments grow without limit.
  - Checkpointed recording.
  - Template-driven summaries.
- **Its gaps, which we close:**
  - Linux system audio is broken (#701, #896).
  - No video.
  - No speaker labels.
  - Calendar, auto-join, MCP and speaker ID are only in the paid PRO tier.
- **Our fix for Linux.** We record **mic and system audio as two separate tracks** through PipeWire-Pulse (`@DEFAULT_SOURCE@` and `@DEFAULT_MONITOR@`). Keeping them separate gives free **"Me vs Others"** speaker labels.

### 3.4 Recommendation: how our bot should join

| Option | Internal meetings (webmobtech.com) | Client meetings | Verdict |
|---|---|---|---|
| Guest "WMT Notetaker" (MeetGeek/Otter style) | Waits in the lobby; refused 48–64% of the time; blocked if *signed-in only* | Host must admit | Fallback only |
| **Signed-in Workspace account** `notetaker@webmobtech.com` | **Same org → skips the lobby**, rarely refused | Joins as a known Google user; skips the lobby if invited | **Primary** |
| Meet Media API | — | — | Dead (shuts down 2027-01-15) |

**Decision:**
- Create a dedicated Workspace user named **"WMT Notetaker"** with the webmob logo as its avatar.
- Sign in once through the dashboard's built-in live browser view. The profile persists between meetings.
- Optionally add the account to calendar invites so it skips the lobby in client meetings too.
- Fall back to a guest join automatically.

The bot posts *"WMT Notetaker is recording this meeting"* in chat when it is admitted, so participants know.

### 3.5 Live test findings (2026-11-13) and what we took from Vexa

The first live test against a real Meet showed the same failures Vexa documents in `core/meetings/modules/join/src/googlemeet/refusal.ts` and changelogs #1118 / #2006:

| Observation | Cause | Fix in our bot |
|---|---|---|
| After *Ask to join* the screen went black, then **"You can't join this video call"** appeared. The host never got a request | Meet answers **HTTP 403** to `MeetingSpaceService/ResolveMeetingSpace` (lobby load) or `MeetingDeviceService/CreateMeetingDevice` (after the click). For anonymous guests this is random: Vexa measured 48–64% of knocks refused, independently per knock, and in runs | A network watcher flags the 403 instantly. The bot knocks again right away (Vexa found waiting longer made it worse), up to **10 knocks** (`maxKnocks`). Optionally it wipes guest cookies/storage between knocks (`freshGuestEachKnock`) |
| All knocks of one bot refused | Refusals come in runs; a **fresh bot a minute later** usually gets in | Core **starts a new container** 30 s and then 60 s later: at most 3 bots, within 15 min. Stop cancels a pending respawn |
| The detector missed the refusal and waiting-room text | Our `any()` joined Playwright `text=/…/` selectors with commas, which only works for CSS | Selectors are combined with `locator.or()` |
| New guest screen with **"Continue as guest"** before the name field (A/B) | Meet UI change, late 2026 | The extra step is handled, and the old flow still works |
| A false "captcha" | Meet always loads an invisible reCAPTCHA anchor frame | Only a large, visible challenge frame (`bframe`) that persists for 3 s counts, and it is non-fatal (it can be solved from the live view) |
| The link `meet.google.com/meet/xxx-xxxx-xxx` | Meet's new lobby URL form | The link parser accepts any path in front of the code |

**How MeetGeek and Otter avoid this:**
- Both run their bots as **signed-in Google accounts** (Recall.ai's "signed-in bots").
- Google refuses signed-in users far less than anonymous guests.
- A signed-in bot that is on the invite, or in the same Workspace, skips the lobby entirely.

Sources: MeetGeek's "Getting started with Google Meet" help article and Recall.ai's Google Meet FAQ.

| | MeetGeek | Otter / Fireflies | Recall.ai signed-in bots | **WMT Notetaker (now)** |
|---|---|---|---|---|
| Trigger | Calendar sync, joins at start time | Calendar sync | API | Calendar sync, joins 1 min early, or paste a link |
| Identity | Unauthenticated guest | Bot account you can invite | Google account | Signed-in account, with guest fallback |
| Waiting room | Host must admit | Skipped if invited | Skipped if the email is on the invite | **Bot email auto-added to invites you organise** (`sendUpdates=none`) |
| "Ask to join" off | Auto-denied | Works if invited | Works if invited | Works if invited |
| Before recording | Waits ≤ 10 min for a non-bot participant | – | – | Waits ≤ 10 min (`aloneTimeoutSec`) |
| Consent | Chat disclaimer | Bot tile name | – | Chat notice and a named tile |

That is why the signed-in `notetaker@webmobtech.com` account (section 3.4), plus putting it on the invite, is the real fix. Re-knocking and respawning only make the guest fallback survivable.

---

## 4. Other platforms (phase 2)

| Platform | Practical approach | Blocker / effort |
|---|---|---|
| **Zoom** | Web-client bot in the same container (Vexa does this) | Since **Mar 2026**, joining other accounts' meetings with the Meeting SDK needs **OBF tokens** (OAuth from a participant) plus Marketplace review. The web client avoids the SDK, but Zoom may restrict it. ~2 weeks |
| **MS Teams** | Web-client guest bot ("Continue on this browser") | Official Graph media bots need C#/.NET on Windows Server plus tenant admin consent. Teams has been **flagging external notetaker bots in the lobby since May 2026**. ~2 weeks |
| **Outlook calendar** | Microsoft Graph `/me/calendarView` + delta queries | Azure app registration. ~3 days |

The bot container, recorder, pipeline, AI and dashboard are platform-neutral. Each new platform only needs its own `join/admission/end` module.

---

## 5. Transcription: multilingual en / hi / gu

### 5.1 Providers

| Engine | Where | en | hi | **gu** | Code-mix | Timestamps | Diarization | Cost |
|---|---|---|---|---|---|---|---|---|
| **Groq whisper-large-v3** | cloud | excellent | good | **poor (WER 74–91%)** | weak | word + segment | no | $0.111/h |
| Groq whisper-large-v3-turbo | cloud | very good | ok | poor | weak | word + segment | no | $0.04/h |
| **Sarvam saaras:v4** (v3 `codemix`) | cloud | good | **excellent** | **good** | **native** (English in Latin script, Indic in native script) | phrase (REST), chunk (batch) | **batch, up to 20 speakers** | ≈ ₹29–35/h |
| **Parakeet-TDT 0.6B v3** (ONNX int8) | **offline** | excellent, ~20–50× real time on CPU | ✗ | ✗ | ✗ | word | no | free |
| **Whisper large-v3 / turbo** (faster-whisper int8) | **offline** | excellent | good | poor | weak | word | no | free (slow on CPU) |
| AI4Bharat IndicConformer / Gujarati Whisper fine-tunes | offline | — | good | **usable** | partial | varies | no | free (experimental) |

Sources: [Groq STT docs](https://console.groq.com/docs/speech-to-text), [Sarvam STT](https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe), [Sarvam batch](https://docs.sarvam.ai/api-reference-docs/api-guides-tutorials/speech-to-text/batch-api.md), [Whisper on Gujarati (arXiv 2503.20212)](https://arxiv.org/pdf/2503.20212), [AI4Bharat Vistaar](https://github.com/AI4Bharat/vistaar)

### 5.2 Hybrid routing (adopted)

Sending everything to Groq first would give **unusable Gujarati**, and it would also spend money on English, which a free local model handles just as well. We route by language instead:

| Detected language | Engine | Why |
|---|---|---|
| English | **Parakeet v2** (local, free) | Best English accuracy; ~25 s for a 10-min file on CPU |
| Other European | **Parakeet v3** (local, free) | Covers 25 European languages |
| Hindi, Gujarati, other Indian | **Sarvam saaras:v4** | Built for Indic and code-mixed speech |
| Anything else | **Groq Whisper turbo** | Cheap ($0.04/h), handles many languages |

- **Detection:** Groq turbo runs on up to three 20 s speech samples and the majority wins. This costs a fraction of a cent. It is also more reliable than local Whisper language detection, which labelled our Indian-English sample as Welsh.
- **Mixed / code-switching:** if the samples disagree, or the language is set to *Mixed*, the audio is split into ~2-minute sections at pauses. Each section is detected and routed on its own.
- **Fallbacks, per chunk:**
  - Parakeet → Groq turbo → Whisper.
  - Sarvam → Groq large-v3 → Whisper.
  - Groq → Sarvam → Whisper.
- **Other modes:**
  - **Cloud only:** Sarvam for Indian languages, Groq large-v3 for everything else.
  - **Offline only:** Parakeet v2/v3, Whisper large-v3-turbo, and an optional Gujarati Indic model.
- **Chunking:**
  - Groq: ~10-minute FLAC chunks, under the 25 MB limit.
  - Sarvam REST: ≤28 s per request.
  - Parakeet: 28 s chunks.
  - Each engine has its own concurrency limit.
- **Offline time estimate:** each local engine's real-time factor is measured on real jobs, so the dashboard can show for example *"Parakeet ≈ 1 min · Whisper ≈ 4 min"* before you start.

**Measured on this POC** (`sample-speech-10m.wav`, 20-core CPU, no GPU):
- Groq language detection: `en, en, en`.
- Parakeet v2 transcribed 10 min in ~25 s.
- Claude Code wrote the summary and MOM through MCP in ~43 s.

### 5.3 Speaker labels

| Mode | How |
|---|---|
| Bot (Meet) | The DOM active-speaker timeline (`speakers.jsonl`) is matched to transcript segments by time overlap, giving **real names** with no diarization model |
| Local capture | The mic track is labelled **Me** and the system track **Others** |
| In-person | Sarvam batch diarization, or local pyannote; labels are "Speaker 1/2…" and can be renamed |

---

## 6. Recommended architecture

```
┌──────────────────────── Desktop (Electron shell: tray, notifications, power-save blocker) ───────────────────────┐
│  Dashboard (React)  ⇄  Core (Bun, 127.0.0.1:4545) ──── SQLite (meetings, segments, summaries, actions, events)   │
│                           │  scheduler · calendar sync · pipeline state machine · Gmail                         │
│        ┌──────────────────┼───────────────────────────┬──────────────────────────────┐                          │
│        ▼                  ▼                           ▼                              ▼                          │
│  Bot container        Local capture             Transcriber (Python)          claude -p  ⇄  MCP server           │
│  (Docker per meeting) (ffmpeg pulse: mic+monitor) Groq │ Sarvam │ Parakeet │      (local Claude Code)            │
│  Chrome+Xvfb+Pulse    + optional screen          Whisper  · router · fallback    reads transcript, writes         │
│  ffmpeg 1080p MKV→MP4                                                            summary / MOM / action items      │
└──────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
            all files: ~/WMT-Notetaker/meetings/<id>/{recording.mp4, audio.flac, speakers.jsonl, transcript.json, …}
```

**Pipeline:** `scheduled → joining → waiting_room → recording → finalizing → transcribing → summarizing → ready → emailed`. Each step is resumable after a crash.

**Why hybrid desktop:**
- Video stays on our disk.
- AI runs on our existing Claude subscription.
- No server is needed for the POC.
- The bot image is ready for a server: point `BOT_HOST` at an office machine and bots keep running when laptops are off.

**Why Claude Code + MCP:**
- The agent reads long transcripts through tools (search, get section), so there is no context-window juggling.
- It writes **structured** results (decisions, owners, due dates) instead of free text.
- The same MCP server lets anyone ask Claude Code *"what did the client decide about the deadline last week?"*

---

## 7. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Google changes the Meet DOM or bot detection | Bot can't join or detect speakers | Selectors in one file; screenshot on every failure; real X11 input; signed-in account; guest fallback |
| Meetings hosted by orgs with *signed-in only* or *trusted participants only* | Bot blocked | Signed-in account plus an invite to the event; the host admits it; local-capture mode as a backup |
| Laptop sleeps or shuts down mid-meeting | Partial recording | Power-save blocker; 5-minute segmented recording; later move the bot host to a server |
| Gujarati accuracy | Weak MOM | Sarvam routing; custom vocabulary (`keyterms`); human edit of the transcript in the UI |
| Consent and privacy (client calls, DPDP Act 2023) | Legal | Visible "WMT Notetaker" tile and chat notice; per-meeting opt-out; data stays local; retention settings |
| CPU load (one Chrome + ffmpeg per meeting ≈ 2 vCPU, 2–3 GB) | ~4–6 concurrent bots on a 20-core machine | Lower to 720p when several meetings overlap |

---

## 8. Build plan

| Phase | Scope | Est. |
|---|---|---|
| 0 | This research, architecture | done |
| 1 | Bot: Docker image, guest + signed-in join, admission, 1080p recording, end detection | 4 d |
| 2 | Bot: speaker timeline, chat notice, logo camera, live view | 2 d |
| 3 | Transcriber: provider router, fallback, parallel chunks, offline Parakeet/Whisper, ETA | 3 d |
| 4 | Core: SQLite, pipeline, Google Calendar, reminders, scheduler | 3 d |
| 5 | MCP + Claude summaries, dashboard, Gmail recap, in-person | 4 d |
| 6 | Local capture mode (mic + system as two tracks) | 2 d |
| Later | Outlook, Zoom, Teams, server bot host, multi-user auth, mobile recorder | 6–10 wk |

---

## 9. Licensing notes

- **Vexa (Apache-2.0):** we reimplement its patterns. Any copied code keeps the license header and our NOTICE credits it.
- **Meetily (MIT):** we use its design only, credited.
- **Parakeet weights:** CC-BY-4.0, so the app shows an attribution line.
- **ffmpeg:** called as an external binary; we do not bundle it statically.
- **Attendee:** ELv2, so it is **not used**.
