import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { db, getSettings, insertMeeting, putSettings } from "../src/db.ts";
import { botDeps, handleGoogleRoute } from "../src/gcal-routes.ts";
import { matchCalendarEvents, runAutoJoin, USER_JOIN_LEAD_SEC } from "../src/scheduler.ts";
import { FakeGoogle, makeUser, resetDb } from "./helpers.ts";

const g = new FakeGoogle().install();
afterAll(() => g.restore());

const MIN = 60_000;
const call = (path: string, init: RequestInit = {}) => { const req = new Request("https://notes.test" + path, init); return handleGoogleRoute(req, new URL(req.url), "1.1.1.1"); };
const post = (path: string, cookie: string, body?: unknown) => call(path, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const evPath = (id: string, what: string) => `/api/calendar/events/${encodeURIComponent(id)}/${what}`;

let n = 0;
function addEvent(userId: number | null, o: { startIn?: number; lenMin?: number; url?: string | null; platform?: string | null; autoJoin?: number | null; meetingId?: string | null; title?: string } = {}) {
  const id = `google:${userId ?? "local"}:primary:ev${++n}`;
  const start = Date.now() + (o.startIn ?? 60 * MIN), end = start + (o.lenMin ?? 30) * MIN;
  const url = o.url === undefined ? "https://meet.google.com/abc-defg-hij" : o.url;
  db.query(`INSERT INTO calendar_events(id, provider, user_id, calendar_id, google_event_id, title, start, end, meeting_url, platform, attendees, auto_join, meeting_id, declined, updated_at)
    VALUES(?, 'google', ?, 'primary', ?, ?, ?, ?, ?, ?, '[]', ?, ?, 0, ?)`)
    .run(id, userId, `ev${n}`, o.title ?? `Meeting ${n}`, start, end, url, o.platform === undefined ? (url ? "google_meet" : null) : o.platform, o.autoJoin ?? null, o.meetingId ?? null, Date.now());
  return id;
}
const getEv = (id: string) => db.query("SELECT * FROM calendar_events WHERE id = ?").get(id) as any;

function fakeSend() {
  const sent: any[] = [];
  const send = async (o: any) => {
    sent.push(o);
    const id = `m-${sent.length}`;
    insertMeeting({ id, title: o.title, source: "bot", platform: "google_meet", meeting_url: o.url, status: "joining", dir: "/tmp/x", calendar_event_id: o.eventId });
    db.query("UPDATE calendar_events SET meeting_id = ? WHERE id = ?").run(id, o.eventId);
    return id;
  };
  return { sent, send };
}

beforeEach(() => { resetDb(); db.exec("DELETE FROM meetings"); g.reset(); });

describe("scheduler: the bot is ON by default and joins 4 minutes before a meeting", () => {
  test("lead time is 4 minutes", () => expect(USER_JOIN_LEAD_SEC).toBe(240));

  test("joins every Meet meeting by default (nothing to switch on), once, inside the 4-minute window", async () => {
    const { user } = makeUser();
    const soon = addEvent(user.id, { startIn: 200_000 });                       // 3m20s away -> due (never touched: default on)
    const later = addEvent(user.id, { startIn: 6 * MIN, url: "https://meet.google.com/lat-erlt-erx" });   // 6 min away -> not yet
    const edge = addEvent(user.id, { startIn: 245_000, url: "https://meet.google.com/edg-eedg-eee" });    // 4m05s away -> not yet
    const f = fakeSend();
    await runAutoJoin(f.send);
    expect(f.sent.map(s => s.eventId)).toEqual([soon]);
    expect(f.sent[0]).toMatchObject({ url: "https://meet.google.com/abc-defg-hij" });
    expect(getEv(soon).meeting_id).toBe("m-1");
    expect(getEv(later).meeting_id).toBeNull(); expect(getEv(edge).meeting_id).toBeNull();

    await runAutoJoin(f.send);                                                  // next tick: no duplicate
    expect(f.sent).toHaveLength(1);

    await runAutoJoin(f.send, Date.now() + 30_000);                             // 'edge' becomes due 30s later
    expect(f.sent.map(s => s.eventId)).toEqual([soon, edge]);
  });

  test("a meeting that already started (but hasn't ended) is joined late; an ended one is not", async () => {
    const { user } = makeUser();
    const running = addEvent(user.id, { startIn: -10 * MIN, lenMin: 60 });
    addEvent(user.id, { startIn: -90 * MIN, lenMin: 30 });
    const f = fakeSend(); await runAutoJoin(f.send);
    expect(f.sent.map(s => s.eventId)).toEqual([running]);
  });

  test("never joins a meeting the user switched off, non-Meet links, declined events, or ones that already have a bot", async () => {
    const { user } = makeUser();
    addEvent(user.id, { startIn: MIN, autoJoin: 0 });                           // user turned the bot off
    addEvent(user.id, { startIn: MIN, url: "https://acme.zoom.us/j/1", platform: "zoom" });
    addEvent(user.id, { startIn: MIN, autoJoin: 1, url: "https://acme.zoom.us/j/2", platform: "zoom" });   // even when forced on
    const declined = addEvent(user.id, { startIn: MIN }); db.query("UPDATE calendar_events SET declined = 1 WHERE id = ?").run(declined);
    addEvent(user.id, { startIn: MIN, meetingId: "already" });                  // bot already sent
    const f = fakeSend(); await runAutoJoin(f.send);
    expect(f.sent).toHaveLength(0);
  });

  test("skips events matching the excluded keywords (lunch, personal, focus time) unless the user forced the bot on", async () => {
    const { user } = makeUser();
    addEvent(user.id, { startIn: MIN, title: "Team Lunch", url: "https://meet.google.com/lun-chlu-nch" });
    const forced = addEvent(user.id, { startIn: MIN, title: "Personal chat", autoJoin: 1, url: "https://meet.google.com/per-sonal-chh" });
    const f = fakeSend(); await runAutoJoin(f.send);
    expect(f.sent.map(s => s.eventId)).toEqual([forced]);
  });

  test("Settings rules still apply by default: 'off' stops everything, 'hosted' only the user's own meetings; a forced-on meeting always joins", async () => {
    const { user } = makeUser();
    const orig = getSettings().autoJoin;
    try {
      const mine = addEvent(user.id, { startIn: MIN, url: "https://meet.google.com/aaa-bbbb-ccc" }); db.query("UPDATE calendar_events SET is_organizer = 1 WHERE id = ?").run(mine);
      const theirs = addEvent(user.id, { startIn: MIN, url: "https://meet.google.com/ddd-eeee-fff" });
      const forced = addEvent(user.id, { startIn: MIN, autoJoin: 1, url: "https://meet.google.com/ggg-hhhh-iii" });
      putSettings({ autoJoin: "off" });
      let f = fakeSend(); await runAutoJoin(f.send);
      expect(f.sent.map(s => s.eventId)).toEqual([forced]);
      db.query("UPDATE calendar_events SET meeting_id = NULL").run(); db.exec("DELETE FROM meetings");
      putSettings({ autoJoin: "hosted" });
      f = fakeSend(); await runAutoJoin(f.send);
      expect(f.sent.map(s => s.eventId).sort()).toEqual([mine, forced].sort());
      expect(f.sent.map(s => s.eventId)).not.toContain(theirs);
    } finally { putSettings({ autoJoin: orig }); }
  });

  test("when several attendees' calendars share one meeting, only one bot joins and the others are linked to it", async () => {
    const a = makeUser(), b = makeUser();
    const ea = addEvent(a.user.id, { startIn: MIN }), eb = addEvent(b.user.id, { startIn: MIN });   // same default Meet link
    const f = fakeSend(); await runAutoJoin(f.send);
    expect(f.sent).toHaveLength(1);
    expect(getEv(ea).meeting_id).toBe("m-1"); expect(getEv(eb).meeting_id).toBe("m-1");
  });

  test("the same Meet link next week (an old bot meeting) gets a fresh bot", async () => {
    const { user } = makeUser();
    insertMeeting({ id: "last-week", title: "x", source: "bot", status: "ready", meeting_url: "https://meet.google.com/abc-defg-hij", dir: "/tmp/x", created_at: Date.now() - 7 * 86400e3 });
    const id = addEvent(user.id, { startIn: MIN });
    const f = fakeSend(); await runAutoJoin(f.send);
    expect(f.sent.map(s => s.eventId)).toEqual([id]);
  });

  test("a failing send does not stop other meetings", async () => {
    const { user } = makeUser();
    const a = addEvent(user.id, { startIn: MIN, url: "https://meet.google.com/aaa-aaaa-aaa" }), b = addEvent(user.id, { startIn: MIN, url: "https://meet.google.com/bbb-bbbb-bbb" });
    const sent: string[] = [];
    await runAutoJoin(async (o: any) => { sent.push(o.eventId); if (o.eventId === a) throw new Error("engine down"); return "m"; });
    expect(sent.sort()).toEqual([a, b].sort());
  });

  test("no reminder is broadcast for signed-in users' events", async () => {
    const { user } = makeUser();
    const id = addEvent(user.id, { startIn: MIN });
    await runAutoJoin(fakeSend().send);
    expect(getEv(id).reminded).toBe(0);
  });
});

describe("POST /api/calendar/events/:id/bot (enable / disable)", () => {
  test("the bot shows as ON by default; the owner can switch it off and on again", async () => {
    const { cookie, user } = makeUser();
    const id = addEvent(user.id);
    const list = async () => ((await (await call("/api/calendar/events?meetings=1&to=" + encodeURIComponent(new Date(Date.now() + 3 * 3600e3).toISOString()), { headers: { cookie } }))!.json()) as any[]).find(e => e.id === id);
    expect(getEv(id).auto_join).toBeNull();
    expect(await list()).toMatchObject({ bot_enabled: true, bot_status: null });         // untouched = on

    let r = await post(evPath(id, "bot"), cookie, { enabled: false });
    expect(r!.status).toBe(200);
    expect(await r!.json()).toEqual({ ok: true, bot_enabled: false });
    expect(getEv(id).auto_join).toBe(0);
    expect(await list()).toMatchObject({ bot_enabled: false });

    r = await post(evPath(id, "bot"), cookie, { enabled: true });
    expect(await r!.json()).toEqual({ ok: true, bot_enabled: true });
    expect(getEv(id).auto_join).toBe(1);
    expect(await list()).toMatchObject({ bot_enabled: true });
  });

  test("switching a meeting off keeps the scheduler away from it", async () => {
    const { cookie, user } = makeUser();
    const id = addEvent(user.id, { startIn: MIN });
    await post(evPath(id, "bot"), cookie, { enabled: false });
    const f = fakeSend(); await runAutoJoin(f.send);
    expect(f.sent).toHaveLength(0);
  });

  test("needs sign-in, ownership, a Google Meet link, a future meeting and a boolean", async () => {
    const a = makeUser(), b = makeUser();
    const mine = addEvent(a.user.id);
    expect((await post(evPath(mine, "bot"), "", { enabled: true }))!.status).toBe(401);
    expect((await post(evPath(mine, "bot"), b.cookie, { enabled: true }))!.status).toBe(404);      // someone else's event
    expect(getEv(mine).auto_join).toBeNull();
    expect((await post(evPath(addEvent(a.user.id, { url: "https://acme.zoom.us/j/1", platform: "zoom" }), "bot"), a.cookie, { enabled: true }))!.status).toBe(400);
    expect((await post(evPath(addEvent(a.user.id, { url: null }), "bot"), a.cookie, { enabled: true }))!.status).toBe(400);
    expect((await post(evPath(addEvent(a.user.id, { startIn: -2 * 60 * MIN, lenMin: 30 }), "bot"), a.cookie, { enabled: true }))!.status).toBe(400);
    expect((await post(evPath(mine, "bot"), a.cookie, { enabled: "yes" }))!.status).toBe(400);
    expect((await post(evPath("nope", "bot"), a.cookie, { enabled: true }))!.status).toBe(404);
  });

  test("blocks cross-origin POSTs", async () => {
    const { cookie, user } = makeUser();
    const id = addEvent(user.id);
    const r = await call(evPath(id, "bot"), { method: "POST", headers: { cookie, origin: "https://evil.example", "content-type": "application/json" }, body: JSON.stringify({ enabled: true }) });
    expect(r!.status).toBe(403);
    expect(getEv(id).auto_join).toBeNull();
  });
});

describe("POST /api/calendar/events/:id/join-with-bot", () => {
  const orig = botDeps.send;
  afterAll(() => { botDeps.send = orig; });

  test("sends the bot right away with the event's details and returns the link for the browser to open", async () => {
    const { cookie, user } = makeUser();
    const id = addEvent(user.id, { startIn: -5 * MIN, title: "Standup" });
    const f = fakeSend(); botDeps.send = f.send;
    const r = await post(evPath(id, "join-with-bot"), cookie);
    expect(r!.status).toBe(200);
    expect(await r!.json()).toMatchObject({ ok: true, meetingId: "m-1", alreadyJoined: false, meeting_url: "https://meet.google.com/abc-defg-hij" });
    expect(f.sent).toEqual([expect.objectContaining({ title: "Standup", url: "https://meet.google.com/abc-defg-hij", eventId: id })]);
    expect(getEv(id).meeting_id).toBe("m-1");
  });

  test("is idempotent: a second click does not send a second bot", async () => {
    const { cookie, user } = makeUser();
    const id = addEvent(user.id);
    const f = fakeSend(); botDeps.send = f.send;
    await post(evPath(id, "join-with-bot"), cookie);
    const again = await (await post(evPath(id, "join-with-bot"), cookie))!.json() as any;
    expect(again).toMatchObject({ ok: true, alreadyJoined: true });
    expect(f.sent).toHaveLength(1);
  });

  test("retries when the previous bot attempt failed", async () => {
    const { cookie, user } = makeUser();
    const id = addEvent(user.id);
    const f = fakeSend(); botDeps.send = f.send;
    await post(evPath(id, "join-with-bot"), cookie);
    db.query("UPDATE meetings SET status = 'failed' WHERE id = 'm-1'").run();
    const r = await (await post(evPath(id, "join-with-bot"), cookie))!.json() as any;
    expect(r.alreadyJoined).toBe(false);
    expect(f.sent).toHaveLength(2);
  });

  test("auto-join does not double-send after a manual join, and vice versa", async () => {
    const { cookie, user } = makeUser();
    const id = addEvent(user.id, { startIn: MIN, autoJoin: 1 });
    const f = fakeSend(); botDeps.send = f.send;
    await post(evPath(id, "join-with-bot"), cookie);
    await runAutoJoin(f.send);
    expect(f.sent).toHaveLength(1);
  });

  test("needs sign-in, ownership, Meet, and a meeting that hasn't ended; reports a start failure", async () => {
    const a = makeUser(), b = makeUser();
    const f = fakeSend(); botDeps.send = f.send;
    const id = addEvent(a.user.id);
    expect((await post(evPath(id, "join-with-bot"), ""))!.status).toBe(401);
    expect((await post(evPath(id, "join-with-bot"), b.cookie))!.status).toBe(404);
    expect((await post(evPath(addEvent(a.user.id, { url: "https://x.zoom.us/j/1", platform: "zoom" }), "join-with-bot"), a.cookie))!.status).toBe(400);
    expect((await post(evPath(addEvent(a.user.id, { startIn: -3 * 60 * MIN }), "join-with-bot"), a.cookie))!.status).toBe(400);
    expect(f.sent).toHaveLength(0);
    botDeps.send = async () => { throw new Error("docker: permission denied /var/run/docker.sock"); };
    const r = await post(evPath(id, "join-with-bot"), a.cookie);
    expect(r!.status).toBe(502);
    expect(JSON.stringify(await r!.json())).not.toContain("docker.sock");     // internal details aren't echoed
  });
});

describe("legacy local calendar stays separate", () => {
  test("legacy auto-join still works for rows without a user, driven by settings", async () => {
    const id = addEvent(null, { startIn: 30_000 });
    const f = fakeSend(); await runAutoJoin(f.send);
    expect(f.sent.map(s => s.eventId)).toEqual([id]);
  });
});

describe("a pasted Meet link is connected to its calendar event", () => {
  const link = "https://meet.google.com/abc-defg-hij";

  test("matches the current event with the same Meet code (any URL form), not other codes", () => {
    const { user } = makeUser();
    const now = addEvent(user.id, { startIn: -2 * MIN, title: "Demo" });
    addEvent(user.id, { startIn: MIN, url: "https://meet.google.com/zzz-zzzz-zzz" });
    for (const u of [link, link + "?authuser=1", "https://meet.google.com/ABC-DEFG-HIJ"]) expect(matchCalendarEvents(u).map(e => e.id)).toEqual([now]);
    expect(matchCalendarEvents("https://meet.google.com/new")).toEqual([]);
    expect(matchCalendarEvents("https://example.com/abc-defg-hij")).toEqual([]);
  });

  test("only events happening now or within 15 minutes; not past ones, not a later occurrence of a recurring meeting", () => {
    const { user } = makeUser();
    addEvent(user.id, { startIn: -2 * 60 * MIN, lenMin: 30 });                  // ended
    addEvent(user.id, { startIn: 2 * 24 * 60 * MIN });                          // next week's/ day's occurrence, same link
    expect(matchCalendarEvents(link)).toEqual([]);
    const soon = addEvent(user.id, { startIn: 10 * MIN });
    expect(matchCalendarEvents(link).map(e => e.id)).toEqual([soon]);
  });

  test("skips events whose bot is already running, but allows one whose bot failed", () => {
    const { user } = makeUser();
    const id = addEvent(user.id, { startIn: -MIN });
    insertMeeting({ id: "live-1", title: "x", source: "bot", status: "recording", dir: "/tmp/x" });
    db.query("UPDATE calendar_events SET meeting_id = 'live-1' WHERE id = ?").run(id);
    expect(matchCalendarEvents(link)).toEqual([]);
    db.query("UPDATE meetings SET status = 'failed' WHERE id = 'live-1'").run();
    expect(matchCalendarEvents(link).map(e => e.id)).toEqual([id]);
  });

  test("the same meeting on several users' calendars is matched for each", () => {
    const a = makeUser(), b = makeUser();
    const ea = addEvent(a.user.id, { startIn: -MIN }), eb = addEvent(b.user.id, { startIn: -MIN });
    expect(matchCalendarEvents(link).map(e => e.id).sort()).toEqual([ea, eb].sort());
  });
});
