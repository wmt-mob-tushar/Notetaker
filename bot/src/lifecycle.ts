// Bot config + status reporting to the desktop core.
import fs from "node:fs";
import path from "node:path";

export type BotConfig = {
  mode: "join" | "login";
  meetingId: string;
  meetingUrl: string;
  botName: string;          // "WMT Notetaker"
  authenticated: boolean;   // try the signed-in profile first
  callbackUrl?: string;     // e.g. http://host.docker.internal:4545/api/bot/callback
  token?: string;
  quality: "1080p" | "720p";
  lobbyTimeoutSec: number;  // give up waiting to be admitted
  aloneTimeoutSec: number;  // nobody else ever joined: leave after this long
  everyoneLeftSec: number;  // others were here and all left: leave after this long
  maxDurationSec: number;   // hard stop
  chatNotice: string | null;
  maxKnocks: number;              // re-knocks when Google refuses an anonymous guest (default 10)
  freshGuestEachKnock: boolean;   // wipe guest cookies/storage between knocks
};

export function loadConfig(): BotConfig {
  const raw = JSON.parse(process.env.BOT_CONFIG || "{}");
  return {
    mode: raw.mode || "join",
    meetingId: raw.meetingId || "test",
    meetingUrl: raw.meetingUrl || "",
    botName: raw.botName || "WMT Notetaker",
    authenticated: raw.authenticated ?? true,
    callbackUrl: raw.callbackUrl,
    token: raw.token,
    quality: raw.quality === "720p" ? "720p" : "1080p",
    lobbyTimeoutSec: raw.lobbyTimeoutSec ?? 600,
    aloneTimeoutSec: raw.aloneTimeoutSec ?? 600,
    everyoneLeftSec: raw.everyoneLeftSec ?? 15,
    maxDurationSec: raw.maxDurationSec ?? 4 * 3600,
    maxKnocks: raw.maxKnocks ?? 10,
    freshGuestEachKnock: raw.freshGuestEachKnock ?? false,
    chatNotice: raw.chatNotice === undefined
      ? "Hi! WMT Notetaker is recording this meeting to share notes and action items afterwards."
      : raw.chatNotice,
  };
}

export const OUT = "/out";
let cfg: BotConfig;
export function initLifecycle(c: BotConfig) { cfg = c; }

export function log(...a: unknown[]) {
  const line = `[${new Date().toISOString()}] ${a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ")}`;
  console.log(line);
  try { fs.appendFileSync(path.join(OUT, "bot.log"), line + "\n"); } catch {}
}

/** Report a status change (joining, waiting_room, recording, ...) to the core. Never throws. */
export async function report(status: string, detail: Record<string, unknown> = {}) {
  log("status:", status, detail);
  try {
    fs.writeFileSync(path.join(OUT, "status.json"), JSON.stringify({ status, ...detail, at: Date.now() }));
  } catch {}
  if (!cfg?.callbackUrl) return;
  try {
    await fetch(`${cfg.callbackUrl}/${cfg.meetingId}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bot-token": cfg.token || "" },
      body: JSON.stringify({ status, ...detail }),
      signal: AbortSignal.timeout(5000),
    });
  } catch (e) { log("callback failed:", String(e)); }
}

export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
