// Self-test helper ("speaker" mode): a signed-in bot that CREATES a Meet (meet.new), joins it with its
// microphone ON playing /out/speech.wav, admits anyone who knocks, stays `speakSec`, then leaves.
// Lets us verify the notetaker's recording/transcription end to end without a human in the call.
import fs from "node:fs";
import { chromium } from "playwright-core";
import { log, sleep, OUT } from "./lifecycle.ts";
import { S, sel } from "./meet/selectors.ts";
import { humanClick } from "./x11.ts";

const cfg = JSON.parse(process.env.BOT_CONFIG || "{}");
const W = Number(process.env.SCREEN_W || 1280), H = Number(process.env.SCREEN_H || 720);
const ctx = await chromium.launchPersistentContext("/profile", {
  executablePath: "/usr/bin/google-chrome", headless: false, viewport: null, locale: "en-US",
  ignoreDefaultArgs: ["--enable-automation", "--mute-audio"],
  args: ["--no-sandbox", `--window-size=${W},${H}`, "--window-position=0,0", "--no-first-run",
    "--disable-blink-features=AutomationControlled", "--autoplay-policy=no-user-gesture-required",
    "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
    "--use-file-for-fake-video-capture=/app/assets/logo.y4m", `--use-file-for-fake-audio-capture=${OUT}/speech.wav`, "--lang=en-US"],
});
await ctx.grantPermissions(["microphone", "camera"], { origin: "https://meet.google.com" }).catch(() => {});
const page = ctx.pages()[0] || await ctx.newPage();
await page.goto("https://meet.google.com/new?hl=en", { waitUntil: "domcontentloaded", timeout: 60000 });
for (let i = 0; i < 60 && !/\/[a-z]{3}-[a-z]{4}-[a-z]{3}/.test(page.url()); i++) await sleep(500);
const code = /\/([a-z]{3}-[a-z]{4}-[a-z]{3})/.exec(page.url())?.[1];
if (!code) { log("speaker: meet.new did not give a meeting code", page.url()); await page.screenshot({ path: `${OUT}/speaker-fail.png` }); process.exit(1); }
const url = `https://meet.google.com/${code}`;
fs.writeFileSync(`${OUT}/meeting-url.txt`, url);
log("speaker: created", url);
await sleep(3000);
const join = sel(page, S.joinButton).first();
await join.waitFor({ state: "visible", timeout: 30000 });
await humanClick(page, join);
await sel(page, S.inCall).first().waitFor({ state: "visible", timeout: 30000 });
log("speaker: in the call, mic on, playing speech.wav");
fs.writeFileSync(`${OUT}/speaker-ready`, "1");
const until = Date.now() + (cfg.speakSec || 90) * 1000;
while (Date.now() < until) {
  // admit anyone waiting (the notetaker, if it ends up in the lobby)
  for (const b of await page.locator('button:has-text("Admit"), button:has-text("View all")').all()) await b.click().catch(() => {});
  await sleep(2000);
}
log("speaker: leaving");
await page.screenshot({ path: `${OUT}/speaker-end.png` }).catch(() => {});
await sel(page, S.leave).first().click().catch(() => {});
await sleep(2000);
await ctx.close();
