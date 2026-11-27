import { useState } from "react";
import { Bot, Link2, Plus, Sparkles as Spark, Clock, Square, Video, ArrowRight, CalendarDays, ListChecks, Mic, Radio, Cpu, Sparkles, ChevronRight, Plug } from "lucide-react";
import { api, useData, fmtWhen, fmtDur, until } from "../api.ts";
import { Button, Card, StatusChip, isLive, Empty, Progress, Pill, Kbd, Avatars, cx } from "../ui.tsx";

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
const mins = (a: number, b: number) => Math.max(1, Math.round((b - a) / 60000));
function stages(status: string): { s: [string, string]; t: [string, string] } {
  if (status === "ready") return { s: ["bg-ok", "Ready"], t: ["bg-ok", "Ready"] };
  if (status === "failed") return { s: ["bg-bad", "Failed"], t: ["bg-bad", "Failed"] };
  if (status === "summarizing") return { s: ["bg-brand-2", "Processing"], t: ["bg-ok", "Ready"] };
  if (status === "transcribing") return { s: ["bg-faint", "Waiting"], t: ["bg-brand-2", "Processing"] };
  return { s: ["bg-faint", "—"], t: ["bg-faint", status === "recording" ? "Recording" : "—"] };
}
const dot = (ok?: boolean | null, warn?: boolean) => (ok ? "bg-ok" : warn ? "bg-warn" : "bg-bad");

function Head({ title, meta, to, link }: { title: string; meta?: string; to?: string; link?: string }) {
  return (
    <div className="flex items-center gap-2">
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {meta && <span className="text-[13px] text-faint">{meta}</span>}
      <span className="flex-1" />
      {to && <a href={to} className="inline-flex items-center gap-1 text-[12px] font-medium text-mute hover:text-ink">{link}<ArrowRight className="size-3" /></a>}
    </div>
  );
}
function KV({ icon: I, k, v, ok, warn }: { icon: any; k: string; v: string; ok?: boolean | null; warn?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 text-[12px]">
      <I className="size-3.5 text-faint shrink-0" /><span className="flex-1 text-mute">{k}</span>
      <span className={cx("size-1.5 rounded-full", dot(ok, warn))} /><span className="font-medium truncate max-w-[170px]" title={v}>{v}</span>
    </div>
  );
}
function Panel({ icon: I, title, children, pill, ok }: { icon: any; title: string; children: any; pill?: string; ok?: boolean }) {
  return (
    <div className="rounded-[10px] border border-line-subtle bg-panel p-4 space-y-3.5">
      <div className="flex items-center gap-2"><I className="size-3.5 text-mute" /><h3 className="flex-1 text-[13px] font-semibold">{title}</h3>{pill && <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2 h-[22px] text-[11.5px] font-medium", ok ? "bg-ok/12 text-ok" : "bg-warn/12 text-warn")}><span className="size-1.5 rounded-full bg-current" />{pill}</span>}</div>
      {children}
    </div>
  );
}

export default function Home({ state, toast }: { state: any; toast: (t: any) => void }) {
  const { data: meetings } = useData<any[]>("/api/meetings", ["meeting", "progress"]);
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const { data: events } = useData<any[]>(`/api/calendar/events?meetings=1&from=${d0.getTime()}&to=${d0.getTime() + 86400e3}`, ["calendar", "meeting"]);
  const { data: actions } = useData<any[]>("/api/action-items", ["meeting"]);
  const [url, setUrl] = useState("");
  const [sending, setSending] = useState(false);

  const live = (meetings || []).filter(m => isLive(m.status));
  const recent = (meetings || []).filter(m => !isLive(m.status)).slice(0, 6);
  const dayEnd = new Date(); dayEnd.setHours(23, 59, 59, 999);
  const today = (events || []).filter(e => e.end > Date.now() && e.start < dayEnd.getTime()).slice(0, 8);
  const open = (actions || []).filter(a => !a.done);
  const hour = new Date().getHours();
  const eng = state?.engines || {};
  const sttName = eng.groq_turbo?.available ? "Groq turbo" : eng.sarvam?.available ? "Sarvam" : state?.models?.["parakeet-v2"] ? "Parakeet (offline)" : state?.models?.whisper ? "Whisper (offline)" : "No engine";
  const sttOk = !!(eng.groq_turbo?.available || eng.sarvam?.available || state?.models?.["parakeet-v2"] || state?.models?.whisper);

  async function send() {
    setSending(true);
    try { await api("/api/meetings", { body: { url, title: "Google Meet" } }); setUrl(""); toast({ kind: "success", text: `${state?.settings?.botName || "Cadence Notetaker"} is on its way` }); }
    catch (e: any) { toast({ kind: "error", text: e.message }); }
    setSending(false);
  }

  const tiles = [
    { to: "#/record", icon: Mic, t: "Start recording", d: "Capture mic + system audio", k: "Ctrl+R", primary: true },
    { to: "#send", icon: Link2, t: "Join meeting", d: "Send the bot to a link", k: "Ctrl+J" },
    { to: "#/calendar", icon: CalendarDays, t: "Schedule meeting", d: "Bot joins from calendar", k: "Ctrl+S" },
    { to: "#/actions", icon: ListChecks, t: "Action items", d: `${open.length} open across meetings`, k: "G A" },
  ];

  return (
    <div className="space-y-7 fade-in">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight">{hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}{state?.google?.name ? `, ${state.google.name.split(" ")[0]}` : ""}</h1>
        <p className="mt-1.5 text-sm text-mute">{new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}  ·  {today.length} meeting{today.length === 1 ? "" : "s"} left today{live.length ? `  ·  ${live.length} processing` : ""}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map(t => (
          <a key={t.t} href={t.to} onClick={t.to === "#send" ? ev => { ev.preventDefault(); const i = document.getElementById("bot-link"); i?.scrollIntoView({ block: "center" }); i?.focus(); } : undefined} className={cx("flex items-center gap-3 rounded-[10px] border p-4 transition-colors", t.primary ? "border-brand/35 bg-brand/12 hover:bg-brand/18" : "border-line-subtle bg-panel hover:border-line")}>
            <span className={cx("size-9 rounded-lg grid place-items-center", t.primary ? "bg-brand text-white" : "bg-panel-2 text-mute")}><t.icon className="size-[18px]" /></span>
            <span className="min-w-0 flex-1"><span className="block text-[13px] font-semibold">{t.t}</span><span className="block text-[12px] text-mute">{t.d}</span></span><Kbd>{t.k}</Kbd>
          </a>
        ))}
      </div>

      <form onSubmit={e => { e.preventDefault(); send(); }} className="flex flex-col sm:flex-row gap-2 rounded-[10px] border border-line-subtle bg-panel p-3">
        <div className="relative flex-1">
          <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-faint" />
          <input id="bot-link" value={url} onChange={e => setUrl(e.target.value)} placeholder="Send the bot now — paste a Google Meet link (meet.google.com/abc-defg-hij)"
            className="w-full h-9 rounded-lg border border-line bg-panel-2 pl-9 pr-3 text-sm outline-none focus:border-brand/60 focus:ring-2 focus:ring-brand/20 placeholder:text-faint" />
        </div>
        <Button variant="primary" size="sm" className="h-9" loading={sending} disabled={!url.trim()}><Bot className="size-4" />Send bot now</Button>
      </form>

      {live.length > 0 && (
        <section className="space-y-3">
          <Head title="Live now" meta={`${live.length}`} />
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{live.map(m => <LiveCard key={m.id} m={m} toast={toast} />)}</div>
        </section>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-7">
          <section className="space-y-3">
            <Head title="Today" meta={`${today.length} meeting${today.length === 1 ? "" : "s"}`} to="#/calendar" link="Open calendar" />
            <Card className="overflow-hidden">
              {!state?.google?.connected ? <Empty icon={<CalendarDays className="size-5" />} title="Connect Google Calendar" text="The bot joins your Meet calls on its own, 4 minutes before they start." action={<a href="#/calendar"><Button variant="outline" size="sm">{state?.google?.needsReconnect ? "Reconnect calendar" : "Connect calendar"}</Button></a>} />
                : today.length === 0 ? <Empty icon={<CalendarDays className="size-5" />} title="Nothing left today" text="No more meetings today. Open the calendar for upcoming days." />
                  : today.map((e, i) => {
                    const soon = e.start - Date.now() < 3600e3 && e.start > Date.now();
                    const meet = e.platform === "google_meet";
                    return (
                      <div key={e.id} className={cx("flex items-center gap-4 px-4 py-3.5", i > 0 && "border-t border-line-subtle", soon && "bg-brand/12")}>
                        <div className="w-14 shrink-0 font-mono"><div className="text-[13px] font-medium">{hhmm(e.start)}</div><div className="text-[11px] text-faint">{mins(e.start, e.end)} min</div></div>
                        <span className={cx("w-[3px] h-[34px] rounded-sm", soon ? "bg-brand" : meet ? "bg-ok" : "bg-faint")} />
                        <div className="min-w-0 flex-1">
                          <div className="text-[13px] font-semibold truncate">{e.title}</div>
                          <div className="mt-1 text-[12px] text-mute flex items-center gap-2"><Video className="size-3 text-info" />{meet ? "Google Meet" : e.platform || "No video link"}<span className="size-[3px] rounded-full bg-faint" /><Avatars people={e.attendees} /></div>
                        </div>
                        <div className="hidden lg:flex items-center gap-1.5 w-[110px] text-[12px] text-mute"><Bot className="size-3.5 text-faint" />{e.bot_enabled ? "Cloud bot" : "Off"}</div>
                        <div className="hidden md:flex items-center gap-1.5 w-[170px] text-[12px] font-medium">
                          <span className={cx("size-1.5 rounded-full", e.bot_enabled ? (soon ? "bg-brand" : "bg-ok") : "bg-faint")} />
                          <span className={cx(e.bot_enabled ? (soon ? "text-brand-2" : "text-mute") : "text-mute")}>{e.bot_enabled ? `Bot joins ${until(e.start - 240000)}` : meet ? "Bot off" : "Not recording"}</span>
                        </div>
                        {e.meeting_url && <a href={e.meeting_url} target="_blank" rel="noreferrer"><Button size="sm" variant="outline">Join</Button></a>}
                      </div>
                    );
                  })}
            </Card>
          </section>

          <section className="space-y-3">
            <Head title="Recent meetings" to="#/meetings" link="View all" />
            <div>
              <div className="hidden md:flex gap-3 px-1 pb-2 border-b border-line-subtle text-[11px] font-medium text-faint">
                <span className="flex-1">Meeting</span><span className="w-24">Date</span><span className="w-[72px]">Duration</span><span className="w-[100px]">Summary</span><span className="w-[100px]">Transcript</span>
              </div>
              {meetings === null ? <div className="pt-3 space-y-3">{[0, 1, 2].map(i => <div key={i} className="h-10 rounded-lg shimmer" />)}</div>
                : recent.length === 0 ? <Empty icon={<Video className="size-5" />} title="No meetings yet" text="Send the bot to a Google Meet, connect your calendar for auto-join, or record an in-person meeting." />
                  : recent.map(m => (
                    <a key={m.id} href={`#/meetings/${m.id}`} className="flex items-center gap-3 px-1 py-3 border-b border-line-subtle hover:bg-panel-2/60 transition-colors">
                      <span className="flex-1 min-w-0 flex items-center gap-2.5">
                        {m.source === "bot" ? <Bot className="size-3.5 text-faint shrink-0" /> : <Radio className="size-3.5 text-faint shrink-0" />}
                        <span className="text-[13px] font-medium truncate">{m.title}</span>
                      </span>
                      <span className="hidden md:block w-24 text-[12px] text-mute">{fmtWhen(m.started_at || m.created_at)}</span>
                      <span className="hidden md:block w-[72px] font-mono text-[12px] text-mute">{fmtDur(m.duration_sec)}</span>
                      {(() => { const st = stages(m.status); return (<>
                        <span className="hidden md:flex w-[100px] items-center gap-1.5 text-[12px] text-mute"><span className={cx("size-1.5 rounded-full", st.s[0])} />{st.s[1]}</span>
                        <span className="hidden md:flex w-[100px] items-center gap-1.5 text-[12px] text-mute"><span className={cx("size-1.5 rounded-full", st.t[0])} />{st.t[1]}</span>
                        <span className="md:hidden"><StatusChip status={m.status} /></span></>); })()}
                    </a>
                  ))}
            </div>
          </section>
        </div>

        <div className="space-y-4 min-w-0">
          <Panel icon={Radio} title="Recorder status" pill={state?.attendee?.ok && sttOk ? "Ready" : "Check setup"} ok={!!(state?.attendee?.ok && sttOk)}>
            <KV icon={Plug} k="Bot engine" v={state?.attendee?.ok ? "Attendee ready" : state?.attendee?.reason || "Not running"} ok={state?.attendee?.ok} />
            <KV icon={CalendarDays} k="Google Calendar" v={state?.google?.connected ? state.google.email || "Connected" : "Not connected"} ok={state?.google?.connected} warn={!state?.google?.connected} />
            <KV icon={Mic} k="Transcription" v={sttName} ok={sttOk} />
            <KV icon={Cpu} k="Local AI" v={state?.claude ? "Claude Code ready" : "claude CLI not found"} ok={!!state?.claude} />
          </Panel>
          <Panel icon={Sparkles} title="AI insights">
            <a href="#/actions" className="flex items-center gap-3 group">
              <span className="w-7 text-[18px] font-medium">{open.length}</span>
              <span className="flex-1"><span className="block text-[12px] font-medium">Open action items</span><span className="block text-[11px] text-faint">{open.filter(a => a.due).length} with a due date</span></span>
              <ChevronRight className="size-3.5 text-faint" />
            </a>
            {open.slice(0, 4).map(a => (
              <a key={a.id} href={`#/meetings/${a.meeting_id}`} className="block border-t border-line-subtle pt-3 hover:text-ink">
                <div className="text-[12.5px] font-medium">{a.task}</div>
                <div className="text-[11px] text-faint mt-0.5">{a.owner || "Unassigned"}{a.due ? ` · due ${a.due}` : ""} · {a.meeting_title}</div>
              </a>
            ))}
            {open.length === 0 && <div className="border-t border-line-subtle pt-3 text-[12px] text-faint">All clear — action items from your meetings show up here.</div>}
          </Panel>
          <Panel icon={Clock} title="Auto-join">
            <div className="flex flex-wrap gap-2"><Pill><Radio className="size-3" />Bot joins 4 min before</Pill><Pill>On by default</Pill></div>
            <p className="text-[12px] text-mute">Switch a meeting off from the Calendar page if you don't want the bot there.</p>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function LiveCard({ m, toast }: { m: any; toast: (t: any) => void }) {
  const [stopping, setStopping] = useState(false);
  const elapsed = m.started_at ? Math.round((Date.now() - m.started_at) / 60000) : 0;
  return (
    <Card className={cx("overflow-hidden", m.status === "recording" && "glow-brand")}>
      <a href={`#/meetings/${m.id}`} className="block aspect-video bg-black/60 relative">
        <div className="absolute inset-0 grid place-items-center text-mute"><div className="text-center px-6"><div className="text-sm font-medium">{m.status_detail || "Processing…"}</div>{m.stt_progress > 0 && m.status === "transcribing" && <div className="mt-3 w-56"><Progress value={m.stt_progress} /></div>}</div></div>
        <div className="absolute top-3 left-3"><StatusChip status={m.status} /></div>
      </a>
      <div className="p-4 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-semibold truncate">{m.title}</div>
          <div className="text-[12px] text-mute flex items-center gap-1"><Clock className="size-3" />{m.source === "bot" ? "Bot" : m.source === "local" ? "This computer" : "In person"} · {elapsed} min</div>
        </div>
        {["joining", "waiting_room", "recording"].includes(m.status) && (
          <Button size="sm" variant="danger" loading={stopping} onClick={async () => { setStopping(true); await api(`/api/meetings/${m.id}/stop`, { body: {} }).catch(e => toast({ kind: "error", text: e.message })); }}>
            <Square className="size-3.5 fill-current" />Stop
          </Button>
        )}
      </div>
    </Card>
  );
}
