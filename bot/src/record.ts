// ffmpeg recorder: the whole Xvfb screen (Chrome is in kiosk mode, so it is just the meeting)
// plus the meeting audio from PulseAudio. Written as 5-minute MKV segments (crash-safe),
// alongside a 48 kHz FLAC audio track for transcription; remuxed to MP4 at the end.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { log, OUT } from "./lifecycle.ts";

export class Recorder {
  proc: ChildProcess | null = null;
  startedAt = 0;
  quality: "1080p" | "720p";
  constructor(quality: "1080p" | "720p") { this.quality = quality; }

  start() {
    fs.mkdirSync(`${OUT}/segments`, { recursive: true });
    const W = process.env.SCREEN_W || "1920", H = process.env.SCREEN_H || "1080";
    const scale = this.quality === "720p" ? ["-vf", "scale=1280:720"] : [];
    const args = [
      "-hide_banner", "-loglevel", "warning", "-nostdin", "-y",
      "-thread_queue_size", "1024", "-f", "x11grab", "-draw_mouse", "0", "-framerate", "30",
      "-video_size", `${W}x${H}`, "-i", ":99",
      "-thread_queue_size", "1024", "-f", "pulse", "-ac", "2", "-ar", "48000", "-i", "meet_sink.monitor",
      // output 1: video+audio segments
      "-map", "0:v", "-map", "1:a", ...scale,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-g", "60",
      "-c:a", "aac", "-b:a", "192k",
      "-f", "segment", "-segment_time", "300", "-reset_timestamps", "1", `${OUT}/segments/seg_%03d.mkv`,
      // output 2: clean audio for STT
      "-map", "1:a", "-c:a", "flac", "-ac", "1", "-ar", "48000", `${OUT}/audio.flac`,
    ];
    this.proc = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    this.startedAt = Date.now();
    this.proc.stderr?.on("data", d => log("ffmpeg:", d.toString().trim()));
    this.proc.on("exit", code => log("ffmpeg exited", code));
    log("recording started", this.quality);
    return this.startedAt;
  }

  async stop() {
    const p = this.proc;
    if (!p || p.exitCode !== null) return;
    p.kill("SIGINT"); // ffmpeg finalizes files on SIGINT
    await new Promise<void>(r => { const t = setTimeout(() => { p.kill("SIGKILL"); r(); }, 15000); p.on("exit", () => { clearTimeout(t); r(); }); });
  }

  /** Concatenate the segments into recording.mp4 (no re-encode). */
  finalize(): { file: string | null; durationSec: number } {
    const segs = fs.existsSync(`${OUT}/segments`)
      ? fs.readdirSync(`${OUT}/segments`).filter(f => f.endsWith(".mkv")).sort() : [];
    if (!segs.length) return { file: null, durationSec: 0 };
    fs.writeFileSync(`${OUT}/segments/list.txt`, segs.map(s => `file '${s}'`).join("\n"));
    const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0",
      "-i", `${OUT}/segments/list.txt`, "-c", "copy", "-movflags", "+faststart", `${OUT}/recording.mp4`]);
    if (r.status !== 0) { log("remux failed:", r.stderr?.toString()); return { file: null, durationSec: 0 }; }
    const d = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", `${OUT}/recording.mp4`]);
    const durationSec = Number(d.stdout.toString().trim()) || 0;
    for (const s of segs) fs.rmSync(`${OUT}/segments/${s}`, { force: true });
    fs.rmSync(`${OUT}/segments`, { recursive: true, force: true });
    return { file: "recording.mp4", durationSec };
  }
}
