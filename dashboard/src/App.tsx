import { useEffect, useState } from "react";
import { Home as HomeIcon, Video, CalendarDays, ListChecks, Mic, Settings as SettingsIcon, Sun, Moon, Bell, X, CheckCircle2, AlertTriangle, Info, Bot, BookOpen } from "lucide-react";
import { useData, useEvents, api, until } from "./api.ts";
import { cx, Button } from "./ui.tsx";
import Home from "./pages/Home.tsx";
import Meetings from "./pages/Meetings.tsx";
import MeetingDetail from "./pages/MeetingDetail.tsx";
import Calendar from "./pages/Calendar.tsx";
import Actions from "./pages/Actions.tsx";
import Record from "./pages/Record.tsx";
import Settings from "./pages/Settings.tsx";
import Docs from "./pages/Docs.tsx";

function useHash() {
  const [h, setH] = useState(location.hash.slice(1) || "/");
  useEffect(() => { const f = () => setH(location.hash.slice(1) || "/"); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  return h;
}
export const go = (p: string) => { location.hash = p; };

const NAV = [
  { to: "/", label: "Home", icon: HomeIcon },
  { to: "/meetings", label: "Meetings", icon: Video },
  { to: "/calendar", label: "Calendar", icon: CalendarDays },
  { to: "/actions", label: "Action items", icon: ListChecks },
  { to: "/record", label: "Record", icon: Mic },
  { to: "/settings", label: "Settings", icon: SettingsIcon },
  { to: "/docs", label: "Docs", icon: BookOpen },
];

type Toast = { id: number; kind: string; text: string; meetingId?: string };
type Reminder = { eventId: string; title: string; start: number; meetingUrl: string; autoJoin: boolean; text: string };

export default function App() {
  const hash = useHash();
  const { data: state } = useData<any>("/api/state", ["meeting", "capture", "botLogin"]);
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem("wmt-theme") || "dark"; } catch { return "dark"; } });
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [reminder, setReminder] = useState<Reminder | null>(null);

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
        new Notification(d.title, { body: d.text, icon: "/logo.jpeg" });
    }
  });
  useEffect(() => { if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {}); }, []);

  const path = hash.split("?")[0];
  let page;
  if (path.startsWith("/meetings/")) page = <MeetingDetail id={path.slice(10)} toast={toast} />;
  else if (path === "/meetings") page = <Meetings />;
  else if (path === "/calendar") page = <Calendar toast={toast} />;
  else if (path === "/actions") page = <Actions />;
  else if (path === "/record") page = <Record toast={toast} state={state} />;
  else if (path === "/settings") page = <Settings state={state} toast={toast} />;
  else if (path === "/docs" || path.startsWith("/docs/")) page = <Docs path={path} />;
  else page = <Home state={state} toast={toast} />;

  const live = state?.activeBots?.length || 0;
  return (
    <div className="flex h-full">
      <aside className="hidden md:flex w-[232px] shrink-0 flex-col border-r border-line bg-panel/60 px-3 py-4">
        <a href="#/" className="flex items-center gap-2.5 px-2 mb-7">
          <img src="/logo.jpeg" alt="" className="size-9 rounded-xl bg-white object-cover ring-1 ring-line" />
          <div className="leading-tight">
            <div className="font-extrabold tracking-tight">WMT Notetaker</div>
            <div className="text-[11px] text-mute">webmob technologies</div>
          </div>
        </a>
        <nav className="flex flex-col gap-0.5">
          {NAV.map(n => {
            const active = n.to === "/" ? path === "/" : path.startsWith(n.to);
            return (
              <a key={n.to} href={`#${n.to}`} className={cx("flex items-center gap-3 rounded-lg px-3 h-9 text-[13.5px] font-medium transition-colors",
                active ? "bg-brand/12 text-ink" : "text-mute hover:text-ink hover:bg-panel-2")}>
                <n.icon className={cx("size-[17px]", active && "text-brand-2")} />{n.label}
                {n.to === "/" && live > 0 && <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-red-300"><span className="size-1.5 rounded-full bg-red-400 pulse-dot" />{live}</span>}
              </a>
            );
          })}
        </nav>
        <div className="mt-auto space-y-3">
          <StatusPanel state={state} />
          <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")} className="flex w-full items-center gap-2 rounded-lg px-3 h-9 text-[13px] text-mute hover:text-ink hover:bg-panel-2 cursor-pointer">
            {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}{theme === "dark" ? "Light mode" : "Dark mode"}
          </button>
        </div>
      </aside>

      <main className="flex-1 min-w-0 overflow-y-auto">
        {/* mobile top bar */}
        <div className="md:hidden flex items-center gap-2 px-4 h-14 border-b border-line">
          <img src="/logo.jpeg" className="size-7 rounded-lg bg-white" alt="" /><b>WMT Notetaker</b>
          <div className="ml-auto flex gap-1">{NAV.slice(0, 5).map(n => <a key={n.to} href={`#${n.to}`} className="p-2 text-mute"><n.icon className="size-5" /></a>)}</div>
        </div>
        {reminder && (
          <div className="mx-4 md:mx-8 mt-5 fade-in flex flex-wrap items-center gap-3 rounded-xl border border-brand/40 bg-brand/10 px-4 py-3">
            <Bell className="size-5 text-brand-2" />
            <div className="min-w-0 flex-1"><div className="font-semibold truncate">{reminder.title}</div><div className="text-sm text-mute">{reminder.text} · starts {until(reminder.start)}</div></div>
            {!reminder.autoJoin && reminder.meetingUrl && <Button size="sm" variant="primary" onClick={async () => { await api(`/api/calendar/events/${encodeURIComponent(reminder.eventId)}/join-now`, { body: {} }).catch(e => toast({ kind: "error", text: e.message })); setReminder(null); }}><Bot className="size-4" />Send bot</Button>}
            {reminder.autoJoin && <Button size="sm" variant="outline" onClick={async () => { await api(`/api/calendar/events/${encodeURIComponent(reminder.eventId)}/auto-join`, { body: { value: false } }); setReminder(null); toast({ kind: "info", text: "Bot won't join this meeting" }); }}>Skip this one</Button>}
            {reminder.meetingUrl && <a href={reminder.meetingUrl} target="_blank" rel="noreferrer"><Button size="sm" variant="ghost">Join myself</Button></a>}
            <button onClick={() => setReminder(null)} className="p-1 text-mute hover:text-ink cursor-pointer" aria-label="Dismiss"><X className="size-4" /></button>
          </div>
        )}
        <div className="px-4 md:px-8 py-6 max-w-[1400px] mx-auto">{page}</div>
      </main>

      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-[min(380px,calc(100vw-32px))]">
        {toasts.map(t => (
          <div key={t.id} className="fade-in flex items-start gap-3 rounded-xl border border-line bg-panel px-4 py-3 shadow-2xl">
            {t.kind === "success" ? <CheckCircle2 className="size-5 text-emerald-400 shrink-0" /> : t.kind === "error" ? <AlertTriangle className="size-5 text-red-400 shrink-0" /> : <Info className="size-5 text-brand-2 shrink-0" />}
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
    (state.settings?.botEngine || "attendee") === "attendee"
      ? { ok: state.attendee?.ok, label: "Bot engine", tip: state.attendee?.reason || "Attendee ready" }
      : { ok: state.docker?.image, label: "Bot engine", tip: state.docker?.reason || "Docker image ready" },
    { ok: state.botAccount, label: "Bot account", tip: state.botAccount ? "Signed in" : "Guest mode" , warn: !state.botAccount },
    { ok: state.google?.connected, label: "Google", tip: state.google?.email || "Not connected", warn: !state.google?.connected },
    { ok: state.claude, label: "Claude Code", tip: state.claude ? "Local AI ready" : "claude CLI not found" },
    { ok: state.engines && (state.engines.groq_turbo?.available || state.engines.sarvam?.available || state.engines.parakeet?.available), label: "Transcription", tip: "STT engines" },
  ];
  return (
    <a href="#/settings" className="block rounded-xl border border-line bg-panel-2/60 p-3 space-y-1.5">
      {rows.map(r => (
        <div key={r.label} className="flex items-center gap-2 text-[12px]" title={r.tip}>
          <span className={cx("size-1.5 rounded-full", r.ok ? "bg-emerald-400" : r.warn ? "bg-amber-400" : "bg-red-400")} />
          <span className="text-mute">{r.label}</span>
        </div>
      ))}
    </a>
  );
}
