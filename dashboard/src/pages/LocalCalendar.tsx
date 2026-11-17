import { useMemo, useState } from "react";
import { RefreshCw, CalendarDays, Bot, Video, Users, ExternalLink } from "lucide-react";
import { api, useData, until } from "../api.ts";
import { Button, Card, Empty, Toggle, Pill, cx } from "../ui.tsx";

export default function LocalCalendar({ toast }: { toast: (t: any) => void }) {
  const { data: events, reload } = useData<any[]>("/api/calendar/local-events", ["calendar", "meeting"]);
  const { data: state } = useData<any>("/api/state", []);
  const [syncing, setSyncing] = useState(false);

  const days = useMemo(() => {
    const g = new Map<string, any[]>();
    for (const e of events || []) {
      const k = new Date(e.start).toDateString();
      g.set(k, [...(g.get(k) || []), e]);
    }
    return [...g];
  }, [events]);

  return (
    <div className="fade-in space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Calendar</h1>
          <p className="text-mute text-sm mt-1">{state?.google?.connected ? <>Synced from <b className="text-ink/80">{state.google.email}</b> every 2 minutes. Toggle which meetings the bot joins.</> : "Connect Google Calendar in Settings to enable auto-join and reminders."}</p>
        </div>
        <div className="flex gap-2">
          <Pill>Outlook — coming in phase 2</Pill>
          <Button variant="outline" loading={syncing} onClick={async () => { setSyncing(true); try { await api("/api/calendar/sync", { body: {} }); reload(); } catch (e: any) { toast({ kind: "error", text: e.message }); } setSyncing(false); }}><RefreshCw className="size-4" />Sync now</Button>
        </div>
      </div>

      {!state?.google?.connected ? <Card><Empty icon={<CalendarDays className="size-5" />} title="No calendar connected" text="WMT Notetaker reads your Google Calendar to remind you before meetings and send the bot automatically." action={<a href="#/settings"><Button variant="primary">Connect Google</Button></a>} /></Card>
        : days.length === 0 ? <Card><Empty icon={<CalendarDays className="size-5" />} title="No upcoming meetings" text="Nothing in the next two weeks." /></Card>
          : days.map(([day, evs]) => {
            const d = new Date(day);
            const isToday = d.toDateString() === new Date().toDateString();
            return (
              <section key={day} className="grid md:grid-cols-[120px_1fr] gap-3">
                <div className="md:pt-3">
                  <div className={cx("text-[13px] font-semibold", isToday ? "text-brand-2" : "text-mute")}>{isToday ? "Today" : d.toLocaleDateString([], { weekday: "long" })}</div>
                  <div className="text-2xl font-extrabold">{d.getDate()} <span className="text-base font-semibold text-mute">{d.toLocaleDateString([], { month: "short" })}</span></div>
                </div>
                <Card className="divide-y divide-line">
                  {evs.map(e => {
                    const past = e.end < Date.now();
                    const now = e.start <= Date.now() && e.end > Date.now();
                    return (
                      <div key={e.id} className={cx("flex flex-wrap items-center gap-4 px-5 py-4", past && "opacity-50")}>
                        <div className="w-24 shrink-0 font-mono text-[13px]">
                          {new Date(e.start).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}<span className="text-faint"> – {new Date(e.end).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold truncate flex items-center gap-2">{e.title}{now && <span className="text-[11px] text-red-300 font-semibold">● NOW</span>}</div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            <Pill><Video className="size-3" />{e.platform === "google_meet" ? "Google Meet" : e.platform === "zoom" ? "Zoom (bot soon)" : e.platform === "teams" ? "Teams (bot soon)" : "No link"}</Pill>
                            <Pill><Users className="size-3" />{e.attendees.length}</Pill>
                            {e.is_organizer ? <Pill>You host</Pill> : null}
                            {!past && <span className="text-[12px] text-faint">{until(e.start)}</span>}
                          </div>
                        </div>
                        {e.meeting_id ? <a href={`#/meetings/${e.meeting_id}`}><Button size="sm" variant="outline">Open notes</Button></a> : (
                          <div className="flex items-center gap-3">
                            {e.meeting_url && <a href={e.meeting_url} target="_blank" rel="noreferrer" className="text-mute hover:text-ink" title="Open meeting"><ExternalLink className="size-4" /></a>}
                            {e.platform === "google_meet" && !past && now && <Button size="sm" variant="primary" onClick={async () => { try { await api(`/api/calendar/events/${encodeURIComponent(e.id)}/join-now`, { body: {} }); toast({ kind: "success", text: "Bot sent" }); } catch (er: any) { toast({ kind: "error", text: er.message }); } }}><Bot className="size-4" />Send now</Button>}
                            {e.platform === "google_meet" && !past && (
                              <div className="flex items-center gap-2 text-[12.5px] text-mute">Bot<Toggle label="Auto-join" checked={!!e.willJoin} onChange={async v => { await api(`/api/calendar/events/${encodeURIComponent(e.id)}/auto-join`, { body: { value: v } }); reload(); }} /></div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </Card>
              </section>
            );
          })}
    </div>
  );
}
