// Background schedules: 5-minute fallback sync, hourly channel renewal + session cleanup.
import { log } from "./events.ts";
import { purgeExpiredSessions } from "./auth.ts";
import { oauthConfigured, webhookConfigured } from "./gcal-api.ts";
import { renewChannels, syncAllActive } from "./gcal-sync.ts";

export function startGoogleJobs() {
  if (!oauthConfigured()) { log("google calendar sync disabled (set GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI and TOKEN_ENCRYPTION_KEY)"); return; }
  if (!webhookConfigured()) log("google webhook not configured (GOOGLE_WEBHOOK_URL/SECRET): relying on the 5-minute poll only");
  const guard = (name: string, fn: () => Promise<unknown>) => () => fn().catch(e => log(`google job ${name} failed:`, String((e as Error).message || e).slice(0, 200)));
  const poll = guard("poll", syncAllActive);
  const renew = guard("renew", async () => { purgeExpiredSessions(); await renewChannels(); });
  setInterval(poll, 5 * 60_000);
  setInterval(renew, 60 * 60_000);
  setTimeout(poll, 10_000);
  setTimeout(renew, 20_000);
}
