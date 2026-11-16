import { useState } from "react";
import { Search, Bot, Radio, Mic, Upload, Video } from "lucide-react";
import { useData, fmtWhen, fmtDur, LANG } from "../api.ts";
import { Card, StatusChip, Empty, Pill, cx, inputCls } from "../ui.tsx";

const SRC: Record<string, { icon: any; label: string; tone: string }> = {
  bot: { icon: Bot, label: "Bot", tone: "bg-brand/12 text-brand-2" },
  local: { icon: Radio, label: "This computer", tone: "bg-emerald-500/10 text-emerald-300" },
  inperson: { icon: Mic, label: "In person", tone: "bg-amber-500/10 text-amber-300" },
  upload: { icon: Upload, label: "Upload", tone: "bg-violet-500/10 text-violet-300" },
};

export default function Meetings() {
  const [q, setQ] = useState("");
  const [src, setSrc] = useState("all");
  const { data } = useData<any[]>(`/api/meetings${q.trim().length > 1 ? `?q=${encodeURIComponent(q.trim())}` : ""}`, ["meeting", "progress"]);
  const rows = (data || []).filter(m => src === "all" || m.source === src);

  const groups = new Map<string, any[]>();
  for (const m of rows) {
    const d = new Date(m.started_at || m.created_at);
    const key = d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
    groups.set(key, [...(groups.get(key) || []), m]);
  }

  return (
    <div className="fade-in space-y-6">
      <div className="flex flex-wrap items-end gap-4 justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Meetings</h1>
          <p className="text-mute text-sm mt-1">Recordings, transcripts and notes stored on this machine.</p>
        </div>
        <div className="flex gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-80">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-faint" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search every transcript…" className={cx(inputCls, "pl-9")} />
          </div>
        </div>
      </div>
      <div className="flex gap-1.5 flex-wrap">
        {[["all", "All"], ["bot", "Bot"], ["local", "This computer"], ["inperson", "In person"], ["upload", "Uploads"]].map(([k, l]) => (
          <button key={k} onClick={() => setSrc(k)} className={cx("h-8 rounded-full px-3.5 text-[13px] font-medium border cursor-pointer transition-colors",
            src === k ? "bg-ink text-bg border-ink" : "border-line text-mute hover:text-ink")}>{l}</button>
        ))}
      </div>

      {data === null ? <div className="space-y-3">{[0, 1, 2, 3].map(i => <div key={i} className="h-20 rounded-2xl shimmer" />)}</div>
        : rows.length === 0 ? <Card><Empty icon={<Video className="size-5" />} title={q ? "No matches" : "No meetings yet"} text={q ? "Try other words — search covers every transcript." : "Your recorded meetings will appear here."} /></Card>
          : [...groups].map(([day, ms]) => (
            <section key={day}>
              <div className="text-[12px] font-semibold uppercase tracking-[.08em] text-faint mb-2">{day}</div>
              <Card className="divide-y divide-line">
                {ms.map(m => {
                  const S = SRC[m.source] || SRC.upload;
                  return (
                    <a key={m.id} href={`#/meetings/${m.id}`} className="flex items-start gap-4 px-5 py-4 hover:bg-panel-2/60 transition-colors">
                      <div className={cx("size-10 shrink-0 rounded-xl grid place-items-center", S.tone)}><S.icon className="size-5" /></div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2"><span className="font-semibold truncate">{m.title}</span></div>
                        {m.snippet ? <div className="text-[13px] text-mute mt-0.5 line-clamp-2" dangerouslySetInnerHTML={{ __html: m.snippet }} />
                          : m.overview ? <div className="text-[13px] text-mute mt-0.5 line-clamp-2">{m.overview}</div>
                            : m.error ? <div className="text-[13px] text-red-300/80 mt-0.5 line-clamp-1">{m.error}</div> : null}
                        <div className="flex flex-wrap items-center gap-1.5 mt-2">
                          <Pill>{fmtWhen(m.started_at || m.created_at)}</Pill>
                          {m.duration_sec ? <Pill>{fmtDur(m.duration_sec)}</Pill> : null}
                          {m.language && <Pill>{LANG[m.language] || m.language}</Pill>}
                          {m.video_file && <Pill><Video className="size-3" />Video</Pill>}
                          {m.actions?.n ? <Pill>{m.actions.n - (m.actions.d || 0)} open actions</Pill> : null}
                        </div>
                      </div>
                      <StatusChip status={m.status} />
                    </a>
                  );
                })}
              </Card>
            </section>
          ))}
    </div>
  );
}
