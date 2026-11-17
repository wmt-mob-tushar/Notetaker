// First-run setup helpers: cloud API keys (written to ~/WMT-Notetaker/.env) and the offline-model installer.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DATA, ROOT } from "./config.ts";
import { emit, log } from "./events.ts";
import { restartTranscriber } from "./transcribe.ts";

const ENV_FILE = path.join(DATA, ".env");
const KEYS = { groq: "GROQ_API_KEY", sarvam: "SARVAM_API_KEY" } as const;
export type Provider = keyof typeof KEYS;

/** Only configured/not: the key itself is never sent back to the browser. */
export const keyStatus = () => ({ groq: !!process.env.GROQ_API_KEY, sarvam: !!process.env.SARVAM_API_KEY });

/** Upsert KEY=value lines in the .env file (value null/"" removes the key) and apply them to this process. */
export function setKey(provider: Provider, value: string | null) {
  const name = KEYS[provider];
  const v = (value || "").trim();
  if (v && !/^[\x21-\x7E]{8,300}$/.test(v)) throw new Error("That doesn't look like an API key (letters, numbers and symbols only, no spaces)");
  let lines: string[] = [];
  try { lines = fs.readFileSync(ENV_FILE, "utf8").split("\n"); } catch {}
  lines = lines.filter(l => !new RegExp(`^\\s*${name}\\s*=`).test(l));
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  if (v) lines.push(`${name}=${v}`);
  fs.writeFileSync(ENV_FILE, lines.join("\n") + "\n", { mode: 0o600 });
  try { fs.chmodSync(ENV_FILE, 0o600); } catch {}
  if (v) process.env[name] = v; else delete process.env[name];
  log("api key", v ? "saved" : "removed", name);
}

/** Cheap validity check against the provider (Groq only: its models endpoint answers 401 for a bad key). */
export async function testKey(provider: Provider): Promise<{ ok: boolean; message: string }> {
  const key = process.env[KEYS[provider]];
  if (!key) return { ok: false, message: "No key saved" };
  if (provider !== "groq") return { ok: true, message: "Saved. It is checked the first time it is used." };
  try {
    const r = await fetch("https://api.groq.com/openai/v1/models", { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) });
    if (r.ok) return { ok: true, message: "Key accepted" };
    return { ok: false, message: r.status === 401 ? "401 · The API key was rejected. Check that it hasn't been revoked." : `Groq answered HTTP ${r.status}` };
  } catch { return { ok: false, message: "Couldn't reach Groq. Check the internet connection." }; }
}

// ---- offline model installer (desktop app only; the route enforces that) ---------------------
/** Which offline models are really downloaded (the engines report "available" as soon as their Python package is installed). */
const HUB = path.join(process.env.HF_HOME || path.join(os.homedir(), ".cache/huggingface"), "hub");
// The main weights file of each model and its minimum size: small side files (e.g. a preprocessor .onnx) land first,
// so "present" must mean the big weights file is fully there, not just that the folder exists.
const REPO: Record<string, [string, string, number, number]> = {
  "parakeet-v2": ["models--istupakov--parakeet-tdt-0.6b-v2-onnx", "encoder-model.int8.onnx", 5e8, 0.68e9],
  "parakeet-v3": ["models--istupakov--parakeet-tdt-0.6b-v3-onnx", "encoder-model.int8.onnx", 5e8, 0.7e9],
  whisper: ["models--mobiuslabsgmbh--faster-whisper-large-v3-turbo", "model.bin", 1e9, 1.65e9],
};
export function modelsPresent(): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [name, [dir, file, min]] of Object.entries(REPO)) {
    try {
      const snaps = path.join(HUB, dir, "snapshots");
      out[name] = fs.readdirSync(snaps).some(sn => { try { return fs.statSync(path.join(snaps, sn, file)).size >= min; } catch { return false; } });
    } catch { out[name] = false; }
  }
  return out;
}
const blobBytes = (name: string) => { try { const d = path.join(HUB, REPO[name][0], "blobs"); return fs.readdirSync(d).reduce((n, f) => { try { const st = fs.statSync(path.join(d, f)); return n + (st.isFile() ? st.size : 0); } catch { return n; } }, 0); } catch { return 0; } };
/** 0…1 for the model that is downloading now: bytes in its cache folder (incl. .incomplete files) / expected size. */
export function downloadProgress(): number | null {
  if (!install.running || !install.current || !REPO[install.current]) return null;
  return Math.max(0, Math.min(0.99, blobBytes(install.current) / REPO[install.current][3]));
}

export type ModelName = "parakeet-v2" | "parakeet-v3" | "whisper";
export const MODELS: ModelName[] = ["parakeet-v2", "parakeet-v3", "whisper"];
type Install = { running: boolean; current: string | null; models: Record<string, "pending" | "downloading" | "ok" | "failed">; log: string[]; exit: number | null };
let install: Install = { running: false, current: null, models: {}, log: [], exit: null };
export const installStatus = () => install;

export function startInstall(models: ModelName[]) {
  if (install.running) throw new Error("A download is already running");
  const list = models.filter(m => MODELS.includes(m));
  const picked = list.length ? list : MODELS;
  install = { running: true, current: null, models: Object.fromEntries(picked.map(m => [m, "pending" as const])), log: [], exit: null };
  const proc = Bun.spawn(["bash", path.join(ROOT, "transcriber/setup.sh"), ...picked], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  const read = async (stream: ReadableStream<Uint8Array>) => {
    let buf = "";
    for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
      buf += new TextDecoder().decode(chunk);
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        install.log = [...install.log.slice(-40), line];
        const start = /^- (parakeet-v2|parakeet-v3|whisper) \.\.\./.exec(line);
        if (start) { install.current = start[1]; install.models[start[1]] = "downloading"; }
        else if (install.current && /^ok \(/.test(line)) install.models[install.current] = "ok";
        else if (install.current && /^FAILED/.test(line)) install.models[install.current] = "failed";
        emit("install", install);
      }
    }
  };
  Promise.all([read(proc.stdout as ReadableStream<Uint8Array>), read(proc.stderr as ReadableStream<Uint8Array>), proc.exited]).then(async ([, , code]) => {
    install = { ...install, running: false, current: null, exit: code as number };
    log("offline model install finished, exit", code);
    await restartTranscriber();        // pick up the new engines/models
    emit("install", install);
  });
  emit("install", install);
  return install;
}
