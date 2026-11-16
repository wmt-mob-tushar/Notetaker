// Local capture (Meetily-style, no bot) and in-person recording on this machine.
// Mic and system audio are kept as SEPARATE tracks (PipeWire/PulseAudio), which gives
// "Me" vs "Others" labels for free. Optional screen video via x11grab.
import fs from "node:fs";
import path from "node:path";
import { insertMeeting, updateMeeting, getMeeting } from "./db.ts";
import { emit, log } from "./events.ts";
import { newMeetingId, meetingDir } from "./scheduler.ts";
import { afterCapture } from "./pipeline.ts";

type Active = { id: string; proc: ReturnType<typeof Bun.spawn>; mode: "local" | "inperson"; started: number };
let active: Active | null = null;

async function pactl(...a: string[]) {
  const p = Bun.spawn(["pactl", ...a], { stdout: "pipe", stderr: "ignore" });
  return (await new Response(p.stdout).text()).trim();
}

export async function audioDevices() {
  const sources = (await pactl("list", "short", "sources")).split("\n").filter(Boolean).map(l => l.split("\t")[1]);
  return {
    defaultSource: await pactl("get-default-source"),
    defaultSink: await pactl("get-default-sink"),
    mics: sources.filter(s => !s.endsWith(".monitor")),
    monitors: sources.filter(s => s.endsWith(".monitor")),
  };
}

export function captureState() {
  return active ? { id: active.id, mode: active.mode, started: active.started } : null;
}

export async function startCapture(opts: { mode: "local" | "inperson"; title?: string; screen?: boolean; mic?: string }) {
  if (active) throw new Error("A recording is already running");
  const dev = await audioDevices();
  const mic = opts.mic || dev.defaultSource;
  const monitor = `${dev.defaultSink}.monitor`;
  const title = opts.title || (opts.mode === "inperson" ? "In-person meeting" : "Call recording");
  const id = newMeetingId(title);
  const dir = meetingDir(id);
  const args = ["ffmpeg", "-hide_banner", "-loglevel", "warning", "-nostdin", "-y",
    "-thread_queue_size", "1024", "-f", "pulse", "-i", mic];
  if (opts.mode === "local") args.push("-thread_queue_size", "1024", "-f", "pulse", "-i", monitor);
  const screen = opts.screen && opts.mode === "local" && process.env.DISPLAY && process.env.XDG_SESSION_TYPE !== "wayland";
  if (screen) args.push("-thread_queue_size", "1024", "-f", "x11grab", "-framerate", "24", "-draw_mouse", "1", "-i", process.env.DISPLAY!);
  if (opts.mode === "local") {
    args.push("-map", "0:a", "-c:a", "flac", "-ac", "1", path.join(dir, "mic.flac"));
    args.push("-map", "1:a", "-c:a", "flac", "-ac", "1", path.join(dir, "system.flac"));
    if (screen) args.push("-filter_complex", "[0:a][1:a]amix=inputs=2:normalize=0[mix]", "-map", "2:v", "-map", "[mix]",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k",
      "-f", "matroska", path.join(dir, "recording.mkv"));
  } else {
    args.push("-map", "0:a", "-c:a", "flac", "-ac", "1", path.join(dir, "audio.flac"));
  }
  insertMeeting({ id, title, source: opts.mode, status: "recording", dir, started_at: Date.now(), scheduled_start: Date.now(),
    audio_file: opts.mode === "inperson" ? "audio.flac" : "mic.flac", status_detail: opts.mode === "local" ? `mic + ${monitor}` : mic });
  const proc = Bun.spawn(args, { stdout: "ignore", stderr: Bun.file(path.join(dir, "ffmpeg.log")) });
  active = { id, proc, mode: opts.mode, started: Date.now() };
  log("capture started", opts.mode, id);
  emit("meeting", { id });
  emit("capture", captureState());
  return id;
}

export async function stopCapture() {
  if (!active) return null;
  const { id, proc, started } = active;
  proc.kill("SIGINT");
  await Promise.race([proc.exited, Bun.sleep(10000)]);
  active = null;
  const m = getMeeting(id)!;
  let video: string | null = null;
  if (fs.existsSync(path.join(m.dir, "recording.mkv"))) {
    const r = Bun.spawnSync(["ffmpeg", "-loglevel", "error", "-y", "-i", path.join(m.dir, "recording.mkv"), "-c", "copy", "-movflags", "+faststart", path.join(m.dir, "recording.mp4")]);
    if (r.exitCode === 0) { fs.rmSync(path.join(m.dir, "recording.mkv")); video = "recording.mp4"; }
  }
  updateMeeting(id, { status: "finalizing", ended_at: Date.now(), duration_sec: (Date.now() - started) / 1000, video_file: video });
  emit("capture", null);
  emit("meeting", { id });
  afterCapture(id);
  return id;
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
