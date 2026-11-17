import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { db, insertMeeting } from "../src/db.ts";
import { botDeps, handleGoogleRoute } from "../src/gcal-routes.ts";
import { failIfOrphaned, failStaleBotMeetings } from "../src/bot.ts";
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

describe("scheduler: bot joins 2 minutes before an enabled meeting", () => {
  test("lead time is 2 minutes", () => expect(USER_JOIN_LEAD_SEC).toBe(120));

  test("joins once inside the 2-minute window, not before", async () => {
    const { user } = makeUser();
    const soon = addEvent(user.id, { startIn: 100_000, autoJoin: 1 });          // 1m40s away -> due
    const later = addEvent(user.id, { startIn: 5 * MIN, autoJoin: 1 });         // 5 min away -> not yet
    const edge = addEvent(user.id, { startIn: 125_000, autoJoin: 1 });          // 2m05s away -> not yet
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
    const running = addEvent(user.id, { startIn: -10 * MIN, lenMin: 60, autoJoin: 1 });
    addEvent(user.id, { startIn: -90 * MIN, lenMin: 30, autoJoin: 1 });
    const f = fakeSend(); await runAutoJoin(f.send);
    expect(f.sent.map(s => s.eventId)).toEqual([running]);
  });

  test("never joins events the user did not enable, disabled ones, non-Meet links or declined events", async () => {
    const { user } = makeUser();
    addEvent(user.id, { startIn: MIN });                                        // never enabled
    addEvent(user.id, { startIn: MIN, autoJoin: 0 });                           // disabled
    addEvent(user.id, { startIn: MIN, autoJoin: 1, url: "https://acme.zoom.us/j/1", platform: "zoom" });
    const declined = addEvent(user.id, { startIn: MIN, autoJoin: 1 }); db.query("UPDATE calendar_events SET declined = 1 WHERE id = ?").run(declined);
    addEvent(user.id, { startIn: MIN, autoJoin: 1, meetingId: "already" });     // bot already sent
    const f = fakeSend(); await runAutoJoin(f.send);
    expect(f.sent).toHaveLength(0);
  });

  test("a failing send does not stop other meetings", async () => {
    const { user } = makeUser();
    const a = addEvent(user.id, { startIn: MIN, autoJoin: 1 }), b = addEvent(user.id, { startIn: MIN, autoJoin: 1 });
    const sent: string[] = [];
    await runAutoJoin(async (o: any) => { sent.push(o.eventId); if (o.eventId === a) throw new Error("docker down"); return "m"; });
    expect(sent.sort()).toEqual([a, b].sort());
  });

  test("no reminder is broadcast for signed-in users' events", async () => {
    const { user } = makeUser();
    const id = addEvent(user.id, { startIn: MIN, autoJoin: 1 });
    await runAutoJoin(fakeSend().send);
    expect(getEv(id).reminded).toBe(0);
  });
});

describe("POST /api/calendar/events/:id/bot (enable / disable)", () => {
  test("toggles the bot for the owner and shows up in the events list", async () => {
    const { cookie, user } = makeUser();
    const id = addEvent(user.id);
    let r = await post(evPath(id, "bot"), cookie, { enabled: true });
    expect(r!.status).toBe(200);
    expect(await r!.json()).toEqual({ ok: true, bot_enabled: true });
    expect(getEv(id).auto_join).toBe(1);
    const list = await (await call("/api/calendar/events?meetings=1&to=" + encodeURIComponent(new Date(Date.now() + 3 * 3600e3).toISOString()), { headers: { cookie } }))!.json() as any[];
    expect(list.find(e => e.id === id)).toMatchObject({ bot_enabled: true, bot_status: null });
    r = await post(evPath(id, "bot"), cookie, { enabled: false });
    expect(getEv(id).auto_join).toBe(0);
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

describe("stuck 'joining' meetings (bot gone, e.g. after an app restart)", () => {
  const mk = (id: string, status: string, o: Record<string, unknown> = {}) => insertMeeting({ id, title: id, source: "bot", status, dir: "/tmp/x", ...o });
  const st = (id: string) => db.query("SELECT status, error, ended_at FROM meetings WHERE id = ?").get(id) as any;

  test("stop on an orphaned joining/scheduled/waiting meeting closes it", () => {
    for (const s of ["joining", "scheduled", "waiting_room"]) {
      mk("m-" + s, s);
      expect(failIfOrphaned("m-" + s, "Stopped before the bot got in.")).toBe(true);
      expect(st("m-" + s)).toMatchObject({ status: "failed", error: "Stopped before the bot got in." });
      expect(st("m-" + s).ended_at).toBeGreaterThan(0);
    }
  });

  test("never touches recording/finalizing/ready/failed meetings, non-bot meetings, or unknown ids", () => {
    for (const s of ["recording", "finalizing", "transcribing", "ready", "failed"]) { mk("k-" + s, s); expect(failIfOrphaned("k-" + s, "x")).toBe(false); expect(st("k-" + s).status).toBe(s); }
    insertMeeting({ id: "local-1", title: "l", source: "local", status: "joining", dir: "/tmp/x" });
    expect(failIfOrphaned("local-1", "x")).toBe(false);
    expect(failIfOrphaned("nope", "x")).toBe(false);
  });

  test("startup recovery fails only the meetings whose container is gone", () => {
    mk("alive", "joining"); mk("dead", "joining"); mk("dead2", "waiting_room");
    const n = failStaleBotMeetings(new Set(["alive"]), [{ id: "alive" }, { id: "dead" }, { id: "dead2" }]);
    expect(n).toBe(2);
    expect(st("alive").status).toBe("joining");
    expect(st("dead")).toMatchObject({ status: "failed", error: expect.stringContaining("Retry") });
    expect(st("dead2").status).toBe("failed");
  });
});
