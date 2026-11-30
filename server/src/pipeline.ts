// Post-capture pipeline: finalizing → transcribing → summarizing → (email) → ready.
// Every step reads its state from SQLite, so `resumePipelines()` continues after a restart.
import fs from "node:fs";
import path from "node:path";
import { db, getMeeting, getSettings, updateMeeting, indexForSearch } from "./db.ts";
import { emit, log } from "./events.ts";
import * as stt from "./transcribe.ts";
import { summarize } from "./summarize.ts";
import { buildEmail, sendEmail, sendOwnerCopy } from "./email.ts";

const busy = new Set<string>();

export type SttOptions = { mode?: "hybrid" | "cloud" | "local"; language?: string; manual?: boolean };

function tracksFor(m: any) {
  if (m.source === "local") {
    const t: { file: string; speaker: string }[] = [];
    if (fs.existsSync(path.join(m.dir, "mic.flac"))) t.push({ file: "mic.flac", speaker: "Me" });
    if (fs.existsSync(path.join(m.dir, "system.flac"))) t.push({ file: "system.flac", speaker: "Others" });
    return t;
  }
  const file = m.audio_file && fs.existsSync(path.join(m.dir, m.audio_file)) ? m.audio_file : m.video_file;
  if (!file) return [];
  if (m.source === "inperson" || m.source === "upload") return [{ file, diarize: m.source === "inperson" }];
  return [{ file, speakers_file: fs.existsSync(path.join(m.dir, "speakers.jsonl")) ? "speakers.jsonl" : undefined }];
}

/** Called when a bot / capture finishes. */
export function afterCapture(id: string, opts: SttOptions = {}) {
  if (busy.has(id)) return;
  busy.add(id);
  run(id, opts).catch(e => {
    log("pipeline error", id, e);
    updateMeeting(id, { status: "failed", error: String(e?.message || e) });
    emit("meeting", { id });
  }).finally(() => busy.delete(id));
}

async function run(id: string, opts: SttOptions) {
  const s = getSettings();
  let m = getMeeting(id)!;
  // roster from the bot → attendees (merge with calendar attendees)
  try {
    const roster = JSON.parse(fs.readFileSync(path.join(m.dir, "roster.json"), "utf8")) as { name: string }[];
    const att = (m.attendees || []) as any[];
    for (const r of roster) if (!att.some(a => a.name === r.name)) att.push({ name: r.name });
    updateMeeting(id, { attendees: att });
  } catch {}

  // ---- transcription
  const tracks = tracksFor(m);
  if (!tracks.length) throw new Error("No audio was recorded");
  if (s.autoTranscribe === false && !opts.manual) {
    // Audio-only mode: keep the recording, skip STT + AI notes until someone asks for them.
    updateMeeting(id, { status: "ready", status_detail: "Recording saved — transcription is paused (Settings)", error: null });
    emit("meeting", { id });
    return;
  }
  updateMeeting(id, { status: "transcribing", stt_progress: 0, stt_eta: null, error: null });
  emit("meeting", { id });
  const jobId = await stt.submit({
    out_dir: m.dir, tracks, mode: opts.mode || s.sttMode, language: opts.language || s.language,
    prompt: s.vocabulary, local_fallback: s.localFallback,
  });
  updateMeeting(id, { stt_job: jobId });
  while (true) {
    await Bun.sleep(1500);
    const j = await stt.status(jobId);
    if (!j) throw new Error("Transcriber stopped responding");
    updateMeeting(id, { stt_progress: j.progress, stt_eta: j.eta, status_detail: j.message });
    emit("progress", { id, progress: j.progress, eta: j.eta, message: j.message });
    if (j.status === "done") break;
    if (j.status === "error") throw new Error(`Transcription failed: ${j.error}`);
  }
  importTranscript(id);
  m = getMeeting(id)!;

  // ---- AI summary via local Claude Code + MCP
  if (s.autoSummarize) {
    updateMeeting(id, { status: "summarizing", status_detail: "Claude is writing the summary, MOM and action items" });
    emit("meeting", { id });
    const r = await summarize(id, s.summaryTemplate);
    if (!r.ok) {
      const w = [...(m.warnings || []), `Summary: ${r.error}`];
      updateMeeting(id, { warnings: w });
    }
  }

  // ---- email recap
  if (s.emailMode !== "off" && db.query("SELECT 1 FROM summaries WHERE meeting_id = ?").get(id)) {
    buildEmail(id);
    if (s.emailMode === "auto") await sendEmail(id).catch(e => log("email failed", e));
    else if (s.emailOwnerCopy !== false) await sendOwnerCopy(id).then(ok => ok && log("recap copy sent to owner", id)).catch(e => log("owner copy failed", e));
  }
  updateMeeting(id, { status: "ready", status_detail: null, stt_progress: 1, stt_eta: 0 });
  emit("meeting", { id });
  emit("toast", { kind: "success", text: `Notes ready: “${m.title}”`, meetingId: id });
}

export function importTranscript(id: string) {
  const m = getMeeting(id)!;
  const t = JSON.parse(fs.readFileSync(path.join(m.dir, "transcript.json"), "utf8"));
  const text = t.segments.map((s: any) => (s.speaker ? `${s.speaker}: ` : "") + s.text).join("\n");
  db.query("INSERT INTO transcripts(meeting_id, json, text, speakers, updated_at) VALUES(?,?,?,?,?) " +
    "ON CONFLICT(meeting_id) DO UPDATE SET json=excluded.json, text=excluded.text, speakers=excluded.speakers, updated_at=excluded.updated_at")
    .run(id, JSON.stringify(t), text, JSON.stringify(t.speakers || []), Date.now());
  indexForSearch(id, m.title, text);
  updateMeeting(id, {
    language: t.detected?.language || null, engines: t.engines, warnings: t.warnings,
    duration_sec: m.duration_sec || t.duration,
  });
}

export function resumePipelines() {
  // Meetings stuck mid-pipeline after a restart → run again from transcription.
  const rows = db.query("SELECT id FROM meetings WHERE status IN ('finalizing','transcribing','summarizing')").all() as any[];
  for (const r of rows) { log("resuming pipeline", r.id); afterCapture(r.id); }
}

export async function resummarize(id: string, template: string, prompt?: string) {
  updateMeeting(id, { status: "summarizing", status_detail: `Regenerating (${template})` });
  emit("meeting", { id });
  const r = await summarize(id, template, prompt);
  if (r.ok && (getSettings().emailMode !== "off" || db.query("SELECT 1 FROM emails WHERE meeting_id = ?").get(id))) buildEmail(id, { refresh: true });
  updateMeeting(id, { status: "ready", status_detail: null, ...(r.ok ? {} : { error: r.error }) });
  emit("meeting", { id });
  return r;
}
