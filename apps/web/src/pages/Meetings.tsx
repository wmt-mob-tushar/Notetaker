import { useEffect, useRef, useState } from "react";
import { Search, Bot, Laptop, Mic, Upload, Video, Plus, X, Check, Trash2, RefreshCw, Sparkles, AlertTriangle, Circle, Loader2, ChevronDown, MoreHorizontal, ArrowDownUp, ExternalLink } from "lucide-react";
import { api, useData, fmtDur, LANG } from "../api.ts";
import { Button, Avatars, Empty, confirmDialog, cx } from "../ui.tsx";

const SRC: Record<string, { icon: any; label: string; sub: string }> = {
  bot: { icon: Bot, label: "Cloud bot", sub: "Google Meet" },
  local: { icon: Laptop, label: "Desktop", sub: "Call on this computer" },
  inperson: { icon: Mic, label: "Desktop", sub: "In-person" },
  upload: { icon: Upload, label: "Import", sub: "Uploaded audio" },
};

function aiStatus(m: any): { icon: any; text: string; cls: string; spin?: boolean } {
  const pct = m.stt_progress ? ` · ${Math.round(m.stt_progress * 100)}%` : "";
  switch (m.status) {
    case "ready": return { icon: Sparkles, text: m.summary_ready === false ? "Transcript ready" : "Summary ready", cls: "text-ok" };
    case "failed": return { icon: AlertTriangle, text: String(m.error || "").startsWith("Transcription") ? "Transcript failed" : "Failed", cls: "text-bad" };
    case "recording": return { icon: Circle, text: "Recording now", cls: "text-bad" };
    case "joining": return { icon: Loader2, text: "Joining…", cls: "text-info", spin: true };
    case "waiting_room": return { icon: Loader2, text: "In waiting room", cls: "text-warn", spin: true };
    case "finalizing": return { icon: Loader2, text: "Saving recording", cls: "text-brand-2", spin: true };
    case "transcribing": return { icon: Loader2, text: `Transcribing${pct}`, cls: "text-brand-2", spin: true };
    case "summarizing": return { icon: Loader2, text: "Summarizing", cls: "text-brand-2", spin: true };
    default: return { icon: Circle, text: m.status, cls: "text-mute" };
  }
}

const DAY = 86400e3;
const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
function groupLabel(t: number): [string, string] {
  const now = startOfDay(Date.now()), d = startOfDay(t), fmt = (x: number) => new Date(x).toLocaleDateString([], { month: "short", day: "numeric" });
  if (d === now) return ["Today", fmt(d)];
  if (d === now - DAY) return ["Yesterday", fmt(d)];
  if (d > now - 7 * DAY) return ["Earlier this week", ""];
  if (d > now - 30 * DAY) return ["Earlier this month", ""];
  return [new Date(d).toLocaleDateString([], { month: "long", year: "numeric" }), ""];
}

function Select({ value, onChange, label, options }: { value: string; onChange: (v: string) => void; label: string; options: [string, string][] }) {
  const active = value !== options[0][0];
  return (
    <label className={cx("relative h-10 inline-flex items-center gap-2 rounded-lg border px-3.5 text-[14px] cursor-pointer", active ? "border-brand/50 bg-brand/12 text-brand-2" : "border-line text-mute hover:text-ink")}>
      <span>{label}{active ? `: ${options.find(o => o[0] === value)?.[1]}` : ""}</span><ChevronDown className="size-3.5" />
      <select value={value} onChange={e => onChange(e.target.value)} className="absolute inset-0 opacity-0 cursor-pointer" aria-label={label}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </label>
  );
}

export default function Meetings({ toast }: { toast?: (t: any) => void }) {
  const [q, setQ] = useState("");
  const [tab, setTab] = useState("all");
  const [date, setDate] = useState("any");
  const [source, setSource] = useState("any");
  const [status, setStatus] = useState("any");
  const [sort, setSort] = useState<"new" | "old">("new");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { data, reload } = useData<any[]>(`/api/meetings${q.trim().length > 1 ? `?q=${encodeURIComponent(q.trim())}` : ""}`, ["meeting", "progress"]);
  const all = data || [];
  useEffect(() => { const c = () => setMenu(null); addEventListener("click", c); return () => removeEventListener("click", c); }, []);

  const when = (m: any) => m.started_at || m.created_at;
  const processing = (m: any) => ["joining", "waiting_room", "recording", "finalizing", "transcribing", "summarizing"].includes(m.status);
  const counts = {
    all: all.length, bot: all.filter(m => m.source === "bot").length,
    desktop: all.filter(m => m.source === "local" || m.source === "inperson").length,
    upload: all.filter(m => m.source === "upload").length, review: all.filter(m => m.status === "failed").length,
  };
  const TABS: [string, string, number][] = [["all", "All", counts.all], ["bot", "Cloud bot", counts.bot], ["desktop", "Desktop", counts.desktop], ["upload", "Imported", counts.upload], ["review", "Needs review", counts.review]];

  const rows = all.filter(m => {
    if (tab === "bot" && m.source !== "bot") return false;
    if (tab === "desktop" && !(m.source === "local" || m.source === "inperson")) return false;
    if (tab === "upload" && m.source !== "upload") return false;
    if (tab === "review" && m.status !== "failed") return false;
    if (source !== "any" && m.source !== source) return false;
    if (status === "ready" && m.status !== "ready") return false;
    if (status === "processing" && !processing(m)) return false;
    if (status === "failed" && m.status !== "failed") return false;
    const age = Date.now() - when(m);
    if (date === "today" && startOfDay(when(m)) !== startOfDay(Date.now())) return false;
    if (date === "7" && age > 7 * DAY) return false;
    if (date === "30" && age > 30 * DAY) return false;
    return true;
  }).sort((a, b) => (sort === "new" ? when(b) - when(a) : when(a) - when(b)));

  const groups = new Map<string, { sub: string; items: any[] }>();
  for (const m of rows) { const [k, sub] = groupLabel(when(m)); const g = groups.get(k) || { sub, items: [] }; g.items.push(m); groups.set(k, g); }

  const allChecked = rows.length > 0 && rows.every(m => sel.has(m.id));
  const toggle = (id: string) => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const selected = rows.filter(m => sel.has(m.id));
  const say = (kind: string, text: string) => toast?.({ kind, text });

  async function del(ids: string[]) {
    if (!ids.length) return;
    if (!(await confirmDialog({ title: `Delete ${ids.length} meeting${ids.length > 1 ? "s" : ""}?`, text: "Their recordings and notes are deleted from this computer. This can't be undone.", confirmLabel: "Delete", danger: true }))) return;
    setBusy(true);
    try { for (const id of ids) await api(`/api/meetings/${id}?files=1`, { method: "DELETE" }); setSel(new Set()); say("success", `Deleted ${ids.length} meeting${ids.length > 1 ? "s" : ""}`); reload(); }
    catch (e: any) { say("error", e.message); }
    setBusy(false);
  }
  async function retry(ids: string[]) {
    setBusy(true);
    try { for (const id of ids) await api(`/api/meetings/${id}/retry`, { body: {} }); say("info", "Retrying…"); setSel(new Set()); }
    catch (e: any) { say("error", e.message); }
    setBusy(false);
  }
  async function importAudio(f: File) {
    const fd = new FormData(); fd.append("file", f); fd.append("title", f.name.replace(/\.[^.]+$/, "")); fd.append("inperson", "0");
    setBusy(true);
    try { const r = await api("/api/upload", { body: fd }); location.hash = `/meetings/${r.id}`; } catch (e: any) { say("error", e.message); }
    setBusy(false);
  }

  return (
    <div className="fade-in -mx-4 md:-mx-10 -my-6 md:-my-8 px-4 md:px-10 pt-6 md:pt-8 pb-28">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-[28px] font-semibold tracking-tight">All meetings</h1>
        <span className="font-mono text-[14px] text-faint">{all.length}</span>
        <span className="flex-1" />
        <Button variant="outline" loading={busy} onClick={() => fileRef.current?.click()}><Upload className="size-4" />Import audio</Button>
        <input ref={fileRef} type="file" accept="audio/*,video/*" className="hidden" onChange={e => e.target.files?.[0] && importAudio(e.target.files[0])} />
        <a href="#/record"><Button variant="primary"><Plus className="size-4" />New meeting</Button></a>
      </div>

      <div className="mt-6 flex gap-7 border-b border-line-subtle overflow-x-auto overflow-y-hidden">
        {TABS.map(([k, l, n]) => (
          <button key={k} onClick={() => setTab(k)} className={cx("relative pb-3 text-[15px] font-medium whitespace-nowrap cursor-pointer", tab === k ? "text-ink" : "text-mute hover:text-ink")}>
            {l} <span className={cx("font-mono text-[12px] ml-1", k === "review" && n > 0 ? "text-warn" : "text-faint")}>{n}</span>
            {tab === k && <span className="absolute left-0 right-0 -bottom-px h-0.5 rounded-full bg-brand" />}
          </button>
        ))}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[260px] max-w-[520px]">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-faint" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search" className="w-full h-10 rounded-lg border border-line bg-panel pl-10 pr-44 text-[15px] outline-none focus:border-brand/60 placeholder:text-faint" />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12.5px] text-faint">in titles, transcripts, notes</span>
        </div>
        <Select value={date} onChange={setDate} label="Date" options={[["any", "Any time"], ["today", "Today"], ["7", "Last 7 days"], ["30", "Last 30 days"]]} />
        <Select value={source} onChange={setSource} label="Method" options={[["any", "Any"], ["bot", "Cloud bot"], ["local", "Call on this computer"], ["inperson", "In person"], ["upload", "Imported"]]} />
        <Select value={status} onChange={setStatus} label="AI status" options={[["any", "Any"], ["ready", "Summary ready"], ["processing", "Processing"], ["failed", "Failed"]]} />
        <span className="flex-1" />
        <button onClick={() => setSort(s => (s === "new" ? "old" : "new"))} className="h-10 inline-flex items-center gap-2 px-3 text-[14px] text-mute hover:text-ink cursor-pointer"><ArrowDownUp className="size-4" />{sort === "new" ? "Newest" : "Oldest"}</button>
      </div>

      <div className="mt-4">
        <div className="hidden md:grid grid-cols-[28px_minmax(0,1fr)_190px_130px_90px_190px_32px] items-center gap-4 px-3 py-3 border-b border-line-subtle text-[13px] text-faint">
          <button onClick={() => setSel(allChecked ? new Set() : new Set(rows.map(m => m.id)))} aria-label="Select all"
            className={cx("size-[18px] rounded-[5px] border grid place-items-center cursor-pointer", allChecked ? "bg-brand border-brand text-white" : "border-line")}>{allChecked && <Check className="size-3" />}</button>
          <span>Meeting</span><span>Source</span><span>People</span><span>Duration</span><span>AI status</span><span />
        </div>

        {data === null ? <div className="space-y-3 pt-4">{[0, 1, 2, 3].map(i => <div key={i} className="h-16 rounded-lg shimmer" />)}</div>
          : rows.length === 0 ? <Empty icon={<Video className="size-5" />} title={q ? "No matches" : "No meetings here"} text={q ? "Try other words — search covers every transcript." : "Recorded meetings appear here once they're captured."} />
            : [...groups].map(([day, g]) => (
              <section key={day}>
                <div className="px-3 pt-5 pb-2 text-[14px]"><span className="font-semibold">{day}</span> {g.sub && <span className="text-faint ml-1">{g.sub}</span>}</div>
                {g.items.map(m => {
                  const S = SRC[m.source] || SRC.upload, A = aiStatus(m), on = sel.has(m.id);
                  const t = when(m);
                  return (
                    <div key={m.id} className={cx("relative grid md:grid-cols-[28px_minmax(0,1fr)_190px_130px_90px_190px_32px] items-center gap-x-4 gap-y-2 rounded-[10px] px-3 py-3.5 border-b border-line-subtle transition-colors", on ? "bg-brand/12" : "hover:bg-panel/70")}>
                      <button onClick={() => toggle(m.id)} aria-label="Select" className={cx("size-[18px] rounded-[5px] border grid place-items-center cursor-pointer", on ? "bg-brand border-brand text-white" : "border-line")}>{on && <Check className="size-3" />}</button>
                      <a href={`#/meetings/${m.id}`} className="min-w-0">
                        <div className="flex items-center gap-2"><span className="text-[15px] font-semibold truncate">{m.title}</span>{m.video_file && <span className="inline-flex items-center gap-1 rounded-md bg-info/12 px-1.5 py-0.5 text-[11px] text-info"><Video className="size-3" />Video</span>}{m.language && m.language !== "en" && <span className="rounded-md bg-panel-2 px-1.5 py-0.5 text-[11px] text-mute">{LANG[m.language] || m.language}</span>}</div>
                        <div className="text-[13px] text-mute mt-0.5 truncate">
                          {m.snippet ? <span dangerouslySetInnerHTML={{ __html: m.snippet }} /> : m.overview || (m.error ? <span className="text-bad/80">{m.error}</span> : m.status_detail || "")}
                        </div>
                      </a>
                      <div className="hidden md:block min-w-0"><div className="flex items-center gap-2 text-[14px]"><S.icon className="size-4 text-mute" />{S.label}</div><div className="flex items-center gap-1.5 text-[12.5px] text-faint mt-0.5"><span className="size-1.5 rounded-full bg-info" />{S.sub}</div></div>
                      <div className="hidden md:block"><Avatars people={m.attendees || []} /></div>
                      <div className="hidden md:block font-mono"><div className="text-[14px]">{m.duration_sec ? fmtDur(m.duration_sec) : "—"}</div><div className="text-[12.5px] text-faint">{new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })}</div></div>
                      <div className={cx("flex items-center gap-2 text-[14px] font-medium", A.cls)}><A.icon className={cx("size-4", A.spin && "animate-spin", A.icon === Circle && "fill-current size-3")} />{A.text}</div>
                      <div className="relative justify-self-end">
                        <button onClick={e => { e.stopPropagation(); setMenu(menu === m.id ? null : m.id); }} className="size-8 grid place-items-center rounded-lg text-mute hover:text-ink hover:bg-panel-2 cursor-pointer" aria-label="More"><MoreHorizontal className="size-4" /></button>
                        {menu === m.id && (
                          <div className="absolute right-0 top-9 z-20 w-44 rounded-[10px] border border-line bg-panel p-1.5 shadow-2xl fade-in" onClick={e => e.stopPropagation()}>
                            <a href={`#/meetings/${m.id}`} className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] hover:bg-panel-2"><ExternalLink className="size-3.5" />Open</a>
                            {m.status === "failed" && <button onClick={() => { setMenu(null); retry([m.id]); }} className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] hover:bg-panel-2 cursor-pointer"><RefreshCw className="size-3.5" />Retry</button>}
                            {!processing(m) && <button onClick={() => { setMenu(null); del([m.id]); }} className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] text-bad hover:bg-bad/10 cursor-pointer"><Trash2 className="size-3.5" />Delete</button>}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </section>
            ))}
      </div>

      {selected.length > 0 && (
        <div className="fixed bottom-6 left-1/2 md:left-[calc(50%+120px)] -translate-x-1/2 z-30 flex items-center gap-2 rounded-xl border border-line bg-panel px-3 py-2.5 shadow-2xl fade-in">
          <span className="px-2 text-[15px] font-semibold whitespace-nowrap">{selected.length} selected</span>
          <span className="w-px h-6 bg-line" />
          {selected.some(m => m.status === "failed") && <Button variant="ghost" loading={busy} onClick={() => retry(selected.filter(m => m.status === "failed").map(m => m.id))}><RefreshCw className="size-4" />Retry</Button>}
          <Button variant="ghost" className="!text-bad hover:!bg-bad/10" loading={busy} onClick={() => del(selected.filter(m => !processing(m)).map(m => m.id))}><Trash2 className="size-4" />Delete</Button>
          <button onClick={() => setSel(new Set())} className="size-9 grid place-items-center rounded-lg text-mute hover:text-ink cursor-pointer" aria-label="Clear selection"><X className="size-4" /></button>
        </div>
      )}
    </div>
  );
}
