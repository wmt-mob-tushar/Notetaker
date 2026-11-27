// Local capture (Meetily-style, no bot) and in-person recording on this machine.
// Mic and system audio are kept as SEPARATE tracks (PipeWire/PulseAudio), which gives
// "Me" vs "Others" labels for free. Optional screen video via x11grab.
import fs from "node:fs";
import path from "node:path";
import { db, insertMeeting, updateMeeting, getMeeting } from "./db.ts";
import { emit, log } from "./events.ts";
import { newMeetingId, meetingDir } from "./scheduler.ts";
import { afterCapture } from "./pipeline.ts";

type Out = { name: string; parts: string[] };   // final file name + the segment files that make it up (a pause starts a new segment)
type Active = {
  id: string; mode: "local" | "inperson"; started: number; title?: string; dir: string; screen: boolean;
  mic: string; monitor: string; outs: Out[]; proc: ReturnType<typeof Bun.spawn> | null; seg: number;
  paused: boolean; pausedMs: number; pauseAt: number; markers: { t: number; kind: "marker" | "note"; text: string }[];
};
let active: Active | null = null;

async function run(cmd: string[]): Promise<string | null> {
  try {
    const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" });
    const out = (await new Response(p.stdout).text()).trim();
    return (await p.exited) === 0 ? out : null;
  } catch { return null; }   // executable not installed
}

/** Audio devices via pactl; falls back to pw-dump (PipeWire without the pulseaudio-utils package). Names match what ffmpeg's `-f pulse` expects. */
export async function audioDevices() {
  const list = await run(["pactl", "list", "short", "sources"]);
  if (list !== null) {
    const sources = list.split("\n").filter(Boolean).map(l => l.split("\t")[1]);
    return {
      defaultSource: (await run(["pactl", "get-default-source"])) || "default",
      defaultSink: (await run(["pactl", "get-default-sink"])) || "",
      mics: sources.filter(s => !s.endsWith(".monitor")),
      monitors: sources.filter(s => s.endsWith(".monitor")),
    };
  }
  const dump = await run(["pw-dump"]);
  if (dump === null) throw new Error("No audio tools found. Install PipeWire or PulseAudio (sudo apt install pulseaudio-utils), then try again.");
  const objs: any[] = JSON.parse(dump);
  const nodes = objs.filter(o => o.type === "PipeWire:Interface:Node").map(o => o.info?.props || {});
  const mics = nodes.filter(p => p["media.class"] === "Audio/Source").map(p => p["node.name"] as string);
  const sinks = nodes.filter(p => p["media.class"] === "Audio/Sink").map(p => p["node.name"] as string);
  const meta = objs.filter(o => o.type === "PipeWire:Interface:Metadata").flatMap(o => o.metadata || []);
  const def = (k: string) => meta.find((m: any) => m.key === k)?.value?.name as string | undefined;
  const defaultSink = def("default.audio.sink") || def("default.configured.audio.sink") || sinks[0] || "";
  return { defaultSource: def("default.audio.source") || def("default.configured.audio.source") || mics[0] || "default", defaultSink, mics, monitors: sinks.map(s => `${s}.monitor`) };
}

/** Seconds of audio recorded so far (paused time excluded). */
const elapsedMs = (a: Active) => Date.now() - a.started - a.pausedMs - (a.paused ? Date.now() - a.pauseAt : 0);

export function captureState() {
  return active ? { id: active.id, mode: active.mode, started: active.started, title: active.title, paused: active.paused, elapsed: elapsedMs(active), screen: active.screen, markers: active.markers.length } : null;
}

function ffmpegArgs(a: Active, seg: number): { args: string[]; outs: Record<string, string> } {
  const part = (name: string) => path.join(a.dir, "parts", `${name}.${seg}${path.extname(name)}`);
  const outs: Record<string, string> = {};
  const args = ["ffmpeg", "-hide_banner", "-loglevel", "warning", "-nostdin", "-y", "-thread_queue_size", "1024", "-f", "pulse", "-i", a.mic];
  if (a.mode === "local") args.push("-thread_queue_size", "1024", "-f", "pulse", "-i", a.monitor);
  if (a.screen) args.push("-thread_queue_size", "1024", "-f", "x11grab", "-framerate", "24", "-draw_mouse", "1", "-i", process.env.DISPLAY!);
  if (a.mode === "local") {
    outs["mic.flac"] = part("mic.flac"); outs["system.flac"] = part("system.flac");
    args.push("-map", "0:a", "-c:a", "flac", "-ac", "1", outs["mic.flac"], "-map", "1:a", "-c:a", "flac", "-ac", "1", outs["system.flac"]);
    if (a.screen) { outs["recording.mkv"] = part("recording.mkv");
      args.push("-filter_complex", "[0:a][1:a]amix=inputs=2:normalize=0[mix]", "-map", "2:v", "-map", "[mix]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-f", "matroska", outs["recording.mkv"]); }
  } else {
    outs["audio.flac"] = part("audio.flac");
    args.push("-map", "0:a", "-c:a", "flac", "-ac", "1", outs["audio.flac"]);
  }
  return { args, outs };
}

function spawnSegment(a: Active) {
  a.seg += 1;
  const { args, outs } = ffmpegArgs(a, a.seg);
  for (const [name, file] of Object.entries(outs)) (a.outs.find(o => o.name === name) || (a.outs.push({ name, parts: [] }), a.outs[a.outs.length - 1])).parts.push(file);
  a.proc = Bun.spawn(args, { stdout: "ignore", stderr: Bun.file(path.join(a.dir, "ffmpeg.log")) });
}

async function endSegment(a: Active) {
  if (!a.proc) return;
  a.proc.kill("SIGINT");
  await Promise.race([a.proc.exited, Bun.sleep(10000)]);
  a.proc = null;
}

export async function startCapture(opts: { mode: "local" | "inperson"; title?: string; screen?: boolean; mic?: string }) {
  if (active) throw new Error("A recording is already running");
  const dev = await audioDevices();
  const mic = opts.mic || dev.defaultSource;
  const monitor = `${dev.defaultSink}.monitor`;
  const title = opts.title || (opts.mode === "inperson" ? "In-person meeting" : "Call recording");
  const id = newMeetingId(title);
  const dir = meetingDir(id);
  fs.mkdirSync(path.join(dir, "parts"), { recursive: true });
  const screen = !!(opts.screen && opts.mode === "local" && process.env.DISPLAY && process.env.XDG_SESSION_TYPE !== "wayland");
  const a: Active = { id, mode: opts.mode, started: Date.now(), title, dir, screen, mic, monitor, outs: [], proc: null, seg: 0, paused: false, pausedMs: 0, pauseAt: 0, markers: [] };
  insertMeeting({ id, title, source: opts.mode, status: "recording", dir, started_at: Date.now(), scheduled_start: Date.now(),
    audio_file: opts.mode === "inperson" ? "audio.flac" : "mic.flac", status_detail: opts.mode === "local" ? `mic + ${monitor}` : mic });
  active = a;
  spawnSegment(a);
  startMeters(a.mode === "local" ? { mic, monitor } : { mic });
  log("capture started", opts.mode, id);
  emit("meeting", { id });
  emit("capture", captureState());
  return id;
}

export async function pauseCapture() {
  const a = active;
  if (!a || a.paused) return captureState();
  if (a.screen) throw new Error("Pause isn't available while the screen is being recorded");
  await endSegment(a);
  a.paused = true; a.pauseAt = Date.now();
  emit("capture", captureState());
  return captureState();
}

export async function resumeCapture() {
  const a = active;
  if (!a || !a.paused) return captureState();
  a.pausedMs += Date.now() - a.pauseAt; a.paused = false;
  spawnSegment(a);
  emit("capture", captureState());
  return captureState();
}

export function addMarker(kind: "marker" | "note", text: string) {
  const a = active;
  if (!a) throw new Error("Not recording");
  a.markers.push({ t: Math.round(elapsedMs(a) / 100) / 10, kind, text: text.trim().slice(0, 500) || (kind === "marker" ? "Marker" : "Note") });
  fs.writeFileSync(path.join(a.dir, "markers.json"), JSON.stringify(a.markers));
  emit("capture", captureState());
  return a.markers;
}

/** Join the segments of one output (pauses make several) into its final file. */
function joinParts(dir: string, o: Out): boolean {
  const parts = o.parts.filter(f => fs.existsSync(f) && fs.statSync(f).size > 0);
  if (!parts.length) return false;
  const out = path.join(dir, o.name);
  if (parts.length === 1) { fs.renameSync(parts[0], out); return true; }
  const list = path.join(dir, "parts", `${o.name}.txt`);
  fs.writeFileSync(list, parts.map(f => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"));
  return Bun.spawnSync(["ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", out]).exitCode === 0;
}

/** Mic + system audio → one playback track (the two separate files stay for transcription / "Me" vs "Others"). */
export function mixTracks(dir: string): boolean {
  const mic = path.join(dir, "mic.flac"), sys = path.join(dir, "system.flac"), out = path.join(dir, "mixed.flac");
  if (!fs.existsSync(mic) || !fs.existsSync(sys)) return false;
  const r = Bun.spawnSync(["ffmpeg", "-loglevel", "error", "-y", "-i", mic, "-i", sys, "-filter_complex", "amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.95", "-c:a", "flac", out]);
  return r.exitCode === 0 && fs.existsSync(out);
}

/** Older call recordings only play the mic track; give them a mixed playback file too. */
export function backfillMixes() {
  const rows = db.query("SELECT id, dir FROM meetings WHERE source = 'local' AND (audio_file IS NULL OR audio_file != 'mixed.flac') AND status IN ('ready','failed')").all() as { id: string; dir: string }[];
  for (const r of rows) if (!fs.existsSync(path.join(r.dir, "mixed.flac")) && mixTracks(r.dir) || fs.existsSync(path.join(r.dir, "mixed.flac"))) { updateMeeting(r.id, { audio_file: "mixed.flac" }); log("mixed playback track for", r.id); }
}

export async function stopCapture() {
  if (!active) return null;
  const a = active;
  const durMs = elapsedMs(a);
  await endSegment(a);
  stopMeters();
  active = null;
  for (const o of a.outs) joinParts(a.dir, o);
  fs.rmSync(path.join(a.dir, "parts"), { recursive: true, force: true });
  const m = getMeeting(a.id)!;
  let video: string | null = null;
  if (fs.existsSync(path.join(m.dir, "recording.mkv"))) {
    const r = Bun.spawnSync(["ffmpeg", "-loglevel", "error", "-y", "-i", path.join(m.dir, "recording.mkv"), "-c", "copy", "-movflags", "+faststart", path.join(m.dir, "recording.mp4")]);
    if (r.exitCode === 0) { fs.rmSync(path.join(m.dir, "recording.mkv")); video = "recording.mp4"; }
  }
  const mixed = a.mode === "local" && mixTracks(a.dir);
  updateMeeting(a.id, { status: "finalizing", ended_at: Date.now(), duration_sec: durMs / 1000, video_file: video, ...(mixed ? { audio_file: "mixed.flac" } : {}) });
  emit("capture", null);
  emit("meeting", { id: a.id });
  afterCapture(a.id);
  return a.id;
}

// ---- live input levels (dBFS) -------------------------------------------------------------------
// One light ffmpeg per source reads 8 kHz mono PCM and we publish its RMS ~10×/s over SSE.
// Runs only while recording or while the user switched "Show live level" on (auto-off after 2 min).
type Meter = { proc: ReturnType<typeof Bun.spawn>; db: number };
let meters: Record<string, Meter> = {};
let meterTimer: Timer | null = null, meterOff: Timer | null = null;

function startMeters(src: Record<string, string>) {
  stopMeters();
  for (const [key, name] of Object.entries(src)) {
    const proc = Bun.spawn(["ffmpeg", "-hide_banner", "-loglevel", "quiet", "-nostdin", "-f", "pulse", "-i", name, "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], { stdout: "pipe", stderr: "ignore" });
    const m: Meter = { proc, db: -90 };
    meters[key] = m;
    (async () => {
      let carry = Buffer.alloc(0);
      try {
        for await (const chunk of proc.stdout as unknown as AsyncIterable<Uint8Array>) {
          carry = Buffer.concat([carry, chunk]);
          const n = carry.length - (carry.length % 2);
          if (n < 800) continue;                       // ~50 ms
          let sum = 0; const cnt = n / 2;
          for (let i = 0; i < n; i += 2) { const v = carry.readInt16LE(i) / 32768; sum += v * v; }
          m.db = Math.max(-90, 20 * Math.log10(Math.sqrt(sum / cnt) || 1e-5));
          carry = carry.subarray(n);
        }
      } catch {}
    })();
  }
  meterTimer = setInterval(() => emit("levels", Object.fromEntries(Object.entries(meters).map(([k, v]) => [k, Math.round(v.db)]))), 100);
}

function stopMeters() {
  if (meterTimer) clearInterval(meterTimer); meterTimer = null;
  if (meterOff) clearTimeout(meterOff); meterOff = null;
  for (const m of Object.values(meters)) try { m.proc.kill(); } catch {}
  meters = {};
  emit("levels", {});
}

/** The "Show live level" switch on the idle recorder page. Ignored while recording (meters are already running). */
export async function setMeter(on: boolean, mode: "local" | "inperson", mic?: string, monitor?: string) {
  if (active) return { on: true };
  if (!on) { stopMeters(); return { on: false }; }
  const dev = await audioDevices();
  startMeters(mode === "local" ? { mic: mic || dev.defaultSource, monitor: monitor || `${dev.defaultSink}.monitor` } : { mic: mic || dev.defaultSource });
  meterOff = setTimeout(stopMeters, 120_000);
  return { on: true };
}

/** File upload (recorded elsewhere, e.g. phone) → meeting. */
export async function importUpload(file: File, title: string, inPerson: boolean) {
  const id = newMeetingId(title);
  const dir = meetingDir(id);
  const ext = (file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
  const name = `upload.${ext}`;
  await Bun.write(path.join(dir, name), file);
  const isVideo = /^(mp4|mkv|webm|mov)$/.test(ext);
  insertMeeting({ id, title, source: inPerson ? "inperson" : "upload", status: "finalizing", dir, started_at: Date.now(),
    audio_file: name, video_file: isVideo ? name : null });
  emit("meeting", { id });
  afterCapture(id);
  return id;
}
