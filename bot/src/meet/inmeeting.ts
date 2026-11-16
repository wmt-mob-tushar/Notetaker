// Everything after admission: chat notice, speaker timeline, roster, end detection, leave.
import fs from "node:fs";
import type { Page } from "playwright-core";
import { S, sel } from "./selectors.ts";
import { participantCount, shot } from "./join.ts";
import { humanClick } from "../x11.ts";
import { log, sleep, OUT, type BotConfig } from "../lifecycle.ts";

async function first(page: Page, list: string[], timeout = 3000) {
  const loc = sel(page, list).first();
  try { await loc.waitFor({ state: "visible", timeout }); return loc; } catch { return null; }
}

export async function postChatNotice(page: Page, text: string) {
  try {
    const btn = await first(page, S.chatButton, 5000);
    if (!btn) return log("chat button not found — skipping notice");
    await humanClick(page, btn);
    const box = await first(page, S.chatInput, 5000);
    if (!box) return log("chat input not found");
    await box.fill(text);
    await box.press("Enter");
    await sleep(800);
    // Close the side panel so it doesn't cover the recorded video.
    const close = await first(page, S.closePanel, 2000);
    if (close) await close.click().catch(() => {}); else await btn.click().catch(() => {});
    log("chat notice posted");
  } catch (e) { log("chat notice failed:", String(e)); }
}

/**
 * Inject a poller that reports who is speaking (tile "glow" classes) and the roster.
 * Events → speakers.jsonl as {t: ms since recording start, name, on} and roster.json.
 */
export async function trackSpeakers(page: Page, t0: number, botName: string) {
  const file = fs.createWriteStream(`${OUT}/speakers.jsonl`, { flags: "a" });
  const roster = new Map<string, { firstSeen: number; lastSeen: number }>();
  await page.exposeFunction("__wmtSpeaker", (name: string, on: boolean) => {
    if (!name || name.includes(botName)) return;
    file.write(JSON.stringify({ t: Date.now() - t0, name, on }) + "\n");
  });
  await page.exposeFunction("__wmtRoster", (names: string[]) => {
    const now = Date.now() - t0;
    for (const n of names) {
      if (!n || n.includes(botName)) continue;
      const r = roster.get(n);
      if (r) r.lastSeen = now; else roster.set(n, { firstSeen: now, lastSeen: now });
    }
    fs.writeFileSync(`${OUT}/roster.json`, JSON.stringify([...roster].map(([name, v]) => ({ name, ...v })), null, 1));
  });
  await page.evaluate(({ tileSel, nameSel, classes }) => {
    const w = window as any;
    if (w.__wmtSpeakerTimer) return;
    const state = new Map<string, boolean>();
    const nameOf = (t: Element) => {
      for (const sel of nameSel) {
        const el = t.querySelector(sel);
        const n = (el?.getAttribute("data-self-name") || el?.textContent || "").trim();
        if (n) return n;
      }
      return "";
    };
    const speaking = (t: Element) => {
      if (classes.some((c: string) => t.querySelector("." + c) || t.classList.contains(c))) return true;
      const lvl = t.querySelector("[data-audio-level]");
      return !!lvl && lvl.getAttribute("data-audio-level") !== "0";
    };
    let tick = 0;
    w.__wmtSpeakerTimer = setInterval(() => {
      const seen: string[] = [];
      document.querySelectorAll(tileSel).forEach(t => {
        const n = nameOf(t); if (!n) return;
        seen.push(n);
        const on = speaking(t);
        if (state.get(n) !== on) { state.set(n, on); w.__wmtSpeaker(n, on); }
      });
      if (++tick % 20 === 0) w.__wmtRoster(seen); // every ~5 s
    }, 250);
  }, { tileSel: S.participantTile, nameSel: S.tileName, classes: S.speakingClasses });
}

export type EndReason = "meeting_ended" | "alone" | "removed" | "max_duration" | "stopped";

/** Resolve when the meeting is over for the bot. */
export async function waitForEnd(page: Page, cfg: BotConfig, stop: { requested: boolean }): Promise<EndReason> {
  const started = Date.now();
  let aloneSince: number | null = null;
  let hadCompany = false;   // were other people ever here? then "alone" means everyone left
  while (true) {
    if (stop.requested) return "stopped";
    if (Date.now() - started > cfg.maxDurationSec * 1000) return "max_duration";
    if (page.isClosed()) return "meeting_ended";
    try {
      if (await sel(page, S.ended).first().isVisible()) { await shot(page, "ended"); return "meeting_ended"; }
      if (await sel(page, S.rejected).first().isVisible()) return "removed";
      if (!(await sel(page, S.inCall).first().isVisible())) {
        await sleep(3000);
        if (!(await sel(page, S.inCall).first().isVisible())) { await shot(page, "left-call"); return "meeting_ended"; }
      }
      const others = await participantCount(page, cfg.botName);
      const aloneHint = await sel(page, S.aloneHint).first().isVisible();
      if (others > 0 && !aloneHint) hadCompany = true;
      if (others === 0 || aloneHint) {
        aloneSince ??= Date.now();
        // Everyone left → wrap up quickly. Nobody came yet → give them aloneTimeoutSec to show up.
        const limit = hadCompany ? cfg.everyoneLeftSec : cfg.aloneTimeoutSec;
        if (Date.now() - aloneSince > limit * 1000) { log(hadCompany ? "everyone left" : "nobody joined"); return "alone"; }
      } else aloneSince = null;
    } catch (e) { log("monitor error:", String(e)); }
    await sleep(2000);
  }
}

export async function leaveMeet(page: Page) {
  try {
    const btn = await first(page, S.leave, 2000);
    if (btn) await btn.click();
    const just = await first(page, S.justLeave, 2000);
    if (just) await just.click();
    await sleep(1000);
  } catch {}
}

/**
 * Keeps the recording clean and the audio flowing while in the call (runs inside the page):
 *  - un-mirrors the bot's own camera tile (Meet mirrors self-view; the recording should show it as others see it)
 *  - forces every Meet <audio> element to play, unmuted, on the default output. A signed-in profile created on
 *    the desktop can carry a saved speaker choice that doesn't exist in the container, which made Meet play
 *    into nothing and left the recording silent.
 *  - clicks away tips/pop-ups ("Got it", "Dismiss") that would otherwise sit on top of the video.
 * Node side logs audio health every 20 s so a silent recording is diagnosable from bot.log.
 */
export async function keepMeetingClean(page: Page, stop: { requested: boolean }) {
  await page.evaluate(() => {
    const w = window as any;
    if (w.__wmtClean) return;
    w.__wmtClean = true;
    const isLocal = (v: HTMLVideoElement) => {
      const s = v.srcObject as MediaStream | null;
      return !!s && s.getVideoTracks().some((t) => /logo\.y4m|fake|virtual/i.test(t.label));
    };
    const tick = () => {
      // 1) un-mirror our own video (and any mirrored wrapper up the tree)
      // Meet only ever mirrors the local self-view, so any mirrored video (or wrapper) is ours.
      // (Track labels can't be relied on: Meet feeds self-view through its effects pipeline.)
      document.querySelectorAll("video").forEach((v) => {
        let el: HTMLElement | null = v as HTMLElement;
        for (let i = 0; i < 4 && el; i++, el = el.parentElement) {
          const tf = getComputedStyle(el).transform;
          if (tf && tf.startsWith("matrix(-1")) el.style.setProperty("transform", "none", "important");
        }
      });
      // 2) make sure remote audio is audible on the default device
      document.querySelectorAll("audio").forEach((a: any) => {
        if (a.muted) a.muted = false;
        if (a.volume < 1) a.volume = 1;
        if (a.sinkId && a.sinkId !== "default" && typeof a.setSinkId === "function") a.setSinkId("").catch(() => {});
        if (a.paused && a.srcObject) a.play().catch(() => {});
      });
      // 3) dismiss tips that cover the stage
      document.querySelectorAll("button").forEach((b) => {
        const t = (b.textContent || "").trim();
        if (/^(Got it|Dismiss|No thanks)$/.test(t) && (b as HTMLElement).offsetParent) (b as HTMLElement).click();
      });
    };
    tick();
    setInterval(tick, 1000);
  }).catch((e) => log("clean init failed", String(e)));

  // Audio health every 10 s: what arrives over WebRTC, the state of Meet's AudioContexts, and what
  // PulseAudio actually receives. If voices arrive but the recording stays silent twice in a row,
  // switch on our own player (__wmtPlay) so the recording gets the audio anyway.
  const { execFileSync } = await import("node:child_process");
  (async () => {
    let lastEnergy = 0, silentWithVoice = 0, fallback = false, n = 0;
    while (!stop.requested && !page.isClosed()) {
      await sleep(fallback || n > 12 ? 20000 : 5000);
      n++;
      try {
        const st: any = await page.evaluate(async () => {
          const w = window as any;
          (w.__wmtCtxs || []).forEach((c: any) => { if (c.state === "suspended") c.resume().catch(() => {}); });
          let bytes = 0, energy = 0, level = 0, inbound = 0;
          const detail: string[] = [];
          for (const [pi, pc] of (w.__wmtPCs || []).entries()) {
            try {
              const rep = await pc.getStats();
              rep.forEach((r: any) => {
                if (r.type === "inbound-rtp" && r.kind === "audio") {
                  inbound++; bytes += r.bytesReceived || 0; energy += r.totalAudioEnergy || 0; level = Math.max(level, r.audioLevel || 0);
                  // Decoder view: samples decoded vs concealed (Chrome filling in because nothing decodable arrived).
                  const codec = r.codecId ? rep.get(r.codecId) : null;
                  detail.push(`pc${pi}/ssrc${r.ssrc} ${codec?.mimeType || "?"} pkts=${r.packetsReceived} lost=${r.packetsLost} ` +
                    `samples=${r.totalSamplesReceived} concealed=${r.concealedSamples} silentConcealed=${r.silentConcealedSamples} ` +
                    `emitted=${r.jitterBufferEmittedCount} energy=${(r.totalAudioEnergy || 0).toFixed(5)} level=${r.audioLevel} track=${r.trackIdentifier || "-"} dec=${r.decoderImplementation || "-"}`);
                }
              });
              detail.push(`pc${pi} state=${pc.connectionState} rx-audio=[${pc.getReceivers().filter((x: any) => x.track?.kind === "audio").map((x: any) => `${x.track.id.slice(0, 6)}:${x.track.readyState}${x.track.muted ? "/muted" : ""}${x.track.enabled ? "" : "/disabled"}`).join(" ")}] cfg=${JSON.stringify(pc.getConfiguration?.()?.encodedInsertableStreams ?? null)}`);
            } catch (e) { detail.push(`pc${pi} stats error ${e}`); }
          }
          const els = [...document.querySelectorAll("audio,video")].map((e: any) => `${e.tagName}${e.srcObject ? "(stream:" + e.srcObject.getAudioTracks().length + "a)" : "(src)"}${e.paused ? "/paused" : "/playing"}${e.muted ? "/muted" : ""} v=${e.volume}`);
          detail.push(`media elements: ${els.join(", ") || "none"}`);
          try { detail.push(`meet audio graph: ${w.__wmtCtxLevels ? w.__wmtCtxLevels() : "no hook"}`); } catch (e) { detail.push(`meet audio graph error ${e}`); }
          detail.push(`bot playback: tracks=${w.__wmtPlayed || 0} ctx=${w.__wmtPlayCtx ? w.__wmtPlayCtx.state : "none"}${w.__wmtPlayErr ? " err=" + w.__wmtPlayErr : ""}`);
          for (const [pi, pc] of (w.__wmtPCs || []).entries()) {
            try {
              const codecs = pc.getTransceivers().filter((t: any) => t.receiver.track?.kind === "audio").map((t: any) => `${t.mid}:${t.direction}:${(t.receiver.getParameters().codecs || []).map((c: any) => c.mimeType + "/" + c.payloadType).join("|")}${t.receiver.transform ? "+transform" : ""}`);
              const rtpmap = (pc.remoteDescription?.sdp || "").split("\n").filter((l: string) => /^a=rtpmap:\d+ /.test(l)).map((l: string) => l.trim().slice(9)).slice(0, 12);
              detail.push(`pc${pi} audio transceivers=[${codecs.join(" ")}] remote rtpmap=[${rtpmap.join(", ")}]`);
            } catch (e) { detail.push(`pc${pi} codec probe error ${e}`); }
          }
          return {
            pcs: (w.__wmtPCs || []).length, tracks: (w.__wmtTracks || []).filter((t: any) => t.readyState === "live").length,
            ctx: (w.__wmtCtxs || []).map((c: any) => c.state).join(",") || "none",
            inbound, kb: Math.round(bytes / 1024), energy, level: Math.round(level * 1000) / 1000, fallback: !!w.__wmtPlayer, detail,
          };
        });
        let pulseDb = -91;
        try {
          const out = execFileSync("ffmpeg", ["-hide_banner", "-f", "pulse", "-i", "meet_sink.monitor", "-t", "1.5", "-af", "volumedetect", "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"] }).toString();
          pulseDb = Number(/max_volume: (-?[\d.]+) dB/.exec(out)?.[1] ?? -91);
        } catch (e: any) { const out = String(e.stderr || ""); pulseDb = Number(/max_volume: (-?[\d.]+) dB/.exec(out)?.[1] ?? -91); }
        const voice = st.energy > lastEnergy + 1e-6;
        lastEnergy = st.energy;
        for (const d of st.detail || []) log(`  audio detail: ${d}`);
        log(`audio health: webrtc pcs=${st.pcs} liveTracks=${st.tracks} inbound=${st.inbound} rx=${st.kb}KB level=${st.level} voiceArriving=${voice} | meet AudioContexts=${st.ctx} | recorder max=${pulseDb}dB | fallback=${st.fallback}`);
        // Chrome only measures energy for tracks something plays, so "silent recorder + live remote tracks"
        // is the trigger. If people are merely quiet, our extra player is harmless; if Meet's playback works,
        // the recorder isn't silent and this never fires (no doubled audio).
        if (st.tracks > 0 && pulseDb < -80) silentWithVoice++; else silentWithVoice = 0;
        if (!fallback && silentWithVoice >= 2) {
          fallback = true;
          const r = await page.evaluate(() => (window as any).__wmtPlay?.());
          log(`remote audio tracks are live but the recording is silent — playing them ourselves (${r})`);
        }
      } catch (e) { log("audio health error", String(e)); }
    }
  })();
}
