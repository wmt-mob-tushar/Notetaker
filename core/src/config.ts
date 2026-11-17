import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dir, "../..");            // wmt-notetaker/
export const DATA = process.env.WMT_DATA || path.join(os.homedir(), "WMT-Notetaker");
export const MEETINGS = path.join(DATA, "meetings");
export const SECRETS = path.join(DATA, "secrets");
export const DB_PATH = path.join(DATA, "notetaker.sqlite");
export const PORT = Number(process.env.PORT || 4545);
export const TRANSCRIBER_PORT = Number(process.env.TRANSCRIBER_PORT || 8766);

for (const d of [DATA, MEETINGS, SECRETS]) fs.mkdirSync(d, { recursive: true });
try { fs.chmodSync(SECRETS, 0o700); } catch {}

// Load <repo>/.env and ~/WMT-Notetaker/.env (API keys, Google credentials) into process.env; real env vars win.
for (const file of [path.join(ROOT, ".env"), path.join(DATA, ".env")]) {
  try {
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
    }
  } catch {}
}

export type Settings = {
  botName: string;
  autoJoin: "all" | "hosted" | "external" | "off";
  excludeKeywords: string[];
  reminderMinutes: number;
  joinBeforeSec: number;
  lobbyTimeoutSec: number;
  everyoneLeftSec: number;
  chatNotice: string;
  sttMode: "hybrid" | "cloud" | "local";
  language: string;            // auto | mixed | en | hi | gu
  localFallback: boolean;
  vocabulary: string;          // comma-separated key terms (names, products)
  summaryTemplate: string;
  autoSummarize: boolean;
  autoTranscribe: boolean;
  emailMode: "review" | "auto" | "off";
  emailExtraRecipients: string[];
  googleClientId: string;
  googleClientSecret: string;
  retentionDays: number;       // 0 = keep forever
  saveDir: string;             // where new recordings are saved ("" = ~/WMT-Notetaker/meetings)
  onboarded: boolean;          // the first-run setup guide was finished (or skipped)
};

export const DEFAULT_SETTINGS: Settings = {
  botName: "Cadence Notetaker",
  autoJoin: "all",
  excludeKeywords: ["personal", "lunch", "focus time"],
  reminderMinutes: 5,
  joinBeforeSec: 60,
  lobbyTimeoutSec: 600,
  everyoneLeftSec: 15,
  chatNotice: "Hi! Cadence Notetaker is recording this meeting to share notes and action items afterwards.",
  sttMode: "hybrid",
  language: "auto",
  localFallback: true,
  vocabulary: "WebMob, WMT",
  summaryTemplate: "standard",
  autoSummarize: true,
  autoTranscribe: true,
  emailMode: "review",
  emailExtraRecipients: [],
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  retentionDays: 0,
  saveDir: "",
  onboarded: false,
};
