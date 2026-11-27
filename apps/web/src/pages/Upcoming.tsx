import { useState, useMemo, useEffect, useRef } from "react";
import {
  CalendarDays,
  CalendarClock,
  Clock,
  Video,
  Bot,
  Laptop,
  Hand,
  CircleOff,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ExternalLink,
  Copy,
  Info,
  MapPin,
  Link2,
  X,
  Radio,
  Check,
  CheckCircle2,
  Share2,
  UserCheck,
} from "lucide-react";
import { api, useData } from "../api.ts";
import { Button, Toggle, cx } from "../ui.tsx";

export interface UpcomingMeeting {
  id: string;
  title: string;
  dayKey: string;
  start: number;
  end: number;
  botStatus?: string | null;
  canBot?: boolean;
  declined?: number;
  dayTitle: string;
  daySubtitle: string;
  time: string;
  duration: string;
  timeRange: string;
  platform: "google_meet" | "zoom" | "teams" | "none";
  platformLabel: string;
  meetingUrl?: string;
  meetingDisplayUrl?: string;
  calendarName: string;
  attendeesSummary: string;
  recordMode: "bot" | "ask" | "desktop" | "off";
  statusType:
    | "waiting_room"
    | "joins_in"
    | "ask_before"
    | "wont_record"
    | "bot_scheduled"
    | "desktop_recorder"
    | "no_link";
  statusText: string;
  timeline?: Array<{
    title: string;
    sub: string;
    status: "completed" | "current" | "upcoming";
  }>;
  settings?: {
    recordVideo: boolean;
    joinEarly: boolean;
    leaveWhenAlone: boolean;
    shareNotes: boolean;
  };
  attendees?: Array<{
    name: string;
    avatar: string;
    color: string;
    roleOrStatus: string;
    statusColor?: string;
  }>;
}


const COLORS = ["#6D28D9", "#0284C7", "#BE185D", "#D97706", "#0D9488", "#7C3AED", "#DB2777", "#4F46E5"];
const MIN = 60_000, DAY = 86_400_000;
const startOfDay = (d: Date | number) => { const x = new Date(d); return new Date(x.getFullYear(), x.getMonth(), x.getDate()); };
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
const dayKey = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const durLabel = (ms: number) => { const m = Math.max(1, Math.round(ms / MIN)); return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`; };
const initials = (s: string) => (s.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("") || "?").toUpperCase();
const syncAgo = (ms?: number | null) => { if (!ms) return "never"; const m = Math.max(0, Math.round((Date.now() - ms) / MIN)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
const hostOf = (u: string) => u.replace(/^https?:\/\//, "").replace(/\?.*$/, "");

type Mode = UpcomingMeeting["recordMode"];
type Settings = NonNullable<UpcomingMeeting["settings"]>;
const DEFAULT_SETTINGS: Settings = { recordVideo: true, joinEarly: true, leaveWhenAlone: true, shareNotes: false };

/** Backend calendar event (see /api/calendar/events) -> view model. Only Google Meet can be joined by the bot; other links default to the desktop recorder. */
function mapEvent(ev: any, now: number, modeOv: Record<string, Mode>, setOv: Record<string, Settings>, botName: string): UpcomingMeeting {
  const platform: UpcomingMeeting["platform"] = ev.meeting_url ? (["google_meet", "zoom", "teams"].includes(ev.platform) ? ev.platform : "none") : "none";
  const canBot = platform === "google_meet";
  const bs: string | null = ev.meeting_id ? ev.bot_status || null : null;
  const botLive = !!bs && bs !== "failed";
  const mode: Mode = platform === "none" ? "off" : modeOv[ev.id] ?? (canBot ? (ev.bot_enabled ? "bot" : "off") : "desktop");
  const mins = Math.ceil((ev.start - now) / MIN);

  let statusType: UpcomingMeeting["statusType"] = "bot_scheduled", statusText = "Bot scheduled";
  if (platform === "none") { statusType = "no_link"; statusText = "No meeting link"; }
  else if (bs === "waiting_room") { statusType = "waiting_room"; statusText = "In waiting room"; }
  else if (bs === "joining") { statusType = "joins_in"; statusText = "Joining now"; }
  else if (bs === "recording") { statusType = "bot_scheduled"; statusText = "Bot recording"; }
  else if (bs && bs !== "failed") { statusType = "bot_scheduled"; statusText = bs === "ready" ? "Notes ready" : "Processing"; }
  else if (mode === "off") { statusType = "wont_record"; statusText = "Won't record"; }
  else if (mode === "ask") { statusType = "ask_before"; statusText = "Ask before joining"; }
  else if (mode === "desktop") { statusType = "desktop_recorder"; statusText = "Desktop recorder"; }
  else if (mins > 0 && mins <= 60) { statusType = "joins_in"; statusText = `Joins in ${Math.max(1, mins - 4)} min`; }

  const step = bs === "joining" ? 1 : bs === "waiting_room" ? 2 : bs === "recording" ? 3 : bs && !["failed", "ready"].includes(bs) ? 4 : bs === "ready" ? 5 : 1;
  const st = (i: number): "completed" | "current" | "upcoming" => (i < step ? "completed" : i === step ? "current" : "upcoming");
  const timeline = canBot && (mode === "bot" || botLive) ? [
    { title: "Scheduled from calendar", sub: "Synced from Google Calendar", status: "completed" as const },
    { title: "Join meeting", sub: `${hhmm(ev.start - 4 * MIN)} · 4 min early`, status: st(1) },
    { title: "Waiting room / admission", sub: "Leaves after 10 min if not admitted", status: st(2) },
    { title: "Recording video + audio", sub: `Bot appears as “${botName}”`, status: st(3) },
    { title: "Transcribe & summarize", sub: "Notes saved to Cadence", status: st(4) },
  ] : undefined;

  const atts: any[] = ev.attendees || [];
  const label: Record<string, [string, string]> = { accepted: ["Accepted", "text-ok"], declined: ["Declined", "text-bad"], tentative: ["Maybe", "text-warn"], needsAction: ["No reply", "text-faint"] };
  const attendees = atts.map((a, i) => {
    const org = a.email && a.email === ev.organizer_email;
    const [txt, col] = org ? ["Organizer", "text-faint"] : label[a.response] || ["No reply", "text-faint"];
    return { name: a.name || a.email || "Guest", avatar: initials(a.name || a.email || "?"), color: COLORS[i % COLORS.length], roleOrStatus: txt, statusColor: col };
  });
  const names = atts.map(a => (a.name || a.email || "").split(/[\s@]/)[0]).filter(Boolean);
  const d = new Date(ev.start);
  return {
    id: ev.id, title: ev.title, dayKey: dayKey(ev.start), start: ev.start, end: ev.end,
    dayTitle: d.toLocaleDateString([], { weekday: "long" }), daySubtitle: d.toLocaleDateString([], { month: "short", day: "numeric" }),
    time: hhmm(ev.start), duration: durLabel(ev.end - ev.start), timeRange: `${hhmm(ev.start)} – ${hhmm(ev.end)}`,
    platform, platformLabel: { google_meet: "Google Meet", zoom: "Zoom", teams: "Teams", none: "No link" }[platform],
    meetingUrl: ev.meeting_url || undefined, meetingDisplayUrl: ev.meeting_url ? hostOf(ev.meeting_url) : undefined,
    calendarName: ev.is_organizer ? "Google Calendar · organized by you" : `Google Calendar${ev.organizer_email ? " · " + ev.organizer_email : ""}`,
    attendeesSummary: names.length ? names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "") : "No guests",
    recordMode: mode, statusType, statusText, timeline, settings: setOv[ev.id] ?? DEFAULT_SETTINGS, attendees,
    botStatus: bs, canBot, declined: atts.filter(a => a.response === "declined").length,
  };
}

export default function Upcoming({ toast, state }: { toast: (t: any) => void; state?: any }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<"agenda" | "week">("agenda");
  const [weekOffset, setWeekOffset] = useState<number>(0);
  const [sendModalOpen, setSendModalOpen] = useState(false);
  const [sendUrl, setSendUrl] = useState("");
  const [sendTitle, setSendTitle] = useState("");
  const [sendingBot, setSendingBot] = useState(false);
  const [dismissedBanner, setDismissedBanner] = useState<string | null>(null);
  const [modeOv, setModeOv] = useState<Record<string, Mode>>({});     // "ask me" / "desktop" are UI-only choices; bot on/off is saved to the server
  const [setOv, setSetOv] = useState<Record<string, Settings>>({});   // per-meeting toggles, kept in this browser session
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick(x => x + 1), 30_000); return () => clearInterval(t); }, []);

  // Rolling 7-day window starting today (+/- whole weeks), like the design's "Nov 13 – 19".
  const winStart = useMemo(() => new Date(startOfDay(Date.now()).getTime() + weekOffset * 7 * DAY), [weekOffset]);
  const winEnd = useMemo(() => new Date(winStart.getTime() + 7 * DAY), [winStart]);

  const { data: gs } = useData<any>("/api/google/status", ["calendar"]);
  const conn = gs?.connection;
  const active = !!conn && conn.status === "active";
  const path = active ? `/api/calendar/events?meetings=1&from=${encodeURIComponent(winStart.toISOString())}&to=${encodeURIComponent(winEnd.toISOString())}` : null;
  const { data: realEvents, error: loadError, reload } = useData<any[]>(path, ["calendar", "meeting"]);

  const botName = state?.settings?.botName || "Cadence Notetaker";
  const meetings = useMemo(() => {
    const now = Date.now();
    return (realEvents || []).filter(e => !e.declined && !e.all_day).map(e => mapEvent(e, now, modeOv, setOv, botName));
  }, [realEvents, modeOv, setOv, botName, tick]);

  const selectedMeeting = useMemo(() => meetings.find(m => m.id === selectedId) || meetings[0], [meetings, selectedId]);

  const dateRangeLabel = useMemo(() => {
    const end = new Date(winEnd.getTime() - DAY);
    const m1 = winStart.toLocaleDateString([], { month: "short" }), m2 = end.toLocaleDateString([], { month: "short" });
    return m1 === m2 ? `${m1} ${winStart.getDate()} – ${end.getDate()}, ${end.getFullYear()}` : `${m1} ${winStart.getDate()} – ${m2} ${end.getDate()}, ${end.getFullYear()}`;
  }, [winStart, winEnd]);

  // Group by calendar day
  const groups = useMemo(() => {
    const todayK = dayKey(Date.now()), tomorrowK = dayKey(Date.now() + DAY);
    const map = new Map<string, UpcomingMeeting[]>();
    for (const m of meetings) map.set(m.dayKey, [...(map.get(m.dayKey) || []), m]);
    return [...map.entries()].map(([key, items]) => {
      const d = new Date(items[0].start);
      return { key, title: key === todayK ? "Today" : key === tomorrowK ? "Tomorrow" : d.toLocaleDateString([], { weekday: "long" }),
        subtitle: key === todayK || key === tomorrowK ? d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" }) : d.toLocaleDateString([], { month: "short", day: "numeric" }), items };
    });
  }, [meetings]);

  const waiting = meetings.find(m => m.statusType === "waiting_room" && m.id !== dismissedBanner);

  const evPath = (id: string, leaf: string) => `/api/calendar/events/${encodeURIComponent(id)}/${leaf}`;
  const updateSelectedSettings = (key: keyof Settings, val: boolean) => {
    if (!selectedMeeting) return;
    setSetOv(prev => ({ ...prev, [selectedMeeting.id]: { ...(prev[selectedMeeting.id] ?? DEFAULT_SETTINGS), [key]: val } }));
  };

  const changeRecordMode = async (id: string, mode: Mode) => {
    const m = meetings.find(x => x.id === id);
    if (mode === "bot" && !m?.canBot) { toast({ kind: "error", text: "The bot can only join Google Meet meetings" }); return; }
    if (m?.canBot) {   // the server only knows on/off: auto-join is on only in "Auto-join bot" mode
      try { await api(evPath(id, "bot"), { body: { enabled: mode === "bot" } }); }
      catch (e: any) { toast({ kind: "error", text: e.message || "Couldn't update the bot" }); return; }
      reload();
    }
    setModeOv(prev => { const n = { ...prev }; if (mode === "ask" || mode === "desktop") n[id] = mode; else delete n[id]; return n; });
    toast({ kind: "info", text: `Recording mode set to ${mode === "bot" ? "Auto-join bot" : mode === "ask" ? "Ask me" : mode === "desktop" ? "Desktop" : "Off"}` });
  };

  const sendBotNow = async (id: string) => {
    try {
      await api(evPath(id, "join-with-bot"), { body: {} });
      toast({ kind: "success", text: `${botName} is on its way to the meeting` });
      reload();
    } catch (e: any) { toast({ kind: "error", text: e.message || "Couldn't send the bot" }); }
  };

  // Send bot to an ad-hoc link
  const handleSendBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sendUrl.trim()) return;
    setSendingBot(true);
    try {
      await api("/api/meetings", { body: { url: sendUrl.trim(), title: sendTitle.trim() || "Google Meet" } });
      toast({ kind: "success", text: `${botName} is on its way to the meeting` });
      setSendUrl(""); setSendTitle(""); setSendModalOpen(false);
    } catch (err: any) {
      toast({ kind: "error", text: err.message || "Failed to send bot" });
    }
    setSendingBot(false);
  };

  const handleCopyAdmit = () => {
    const text = `Please admit ${botName} to the meeting to record notes for ${waiting?.title ?? "this meeting"}.`;
    navigator.clipboard.writeText(text).catch(() => {});
    toast({ kind: "success", text: "Admit request copied to clipboard" });
  };

  return (
    <div className="fade-in min-w-0 space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Left: Title + Date Navigator */}
        <div className="flex items-center gap-4">
          <h1 className="text-[26px] font-bold tracking-tight text-ink">Upcoming</h1>
          <div className="flex items-center gap-1.5 bg-panel border border-line-subtle rounded-lg p-0.5">
            <button
              onClick={() => setWeekOffset(w => w - 1)}
              className="size-7 grid place-items-center rounded-md text-mute hover:text-ink hover:bg-panel-2 cursor-pointer transition-colors"
              title="Previous week"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              onClick={() => setWeekOffset(w => w + 1)}
              className="size-7 grid place-items-center rounded-md text-mute hover:text-ink hover:bg-panel-2 cursor-pointer transition-colors"
              title="Next week"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
          <span className="font-medium text-[14.5px] text-mute">{dateRangeLabel}</span>
        </div>

        {/* Right: Sync status, View switcher, Send bot button */}
        <div className="flex items-center gap-3">
          <div className="hidden lg:flex items-center gap-2 text-[12.5px] text-mute mr-2">
            <span className={cx("size-2 rounded-full", active ? "bg-ok" : "bg-faint")} />
            <span>{active ? `Google Calendar · synced ${syncAgo(conn.lastSyncedAt)}` : "Google Calendar not connected"}</span>
          </div>

          {/* Agenda / Week Switcher */}
          <div className="inline-flex rounded-lg bg-panel-2 border border-line-subtle p-0.5">
            <button
              onClick={() => setView("agenda")}
              className={cx(
                "h-8 px-3.5 rounded-md text-[13px] font-medium transition-colors cursor-pointer",
                view === "agenda" ? "bg-panel text-ink shadow-xs" : "text-mute hover:text-ink"
              )}
            >
              Agenda
            </button>
            <button
              onClick={() => setView("week")}
              className={cx(
                "h-8 px-3.5 rounded-md text-[13px] font-medium transition-colors cursor-pointer",
                view === "week" ? "bg-panel text-ink shadow-xs" : "text-mute hover:text-ink"
              )}
            >
              Week
            </button>
          </div>

          {/* Send bot to a link */}
          <button
            onClick={() => setSendModalOpen(true)}
            className="h-9 inline-flex items-center gap-2 rounded-lg bg-brand px-3.5 text-[13px] font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer shadow-xs transition-colors"
          >
            <Bot className="size-4" />
            <span>Send bot to a link</span>
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      {view === "agenda" ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_430px] items-start">
          {/* Left Column: Meeting List */}
          <div className="space-y-6 min-w-0">
            {/* Waiting Room Alert Banner */}
            {waiting && (
              <div className="relative rounded-2xl border border-amber-500/30 bg-[#231A0B] p-4 flex items-start gap-4 shadow-xs">
                <div className="size-10 rounded-xl bg-amber-500/15 text-amber-400 grid place-items-center shrink-0 mt-0.5">
                  <Laptop className="size-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[14.5px] font-semibold text-ink">
                    {botName} is in the waiting room · {waiting.title}
                  </div>
                  <div className="mt-1 text-[13px] text-[#A89F91] leading-relaxed">
                    Waiting for the host to admit it. The bot leaves after 10 minutes if no one lets it in.
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 self-center">
                  <button
                    onClick={handleCopyAdmit}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-amber-500/30 bg-[#2F2312] hover:bg-[#3D2E19] text-[12.5px] font-medium text-ink cursor-pointer transition-colors"
                  >
                    <Copy className="size-3.5 text-amber-400" />
                    <span>Copy admit request</span>
                  </button>
                  <button
                    onClick={() => { location.hash = "#/record"; }}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-amber-500/30 bg-[#2F2312] hover:bg-[#3D2E19] text-[12.5px] font-medium text-ink cursor-pointer transition-colors"
                  >
                    <Radio className="size-3.5 text-amber-400" />
                    <span>Record locally</span>
                  </button>
                  <button
                    onClick={() => setDismissedBanner(waiting.id)}
                    className="size-7 grid place-items-center text-mute hover:text-ink cursor-pointer ml-1"
                    title="Dismiss"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              </div>
            )}

            {!active && (
              <div className="rounded-2xl border border-line-subtle bg-panel p-8 text-center space-y-3">
                <div className="text-[15px] font-semibold text-ink">Connect Google Calendar to see your upcoming meetings</div>
                <div className="text-[13px] text-mute">Cadence can then join them with a bot automatically.</div>
                <Button onClick={() => { location.hash = "#/calendar"; }}>Open Calendar settings</Button>
              </div>
            )}
            {active && loadError && <div className="rounded-2xl border border-line-subtle bg-panel p-5 text-[13px] text-bad">Couldn't load meetings: {loadError}</div>}
            {active && !loadError && realEvents && meetings.length === 0 && (
              <div className="rounded-2xl border border-line-subtle bg-panel p-8 text-center text-[13px] text-mute">No meetings with a link in {dateRangeLabel}.</div>
            )}

            {/* Grouped Day Sections */}
            {groups.map(g => (
              <div key={g.key} className="space-y-3">
                <div className="flex items-baseline gap-2.5 pt-1">
                  <span className="text-[15px] font-semibold text-ink">{g.title}</span>
                  <span className="text-[13px] text-mute">{g.subtitle}</span>
                </div>

                <div className="space-y-2.5">
                  {g.items.map(m => {
                    const isSelected = m.id === selectedMeeting?.id;
                    return (
                      <div
                        key={m.id}
                        onClick={() => setSelectedId(m.id)}
                        className={cx(
                          "w-full rounded-2xl border p-4 flex flex-wrap sm:flex-nowrap items-center gap-4 text-left transition-all cursor-pointer",
                          isSelected
                            ? "border-brand ring-1 ring-brand/50 bg-panel/90 shadow-sm"
                            : "border-line-subtle bg-panel hover:border-line hover:bg-panel-2/40"
                        )}
                      >
                        {/* Time & Duration */}
                        <div className="w-16 shrink-0 leading-tight">
                          <div className="text-[15px] font-semibold text-ink font-mono">{m.time}</div>
                          <div className="text-[12px] text-faint mt-0.5">{m.duration}</div>
                        </div>

                        {/* Title & Platform/Attendees */}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="text-[15px] font-semibold text-ink truncate">{m.title}</div>
                          <div className="flex items-center gap-2 text-[12.5px] text-mute truncate">
                            <PlatformIcon platform={m.platform} label={m.platformLabel} />
                            <span className="text-line">·</span>
                            <span className="truncate">{m.attendeesSummary}</span>
                          </div>
                        </div>

                        {/* Right: Dropdown & Status */}
                        <div className="flex items-center gap-4 shrink-0" onClick={e => e.stopPropagation()}>
                          <RecordModeDropdown
                            mode={m.recordMode}
                            disabled={m.platform === "none"}
                            onChange={newMode => changeRecordMode(m.id, newMode)}
                          />
                          <StatusBadge type={m.statusType} text={m.statusText} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Right Column: Selected Meeting Inspector */}
          {selectedMeeting && (
            <div className="rounded-2xl border border-line-subtle bg-panel p-5 space-y-6 sticky top-[68px]">
              {/* Header Status & External Link */}
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/40 bg-brand/12 px-3 py-1 text-[12px] font-medium text-brand-2">
                  <span className="size-1.5 rounded-full bg-brand-2 pulse-dot" />
                  {selectedMeeting.statusText}
                </span>
                {selectedMeeting.meetingUrl && (
                  <a
                    href={selectedMeeting.meetingUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="size-8 grid place-items-center rounded-lg text-mute hover:text-ink hover:bg-panel-2 cursor-pointer transition-colors"
                    title="Open meeting link"
                  >
                    <ExternalLink className="size-4" />
                  </a>
                )}
              </div>

              {/* Title & Info */}
              <div className="space-y-2.5">
                <h2 className="text-[20px] font-bold text-ink leading-snug">{selectedMeeting.title}</h2>
                <div className="space-y-1.5 text-[13px] text-mute">
                  <div className="flex items-center gap-2">
                    <Clock className="size-3.5 text-faint shrink-0" />
                    <span>{selectedMeeting.dayTitle} · {selectedMeeting.timeRange}</span>
                  </div>
                  {selectedMeeting.meetingDisplayUrl && (
                    <div className="flex items-center gap-2">
                      <Video className="size-3.5 text-faint shrink-0" />
                      <a
                        href={selectedMeeting.meetingUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="text-mute hover:text-brand-2 hover:underline truncate"
                      >
                        {selectedMeeting.meetingDisplayUrl}
                      </a>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <CalendarDays className="size-3.5 text-faint shrink-0" />
                    <span>{selectedMeeting.calendarName}</span>
                  </div>
                </div>
              </div>

              {/* Bot Join Timeline */}
              {selectedMeeting.timeline && (
                <div className="space-y-3 pt-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                    Bot Join Timeline
                  </div>
                  <div className="space-y-3.5 pl-1">
                    {selectedMeeting.timeline.map((step, idx, arr) => {
                      const isLast = idx === arr.length - 1;
                      return (
                        <div key={idx} className="relative flex items-start gap-3.5">
                          {/* Vertical Connector Line */}
                          {!isLast && (
                            <span
                              className={cx(
                                "absolute left-[5px] top-[14px] bottom-[-16px] w-[2px]",
                                step.status === "completed" ? "bg-ok/50" : "bg-line-subtle"
                              )}
                            />
                          )}
                          {/* Dot Indicator */}
                          <div className="mt-1 shrink-0">
                            {step.status === "completed" ? (
                              <span className="size-2.5 rounded-full bg-ok block ring-2 ring-ok/20" />
                            ) : step.status === "current" ? (
                              <span className="size-2.5 rounded-full bg-brand-2 block ring-4 ring-brand/25" />
                            ) : (
                              <span className="size-2.5 rounded-full border-2 border-line bg-panel block" />
                            )}
                          </div>
                          {/* Step Content */}
                          <div className="min-w-0 leading-tight">
                            <div
                              className={cx(
                                "text-[13.5px] font-medium",
                                step.status === "current"
                                  ? "text-ink font-semibold"
                                  : step.status === "completed"
                                  ? "text-ink"
                                  : "text-mute"
                              )}
                            >
                              {step.title}
                            </div>
                            <div
                              className={cx(
                                "text-[12px] mt-0.5",
                                step.status === "current" ? "text-brand-2" : "text-faint"
                              )}
                            >
                              {step.sub}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* For This Meeting Settings */}
              {selectedMeeting.settings && (
                <div className="space-y-3 pt-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                    For This Meeting
                  </div>
                  <div className="space-y-3 rounded-xl border border-line-subtle bg-panel-2/50 p-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[13.5px] font-medium text-ink">Record video</div>
                        <div className="text-[12px] text-faint">Speaker view, 1080p</div>
                      </div>
                      <Toggle
                        checked={selectedMeeting.settings.recordVideo}
                        onChange={v => updateSelectedSettings("recordVideo", v)}
                        label="Record video"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[13.5px] font-medium text-ink">Join 1 minute early</div>
                      </div>
                      <Toggle
                        checked={selectedMeeting.settings.joinEarly}
                        onChange={v => updateSelectedSettings("joinEarly", v)}
                        label="Join 1 minute early"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[13.5px] font-medium text-ink">Leave when I'm the only one left</div>
                        <div className="text-[12px] text-faint">After 5 minutes</div>
                      </div>
                      <Toggle
                        checked={selectedMeeting.settings.leaveWhenAlone}
                        onChange={v => updateSelectedSettings("leaveWhenAlone", v)}
                        label="Leave when alone"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[13.5px] font-medium text-ink">Share notes with attendees</div>
                        <div className="text-[12px] text-faint">Only people on the invite</div>
                      </div>
                      <Toggle
                        checked={selectedMeeting.settings.shareNotes}
                        onChange={v => updateSelectedSettings("shareNotes", v)}
                        label="Share notes"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Attendees Section */}
              {selectedMeeting.attendees && (
                <div className="space-y-3 pt-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                    Attendees · {selectedMeeting.attendees.length}{selectedMeeting.declined ? ` · ${selectedMeeting.declined} declined` : ""}
                  </div>
                  <div className="space-y-2">
                    {selectedMeeting.attendees.map((a, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-3 text-[13px]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="size-6 rounded-full text-white text-[10.5px] font-bold grid place-items-center shrink-0"
                            style={{ background: a.color }}
                          >
                            {a.avatar}
                          </span>
                          <span className="truncate font-medium text-ink">{a.name}</span>
                        </div>
                        <span className={cx("text-[12px] shrink-0 font-medium", a.statusColor || "text-mute")}>
                          {a.roleOrStatus}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Info Notice Box */}
              <div className="rounded-xl border border-line-subtle bg-panel-2/50 p-3.5 flex items-start gap-2.5 text-[12.5px] text-mute leading-relaxed">
                <Info className="size-4 shrink-0 text-faint mt-0.5" />
                <span>The bot announces itself in chat when it joins, so everyone knows the meeting is being recorded.</span>
              </div>

              {/* Bottom Actions */}
              <div className="flex items-center gap-3 pt-1">
                <button
                  onClick={() => changeRecordMode(selectedMeeting.id, "off")}
                  className="flex-1 h-10 rounded-xl border border-line bg-panel-2 hover:bg-panel-3 text-[13px] font-medium text-ink flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <CircleOff className="size-4 text-mute" />
                  <span>Don't record</span>
                </button>
                <button
                  onClick={() => sendBotNow(selectedMeeting.id)}
                  disabled={!selectedMeeting.canBot}
                  className="flex-1 h-10 rounded-xl bg-brand hover:bg-[var(--accent-hover)] disabled:opacity-40 disabled:cursor-not-allowed text-white text-[13px] font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-xs"
                >
                  <Bot className="size-4" />
                  <span>Send bot now</span>
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Week View Grid */
        <WeekView
          meetings={meetings}
          winStart={winStart}
          onSelect={id => {
            setSelectedId(id);
            setView("agenda");
          }}
        />
      )}

      {/* Send Bot to Link Modal */}
      {sendModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-line-subtle bg-panel p-6 space-y-4 shadow-xl fade-in">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="size-8 rounded-lg bg-brand/12 text-brand-2 grid place-items-center">
                  <Bot className="size-4" />
                </div>
                <h3 className="text-[17px] font-semibold text-ink">Send bot to a link</h3>
              </div>
              <button
                onClick={() => setSendModalOpen(false)}
                className="size-8 grid place-items-center rounded-lg text-mute hover:text-ink cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            <p className="text-[13px] text-mute leading-relaxed">
              Paste any Google Meet, Zoom, or Teams link. The bot will join immediately to record video, audio, and take AI notes.
            </p>

            <form onSubmit={handleSendBot} className="space-y-4">
              <div>
                <label className="block text-[12.5px] font-medium text-mute mb-1.5">Meeting URL</label>
                <div className="relative">
                  <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-faint" />
                  <input
                    type="url"
                    required
                    autoFocus
                    value={sendUrl}
                    onChange={e => setSendUrl(e.target.value)}
                    placeholder="https://meet.google.com/abc-defg-hij"
                    className="w-full h-10 rounded-lg border border-line bg-panel-2 pl-9 pr-3 text-[13.5px] text-ink outline-none focus:border-brand/60"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12.5px] font-medium text-mute mb-1.5">Meeting Title (Optional)</label>
                <input
                  type="text"
                  value={sendTitle}
                  onChange={e => setSendTitle(e.target.value)}
                  placeholder="e.g. Ad-hoc Client Sync"
                  className="w-full h-10 rounded-lg border border-line bg-panel-2 px-3 text-[13.5px] text-ink outline-none focus:border-brand/60"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setSendModalOpen(false)}
                  className="h-9 px-4 rounded-lg border border-line text-[13px] text-mute hover:text-ink cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!sendUrl.trim() || sendingBot}
                  className="h-9 px-4 rounded-lg bg-brand hover:bg-[var(--accent-hover)] text-white text-[13px] font-medium flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Bot className="size-4" />
                  <span>{sendingBot ? "Sending…" : "Send bot now"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// Platform indicator with badge/icon
function PlatformIcon({
  platform,
  label,
}: {
  platform: UpcomingMeeting["platform"];
  label: string;
}) {
  if (platform === "google_meet") {
    return (
      <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
        <Video className="size-3.5" />
        <span>{label}</span>
      </span>
    );
  }
  if (platform === "zoom") {
    return (
      <span className="inline-flex items-center gap-1.5 text-blue-400 font-medium">
        <Video className="size-3.5" />
        <span>{label}</span>
      </span>
    );
  }
  if (platform === "teams") {
    return (
      <span className="inline-flex items-center gap-1.5 text-indigo-400 font-medium">
        <Video className="size-3.5" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-faint">
      <MapPin className="size-3.5" />
      <span>{label}</span>
    </span>
  );
}

// Status badge component matching screenshot colors
function StatusBadge({
  type,
  text,
}: {
  type: UpcomingMeeting["statusType"];
  text: string;
}) {
  if (type === "waiting_room") {
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-amber-400 w-36">
        <Laptop className="size-4 shrink-0" />
        <span className="truncate">{text}</span>
      </span>
    );
  }
  if (type === "joins_in") {
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-brand-2 w-36">
        <Clock className="size-4 shrink-0" />
        <span className="truncate">{text}</span>
      </span>
    );
  }
  if (type === "ask_before") {
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-amber-400 w-36">
        <Hand className="size-4 shrink-0" />
        <span className="truncate">{text}</span>
      </span>
    );
  }
  if (type === "wont_record") {
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] text-faint w-36">
        <CircleOff className="size-4 shrink-0" />
        <span className="truncate">{text}</span>
      </span>
    );
  }
  if (type === "desktop_recorder") {
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] text-faint w-36">
        <Laptop className="size-4 shrink-0" />
        <span className="truncate">{text}</span>
      </span>
    );
  }
  if (type === "no_link") {
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] text-faint w-36">
        <CircleOff className="size-4 shrink-0" />
        <span className="truncate">{text}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-faint w-36">
      <CalendarDays className="size-4 shrink-0" />
      <span className="truncate">{text}</span>
    </span>
  );
}

// Record mode dropdown pill
function RecordModeDropdown({
  mode,
  disabled,
  onChange,
}: {
  mode: UpcomingMeeting["recordMode"];
  disabled?: boolean;
  onChange: (m: UpcomingMeeting["recordMode"]) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    if (open) document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const items: Array<{ key: UpcomingMeeting["recordMode"]; label: string; icon: any }> = [
    { key: "bot", label: "Auto-join bot", icon: Bot },
    { key: "ask", label: "Ask me", icon: Hand },
    { key: "desktop", label: "Desktop", icon: Laptop },
    { key: "off", label: "Off", icon: CircleOff },
  ];

  const current = items.find(i => i.key === mode) || items[0];
  const Icon = current.icon;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={e => {
          e.stopPropagation();
          setOpen(o => !o);
        }}
        className={cx(
          "h-8 px-3 rounded-lg border border-line-subtle bg-panel-2 text-[13px] font-medium text-ink flex items-center gap-2 cursor-pointer hover:border-line transition-colors",
          disabled && "opacity-50 cursor-not-allowed pointer-events-none"
        )}
      >
        <Icon className="size-3.5 text-mute" />
        <span>{current.label}</span>
        <ChevronDown className="size-3.5 text-faint ml-0.5" />
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1.5 z-30 w-44 rounded-xl border border-line-subtle bg-panel p-1 shadow-lg space-y-0.5">
          {items.map(item => {
            const I = item.icon;
            const isSelected = item.key === mode;
            return (
              <button
                key={item.key}
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  onChange(item.key);
                  setOpen(false);
                }}
                className={cx(
                  "w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12.5px] cursor-pointer transition-colors",
                  isSelected ? "bg-panel-2 text-ink font-semibold" : "text-mute hover:text-ink hover:bg-panel-2/60"
                )}
              >
                <I className={cx("size-3.5", isSelected ? "text-brand-2" : "text-faint")} />
                <span className="flex-1">{item.label}</span>
                {isSelected && <Check className="size-3.5 text-brand-2" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Week View Grid
function WeekView({
  meetings,
  winStart,
  onSelect,
}: {
  meetings: UpcomingMeeting[];
  winStart: Date;
  onSelect: (id: string) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(winStart.getTime() + i * DAY);
    return { name: d.toLocaleDateString([], { weekday: "short" }), date: d.toLocaleDateString([], { month: "short", day: "numeric" }), items: meetings.filter(m => m.dayKey === dayKey(d.getTime() + 12 * 3600e3)) };
  });

  return (
    <div className="grid grid-cols-1 md:grid-cols-7 gap-3">
      {days.map(d => (
        <div key={d.name} className="rounded-2xl border border-line-subtle bg-panel p-3.5 min-h-[360px] flex flex-col space-y-3">
          <div className="text-center border-b border-line-subtle pb-2.5">
            <div className="text-[12.5px] font-semibold text-mute uppercase tracking-wider">{d.name}</div>
            <div className="text-[14px] font-bold text-ink mt-0.5">{d.date}</div>
          </div>
          <div className="space-y-2 flex-1">
            {d.items.length === 0 ? (
              <div className="h-full grid place-items-center text-[12px] text-faint">No meetings</div>
            ) : (
              d.items.map(m => (
                <div
                  key={m.id}
                  onClick={() => onSelect(m.id)}
                  className="rounded-xl border border-line-subtle bg-panel-2 p-2.5 space-y-1.5 cursor-pointer hover:border-brand/60 transition-colors"
                >
                  <div className="flex items-center justify-between text-[11.5px] text-faint font-mono">
                    <span>{m.time}</span>
                    <span>{m.duration}</span>
                  </div>
                  <div className="text-[13px] font-semibold text-ink line-clamp-2">{m.title}</div>
                  <div className="text-[11px] text-brand-2 truncate">{m.statusText}</div>
                </div>
              ))
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
