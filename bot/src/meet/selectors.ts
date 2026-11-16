import type { Locator, Page } from "playwright-core";
// Every Google Meet selector/text lives here, so a Meet UI change is a one-file fix.
// The URL is opened with ?hl=en so the English strings below always apply.
// Patterns informed by Vexa (Apache-2.0, github.com/Vexa-ai/vexa) — see ../../NOTICE.

export const S = {
  // 2026 guest flow (A/B): a "Continue as guest" step comes before the name field.
  continueAsGuest: ['button:has-text("Continue as guest")', '[role="button"]:has-text("Continue as guest")'],
  nameInput: [
    'input[aria-label="Your name"]',
    'input[placeholder="Your name"]',
    'input[jsname][type="text"]',
  ],
  // Order matters: earlier entries win.
  // "Join here too" first and never "Switch here": if the bot's account is already in the call on another
  // device (e.g. a person using the same account), switching would kick that person out.
  joinButton: [
    'button:has-text("Join here too")',
    'button:has-text("Ask to join")',
    'button:has-text("Join now")',
    'button:has-text("Join anyway")',
    // Exact "Join" only: has-text("Join") also matches "Rejoin" on a stale "You left the meeting" page.
    'button:text-is("Join")',
  ],
  micOff: ['[role="button"][aria-label*="Turn off microphone"]', 'button[aria-label*="Turn off microphone"]'],
  camOn: ['[role="button"][aria-label*="Turn on camera"]', 'button[aria-label*="Turn on camera"]'],
  // Pre-join dialogs: "Got it", cookie/consent, "Continue without microphone"...
  dismissible: [
    'button:has-text("Got it")',
    'button:has-text("Dismiss")',
    'button:has-text("Continue without microphone and camera")',
    'button:has-text("Accept all")',
  ],

  waitingRoom: [
    'text=Asking to be let in',
    'text=/You.ll join the call when someone lets you in/',
    'text=/Please wait until a meeting host/',
    'text=Waiting for the host',
  ],
  // A real in-call signal: the Leave button only together with participant tiles.
  inCall: ['button[aria-label="Leave call"]', '[role="button"][aria-label="Leave call"]'],
  participantTile: '[data-participant-id]',

  rejected: [
    'text=/denied your request/',
    'text=/weren.t allowed to join/',
    'text=/removed you from the meeting/',
    'button:has-text("Ask to join again")',
  ],
  cantJoin: ["text=/You can.t join this video call/", 'text=/Check your meeting code/', 'text=/Invalid video call name/'],
  lobbyExpired: ['text=/No one responded to your request/'],
  signInRequired: ['text=/sign in to join/i', 'text=/Sign in with your Google account/i'],
  // Meet always loads an invisible reCAPTCHA (anchor) frame; only the challenge frame ("bframe") counts.
  captcha: ['iframe[src*="recaptcha"][src*="bframe"]', 'iframe[title*="recaptcha challenge" i]'],

  ended: [
    'text=/The call has ended/',
    'text=/Call ended/',
    'text=/ended the meeting for everyone/i',
    'text=/You.ve left the (call|meeting)/',
    'button:has-text("Rejoin")',
    'button:has-text("Return to home screen")',
    'text=/You left the meeting/',
    'text=/You.ve been removed from the meeting/',
    'text=/The meeting has ended/',
    'text=/Return to home screen/',
  ],
  aloneHint: ["text=/You.re the only one here/"],

  chatButton: ['button[aria-label^="Chat with everyone"]', 'button[aria-label*="Chat"]'],
  chatInput: ['textarea[aria-label*="Send a message"]', 'textarea[placeholder*="Send a message"]', 'textarea'],
  closePanel: ['button[aria-label="Close"]'],
  leave: ['button[aria-label="Leave call"]'],
  justLeave: ['button:has-text("Just leave the call")', 'button:has-text("Just leave the meeting")', 'button:has-text("Leave meeting")'],

  // Google's obfuscated "speaking" indicator classes on tiles (fragile — add new ones here).
  speakingClasses: ["Oaajhc", "HX2H7", "wEsLMd", "OgVli", "kssMZb"],
  tileName: ['[data-self-name]', 'span.notranslate', '[jsname="EydYod"]'],
};

/** One locator matching any selector in the list. Selectors can't be comma-joined:
 *  Playwright's text=/regex/ engines don't combine like CSS, so chain them with .or(). */
export function sel(page: Page, list: string[]): Locator {
  return list.slice(1).reduce((l, s) => l.or(page.locator(s)), page.locator(list[0]));
}
