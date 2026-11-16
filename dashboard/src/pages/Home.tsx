import { useState } from "react";
import { Bot, Link2, Clock, Square, Video, ArrowRight, CalendarDays, ListChecks, Sparkles, Radio, Eye } from "lucide-react";
import { api, useData, fmtWhen, fmtDur, until } from "../api.ts";
import { Button, Card, SectionTitle, StatusChip, isLive, Empty, Toggle, Progress, Pill, cx } from "../ui.tsx";

export default function Home({ state, toast }: { state: any; toast: (t: any) => void }) {
  const { data: meetings } = useData<any[]>("/api/meetings", ["meeting", "progress"]);
  const { data: events, reload: reloadEvents } = useData<any[]>("/api/calendar/events", ["calendar", "meeting"]);
  const { data: actions } = useData<any[]>("/api/action-items", ["meeting"]);
  const [url, setUrl] = useState("");
  const [sending, setSending] = useState(false);

  const live = (meetings || []).filter(m => isLive(m.status));
  const recent = (meetings || []).filter(m => !isLive(m.status)).slice(0, 6);
  const today = (events || []).filter(e => e.end > Date.now() && e.start < Date.now() + 36 * 3600e3).slice(0, 6);
  const open = (actions || []).filter(a => !a.done).slice(0, 6);
  const hour = new Date().getHours();

  async function send() {
    setSending(true);
    try { await api("/api/meetings", { body: { url, title: "Google Meet" } }); setUrl(""); toast({ kind: "success", text: `${state?.settings?.botName || "WMT Notetaker"} is on its way` }); }
    catch (e: any) { toast({ kind: "error", text: e.message }); }
    setSending(false);
  }

  return (
    <div className="space-y-8 fade-in">
      <div className="relative overflow-hidden rounded-3xl border border-line bg-panel p-6 md:p-8">
        <div className="pointer-events-none absolute -right-24 -top-24 size-80 rounded-full bg-brand/25 blur-3xl" />
        <div className="pointer-events-none absolute right-40 -bottom-32 size-72 rounded-full bg-violet-500/10 blur-3xl" />
        <div className="relative">
          <div className="text-sm text-mute">{hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}{state?.google?.name ? `, ${state.google.name.split(" ")[0]}` : ""}</div>
          <h1 className="mt-1 text-2xl md:text-3xl font-extrabold tracking-tight">Send <span className="text-brand-2">WMT Notetaker</span> to a meeting</h1>
          <p className="mt-1.5 text-mute max-w-xl text-[15px]">It joins, records HD video and audio to this machine, then writes the transcript, summary, MOM and action items.</p>
          <form onSubmit={e => { e.preventDefault(); send(); }} className="mt-5 flex flex-col sm:flex-row gap-2 max-w-2xl">
            <div className="relative flex-1">
              <Link2 className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-faint" />
              <input value={url} onChange={e => setUrl(e.target.value)} placeholder="Paste a Google Meet link — meet.google.com/abc-defg-hij"
                className="w-full h-12 rounded-xl border border-line bg-bg/60 pl-10 pr-3 text-[15px] outline-none focus:border-brand/60 focus:ring-4 focus:ring-brand/15 placeholder:text-faint" />
            </div>
            <Button variant="primary" className="h-12 px-6 text-[15px]" loading={sending} disabled={!url.trim()}><Bot className="size-5" />Send bot now</Button>
          </form>
          <div className="mt-4 flex flex-wrap gap-2 text-xs text-mute">
            <Pill><Radio className="size-3" />Auto-join {state?.settings?.autoJoin === "off" ? "off" : `on (${state?.settings?.autoJoin || "all"})`}</Pill>
            <Pill><Video className="size-3" />{state?.settings?.quality || "1080p"} recording</Pill>
            <Pill><Sparkles className="size-3" />Summaries by local Claude Code</Pill>
          </div>
        </div>
      </div>

      {live.length > 0 && (
        <section>
          <SectionTitle>Live now</SectionTitle>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{live.map(m => <LiveCard key={m.id} m={m} toast={toast} />)}</div>
        </section>
      )}

      <div className="grid gap-8 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <section className="min-w-0">
          <SectionTitle action={<a href="#/meetings" className="text-[13px] text-mute hover:text-ink inline-flex items-center gap-1">All meetings <ArrowRight className="size-3.5" /></a>}>Recent meetings</SectionTitle>
          <Card className="divide-y divide-line">
            {meetings === null ? <div className="p-6 space-y-3">{[0, 1, 2].map(i => <div key={i} className="h-12 rounded-lg shimmer" />)}</div>
              : recent.length === 0 ? <Empty icon={<Video className="size-5" />} title="No meetings yet" text="Send the bot to a Google Meet, connect your calendar for auto-join, or record an in-person meeting." />
                : recent.map(m => (
                  <a key={m.id} href={`#/meetings/${m.id}`} className="flex items-center gap-4 px-5 py-4 hover:bg-panel-2/60 transition-colors">
                    <div className={cx("size-10 shrink-0 rounded-xl grid place-items-center", m.source === "bot" ? "bg-brand/12 text-brand-2" : "bg-emerald-500/10 text-emerald-300")}>
                      {m.source === "bot" ? <Bot className="size-5" /> : <Radio className="size-5" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold truncate">{m.title}</div>
                      <div className="text-[13px] text-mute truncate">{m.overview || `${fmtWhen(m.started_at || m.created_at)} · ${fmtDur(m.duration_sec)}`}</div>
                    </div>
                    <div className="hidden sm:flex flex-col items-end gap-1">
                      <StatusChip status={m.status} />
                      <span className="text-[12px] text-faint">{fmtWhen(m.started_at || m.created_at)}</span>
                    </div>
                  </a>
                ))}
          </Card>
        </section>

        <div className="space-y-8 min-w-0">
          <section>
            <SectionTitle action={<a href="#/calendar" className="text-[13px] text-mute hover:text-ink inline-flex items-center gap-1">Calendar <ArrowRight className="size-3.5" /></a>}>Coming up</SectionTitle>
            <Card className="divide-y divide-line">
              {!state?.google?.connected ? <Empty icon={<CalendarDays className="size-5" />} title="Connect Google Calendar" text="The bot joins your Meet calls on its own and reminds you before each one." action={<a href="#/settings"><Button variant="outline" size="sm">Open settings</Button></a>} />
                : today.length === 0 ? <Empty icon={<CalendarDays className="size-5" />} title="Nothing scheduled" text="No meetings in the next 36 hours." />
                  : today.map(e => (
                    <div key={e.id} className="flex items-center gap-3 px-5 py-3.5">
                      <div className="w-14 shrink-0 text-center">
                        <div className="text-[15px] font-bold">{new Date(e.start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M/i, "")}</div>
                        <div className="text-[11px] text-faint uppercase">{new Date(e.start).toLocaleTimeString([], { hour: "numeric" }).replace(/[\d\s]/g, "")} · {until(e.start)}</div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium truncate">{e.title}</div>
                        <div className="text-[12px] text-mute">{e.platform === "google_meet" ? "Google Meet" : e.platform ? `${e.platform} · bot coming soon` : "No video link"} · {e.attendees.length} people</div>
                      </div>
                      {e.platform === "google_meet" && <Toggle label="Auto-join" checked={!!e.willJoin} onChange={async v => { await api(`/api/calendar/events/${encodeURIComponent(e.id)}/auto-join`, { body: { value: v } }); reloadEvents(); }} />}
                    </div>
                  ))}
            </Card>
          </section>
          <section>
            <SectionTitle action={<a href="#/actions" className="text-[13px] text-mute hover:text-ink inline-flex items-center gap-1">All <ArrowRight className="size-3.5" /></a>}>Open action items</SectionTitle>
            <Card className="divide-y divide-line">
              {open.length === 0 ? <Empty icon={<ListChecks className="size-5" />} title="All clear" text="Action items from your meetings show up here." />
                : open.map(a => (
                  <a key={a.id} href={`#/meetings/${a.meeting_id}`} className="block px-5 py-3 hover:bg-panel-2/60">
                    <div className="text-[14px] font-medium">{a.task}</div>
                    <div className="text-[12px] text-mute mt-0.5">{a.owner || "Unassigned"}{a.due ? ` · due ${a.due}` : ""} · {a.meeting_title}</div>
                  </a>
                ))}
            </Card>
          </section>
        </div>
      </div>
    </div>
  );
}

function LiveCard({ m, toast }: { m: any; toast: (t: any) => void }) {
  const [stopping, setStopping] = useState(false);
  const elapsed = m.started_at ? Math.round((Date.now() - m.started_at) / 60000) : 0;
  const showVnc = m.vnc_port && ["joining", "waiting_room", "recording"].includes(m.status);
  return (
    <Card className={cx("overflow-hidden", m.status === "recording" && "glow-brand")}>
      <a href={`#/meetings/${m.id}`} className="block aspect-video bg-black/60 relative">
        {showVnc ? <iframe title="live view" className="absolute inset-0 w-full h-full pointer-events-none" src={`http://127.0.0.1:${m.vnc_port}/vnc_lite.html?autoconnect=true&view_only=true&resize=scale&scale=true`} />
          : <div className="absolute inset-0 grid place-items-center text-mute"><div className="text-center px-6"><div className="text-sm font-medium">{m.status_detail || "Processing…"}</div>{m.stt_progress > 0 && m.status === "transcribing" && <div className="mt-3 w-56"><Progress value={m.stt_progress} /></div>}</div></div>}
        <div className="absolute top-3 left-3"><StatusChip status={m.status} /></div>
        {showVnc && <div className="absolute top-3 right-3"><span className="inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-1 text-[11px] text-white/80"><Eye className="size-3" />Bot's view</span></div>}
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
