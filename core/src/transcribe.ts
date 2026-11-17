// Client for the Python transcriber service; starts it on demand.
import fs from "node:fs";
import path from "node:path";
import { ROOT, TRANSCRIBER_PORT, DATA } from "./config.ts";
import { log } from "./events.ts";

const BASE = `http://127.0.0.1:${TRANSCRIBER_PORT}`;
let proc: ReturnType<typeof Bun.spawn> | null = null;

async function alive() {
  try { return (await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; }
}

export async function ensureTranscriber() {
  if (await alive()) return true;
  const dir = path.join(ROOT, "transcriber");
  const py = fs.existsSync(path.join(dir, ".venv/bin/python")) ? path.join(dir, ".venv/bin/python") : "python3";
  if (!proc || proc.exitCode !== null || proc.signalCode !== null || proc.killed) {   // also respawn after it was killed by a signal
    const out = fs.openSync(path.join(DATA, "transcriber.log"), "a");
    proc = Bun.spawn([py, path.join(dir, "server.py")], { cwd: dir, stdout: out, stderr: out, env: { ...process.env } });
    log("transcriber started pid", proc.pid);
  }
  for (let i = 0; i < 40; i++) { if (await alive()) return true; await Bun.sleep(250); }
  return false;
}

/** Stop the Python service; it is started again on the next use (new env vars / newly installed models). */
export async function restartTranscriber() {
  try { proc?.kill(); } catch {}
  proc = null;
  for (let i = 0; i < 20 && (await alive()); i++) await Bun.sleep(250);
  await ensureTranscriber();
}

export async function engines() {
  if (!(await ensureTranscriber())) return null;
  return (await fetch(`${BASE}/engines`)).json();
}

export async function estimate(durationSec: number) {
  if (!(await ensureTranscriber())) return null;
  return (await fetch(`${BASE}/estimate?duration=${durationSec}`)).json();
}

export async function submit(body: Record<string, unknown>): Promise<string> {
  if (!(await ensureTranscriber())) throw new Error("Transcriber service failed to start (see ~/WMT-Notetaker/transcriber.log)");
  const r = await fetch(`${BASE}/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j: any = await r.json();
  if (!r.ok) throw new Error(j.error || "transcriber rejected job");
  return j.id;
}

export async function status(id: string): Promise<any> {
  const r = await fetch(`${BASE}/jobs/${id}`).catch(() => null);
  return r && r.ok ? r.json() : null;
}

export function stopTranscriber() { proc?.kill(); }
