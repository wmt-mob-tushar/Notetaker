// WMT Notetaker bot entry: launch Chrome → join Meet → record → leave → finalize.
import fs from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { loadConfig, initLifecycle, report, log, sleep, OUT } from "./lifecycle.ts";
import { participantCount, joinMeet, JoinError, shot } from "./meet/join.ts";
import { postChatNotice, trackSpeakers, waitForEnd, leaveMeet, keepMeetingClean, type EndReason } from "./meet/inmeeting.ts";
import { Recorder } from "./record.ts";
import { AUDIO_HOOK } from "./meet/audio-hook.ts";
import { cameraHook } from "./meet/camera-hook.ts";
const LOGO = (() => { try { return "data:image/jpeg;base64," + fs.readFileSync("/app/assets/logo-src.jpeg").toString("base64"); } catch { return ""; } })();

const cfg = loadConfig();
initLifecycle(cfg);
fs.mkdirSync(`${OUT}/screens`, { recursive: true });

const W = Number(process.env.SCREEN_W || 1920), H = Number(process.env.SCREEN_H || 1080);
const stop = { requested: false };
let ctx: BrowserContext | null = null;
let chromeProc: ChildProcess | null = null;
let recorder: Recorder | null = null;
let finished = false;

async function launch(): Promise<Page> {
  const userDataDir = cfg.authenticated ? "/profile" : "/tmp/guest-profile";
  if ((cfg as any).browser !== "playwright") return launchPlain(userDataDir);
  ctx = await chromium.launchPersistentContext(userDataDir, {
    executablePath: "/usr/bin/google-chrome",
    headless: false,
    viewport: null,
    locale: "en-US",
    ignoreDefaultArgs: ["--enable-automation", "--mute-audio"],
    args: [
      "--kiosk", `--window-size=${W},${H}`, "--window-position=0,0",
      "--no-sandbox", "--no-first-run", "--no-default-browser-check",
      "--disable-blink-features=AutomationControlled",
      "--autoplay-policy=no-user-gesture-required",
      "--use-fake-ui-for-media-stream",
      "--remote-debugging-port=9222",   // container-local only (no -p mapping); used for live diagnosis via docker exec
      "--disable-features=Translate,MediaRouter",
      "--disable-notifications", "--lang=en-US",
    ],
  });
  await ctx.grantPermissions(["microphone", "camera"], { origin: "https://meet.google.com" }).catch(() => {});
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => undefined });
  });
  await page.addInitScript(AUDIO_HOOK);
  await page.addInitScript(cameraHook(LOGO));
  return page;
}

/** Default: start Google Chrome exactly as a person would (no Playwright flags, no injected scripts,
 *  no fake devices, camera off like MeetGeek), then attach over the DevTools port to drive it. */
async function launchPlain(userDataDir: string): Promise<Page> {
  chromeProc = spawn("/usr/bin/google-chrome", [
    `--user-data-dir=${userDataDir}`, "--no-sandbox", "--no-first-run", "--no-default-browser-check",
    "--password-store=basic",                 // the signed-in profile's cookies are encrypted with this key
    "--disable-extensions", "--disable-sync", // a Gmail sign-in syncs its extensions (AdBlock, Ghostery…) — their tabs cover Meet
    "--use-fake-ui-for-media-stream",         // auto-accept the mic/camera permission prompt
    "--autoplay-policy=no-user-gesture-required",
    "--remote-debugging-port=9222",           // container-local; how we drive it
    "--kiosk", `--window-size=${W},${H}`, "--window-position=0,0", "--lang=en-US", "about:blank",
  ], { stdio: "ignore" });
  chromeProc.on("exit", (code) => log("chrome exited", code));
  let browser = null;
  for (let i = 0; i < 60 && !browser; i++) { await sleep(500); browser = await chromium.connectOverCDP("http://127.0.0.1:9222").catch(() => null); }
  if (!browser) throw new Error("Chrome did not start (no DevTools endpoint)");
  ctx = browser.contexts()[0];
  log("plain Chrome attached", browser.version());
  const page = ctx.pages()[0] || await ctx.newPage();
  // The bot's camera shows the WMT logo, drawn on a canvas inside the page (no fake-device flag,
  // which would also replace Chrome's speakers).
  if (LOGO) await page.addInitScript(cameraHook(LOGO));
  return page;
}

async function closeBrowser() {
  await ctx?.close().catch(() => {});
  if (chromeProc && chromeProc.exitCode === null) { chromeProc.kill("SIGTERM"); await sleep(1500); if (chromeProc.exitCode === null) chromeProc.kill("SIGKILL"); }
  chromeProc = null;
}

async function finish(status: string, extra: Record<string, unknown> = {}) {
  if (finished) return;
  finished = true;
  let rec: { file: string | null; durationSec: number } = { file: null, durationSec: 0 };
  if (recorder) {
    await report("finalizing");
    await recorder.stop();
    rec = recorder.finalize();
  }
  fs.writeFileSync(`${OUT}/meta.json`, JSON.stringify({
    meetingUrl: cfg.meetingUrl, botName: cfg.botName, recordingStartedAt: recorder?.startedAt || null,
    endedAt: Date.now(), video: rec.file, audio: fs.existsSync(`${OUT}/audio.flac`) ? "audio.flac" : null,
    durationSec: rec.durationSec, endStatus: status, ...extra,
  }, null, 1));
  await report(status, { ...extra, durationSec: rec.durationSec, video: rec.file });
  await closeBrowser();
  process.exit(status === "done" ? 0 : 1);
}

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    log("received", sig);
    stop.requested = true;
    // If we are not in the call loop yet, finish right away.
    if (!recorder) finish("failed", { reason: "stopped_before_join" });
    else setTimeout(() => finish("done", { reason: "stopped" }), 8000);
  });
}

async function main() {
  if (!cfg.meetingUrl) throw new Error("BOT_CONFIG.meetingUrl is required");
  log("WMT Notetaker starting", { meetingId: cfg.meetingId, url: cfg.meetingUrl, auth: cfg.authenticated });
  let page = await launch();
  const hosting = /meet\.google\.com\/new\b/.test(cfg.meetingUrl);
  if (hosting) {
    // Host mode: the signed-in bot creates the meeting, publishes its link, then joins it like any other.
    await page.goto("https://meet.google.com/new?hl=en", { waitUntil: "domcontentloaded", timeout: 60000 });
    for (let i = 0; i < 60 && !/\/[a-z]{3}-[a-z]{4}-[a-z]{3}/.test(page.url()); i++) await sleep(500);
    const code = /\/([a-z]{3}-[a-z]{4}-[a-z]{3})/.exec(page.url())?.[1];
    if (!code) { await shot(page, "host-failed"); throw new JoinError("host_failed", `meet.google.com/new gave no meeting code (${page.url().split("?")[0]})`); }
    cfg.meetingUrl = `https://meet.google.com/${code}`;
    fs.writeFileSync(`${OUT}/meeting-url.txt`, cfg.meetingUrl);
    log("hosting", cfg.meetingUrl);
    await report("joining", { message: `Created ${cfg.meetingUrl}`, meetingUrl: cfg.meetingUrl });
  }
  try {
    await joinMeet(page, cfg);
  } catch (e) {
    // Signed-in profile failed in a way a guest join might fix → retry once as guest.
    const reason = e instanceof JoinError ? e.reason : "error";
    if (cfg.authenticated && ["no_join_button", "refused"].includes(reason)) {
      log("signed-in join failed (", reason, ") — retrying as guest");
      await closeBrowser();
      cfg.authenticated = false;
      page = await launch();
      await joinMeet(page, cfg);
    } else throw e;
  }
  await report("admitted");
  await sleep(1500);
  // Like MeetGeek: don't record an empty room. Wait (up to aloneTimeoutSec) for at least one real person.
  if ((await participantCount(page, cfg.botName)) === 0) {
    await report("admitted", { message: "In the call — waiting for someone to join before recording" });
    const until = Date.now() + cfg.aloneTimeoutSec * 1000;
    while (!stop.requested && Date.now() < until && (await participantCount(page, cfg.botName).catch(() => 0)) === 0) await sleep(2000);
    if (stop.requested || (await participantCount(page, cfg.botName).catch(() => 0)) === 0) {
      log("nobody joined — leaving without recording");
      await leaveMeet(page);
      throw new JoinError("nobody_joined", "Nobody joined the meeting");
    }
  }
  recorder = new Recorder(cfg.quality);
  const t0 = recorder.start();
  await report("recording", { recordingStartedAt: t0 });
  await keepMeetingClean(page, stop);
  if (hosting) admitKnockers(page, stop);
  await trackSpeakers(page, t0, cfg.botName);
  if (cfg.chatNotice) await postChatNotice(page, cfg.chatNotice);
  const reason: EndReason = await waitForEnd(page, cfg, stop);
  log("meeting over:", reason);
  await shot(page, "end");
  await leaveMeet(page);
  await finish("done", { reason });
}

/** As host: let in anyone who asks to join. */
async function admitKnockers(page: Page, stop: { requested: boolean }) {
  while (!stop.requested && !page.isClosed()) {
    for (const b of await page.locator('button:has-text("Admit")').all().catch(() => [])) {
      await b.click().catch(() => {}); log("admitted a participant");
    }
    await sleep(2000);
  }
}

main().catch(async e => {
  const reason = e instanceof JoinError ? e.reason : "error";
  log("fatal:", reason, String(e?.stack || e));
  await finish("failed", { reason, message: String(e?.message || e) });
});
