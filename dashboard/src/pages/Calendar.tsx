import { useMemo, useState } from "react";
import { RefreshCw, CalendarDays, Video, Users, ExternalLink, Unplug, Radio, AlertTriangle, ChevronLeft, ChevronRight, Bot } from "lucide-react";
import { api, useData, until } from "../api.ts";
import { Button, Card, Empty, Pill, StatusChip, cx } from "../ui.tsx";
import LocalCalendar from "./LocalCalendar.tsx";

type View = "day" | "week" | "upcoming";
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const safeHref = (u?: string | null) => (u && /^https?:\/\//i.test(u) ? u : undefined);

// ---- date helpers (all in the viewer's local timezone) ----
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const startOfWeek = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));   // Monday
const sameMonth = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
// All-day events are stored as UTC midnight of their calendar date, so bucket them by the UTC date, not the viewer's.
const evDay = (e: any) => (e.all_day ? new Date(e.start).toISOString().slice(0, 10) : ymd(new Date(e.start)));
const timeRange = (e: any) => {
  if (e.all_day) return "All day";
  const f = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return `${f(e.start)} – ${f(e.end)}`;
};
const ago = (ms?: number | null) => {
  if (!ms) return "never";
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type Ctx = { toast: (t: any) => void; reload: () => void };

function EventRow({ e, ctx }: { e: any; ctx: Ctx }) {
  const [busy, setBusy] = useState<"toggle" | "join" | null>(null);
  const past = e.end < Date.now(), live = !e.all_day && e.start <= Date.now() && e.end > Date.now();
  const join = safeHref(e.meeting_url), link = safeHref(e.html_link);
  const meet = e.platform === "google_meet" && !!join;                       // the bot only joins Google Meet
  const botActive = !!e.meeting_id && !!e.bot_status && e.bot_status !== "failed";
  const path = (what: string) => `/api/calendar/events/${encodeURIComponent(e.id)}/${what}`;

  const toggleBot = async () => {
    setBusy("toggle");
    try {
      await api(path("bot"), { body: { enabled: !e.bot_enabled } });
      ctx.toast({ kind: "success", text: e.bot_enabled ? "Bot disabled for this meeting" : "Bot enabled: it will join 2 min before the meeting" });
    } catch (er: any) { ctx.toast({ kind: "error", text: er.message }); }
    setBusy(null); ctx.reload();
  };
  const joinWithBot = async () => {
    window.open(join, "_blank", "noopener,noreferrer");                      // open the meeting inside the click so popup blockers allow it
    setBusy("join");
    try { await api(path("join-with-bot"), { body: {} }); ctx.toast({ kind: "success", text: "You're joining, and the bot is on its way" }); }
    catch (er: any) { ctx.toast({ kind: "error", text: `Meeting opened, but the bot couldn't start: ${er.message}` }); }
    setBusy(null); ctx.reload();
  };

  return (
    <div className={cx("flex flex-wrap items-center gap-4 px-5 py-4", past && "opacity-50")}>
      <div className="w-32 shrink-0 font-mono text-[13px]">{timeRange(e)}</div>
      <div className="min-w-0 flex-1">
        <div className="font-semibold truncate flex items-center gap-2">{e.title}{live && <span className="text-[11px] text-red-300 font-semibold">● NOW</span>}</div>
        <div className="flex flex-wrap items-center gap-1.5 mt-1">
          <Pill><Users className="size-3" />{e.attendees.length} attendee{e.attendees.length === 1 ? "" : "s"}</Pill>
          {e.is_organizer ? <Pill>You host</Pill> : null}
          {e.timezone && e.timezone !== tz && !e.all_day && <Pill>{e.timezone}</Pill>}
          {botActive && <span className="inline-flex items-center gap-1.5 text-[12px] text-mute"><Bot className="size-3.5" />Bot <StatusChip status={e.bot_status} /></span>}
          {!botActive && e.bot_enabled && !past && <Pill><Bot className="size-3" />Joins 2 min before</Pill>}
          {!past && !e.all_day && <span className="text-[12px] text-faint">{until(e.start)}</span>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {e.meeting_id && <a href={`#/meetings/${e.meeting_id}`}><Button size="sm" variant="outline">Open notes</Button></a>}
        {link && <a href={link} target="_blank" rel="noreferrer noopener" className="text-mute hover:text-ink px-1" title="Open in Google Calendar"><ExternalLink className="size-4" /></a>}
        {!past && meet && !botActive && <>
          <Button size="sm" variant={e.bot_enabled ? "primary" : "outline"} loading={busy === "toggle"} onClick={toggleBot} aria-pressed={!!e.bot_enabled}
            title={e.bot_enabled ? "Click to disable. The bot joins automatically 2 minutes before the meeting." : "The bot will join automatically 2 minutes before the meeting"}>
            <Bot className="size-4" />{e.bot_enabled ? "Bot enabled" : "Enable bot"}
          </Button>
          <Button size="sm" variant="primary" loading={busy === "join"} onClick={joinWithBot} title="Opens the meeting and sends the bot in"><Video className="size-4" />Join with bot</Button>
        </>}
        {!past && join && (!meet || botActive) && <a href={join} target="_blank" rel="noreferrer noopener"><Button size="sm" variant={botActive ? "outline" : "primary"}><Video className="size-4" />Join</Button></a>}
      </div>
    </div>
  );
}

function DayGroup({ day, events, ctx }: { day: string; events: any[]; ctx: Ctx }) {
  const d = parseYmd(day);
  const isToday = day === ymd(new Date());
  return (
    <section className="grid md:grid-cols-[120px_1fr] gap-3">
      <div className="md:pt-3">
        <div className={cx("text-[13px] font-semibold", isToday ? "text-brand-2" : "text-mute")}>{isToday ? "Today" : d.toLocaleDateString([], { weekday: "long" })}</div>
        <div className="text-2xl font-extrabold">{d.getDate()} <span className="text-base font-semibold text-mute">{d.toLocaleDateString([], { month: "short" })}</span></div>
      </div>
      <Card className="divide-y divide-line">{events.map(e => <EventRow key={e.id} e={e} ctx={ctx} />)}</Card>
    </section>
  );
}

function MonthGrid({ month, sel, view, byDay, onMonth, onPick }: { month: Date; sel: Date; view: View; byDay: Map<string, number>; onMonth: (d: Date) => void; onPick: (d: Date) => void }) {
  const first = startOfWeek(new Date(month.getFullYear(), month.getMonth(), 1));
  const cells = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  const today = ymd(new Date()), selKey = ymd(sel);
  const wk0 = startOfWeek(sel), inSelWeek = (d: Date) => view === "week" && d >= wk0 && d < addDays(wk0, 7);
  return (
    <Card className="p-4 w-full max-w-[400px]">
      <div className="flex items-center justify-between mb-3">
        <div className="font-bold">{month.toLocaleDateString([], { month: "long", year: "numeric" })}</div>
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" aria-label="Previous month" onClick={() => onMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft className="size-4" /></Button>
          <Button size="sm" variant="ghost" aria-label="Next month" onClick={() => onMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight className="size-4" /></Button>
        </div>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-faint mb-1">{WEEKDAYS.map(w => <div key={w}>{w}</div>)}</div>
      <div className="grid grid-cols-7 gap-y-1">
        {cells.map(d => {
          const k = ymd(d), n = byDay.get(k) || 0, isSel = k === selKey && view !== "upcoming";
          return (
            <button key={k} onClick={() => onPick(d)} aria-label={`${d.toDateString()}${n ? `, ${n} meeting${n > 1 ? "s" : ""}` : ""}`} aria-pressed={isSel}
              className={cx("relative h-10 mx-0.5 rounded-lg text-sm transition-colors cursor-pointer flex flex-col items-center justify-center",
                !sameMonth(d, month) && "text-faint/60",
                isSel ? "bg-brand text-white font-semibold" : inSelWeek(d) ? "bg-brand/15" : "hover:bg-panel-2",
                k === today && !isSel && "ring-1 ring-brand/60 font-semibold")}>
              {d.getDate()}
              {n > 0 && <span className={cx("absolute bottom-1 size-1.5 rounded-full", isSel ? "bg-white" : "bg-brand")} />}
            </button>
          );
        })}
      </div>
    </Card>
  );
}

export default function Calendar({ toast }: { toast: (t: any) => void }) {
  const { data: gs, reload: reloadStatus } = useData<any>("/api/google/status", ["calendar"]);
  const conn = gs?.connection;
  const active = conn && conn.status === "active";
  const { data: state } = useData<any>("/api/state", []);
  const [busy, setBusy] = useState<"sync" | "disconnect" | null>(null);

  const [view, setView] = useState<View>("day");
  const [sel, setSel] = useState(() => startOfDay(new Date()));
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));

  // Meetings (events with a link) for the visible month grid -> calendar dots + day/week lists.
  const gridStart = startOfWeek(new Date(month.getFullYear(), month.getMonth(), 1));
  const monthPath = active ? `/api/calendar/events?meetings=1&from=${encodeURIComponent(gridStart.toISOString())}&to=${encodeURIComponent(addDays(gridStart, 42).toISOString())}` : null;
  const { data: monthEvents, error, reload } = useData<any[]>(monthPath, ["calendar", "meeting"]);
  // "Upcoming" = everything from today on, regardless of the month on screen.
  const upPath = active && view === "upcoming" ? `/api/calendar/events?meetings=1&from=${encodeURIComponent(startOfDay(new Date()).toISOString())}&to=${encodeURIComponent(addDays(startOfDay(new Date()), 60).toISOString())}` : null;
  const { data: upEvents } = useData<any[]>(upPath, ["calendar", "meeting"]);

  const group = (list: any[] | null) => {
    const g = new Map<string, any[]>();
    for (const e of list || []) g.set(evDay(e), [...(g.get(evDay(e)) || []), e]);
    return g;
  };
  const byDay = useMemo(() => group(monthEvents), [monthEvents]);
  const dotCounts = useMemo(() => new Map([...byDay].map(([k, v]) => [k, v.length])), [byDay]);

  const pick = (d: Date) => { setSel(startOfDay(d)); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); if (view === "upcoming") setView("day"); };
  const step = (dir: 1 | -1) => pick(addDays(sel, dir * (view === "week" ? 7 : 1)));
  const goToday = () => pick(new Date());

  const sync = async () => {
    setBusy("sync");
    try { await api("/api/google/sync", { body: {} }); toast({ kind: "success", text: "Calendar synced" }); }
    catch (e: any) { toast({ kind: "error", text: e.message }); }
    setBusy(null); reloadStatus(); reload();
  };
  const disconnect = async () => {
    if (!confirm("Disconnect Google Calendar? Your synced events will be removed from this site.")) return;
    setBusy("disconnect");
    try { await api("/api/google/disconnect", { body: {} }); toast({ kind: "success", text: "Google Calendar disconnected" }); }
    catch (e: any) { toast({ kind: "error", text: e.message }); }
    setBusy(null); reloadStatus();
  };

  // ---- not connected ----
  if (gs && !conn) {
    const legacy = !gs.user && state?.google?.connected;
    return (
      <div className="fade-in space-y-8">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Calendar</h1>
          <p className="text-mute text-sm mt-1">Your Google Calendar meetings, kept up to date automatically.</p>
        </div>
        <Card><Empty icon={<CalendarDays className="size-5" />} title="Connect Google Calendar"
          text={gs.configured ? "We only request read access to your calendar events." : "Google sign-in isn't configured on this server yet (see .env.example)."}
          action={gs.configured ? <a href="/api/google/connect"><Button variant="primary">Connect Google Calendar</Button></a> : undefined} /></Card>
        {legacy && <div className="space-y-3"><div className="text-[13px] font-semibold uppercase tracking-[.08em] text-mute">Local account</div><LocalCalendar toast={toast} /></div>}
      </div>
    );
  }

  const needs = conn?.status === "needs_reconnect";
  const selKey = ymd(sel);
  const weekDays = Array.from({ length: 7 }, (_, i) => ymd(addDays(startOfWeek(sel), i)));
  const shown: [string, any[]][] =
    view === "day" ? (byDay.get(selKey) ? [[selKey, byDay.get(selKey)!]] : [])
    : view === "week" ? weekDays.filter(k => byDay.has(k)).map(k => [k, byDay.get(k)!] as [string, any[]])
    : [...group(upEvents)].sort(([a], [b]) => a.localeCompare(b));
  const loading = active && (view === "upcoming" ? upEvents === null : monthEvents === null);
  const label = view === "day" ? (selKey === ymd(new Date()) ? "Today · " : "") + sel.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })
    : view === "week" ? `${startOfWeek(sel).toLocaleDateString([], { day: "numeric", month: "short" })} – ${addDays(startOfWeek(sel), 6).toLocaleDateString([], { day: "numeric", month: "short" })}`
    : "Upcoming meetings · next 60 days";
  const total = shown.reduce((n, [, v]) => n + v.length, 0);
  const ctx: Ctx = { toast, reload: () => { reload(); } };

  return (
    <div className="fade-in space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Calendar</h1>
          <p className="text-mute text-sm mt-1">
            {conn ? <>Meetings from <b className="text-ink/80">{conn.googleEmail}</b> · last synced {ago(conn.lastSyncedAt)} · times in {tz}</> : "Loading…"}
          </p>
        </div>
        {conn && (
          <div className="flex flex-wrap items-center gap-2">
            {!needs && <Pill className={conn.realtime ? "" : "opacity-70"}><Radio className="size-3" />{conn.realtime ? "Live updates" : "Updates every 5 min"}</Pill>}
            {needs
              ? <a href="/api/google/connect"><Button variant="primary">Reconnect</Button></a>
              : <Button variant="outline" loading={busy === "sync"} onClick={sync}><RefreshCw className="size-4" />Sync now</Button>}
            <Button variant="ghost" loading={busy === "disconnect"} onClick={disconnect}><Unplug className="size-4" />Disconnect</Button>
          </div>
        )}
      </div>

      {state && state.botAccount === false && <Card className="p-4 flex items-start gap-3 border-amber-500/40"><Bot className="size-5 text-amber-400 shrink-0 mt-0.5" />
        <div className="text-sm"><b>The bot isn't signed in to a Google account.</b>
          <div className="text-mute mt-0.5">It would join as an anonymous guest, and Google Workspace meetings (like your company's) usually refuse guests (error 403). <a href="#/settings" className="underline text-ink/80">Sign in the bot account in Settings</a> so it can join.</div></div></Card>}
      {needs && <Card className="p-4 flex items-start gap-3 border-amber-500/40"><AlertTriangle className="size-5 text-amber-400 shrink-0 mt-0.5" />
        <div className="text-sm"><b>Google access needs to be renewed.</b><div className="text-mute mt-0.5">{conn.error || "Your authorisation expired or was revoked."} Click Reconnect to resume syncing.</div></div></Card>}
      {!needs && conn?.error && <Card className="p-4 text-sm text-mute">Last sync problem: {conn.error}</Card>}
      {error && !needs && <Card className="p-4 text-sm text-red-300">{error}</Card>}

      {!needs && conn && <>
        {/* view switcher + date stepper */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="View" className="inline-flex rounded-lg border border-line p-0.5 bg-panel">
            {([["day", "Day"], ["week", "Week"], ["upcoming", "Upcoming"]] as [View, string][]).map(([v, l]) => (
              <button key={v} onClick={() => setView(v)} aria-pressed={view === v}
                className={cx("h-8 px-4 rounded-md text-[13px] font-medium cursor-pointer transition-colors", view === v ? "bg-brand text-white" : "text-mute hover:text-ink")}>{l}</button>
            ))}
          </div>
          {view !== "upcoming" && (
            <div className="flex items-center gap-1">
              <Button size="sm" variant="outline" onClick={goToday}>Today</Button>
              <Button size="sm" variant="ghost" aria-label={view === "week" ? "Previous week" : "Previous day"} onClick={() => step(-1)}><ChevronLeft className="size-4" /></Button>
              <Button size="sm" variant="ghost" aria-label={view === "week" ? "Next week" : "Next day"} onClick={() => step(1)}><ChevronRight className="size-4" /></Button>
            </div>
          )}
        </div>

        <MonthGrid month={month} sel={sel} view={view} byDay={dotCounts} onMonth={setMonth} onPick={pick} />

        <div className="flex items-baseline justify-between">
          <h2 className="text-lg font-bold">{label}</h2>
          <span className="text-[13px] text-mute">{loading ? "Loading…" : `${total} meeting${total === 1 ? "" : "s"}`}</span>
        </div>

        {!loading && shown.length === 0
          ? <Card><Empty icon={<CalendarDays className="size-5" />} title={view === "day" ? "No meetings this day" : view === "week" ? "No meetings this week" : "No upcoming meetings"}
              text={conn.lastSyncedAt ? "Only events with a meeting link are shown." : "Syncing your calendar for the first time…"} /></Card>
          : shown.map(([day, evs]) => view === "day"
            ? <Card key={day} className="divide-y divide-line">{evs.map(e => <EventRow key={e.id} e={e} ctx={ctx} />)}</Card>
            : <DayGroup key={day} day={day} events={evs} ctx={ctx} />)}
      </>}
    </div>
  );
}
