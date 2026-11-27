import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { db } from "../src/db.ts";
import { disconnectUser, renewChannels, syncAllActive, syncConnection } from "../src/gcal-sync.ts";
import { FakeGoogle, eventsOf, gEvent, makeUser, refreshConn, reply, resetDb, tick } from "./helpers.ts";

const g = new FakeGoogle().install();
afterAll(() => g.restore());
beforeEach(() => { resetDb(); g.reset(); });

describe("full sync", () => {
  test("pages through results, stores UTC times + original timezone + meeting link, saves the sync token", async () => {
    const { user, conn } = makeUser();
    g.list = (_u, n) => n === 1
      ? reply({ items: [gEvent("e1"), gEvent("e2")], nextPageToken: "p2", timeZone: "Asia/Kolkata" })
      : reply({ items: [gEvent("e3", { hangoutLink: undefined, summary: "No link" })], nextSyncToken: "sync-1" });

    const r = await syncConnection(conn.id);
    expect(r).toMatchObject({ ok: true, mode: "full" });

    const q = g.listCalls();
    expect(q).toHaveLength(2);
    expect(q[0].url.searchParams.get("singleEvents")).toBe("true");
    expect(q[0].url.searchParams.get("showDeleted")).toBe("false");
    const min = Date.parse(q[0].url.searchParams.get("timeMin")!), max = Date.parse(q[0].url.searchParams.get("timeMax")!);
    expect(Date.now() - min).toBeGreaterThan(29.9 * 86400e3); expect(Date.now() - min).toBeLessThan(30.1 * 86400e3);
    expect(max - Date.now()).toBeGreaterThan(179.9 * 86400e3); expect(max - Date.now()).toBeLessThan(180.1 * 86400e3);
    expect(q[1].url.searchParams.get("pageToken")).toBe("p2");

    const rows = eventsOf(user.id);
    expect(rows.map(r => r.google_event_id).sort()).toEqual(["e1", "e2", "e3"]);
    const e1 = rows.find(r => r.google_event_id === "e1");
    expect(e1.start).toBe(Date.parse("2026-12-01T04:30:00Z"));          // stored as UTC epoch ms
    expect(e1.timezone).toBe("Asia/Kolkata");                            // original timezone kept
    expect(e1.meeting_url).toBe("https://meet.google.com/abc-defg-hij");
    expect(e1.platform).toBe("google_meet");
    expect(JSON.parse(e1.attendees)).toHaveLength(2);                    // rooms are dropped
    expect(e1.is_organizer).toBe(1);
    expect(JSON.parse(e1.raw).id).toBe("e1");
    expect(rows.find(r => r.google_event_id === "e3").meeting_url).toBeNull();

    const c = refreshConn(conn);
    expect(c.sync_token).toBe("sync-1");
    expect(c.last_synced_at).toBeGreaterThan(0);
  });

  test("falls back to conferenceData video entry point for the meeting url", async () => {
    const { user, conn } = makeUser();
    g.list = () => reply({ nextSyncToken: "t", items: [gEvent("z", { hangoutLink: undefined, conferenceData: { entryPoints: [{ entryPointType: "phone", uri: "tel:+1" }, { entryPointType: "video", uri: "https://acme.zoom.us/j/123" }] } })] });
    await syncConnection(conn.id);
    expect(eventsOf(user.id)[0]).toMatchObject({ meeting_url: "https://acme.zoom.us/j/123", platform: "zoom" });
  });

  test("handles all-day events and refuses non-http meeting links", async () => {
    const { user, conn } = makeUser();
    g.list = () => reply({ nextSyncToken: "t", timeZone: "Europe/Paris", items: [
      gEvent("ad", { start: { date: "2026-12-25" }, end: { date: "2026-12-26" }, hangoutLink: undefined }),
      gEvent("xss", { hangoutLink: "javascript:alert(1)", htmlLink: "javascript:alert(2)" }),
    ] });
    await syncConnection(conn.id);
    const rows = eventsOf(user.id);
    const ad = rows.find(r => r.google_event_id === "ad");
    expect(ad).toMatchObject({ all_day: 1, start: Date.parse("2026-12-25T00:00:00Z"), timezone: "Europe/Paris" });
    const x = rows.find(r => r.google_event_id === "xss");
    expect(x.meeting_url).toBeNull(); expect(x.html_link).toBeNull();
  });

  test("a full listing removes local events Google no longer returns", async () => {
    const { user, conn } = makeUser();
    g.list = () => reply({ nextSyncToken: "t1", items: [gEvent("keep"), gEvent("gone")] });
    await syncConnection(conn.id);
    db.query("UPDATE google_connections SET sync_token = NULL WHERE id = ?").run(conn.id);
    g.list = () => reply({ nextSyncToken: "t2", items: [gEvent("keep")] });
    await syncConnection(conn.id);
    expect(eventsOf(user.id).map(r => r.google_event_id)).toEqual(["keep"]);
  });

  test("a failed full sync does not store a sync token", async () => {
    const { conn } = makeUser();
    g.list = (_u, n) => n === 1 ? reply({ items: [gEvent("a")], nextPageToken: "p2" }) : reply({ error: { message: "boom" } }, 400);
    const r = await syncConnection(conn.id);
    expect(r.ok).toBe(false);
    expect(refreshConn(conn).sync_token).toBeNull();
    expect(refreshConn(conn).status).toBe("active");
  });
});

describe("incremental sync", () => {
  async function seeded() {
    const m = makeUser();
    g.list = () => reply({ nextSyncToken: "sync-1", items: [gEvent("a"), gEvent("b")] });
    await syncConnection(m.conn.id);
    g.calls = [];
    return m;
  }

  test("uses the syncToken (and none of the params Google forbids with it), upserts changes, saves the new token", async () => {
    const { user, conn } = await seeded();
    db.query("UPDATE calendar_events SET meeting_id = 'meeting-42' WHERE user_id = ? AND google_event_id = 'a'").run(user.id);
    g.list = () => reply({ nextSyncToken: "sync-2", items: [gEvent("a", { summary: "Renamed", updated: "2026-11-02T00:00:00.000Z" }), gEvent("c")] });

    const r = await syncConnection(conn.id);
    expect(r).toMatchObject({ ok: true, mode: "incremental" });
    const u = g.listCalls()[0].url.searchParams;
    expect(u.get("syncToken")).toBe("sync-1");
    for (const k of ["timeMin", "timeMax", "showDeleted", "orderBy"]) expect(u.has(k)).toBe(false);

    const rows = eventsOf(user.id);
    expect(rows.map(r => r.google_event_id).sort()).toEqual(["a", "b", "c"]);
    const a = rows.find(r => r.google_event_id === "a");
    expect(a.title).toBe("Renamed");
    expect(a.updated_at_google).toBe("2026-11-02T00:00:00.000Z");
    expect(a.meeting_id).toBe("meeting-42");                      // link to meeting notes survives updates
    expect(refreshConn(conn).sync_token).toBe("sync-2");
  });

  test("cancelled events are deleted locally", async () => {
    const { user, conn } = await seeded();
    g.list = () => reply({ nextSyncToken: "sync-2", items: [{ id: "a", status: "cancelled" }] });
    await syncConnection(conn.id);
    expect(eventsOf(user.id).map(r => r.google_event_id)).toEqual(["b"]);
  });

  test("a cancelled event we never stored is a no-op", async () => {
    const { user, conn } = await seeded();
    g.list = () => reply({ nextSyncToken: "sync-2", items: [{ id: "never-seen", status: "cancelled" }] });
    expect((await syncConnection(conn.id)).ok).toBe(true);
    expect(eventsOf(user.id)).toHaveLength(2);
  });

  test("never touches another user's events", async () => {
    const a = await seeded();
    const b = makeUser();
    g.list = () => reply({ nextSyncToken: "tb", items: [gEvent("a", { summary: "B's event with the same google id" })] });
    await syncConnection(b.conn.id);
    expect(eventsOf(a.user.id).find(r => r.google_event_id === "a")!.title).toBe("Event a");
    expect(eventsOf(b.user.id)).toHaveLength(1);
    g.list = () => reply({ nextSyncToken: "x", items: [{ id: "a", status: "cancelled" }] });
    await syncConnection(b.conn.id);
    expect(eventsOf(a.user.id)).toHaveLength(2);
    expect(eventsOf(b.user.id)).toHaveLength(0);
  });
});

describe("HTTP 410 recovery", () => {
  test("clears the sync token and runs a full resync", async () => {
    const { user, conn } = makeUser();
    db.query("UPDATE google_connections SET sync_token = 'stale-token' WHERE id = ?").run(conn.id);
    db.query(`INSERT INTO calendar_events(id, provider, user_id, calendar_id, google_event_id, title, start, end, attendees, updated_at)
      VALUES('google:old', 'google', ?, 'primary', 'old-event', 'Old', 1, 2, '[]', 1)`).run(user.id);
    g.list = u => u.searchParams.has("syncToken")
      ? reply({ error: { message: "Sync token is no longer valid" } }, 410)
      : reply({ nextSyncToken: "fresh-token", items: [gEvent("n1")] });

    const r = await syncConnection(conn.id);
    expect(r).toMatchObject({ ok: true, mode: "full" });
    const lists = g.listCalls();
    expect(lists[0].url.searchParams.get("syncToken")).toBe("stale-token");
    expect(lists[1].url.searchParams.has("syncToken")).toBe(false);
    expect(lists[1].url.searchParams.get("showDeleted")).toBe("false");
    expect(refreshConn(conn).sync_token).toBe("fresh-token");
    expect(eventsOf(user.id).map(r => r.google_event_id)).toEqual(["n1"]);   // stale local data reconciled
  });

  test("keeps no token if the resync itself fails, so the next run tries again from scratch", async () => {
    const { conn } = makeUser();
    db.query("UPDATE google_connections SET sync_token = 'stale' WHERE id = ?").run(conn.id);
    g.list = u => u.searchParams.has("syncToken") ? reply({}, 410) : reply({ error: { message: "nope" } }, 400);
    expect((await syncConnection(conn.id)).ok).toBe(false);
    expect(refreshConn(conn).sync_token).toBeNull();
  });
});

describe("revoked authorisation (invalid_grant)", () => {
  test("marks the connection needs_reconnect and stops retrying", async () => {
    const { conn } = makeUser();
    g.token = () => reply({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400);
    const r = await syncConnection(conn.id);
    expect(r).toEqual({ ok: false, error: "needs reconnect" });
    const c = refreshConn(conn);
    expect(c.status).toBe("needs_reconnect");
    expect(c.error).toContain("reconnect");

    g.calls = [];
    await syncAllActive();                                       // the 5-minute fallback skips it
    expect(await syncConnection(conn.id)).toEqual({ ok: false, error: "needs reconnect" });
    expect(g.calls).toHaveLength(0);
  });

  test("a 401 from the Calendar API triggers one token refresh, then needs_reconnect", async () => {
    const { conn } = makeUser();
    g.list = () => reply({ error: { message: "Invalid Credentials" } }, 401);
    await syncConnection(conn.id);
    expect(g.to("/token")).toHaveLength(2);
    expect(refreshConn(conn).status).toBe("needs_reconnect");
  });

  test("an undecryptable stored token (key changed) also needs a reconnect", async () => {
    const { conn } = makeUser();
    db.query("UPDATE google_connections SET encrypted_refresh_token = 'v1.AAAA.AAAA.AAAA' WHERE id = ?").run(conn.id);
    await syncConnection(conn.id);
    expect(refreshConn(conn).status).toBe("needs_reconnect");
  });
});

describe("retries", () => {
  test("429 and 5xx are retried with backoff, then succeed", async () => {
    const { user, conn } = makeUser();
    g.list = (_u, n) => n === 1 ? reply({}, 429, { "retry-after": "0" }) : n === 2 ? reply({}, 503) : reply({ nextSyncToken: "t", items: [gEvent("a")] });
    expect((await syncConnection(conn.id)).ok).toBe(true);
    expect(g.listCalls()).toHaveLength(3);
    expect(eventsOf(user.id)).toHaveLength(1);
  });

  test("gives up after the attempt limit but keeps the connection active", async () => {
    const { conn } = makeUser();
    g.list = () => reply({ error: { message: "backend error" } }, 500);
    const r = await syncConnection(conn.id);
    expect(r.ok).toBe(false);
    expect(g.listCalls()).toHaveLength(5);
    const c = refreshConn(conn);
    expect(c.status).toBe("active"); expect(c.error).toContain("500");
  });

  test("Calendar's 403 rateLimitExceeded is retried, other 403s are not", async () => {
    const a = makeUser();
    g.list = (_u, n) => n === 1 ? reply({ error: { errors: [{ reason: "rateLimitExceeded" }], message: "slow down" } }, 403) : reply({ nextSyncToken: "t", items: [] });
    expect((await syncConnection(a.conn.id)).ok).toBe(true);
    g.calls = [];
    const b = makeUser();
    g.list = () => reply({ error: { errors: [{ reason: "forbidden" }], message: "no" } }, 403);
    expect((await syncConnection(b.conn.id)).ok).toBe(false);
    expect(g.listCalls()).toHaveLength(1);
  });
});

describe("locking", () => {
  test("two syncs for one user never overlap, and queued requests coalesce", async () => {
    const { conn } = makeUser();
    let inflight = 0, max = 0;
    g.list = async () => { inflight++; max = Math.max(max, inflight); await tick(20); inflight--; return reply({ nextSyncToken: "t", items: [] }); };
    await Promise.all([syncConnection(conn.id), syncConnection(conn.id), syncConnection(conn.id), syncConnection(conn.id)]);
    expect(max).toBe(1);
    expect(g.listCalls().length).toBeLessThanOrEqual(2);       // one running + one coalesced follow-up
  });

  test("different users sync in parallel", async () => {
    const a = makeUser(), b = makeUser();
    let inflight = 0, max = 0;
    g.list = async () => { inflight++; max = Math.max(max, inflight); await tick(20); inflight--; return reply({ nextSyncToken: "t", items: [] }); };
    await Promise.all([syncConnection(a.conn.id), syncConnection(b.conn.id)]);
    expect(max).toBe(2);
  });
});

describe("push channels", () => {
  test("a watch channel is created after the first sync with the webhook address and secret token", async () => {
    const { conn } = makeUser();
    await syncConnection(conn.id);
    const w = g.to("/events/watch");
    expect(w).toHaveLength(1);
    const body = JSON.parse(w[0].body);
    expect(body).toMatchObject({ type: "web_hook", address: "https://notes.test/api/google/webhook", token: "test-webhook-secret" });
    expect(body.id).toMatch(/^[0-9a-f-]{36}$/);
    const c = refreshConn(conn);
    expect(c.channel_id).toBe(body.id);
    expect(c.resource_id).toBe("res-1");
    expect(c.channel_expiration).toBeGreaterThan(Date.now());
    await syncConnection(conn.id);
    expect(g.to("/events/watch")).toHaveLength(1);              // not re-created on later syncs
  });

  test("renewal creates the new channel first, then stops the old one; far-from-expiry channels are left alone", async () => {
    const soon = makeUser(), later = makeUser();
    db.query("UPDATE google_connections SET channel_id='old-ch', resource_id='old-res', channel_expiration=? WHERE id=?").run(Date.now() + 3600e3, soon.conn.id);
    db.query("UPDATE google_connections SET channel_id='fine-ch', resource_id='fine-res', channel_expiration=? WHERE id=?").run(Date.now() + 3 * 86400e3, later.conn.id);

    expect(await renewChannels()).toBe(1);
    const order = g.calls.filter(c => c.url.pathname.endsWith("/events/watch") || c.url.pathname.endsWith("/channels/stop")).map(c => c.url.pathname.split("/").pop());
    expect(order).toEqual(["watch", "stop"]);
    expect(JSON.parse(g.to("/channels/stop")[0].body)).toEqual({ id: "old-ch", resourceId: "old-res" });
    const c = refreshConn(soon.conn);
    expect(c.channel_id).not.toBe("old-ch");
    expect(c.channel_expiration).toBeGreaterThan(Date.now() + 6 * 86400e3);
    expect(refreshConn(later.conn).channel_id).toBe("fine-ch");
  });

  test("if creating the new channel fails, the old one is kept (and not stopped)", async () => {
    const { conn } = makeUser();
    db.query("UPDATE google_connections SET channel_id='old-ch', resource_id='old-res', channel_expiration=? WHERE id=?").run(Date.now() + 3600e3, conn.id);
    g.watch = () => reply({ error: { message: "bad address" } }, 400);
    await renewChannels();
    expect(refreshConn(conn).channel_id).toBe("old-ch");
    expect(g.to("/channels/stop")).toHaveLength(0);
  });
});

describe("disconnect", () => {
  test("stops the channel, revokes the token, and deletes connection + synced events (only this user's)", async () => {
    const a = makeUser(), b = makeUser();
    g.list = () => reply({ nextSyncToken: "t", items: [gEvent("e1")] });
    await syncConnection(a.conn.id); await syncConnection(b.conn.id);
    const ch = refreshConn(a.conn).channel_id;
    g.calls = [];

    expect(await disconnectUser(a.user.id)).toBe(true);
    expect(JSON.parse(g.to("/channels/stop")[0].body).id).toBe(ch);
    const rev = g.to("/revoke");
    expect(rev).toHaveLength(1);
    expect(new URLSearchParams(rev[0].body).get("token")).toBe("refresh-token-" + a.user.email);
    expect(rev[0].url.search).toBe("");                          // token goes in the body, never the URL
    expect(db.query("SELECT COUNT(*) n FROM google_connections WHERE user_id = ?").get(a.user.id)).toEqual({ n: 0 });
    expect(eventsOf(a.user.id)).toHaveLength(0);
    expect(eventsOf(b.user.id)).toHaveLength(1);
    expect(await disconnectUser(a.user.id)).toBe(false);
  });

  test("local data is still deleted when Google is unreachable", async () => {
    const a = makeUser();
    g.list = () => reply({ nextSyncToken: "t", items: [gEvent("e1")] });
    await syncConnection(a.conn.id);
    g.token = () => reply({ error: "invalid_grant" }, 400);
    await disconnectUser(a.user.id);
    expect(eventsOf(a.user.id)).toHaveLength(0);
    expect(db.query("SELECT COUNT(*) n FROM google_connections").get()).toEqual({ n: 0 });
  });
});
