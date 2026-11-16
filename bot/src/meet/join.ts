// Pre-join screen → knock → wait in lobby → admitted (or a clear failure reason).
import type { Page } from "playwright-core";
import { S, sel } from "./selectors.ts";
import { humanClick, humanType } from "../x11.ts";
import { log, report, sleep, OUT, type BotConfig } from "../lifecycle.ts";

export class JoinError extends Error {
  reason: string;
  constructor(reason: string, msg?: string) { super(msg || reason); this.reason = reason; }
}

async function visible(page: Page, list: string[], timeout = 0) {
  const loc = sel(page, list).first();
  try {
    if (timeout) await loc.waitFor({ state: "visible", timeout });
    return (await loc.isVisible()) ? loc : null;
  } catch { return null; }
}

export async function shot(page: Page, name: string) {
  try { await page.screenshot({ path: `${OUT}/screens/${Date.now()}-${name}.png` }); } catch {}
}

export function meetUrl(url: string) {
  const u = new URL(url.startsWith("http") ? url : `https://meet.google.com/${url}`);
  u.searchParams.set("hl", "en");
  return u.toString();
}

/** Count real participant tiles that carry a name (the bot's own preview tile excluded). */
/** Other people in the call (the bot itself excluded). A signed-in bot shows its account's name,
 *  not "WMT Notetaker", so count unique participant ids and drop our own tile instead of matching names. */
export async function participantCount(page: Page, botName: string): Promise<number> {
  return page.evaluate(({ sel, bot }) => {
    const ids = new Set<string>();
    let selfSeen = false;
    document.querySelectorAll(sel).forEach((t) => {
      const id = t.getAttribute("data-participant-id") || "";
      const text = (t.textContent || "");
      const isSelf = text.includes(bot);   // a guest bot's tile carries its display name
      if (isSelf) { selfSeen = true; return; }
      if (id) ids.add(id);
    });
    // If no tile looked like ours, assume one of the ids is us.
    return selfSeen ? ids.size : Math.max(ids.size - 1, 0);
  }, { sel: S.participantTile, bot: botName });
}

async function onPrejoin(page: Page, cfg: BotConfig, asGuest: boolean) {
  // Clear any blocking pop-ups first.
  for (let i = 0; i < 3; i++) {
    const d = await visible(page, S.dismissible);
    if (!d) break;
    await humanClick(page, d); await sleep(600);
  }
  // Either the name field or the newer "Continue as guest" step shows up first.
  let first = await visible(page, [...S.nameInput, ...S.continueAsGuest], asGuest ? 45000 : 4000);
  const guestStep = await visible(page, S.continueAsGuest);
  if (guestStep) {
    log("clicking Continue as guest");
    await humanClick(page, guestStep);
    first = await visible(page, S.nameInput, 20000);
  }
  const nameField = first && (await visible(page, S.nameInput));
  if (nameField) {
    if (!asGuest) log("profile is signed out (name field shown) — joining as guest");
    await humanType(page, nameField, cfg.botName);
    await sleep(400);
  } else if (asGuest) {
    if (await visible(page, S.signInRequired)) throw new JoinError("sign_in_required", "Meeting only allows signed-in users");
  }
  // Mic off, camera on (camera shows the WMT logo card).
  const mic = await visible(page, S.micOff, 3000);
  if (mic) { await humanClick(page, mic); await sleep(300); }
  const cam = await visible(page, S.camOn);
  if (cam) { await humanClick(page, cam); await sleep(300); }
}

// ---- Google's join refusal (pattern learned from Vexa's refusal module, Apache-2.0; see NOTICE)
// Meet refuses roughly half of anonymous guest knocks at random: it answers HTTP 403 to
// MeetingSpaceService/ResolveMeetingSpace (lobby load) or MeetingDeviceService/CreateMeetingDevice
// (right after "Ask to join"), then shows "You can't join this video call". The host never gets a
// request. Each knock is independent, so the fix is to knock again quickly, not to wait longer.
const REFUSING_RPC = /(MeetingSpaceService\/ResolveMeetingSpace|MeetingDeviceService\/CreateMeetingDevice)/;
let refusedRpc: string | null = null;
function watchRefusal(page: Page) {
  page.on("response", (r) => {
    try {
      const m = r.status() === 403 ? REFUSING_RPC.exec(r.url()) : null;
      if (m) { refusedRpc = m[1].split("/")[1]; log(`Google refused the join: ${refusedRpc} → 403`); }
    } catch {}
  });
}
async function refused(page: Page) { return !!refusedRpc || !!(await visible(page, S.cantJoin)); }

/** Drop the anonymous guest's Google cookies/storage so the next knock looks like a new guest. */
async function freshGuest(page: Page) {
  try { await page.context().clearCookies(); } catch {}
  try {
    const cdp = await page.context().newCDPSession(page);
    for (const origin of ["https://meet.google.com", "https://accounts.google.com", "https://www.google.com"])
      await cdp.send("Storage.clearDataForOrigin", { origin, storageTypes: "all" }).catch(() => {});
    await cdp.detach().catch(() => {});
  } catch {}
}

/** Returns once admitted. Throws JoinError with a reason otherwise. */
export async function joinMeet(page: Page, cfg: BotConfig) {
  const asGuest = !cfg.authenticated;
  const maxKnocks = Math.min(Math.max(Number(cfg.maxKnocks) || 10, 1), 20);
  const deadline = Date.now() + cfg.lobbyTimeoutSec * 1000;
  watchRefusal(page);
  for (let knock = 1; knock <= maxKnocks; knock++) {
    refusedRpc = null;
    await report("joining", knock > 1 ? { knock, message: `Google refused knock ${knock - 1}, asking again (${knock}/${maxKnocks})` } : { knock });
    await page.goto(meetUrl(cfg.meetingUrl), { waitUntil: "domcontentloaded", timeout: 60000 });
    // Real X11 clicks land on whatever tab is in front — make sure that is Meet, and close stray tabs.
    for (const other of page.context().pages()) if (other !== page) await other.close().catch(() => {});
    await page.bringToFront().catch(() => {});
    await sleep(2500 + Math.random() * 1500);
    // Invalid codes (and some sign-in-only meetings for guests) redirect away from the meeting URL.
    const code = new URL(meetUrl(cfg.meetingUrl)).pathname.split("/").pop()!;
    if (!page.url().includes(code)) {
      await shot(page, "redirected");
      throw new JoinError(asGuest ? "invalid_or_signin" : "invalid_link", `Meet redirected to ${page.url().split("?")[0]}`);
    }

    let result: Admission;
    if (await refused(page)) {
      result = "refused";
      log(`knock ${knock}: refused while the lobby loaded`);
    } else {
      await onPrejoin(page, cfg, asGuest);
      const btn = await visible(page, S.joinButton, 30000);
      if (!btn) {
        if (await refused(page)) result = "refused";
        else { await shot(page, "no-join-button"); throw new JoinError("no_join_button", "Join button not found"); }
      } else {
        const label = (await btn.textContent())?.trim();
        await humanClick(page, btn);
        log(`knock ${knock}: clicked ${label}`);
        result = await waitForAdmission(page, cfg, deadline);
      }
    }
    if (result === "admitted") return;
    if (result !== "refused") throw new JoinError(result);
    await shot(page, `refused-${knock}`);
    if (Date.now() > deadline - 15000) break;
    if (asGuest && cfg.freshGuestEachKnock) await freshGuest(page);
    await sleep(1000 + Math.random() * 2000);
  }
  throw new JoinError("refused", `Google refused all ${maxKnocks} join attempts (host never got a request)`);
}

type Admission = "admitted" | "refused" | "rejected" | "lobby_timeout" | "captcha";

// A real challenge is a large, on-screen frame that stays up; hidden/zero-size frames are ignored.
async function captchaShown(page: Page) {
  for (const f of await sel(page, S.captcha).all()) {
    const b = await f.boundingBox().catch(() => null);
    if (b && b.width > 250 && b.height > 250 && b.y < 1080 && b.x < 1920) return true;
  }
  return false;
}

async function waitForAdmission(page: Page, cfg: BotConfig, deadline: number): Promise<Admission> {
  let reportedLobby = false, captchaHits = 0, reportedCaptcha = false, lastDiag = 0, diagN = 0, lastJoinClick = Date.now();
  while (Date.now() < deadline) {
    if (Date.now() - lastDiag > 30000) {
      // Diagnostics while waiting: what does the page actually say?
      lastDiag = Date.now(); diagN++;
      const txt = await page.evaluate(() => (document.body?.innerText || "").replace(/\s+/g, " ").slice(0, 400)).catch((e) => `eval failed: ${e}`);
      if (diagN > 1) log(`lobby #${diagN} page says: "${txt.slice(0, 200)}"`);
    }
    if (await visible(page, S.inCall)) {
      // Leave-call is visible only after admission; tiles confirm the call UI rendered.
      await sleep(1500);
      if (!(await visible(page, S.waitingRoom))) return "admitted";
    }
    if (await visible(page, S.waitingRoom)) {
      if (!reportedLobby) { reportedLobby = true; await report("waiting_room"); await shot(page, "lobby"); }
    }
    // Still (or again) on the pre-join screen — e.g. the first click hit "Rejoin" on a stale page — so press join.
    if (!reportedLobby && Date.now() - lastJoinClick > 8000) {
      const again = await visible(page, S.joinButton.slice(0, 3));
      if (again) {
        lastJoinClick = Date.now();
        log(`still on pre-join screen, clicking ${(await again.textContent())?.trim()}`);
        await humanClick(page, again);
      }
    }
    if (await visible(page, S.rejected)) { await shot(page, "rejected"); return "rejected"; }
    if (await visible(page, S.lobbyExpired)) return "lobby_timeout";
    if (await refused(page)) return "refused";
    captchaHits = (await captchaShown(page)) ? captchaHits + 1 : 0;
    if (captchaHits >= 3 && !reportedCaptcha) {
      // Don't give up: someone can solve it from the live view (noVNC) and the bot carries on.
      reportedCaptcha = true; await shot(page, "captcha");
      await report("joining", { note: "captcha", message: "Google asked for a captcha — solve it in the live view" });
    }
    await sleep(1000);
  }
  return "lobby_timeout";
}
