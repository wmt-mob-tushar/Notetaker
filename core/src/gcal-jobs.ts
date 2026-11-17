// Background schedules: incremental calendar sync every minute (5 min when push notifications are live), hourly channel renewal + session cleanup.
import { log } from "./events.ts";
import { purgeExpiredSessions } from "./auth.ts";
import { oauthConfigured, webhookConfigured } from "./gcal-api.ts";
import { renewChannels, syncAllActive } from "./gcal-sync.ts";

export function startGoogleJobs() {
  if (!oauthConfigured()) { log("google calendar sync disabled (set GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI and TOKEN_ENCRYPTION_KEY)"); return; }
  if (!webhookConfigured()) log("google webhook not configured (GOOGLE_WEBHOOK_URL/SECRET): polling every minute instead of push notifications");
  const guard = (name: string, fn: () => Promise<unknown>) => () => fn().catch(e => log(`google job ${name} failed:`, String((e as Error).message || e).slice(0, 200)));
  const poll = guard("poll", syncAllActive);
  const renew = guard("renew", async () => { purgeExpiredSessions(); await renewChannels(); });
  // Push needs a public HTTPS URL, so on localhost the poll IS the live sync: an incremental syncToken call is one cheap request per user per minute.
  const sec = Math.max(15, Number(process.env.GOOGLE_POLL_SEC) || (webhookConfigured() ? 300 : 60));
  setInterval(poll, sec * 1000);
  setInterval(renew, 60 * 60_000);
  setTimeout(poll, 10_000);
  setTimeout(renew, 20_000);
}
