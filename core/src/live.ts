// Live transcript while the bot is in the call: an extra ffmpeg inside the bot container cuts the
// meeting audio into short WAV chunks; each finished chunk goes to Groq, gets a speaker name from
// the bot's active-speaker timeline, and is pushed to the dashboard over SSE.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { emit, log } from "./events.ts";

const CHUNK_SEC = 6;
const live = new Map<string, { timer: Timer; next: number; busy: boolean; startedAt: number /* ms after recording start when chunking began */; dir: string }>();

function groqKey(): string {
  if (process.env.GROQ_API_KEY) return process.env.GROQ_API_KEY;
  try {
    const line = fs.readFileSync(path.join(os.homedir(), "WMT-Notetaker/.env"), "utf8").split("\n").find(l => l.startsWith("GROQ_API_KEY="));
    return line ? line.slice(13).trim().replace(/^["']|["']$/g, "") : "";
  } catch { return ""; }
}

async function sh(cmd: string[]) {
  const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out: out.trim(), err: err.trim() };
}

export function liveSegments(meetingDir: string): any[] {
  try { return fs.readFileSync(path.join(meetingDir, "live.jsonl"), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; }
}

/** Peak level of a 16-bit PCM WAV in dBFS (skip silent chunks — Whisper invents text on silence). */
function peakDb(file: string): number {
  const b = fs.readFileSync(file);
  let peak = 0;
  for (let i = 44; i + 1 < b.length; i += 2) { const v = Math.abs(b.readInt16LE(i)); if (v > peak) peak = v; }
  return peak ? 20 * Math.log10(peak / 32768) : -120;
}

/** Who spoke most during [from, to) ms after recording start, from speakers.jsonl ({t, name, on}). */
function speakerFor(dir: string, from: number, to: number): string | null {
  let rows: { t: number; name: string; on: boolean }[] = [];
  try { rows = fs.readFileSync(path.join(dir, "speakers.jsonl"), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return null; }
  const since = new Map<string, number>(), total = new Map<string, number>();
  for (const r of rows) {
    if (r.t > to) break;
    if (r.on) { if (!since.has(r.name)) since.set(r.name, r.t); }
    else if (since.has(r.name)) {
      const s = since.get(r.name)!; since.delete(r.name);
      const o = Math.min(r.t, to) - Math.max(s, from);
      if (o > 0) total.set(r.name, (total.get(r.name) || 0) + o);
    }
  }
  for (const [n, s] of since) { const o = to - Math.max(s, from); if (o > 0) total.set(n, (total.get(n) || 0) + o); }
  let best: string | null = null, bestMs = 0;
  for (const [n, ms] of total) if (ms > bestMs) { best = n; bestMs = ms; }
  return best;
}

const JUNK = /^(thank you\.?|thanks for watching!?|you|\.|bye\.?|subtitles by.*)$/i;

async function transcribe(file: string): Promise<string> {
  const key = groqKey();
  if (!key) throw new Error("GROQ_API_KEY missing");
  const fd = new FormData();
  fd.append("file", new Blob([fs.readFileSync(file)], { type: "audio/wav" }), path.basename(file));
  fd.append("model", "whisper-large-v3-turbo");
  fd.append("response_format", "json");
  fd.append("temperature", "0");
  const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST", headers: { authorization: `Bearer ${key}`, "user-agent": "wmt-notetaker/1.0" }, body: fd,
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`groq ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()) as any).text?.trim() || "";
}

async function tick(meetingId: string) {
  const st = live.get(meetingId);
  if (!st || st.busy) return;
  st.busy = true;
  try {
    const dir = path.join(st.dir, "live");
    // A chunk is finished once ffmpeg has started the next one.
    while (fs.existsSync(path.join(dir, `${String(st.next + 1).padStart(5, "0")}.wav`))) {
      const n = st.next++;
      const file = path.join(dir, `${String(n).padStart(5, "0")}.wav`);
      const from = st.startedAt + n * CHUNK_SEC * 1000, to = from + CHUNK_SEC * 1000;
      const db = peakDb(file);
      if (db < -45) { fs.rmSync(file, { force: true }); continue; }
      let text = "";
      try { text = await transcribe(file); } catch (e) { log("live stt failed", meetingId, String(e)); }
      fs.rmSync(file, { force: true });
      if (!text || JUNK.test(text)) continue;
      const seg = { i: n, start: from / 1000, end: to / 1000, speaker: speakerFor(st.dir, from, to), text };
      fs.appendFileSync(path.join(st.dir, "live.jsonl"), JSON.stringify(seg) + "\n");
      emit("live", { id: meetingId, seg });
    }
  } finally { st.busy = false; }
}

/** Start chunking inside the running bot container (idempotent). */
export async function startLive(meetingId: string, container: string, meetingDir: string, recordingStartedAt?: number) {
  if (live.has(meetingId) || starting.has(meetingId)) return;
  starting.add(meetingId);
  try { await begin(meetingId, container, meetingDir, recordingStartedAt); } finally { starting.delete(meetingId); }
}
const starting = new Set<string>();

async function begin(meetingId: string, container: string, meetingDir: string, recordingStartedAt?: number) {
  fs.mkdirSync(path.join(meetingDir, "live"), { recursive: true });
  const r = await sh(["docker", "exec", "-d", container, "sh", "-c",
    `mkdir -p /out/live && exec ffmpeg -hide_banner -loglevel error -f pulse -i meet_sink.monitor -ac 1 -ar 16000 ` +
    `-f segment -segment_time ${CHUNK_SEC} -reset_timestamps 1 /out/live/%05d.wav`]);
  if (r.code !== 0) { log("live: could not start chunker", r.err); return; }
  // Timestamps are relative to the bot's recording start so they line up with speakers.jsonl.
  const offset = recordingStartedAt ? Date.now() - recordingStartedAt : 0;
  live.set(meetingId, { timer: setInterval(() => tick(meetingId), 1500), next: 0, busy: false, startedAt: offset, dir: meetingDir });
  log("live transcript on", meetingId, "offset", Math.round(offset / 1000), "s");
}

export async function stopLive(meetingId: string) {
  const st = live.get(meetingId);
  if (!st) return;
  clearInterval(st.timer);
  await tick(meetingId).catch(() => {});
  live.delete(meetingId);
  fs.rmSync(path.join(st.dir, "live"), { recursive: true, force: true });
}
