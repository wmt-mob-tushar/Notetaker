import { useEffect, useMemo, useState } from "react";
import { LayoutDashboard, Video, CalendarDays, CalendarClock, ListChecks, Mic, Settings as SettingsIcon, Sun, Moon, Bell, X, CheckCircle2, AlertTriangle, Info, Bot, BookOpen, Search } from "lucide-react";
import { useData, useEvents, api, until, isDesktop } from "./api.ts";
import { cx, Button, Kbd } from "./ui.tsx";
import Home from "./pages/Home.tsx";
import Meetings from "./pages/Meetings.tsx";
import MeetingDetail from "./pages/MeetingDetail.tsx";
import Calendar from "./pages/Calendar.tsx";
import Upcoming from "./pages/Upcoming.tsx";
import Actions from "./pages/Actions.tsx";
import Record from "./pages/Record.tsx";
import Settings from "./pages/Settings.tsx";
import Docs from "./pages/Docs.tsx";
import Landing from "./pages/Landing.tsx";
import Onboarding from "./pages/Onboarding.tsx";

function useHash() {
  const [h, setH] = useState(location.hash.slice(1) || "/");
  useEffect(() => { const f = () => setH(location.hash.slice(1) || "/"); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  return h;
}
const ago = (t: number) => { const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
export const go = (p: string) => { location.hash = p; };

const SECTIONS = [
  { title: "Workspace", items: [
    { to: "/", label: "Overview", icon: LayoutDashboard },
    { to: "/meetings", label: "All Meetings", icon: Video },
    { to: "/upcoming", label: "Upcoming", icon: CalendarClock },
    { to: "/actions", label: "Action Items", icon: ListChecks },
  ] },
  { title: "Tools", items: [{ to: "/record", label: "Live Recorder", icon: Mic }] },
  { title: "Integrations", items: [{ to: "/calendar", label: "Calendar", icon: CalendarDays }] },
];
const BOTTOM = [
  { to: "/settings", label: "Settings", icon: SettingsIcon },
  { to: "/docs", label: "Help & Docs", icon: BookOpen },
  { to: "/onboarding", label: "Setup guide", icon: ListChecks },
];
const NAV = [...SECTIONS.flatMap(s => s.items), ...BOTTOM];
const isActive = (to: string, path: string) => (to === "/" ? path === "/" : path.startsWith(to));

type Toast = { id: number; kind: string; text: string; meetingId?: string };
type Reminder = { eventId: string; title: string; start: number; meetingUrl: string; autoJoin: boolean; text: string };

export default function App() {
  const hash = useHash();
  const { data: base, reload: reloadState } = useData<any>("/api/state", ["meeting", "capture"]);
  const { data: gs } = useData<any>("/api/google/status", ["calendar"]);
  // the signed-in user's Google Calendar connection (multi-user) replaces the legacy single-user `google` field
  const conn = gs?.connection;
  // sidebar badge on "Upcoming": meetings with a link still to come today
  // The URL must stay the same between renders (Date.now() in it made useData clear and refetch in a loop, so the badge flickered):
  // ask for the whole day and drop meetings that already ended on the client, re-checking once a minute.
  const [dayKey, setDayKey] = useState(() => new Date().toDateString());
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => { setNowTick(Date.now()); setDayKey(new Date().toDateString()); }, 60_000); return () => clearInterval(t); }, []);
  const todayPath = useMemo(() => {
    const from = new Date(); from.setHours(0, 0, 0, 0);
    const to = new Date(from); to.setDate(to.getDate() + 1);
    return `/api/calendar/events?meetings=1&from=${from.getTime()}&to=${to.getTime()}`;
  }, [dayKey]);
  const { data: todays } = useData<any[]>(conn?.status === "active" ? todayPath : null, ["calendar", "meeting"]);
  const upcomingCount = (todays || []).filter(e => !e.declined && !e.all_day && (e.end ?? e.start) > nowTick).length;
  const state = base && {
    ...base,
    google: gs ? { connected: conn?.status === "active", needsReconnect: conn?.status === "needs_reconnect", email: conn?.googleEmail || gs.user?.email, name: gs.user?.name, lastSyncedAt: conn?.lastSyncedAt, configured: gs.configured } : base.google,
  };
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem("wmt-theme") || "dark"; } catch { return "dark"; } });
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [reminder, setReminder] = useState<Reminder | null>(null);

  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); go("/meetings"); setTimeout(() => (document.querySelector("input[type=search],input[placeholder*=earch]") as HTMLInputElement | null)?.focus(), 50); } }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem("wmt-theme", theme); } catch {} }, [theme]);

  const toast = (t: Omit<Toast, "id">) => {
    const id = Math.random();
    setToasts(x => [...x.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts(x => x.filter(y => y.id !== id)), 6000);
  };
  useEvents((ev, d) => {
    if (ev === "toast") toast(d);
    if (ev === "reminder") {
      setReminder(d);
      if ("Notification" in window && Notification.permission === "granted" && !(window as any).wmtDesktop)
        new Notification(d.title, { body: d.text, icon: "/logo.png" });
    }
  });
  useEffect(() => { if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {}); }, []);

  const path = hash.split("?")[0];
  let page;
  if (path.startsWith("/meetings/")) page = <MeetingDetail id={path.slice(10)} toast={toast} />;
  else if (path === "/meetings") page = <Meetings toast={toast} />;
  else if (path === "/upcoming") page = <Upcoming toast={toast} state={state} />;
  else if (path === "/calendar") page = <Calendar toast={toast} />;
  else if (path === "/actions") page = <Actions state={state} toast={toast} />;
  else if (path === "/record") page = <Record toast={toast} state={state} />;
  else if (path === "/settings") page = <Settings state={state} toast={toast} reloadState={reloadState} />;
  else if (path === "/docs" || path.startsWith("/docs/")) page = <Docs path={path} />;
  else page = <Home state={state} toast={toast} />;

  // Until the setup guide is done: the desktop app opens it first, the website opens the landing page first.
  useEffect(() => {
    if (!base || base.settings?.onboarded) return;
    if (path === "/onboarding" || path === "/landing") return;
    go(isDesktop() ? "/onboarding" : "/landing");
  }, [base?.settings?.onboarded, path]);
  const live = state?.activeBots?.length || 0;
  if (path === "/onboarding") return <div className="h-screen"><Onboarding /></div>;
  if (path === "/landing") return <div className="h-full overflow-y-auto"><Landing /></div>;   // public marketing page: no app shell
  return (
    <div className="flex h-full">
      <aside className="hidden md:flex w-[240px] shrink-0 flex-col gap-0.5 border-r border-line-subtle bg-sidebar px-2 pt-2.5 pb-3">
        <a href="#/" className="flex items-center gap-2.5 h-10 px-2 rounded-lg hover:bg-panel-2">
          <img src="/logo.svg" alt="Cadence" className="size-7 shrink-0" />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-[15px] font-semibold tracking-tight truncate">Cadence</div>
            <div className="font-mono text-[9.5px] uppercase tracking-[.18em] text-faint truncate">by WebMob Technologies</div>
          </div>
        </a>
        <a href="#/meetings" className="mt-1 flex items-center gap-2 h-8 rounded-[7px] border border-line-subtle bg-panel px-2 text-[12px] text-faint hover:border-line">
          <Search className="size-3.5" /><span className="flex-1">Search or jump to…</span><Kbd>Ctrl+K</Kbd>
        </a>
        {SECTIONS.map(sec => (
          <div key={sec.title} className="pt-3.5 flex flex-col gap-px">
            <div className="px-2 pb-1.5 text-[11px] font-medium text-faint">{sec.title}</div>
            {sec.items.map(n => (
              <NavLink
                key={n.to}
                n={n}
                active={isActive(n.to, path)}
                badge={n.to === "/" && live > 0 ? live : n.to === "/upcoming" ? upcomingCount : 0}
                badgeVariant={n.to === "/upcoming" ? "subtle" : "live"}
                tag={n.to === "/record" && state?.capture ? (state.capture.paused ? "PAUSED" : "REC") : undefined}
              />
            ))}
          </div>
        ))}
        <div className="mt-auto flex flex-col gap-px">
          <StatusPanel state={state} />
          {BOTTOM.map(n => <NavLink key={n.to} n={n} active={isActive(n.to, path)} />)}
          <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")} className="flex w-full items-center gap-2.5 rounded-lg px-2 h-[30px] text-[13px] text-mute hover:text-ink hover:bg-panel-2 cursor-pointer">
            {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}{theme === "dark" ? "Light mode" : "Dark mode"}
          </button>
          <a href="#/settings" className="mt-2 flex items-center gap-2.5 rounded-lg border border-line-subtle px-2 py-2.5 hover:bg-panel-2">
            <span className="size-7 shrink-0 rounded-full bg-[#5B4BC4] grid place-items-center text-[11px] font-semibold text-white">{(state?.google?.name || state?.google?.email || "U").slice(0, 1).toUpperCase()}</span>
            <span className="min-w-0 leading-tight">
              <span className="block text-[12px] font-semibold truncate">{state?.google?.name || "Local user"}</span>
              <span className="block text-[11px] text-faint truncate">{state?.google?.email || "Not signed in"}</span>
            </span>
          </a>
        </div>
      </aside>

      <main className="flex-1 min-w-0 overflow-y-auto">
        <div className="hidden md:flex sticky top-0 z-20 h-[52px] items-center gap-2.5 border-b border-line-subtle bg-bg/90 backdrop-blur pl-10 pr-6">
          <span className="text-[13px] font-medium">{NAV.find(n => isActive(n.to, path))?.label || (path.startsWith("/meetings/") ? "Meeting" : "Overview")}</span>
          <span className="flex-1" />
          <a href="#/settings" className="inline-flex items-center gap-1.5 h-[26px] rounded-full bg-panel-2 px-2.5 text-[12px] text-mute">
            <span className={cx("size-1.5 rounded-full", state?.google?.connected ? "bg-ok" : "bg-warn")} />{state?.google?.connected ? (state.google.lastSyncedAt ? `Synced · ${ago(state.google.lastSyncedAt)}` : "Calendar synced") : state?.google?.needsReconnect ? "Reconnect calendar" : "Calendar not connected"}
          </a>
          <button className="size-8 grid place-items-center rounded-lg border border-line text-mute hover:text-ink hover:bg-panel-2 cursor-pointer" aria-label="Notifications"><Bell className="size-4" /></button>
          {state?.capture
            ? <a href="#/record"><Button size="sm" variant="danger"><span className={cx("size-2 rounded-full bg-bad", !state.capture.paused && "pulse-dot")} />{state.capture.paused ? "Paused" : "Recording"} · open</Button></a>
            : <a href="#/record?start=1"><Button size="sm" variant="primary"><Mic className="size-3.5" />Start recording</Button></a>}
        </div>
        {/* mobile top bar */}
        <div className="md:hidden flex items-center gap-2 px-4 h-14 border-b border-line">
          <img src="/logo.svg" className="size-7" alt="" /><b>Cadence</b>
          <div className="ml-auto flex gap-1">{NAV.slice(0, 5).map(n => <a key={n.to} href={`#${n.to}`} className="p-2 text-mute"><n.icon className="size-5" /></a>)}</div>
        </div>
        {reminder && (
          <div className="mx-4 md:mx-8 mt-5 fade-in flex flex-wrap items-center gap-3 rounded-xl border border-brand/30 bg-brand/12 px-4 py-3">
            <Bell className="size-5 text-brand-2" />
            <div className="min-w-0 flex-1"><div className="font-semibold truncate">{reminder.title}</div><div className="text-sm text-mute">{reminder.text} · starts {until(reminder.start)}</div></div>
            {!reminder.autoJoin && reminder.meetingUrl && <Button size="sm" variant="primary" onClick={async () => { await api(`/api/calendar/events/${encodeURIComponent(reminder.eventId)}/join-now`, { body: {} }).catch(e => toast({ kind: "error", text: e.message })); setReminder(null); }}><Bot className="size-4" />Send bot</Button>}
            {reminder.autoJoin && <Button size="sm" variant="outline" onClick={async () => { await api(`/api/calendar/events/${encodeURIComponent(reminder.eventId)}/auto-join`, { body: { value: false } }); setReminder(null); toast({ kind: "info", text: "Bot won't join this meeting" }); }}>Skip this one</Button>}
            {reminder.meetingUrl && <a href={reminder.meetingUrl} target="_blank" rel="noreferrer"><Button size="sm" variant="ghost">Join myself</Button></a>}
            <button onClick={() => setReminder(null)} className="p-1 text-mute hover:text-ink cursor-pointer" aria-label="Dismiss"><X className="size-4" /></button>
          </div>
        )}
        <div className={cx("px-4 md:px-8 py-6 md:py-8 mx-auto", path === "/upcoming" ? "max-w-[1560px]" : "max-w-[1400px]")}>{page}</div>
      </main>

      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-[min(380px,calc(100vw-32px))]">
        {toasts.map(t => (
          <div key={t.id} className="fade-in flex items-start gap-3 rounded-[10px] border border-line bg-panel px-4 py-3 shadow-2xl">
            {t.kind === "success" ? <CheckCircle2 className="size-5 text-ok shrink-0" /> : t.kind === "error" ? <AlertTriangle className="size-5 text-bad shrink-0" /> : <Info className="size-5 text-brand-2 shrink-0" />}
            <div className="text-sm flex-1">{t.text}{t.meetingId && <a className="block text-brand-2 mt-1 font-medium" href={`#/meetings/${t.meetingId}`}>Open notes →</a>}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatusPanel({ state }: { state: any }) {
  if (!state) return null;
  const rows = [
    { ok: state.attendee?.ok, label: "Bot engine", tip: state.attendee?.reason || "Attendee ready" },
    { ok: state.google?.connected, label: "Google", tip: state.google?.email || "Not connected", warn: !state.google?.connected },
    { ok: state.claude, label: "Claude Code", tip: state.claude ? "Local AI ready" : "claude CLI not found" },
    { ok: state.engines && (state.engines.groq_turbo?.available || state.engines.sarvam?.available || state.engines.parakeet?.available), label: "Transcription", tip: "STT engines" },
  ];
  return (
    <a href="#/settings" className="mb-2 block rounded-[10px] border border-line-subtle bg-panel p-2.5 space-y-1.5">
      {rows.map(r => (
        <div key={r.label} className="flex items-center gap-2 text-[11.5px]" title={r.tip}>
          <span className={cx("size-1.5 rounded-full", r.ok ? "bg-ok" : r.warn ? "bg-warn" : "bg-bad")} />
          <span className="text-mute">{r.label}</span>
        </div>
      ))}
    </a>
  );
}

function NavLink({ n, active, badge = 0, badgeVariant = "live", tag }: { n: { to: string; label: string; icon: any }; active: boolean; badge?: number; badgeVariant?: "live" | "subtle"; tag?: string }) {
  return (
    <a href={`#${n.to}`} className={cx("flex items-center gap-2.5 rounded-lg px-2 h-[30px] text-[13px] font-medium transition-colors",
      active ? "bg-brand/12 text-ink" : "text-mute hover:text-ink hover:bg-panel-2")}>
      <n.icon className={cx("size-[15px]", active && "text-brand-2")} />{n.label}
      {tag && <span className="ml-auto rounded-md bg-bad/12 px-1.5 text-[10px] font-semibold text-bad">{tag}</span>}
      {badge > 0 && (
        badgeVariant === "subtle" ? (
          <span className="ml-auto inline-flex items-center justify-center min-w-[20px] h-[18px] px-1.5 rounded-full bg-panel-2 border border-line-subtle text-[11px] font-medium text-mute">{badge}</span>
        ) : (
          <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-bad"><span className="size-1.5 rounded-full bg-bad pulse-dot" />{badge}</span>
        )
      )}
    </a>
  );
}
