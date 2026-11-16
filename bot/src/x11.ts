// Real X11 input via xdotool. Google Meet ignores synthetic (isTrusted=false) CDP clicks on
// its join buttons, so we move the actual pointer along a human-looking curve and click.
import { execFileSync } from "node:child_process";
import type { Page, Locator } from "playwright-core";
import { log, sleep } from "./lifecycle.ts";

let hasXdotool: boolean | null = null;
function xdo(...args: string[]) { execFileSync("xdotool", args, { stdio: "ignore" }); }
function available() {
  if (hasXdotool === null) {
    try { execFileSync("xdotool", ["version"], { stdio: "ignore" }); hasXdotool = true; }
    catch { hasXdotool = false; log("xdotool missing — falling back to synthetic input"); }
  }
  return hasXdotool;
}

function pointer(): [number, number] {
  try {
    const out = execFileSync("xdotool", ["getmouselocation", "--shell"]).toString();
    return [Number(/X=(\d+)/.exec(out)?.[1] ?? 960), Number(/Y=(\d+)/.exec(out)?.[1] ?? 540)];
  } catch { return [960, 540]; }
}

/** Move along a cubic Bézier with jitter and ease-in-out timing (~250–600 ms). */
async function humanMove(x: number, y: number) {
  const [x0, y0] = pointer();
  const d = Math.hypot(x - x0, y - y0);
  const steps = Math.max(12, Math.min(45, Math.round(d / 18)));
  const bend = (Math.random() - 0.5) * Math.min(220, d * 0.4);
  const c1 = [x0 + (x - x0) * 0.3 + bend, y0 + (y - y0) * 0.3 - bend * 0.5];
  const c2 = [x0 + (x - x0) * 0.75 - bend * 0.3, y0 + (y - y0) * 0.75 + bend * 0.3];
  for (let i = 1; i <= steps; i++) {
    const tl = i / steps, t = tl < 0.5 ? 2 * tl * tl : 1 - Math.pow(-2 * tl + 2, 2) / 2;
    const u = 1 - t;
    const px = u ** 3 * x0 + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t ** 3 * x;
    const py = u ** 3 * y0 + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t ** 3 * y;
    xdo("mousemove", String(Math.round(px + (Math.random() - 0.5) * 1.5)), String(Math.round(py + (Math.random() - 0.5) * 1.5)));
    await sleep(6 + Math.random() * 12);
  }
  xdo("mousemove", String(Math.round(x)), String(Math.round(y)));
}

/** Screen offset of the page viewport (0,0 in kiosk mode, but measure anyway). */
async function viewportOrigin(page: Page): Promise<[number, number]> {
  return page.evaluate(() => [
    window.screenX + (window.outerWidth - window.innerWidth) / 2,
    window.screenY + (window.outerHeight - window.innerHeight),
  ] as [number, number]);
}

export async function humanClick(page: Page, el: Locator) {
  await el.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
  const box = await el.boundingBox();
  if (!box || !available()) { await el.click({ timeout: 5000 }); return; }
  const [ox, oy] = await viewportOrigin(page);
  const x = ox + box.x + box.width * (0.3 + Math.random() * 0.4);
  const y = oy + box.y + box.height * (0.35 + Math.random() * 0.3);
  await humanMove(x, y);
  await sleep(60 + Math.random() * 120);
  xdo("click", "1");
}

/** Type text like a person (real key events). Falls back to Playwright typing. */
export async function humanType(page: Page, el: Locator, text: string) {
  await humanClick(page, el);
  await sleep(150);
  if (!available()) { await el.fill(text); return; }
  xdo("key", "ctrl+a"); xdo("key", "BackSpace");
  xdo("type", "--delay", String(45 + Math.round(Math.random() * 40)), text);
  // Verify; if X typing didn't land (focus issue), fill directly.
  const v = await el.inputValue().catch(() => text);
  if (v.trim() !== text.trim()) await el.fill(text);
}

export function pressKey(key: string) { if (available()) xdo("key", key); }
