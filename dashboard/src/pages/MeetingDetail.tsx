import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Download, Sparkles, FileText, ListChecks, Mail, RefreshCw, Trash2, Square, Search, Languages, Cpu, Cloud, AlertTriangle, Send, Pencil, Check, Users, Clock, Bot } from "lucide-react";
import { api, useData, useEvents, fmtWhen, fmtDur, clock, LANG, ENGINE } from "../api.ts";
import { Button, Card, StatusChip, isLive, Pill, Progress, Avatar, speakerColor, Empty, cx, inputCls } from "../ui.tsx";
import { Markdown } from "../md.tsx";

type Tab = "summary" | "mom" | "actions" | "email";

export default function MeetingDetail({ id, toast }: { id: string; toast: (t: any) => void }) {
  const { data: m, reload } = useData<any>(`/api/meetings/${id}`, ["meeting"]);
  const [progress, setProgress] = useState<any>(null);
  const [tab, setTab] = useState<Tab>("summary");
  const [t, setT] = useState(0);
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEvents((ev, d) => { if (ev === "progress" && d.id === id) setProgress(d); });

  const seek = (s: number) => { if (media.current) { media.current.currentTime = s; media.current.play().catch(() => {}); } };

  if (!m) return <div className="space-y-4"><div className="h-10 w-80 rounded-lg shimmer" /><div className="h-[60vh] rounded-2xl shimmer" /></div>;
  const live = isLive(m.status);
  const segs = m.transcript?.segments || [];
  const speakers: string[] = m.transcript?.speakers || [];
  const mediaFile = m.video_file || m.audio_file;
  const src = mediaFile ? `/api/meetings/${id}/files/${mediaFile}` : null;

  return (
    <div className="fade-in space-y-5">
      <div className="flex flex-wrap items-start gap-4">
        <a href="#/meetings" className="mt-1 p-2 -ml-2 rounded-lg text-mute hover:text-ink hover:bg-panel-2" aria-label="Back"><ArrowLeft className="size-5" /></a>
        <div className="min-w-0 flex-1">
          <Title m={m} reload={reload} />
          <div className="flex flex-wrap items-center gap-2 mt-2 text-[13px] text-mute">
            <StatusChip status={m.status} />
            <span className="inline-flex items-center gap-1"><Clock className="size-3.5" />{fmtWhen(m.started_at || m.created_at)}</span>
            {m.duration_sec ? <span>· {fmtDur(m.duration_sec)}</span> : null}
            {m.language && <Pill><Languages className="size-3" />{LANG[m.language] || m.language}</Pill>}
            {m.engines && Object.keys(m.engines).map((e: string) => <Pill key={e}>{e.startsWith("groq") || e.startsWith("sarvam") ? <Cloud className="size-3" /> : <Cpu className="size-3" />}{ENGINE[e] || e}</Pill>)}
            {speakers.length > 0 && <Pill><Users className="size-3" />{speakers.length} speakers</Pill>}
          </div>
        </div>
        <Toolbar m={m} toast={toast} />
      </div>

      {m.error && <div className="flex gap-3 rounded-xl border border-red-500/30 bg-red-500/8 px-4 py-3 text-sm"><AlertTriangle className="size-5 text-red-400 shrink-0" /><div><b className="text-red-300">Something went wrong.</b> {m.error}</div></div>}
      {m.warnings?.length > 0 && m.status === "ready" && (
        <details className="rounded-xl border border-amber-500/25 bg-amber-500/5 px-4 py-2.5 text-[13px] text-amber-200/90">
          <summary className="cursor-pointer">{m.warnings.length} note{m.warnings.length > 1 ? "s" : ""} from processing</summary>
          <ul className="mt-2 list-disc pl-5 space-y-1 text-mute">{m.warnings.slice(0, 12).map((w: string, i: number) => <li key={i}>{w}</li>)}</ul>
        </details>
      )}
      {live && <Pipeline m={m} progress={progress} />}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="space-y-5 min-w-0">
          <Card className="overflow-hidden">
            {src ? (m.video_file
              ? <video ref={media} src={src} controls className="w-full aspect-video bg-black" onTimeUpdate={e => setT(e.currentTarget.currentTime)} />
              : <div className="p-5"><audio ref={media} src={src} controls className="w-full" onTimeUpdate={e => setT(e.currentTarget.currentTime)} /></div>)
              : <div className="aspect-video grid place-items-center text-mute text-sm bg-black/30">{live ? "Recording in progress — the video appears when the meeting ends." : "No recording"}</div>}
            {speakers.length > 0 && segs.length > 0 && <TalkTime segs={segs} speakers={speakers} duration={m.duration_sec || segs[segs.length - 1].e} t={t} seek={seek} />}
          </Card>
          <Tabs tab={tab} setTab={setTab} m={m} />
          <Card className="p-5 md:p-6">
            {tab === "summary" && <SummaryTab m={m} seek={seek} />}
            {tab === "mom" && (m.summary?.mom ? <Markdown text={m.summary.mom} /> : <NoSummary m={m} />)}
            {tab === "actions" && <ActionsTab m={m} reload={reload} seek={seek} />}
            {tab === "email" && <EmailTab m={m} toast={toast} reload={reload} />}
          </Card>
        </div>
        {live && !segs.length ? <LiveTranscript m={m} /> : <TranscriptPanel m={m} segs={segs} speakers={speakers} t={t} seek={seek} reload={reload} />}
      </div>
    </div>
  );
}

function Title({ m, reload }: { m: any; reload: () => void }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(m.title);
  useEffect(() => setV(m.title), [m.title]);
  if (edit) return (
    <form className="flex gap-2" onSubmit={async e => { e.preventDefault(); await api(`/api/meetings/${m.id}`, { method: "PATCH", body: { title: v } }); setEdit(false); reload(); }}>
      <input autoFocus value={v} onChange={e => setV(e.target.value)} className={cx(inputCls, "text-xl font-bold h-11")} />
      <Button variant="primary"><Check className="size-4" /></Button>
    </form>
  );
  return <h1 className="group text-2xl font-extrabold tracking-tight flex items-center gap-2">{m.title}<button onClick={() => setEdit(true)} className="opacity-0 group-hover:opacity-100 text-mute hover:text-ink cursor-pointer" aria-label="Rename"><Pencil className="size-4" /></button></h1>;
}

function Toolbar({ m, toast }: { m: any; toast: (t: any) => void }) {
  const [menu, setMenu] = useState<null | "export" | "redo">(null);
  const [est, setEst] = useState<any>(null);
  const live = ["joining", "waiting_room", "recording"].includes(m.status);
  const busy = isLive(m.status);
  useEffect(() => { if (menu === "redo" && !est) api(`/api/meetings/${m.id}/estimate`).then(setEst).catch(() => {}); }, [menu]);
  const act = async (path: string, body: any = {}, msg?: string) => {
    try { await api(`/api/meetings/${m.id}/${path}`, { body }); if (msg) toast({ kind: "info", text: msg }); setMenu(null); } catch (e: any) { toast({ kind: "error", text: e.message }); }
  };
  const mins = (s?: number) => s == null ? "…" : s < 60 ? "<1 min" : `~${Math.round(s / 60)} min`;
  return (
    <div className="flex flex-wrap gap-2 relative">
      {live && <Button variant="danger" onClick={() => act("stop", {}, "Stopping — the recording will be saved")}><Square className="size-3.5 fill-current" />Stop recording</Button>}
      {m.status === "failed" && <Button variant="outline" onClick={() => act("retry", {}, "Retrying…")}><RefreshCw className="size-4" />Retry</Button>}
      {!busy && m.transcript && <Button variant="outline" onClick={() => setMenu(menu === "redo" ? null : "redo")}><RefreshCw className="size-4" />Re-transcribe</Button>}
      {m.transcript && <Button variant="outline" onClick={() => setMenu(menu === "export" ? null : "export")}><Download className="size-4" />Export</Button>}
      {!busy && <Button variant="ghost" onClick={async () => { if (confirmDelete()) { await api(`/api/meetings/${m.id}?files=1`, { method: "DELETE" }); location.hash = "/meetings"; } }} aria-label="Delete"><Trash2 className="size-4" /></Button>}
      {menu === "export" && (
        <div className="absolute right-0 top-12 z-20 w-56 rounded-xl border border-line bg-panel p-1.5 shadow-2xl fade-in">
          {[["recording.mp4", "Video (MP4)", !!m.video_file], [m.audio_file, "Audio", !!m.audio_file], ["transcript.txt", "Transcript (TXT)", true], ["transcript.srt", "Captions (SRT)", true], ["transcript.vtt", "Captions (VTT)", true], ["transcript.json", "Transcript (JSON)", true]]
            .filter(x => x[2]).map(([f, l]) => <a key={String(l)} href={`/api/meetings/${m.id}/files/${f === "recording.mp4" ? m.video_file : f}?download=1`} className="block rounded-lg px-3 py-2 text-sm hover:bg-panel-2">{l}</a>)}
        </div>
      )}
      {menu === "redo" && (
        <div className="absolute right-0 top-12 z-20 w-80 rounded-xl border border-line bg-panel p-3 shadow-2xl fade-in space-y-1">
          <div className="text-[12px] text-mute px-1 pb-1">Choose how to transcribe again</div>
          {[
            { mode: "hybrid", icon: Sparkles, title: "Hybrid (recommended)", sub: `Parakeet for English · Sarvam for Indian · Groq for the rest — ${mins(est?.seconds?.parakeet)}` },
            { mode: "cloud", icon: Cloud, title: "Cloud only", sub: `Groq large-v3 + Sarvam — ${mins(est?.seconds?.groq)}` },
            { mode: "local", icon: Cpu, title: "Offline only (this computer)", sub: `Parakeet ${mins(est?.seconds?.parakeet)} · Whisper ${mins(est?.seconds?.whisper)} — nothing leaves this machine` },
          ].map(o => (
            <button key={o.mode} onClick={() => act("retranscribe", { mode: o.mode }, `Re-transcribing (${o.title})`)} className="w-full flex gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-panel-2 cursor-pointer">
              <o.icon className="size-4 mt-0.5 text-brand-2 shrink-0" /><div><div className="text-sm font-medium">{o.title}</div><div className="text-[12px] text-mute">{o.sub}</div></div>
            </button>
          ))}
          <div className="border-t border-line pt-2 mt-1 grid grid-cols-4 gap-1">
            {[["auto", "Auto"], ["mixed", "Mixed"], ["hi", "Hindi"], ["gu", "Gujarati"]].map(([l, n]) => (
              <button key={l} onClick={() => act("retranscribe", { language: l }, `Re-transcribing as ${n}`)} className="rounded-md border border-line py-1.5 text-[12px] text-mute hover:text-ink hover:bg-panel-2 cursor-pointer">{n}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
const confirmDelete = () => window.confirm("Delete this meeting, its recording and notes from this computer?");

function Pipeline({ m, progress }: { m: any; progress: any }) {
  const steps = [["joining", "Joining"], ["recording", "Recording"], ["finalizing", "Saving"], ["transcribing", "Transcribing"], ["summarizing", "Notes"], ["ready", "Ready"]];
  const order = steps.map(s => s[0]);
  const cur = order.indexOf(m.status === "waiting_room" ? "joining" : m.status);
  const p = progress?.progress ?? m.stt_progress ?? 0;
  const eta = progress?.eta ?? m.stt_eta;
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {steps.map(([k, l], i) => (
          <div key={k} className="flex items-center gap-2 shrink-0">
            <div className={cx("flex items-center gap-2 rounded-full px-3 h-8 text-[13px] font-medium",
              i < cur ? "text-emerald-300 bg-emerald-500/10" : i === cur ? "text-ink bg-brand/15 ring-1 ring-brand/40" : "text-faint bg-panel-2")}>
              {i < cur ? <Check className="size-3.5" /> : <span className={cx("size-1.5 rounded-full bg-current", i === cur && "pulse-dot")} />}{k === "joining" && m.status === "waiting_room" ? "Waiting room" : l}
            </div>
            {i < steps.length - 1 && <div className={cx("h-px w-6", i < cur ? "bg-emerald-500/40" : "bg-line")} />}
          </div>
        ))}
      </div>
      {m.status === "transcribing" && <div className="mt-4"><div className="flex justify-between text-[13px] mb-1.5"><span className="text-mute truncate">{progress?.message || m.status_detail}</span><span className="font-mono text-mute">{Math.round(p * 100)}%{eta ? ` · ${eta < 60 ? `${eta}s` : `${Math.round(eta / 60)} min`} left` : ""}</span></div><Progress value={p} /></div>}
      {m.status === "summarizing" && <div className="mt-4 flex items-center gap-2 text-[13px] text-mute"><Sparkles className="size-4 text-emerald-300 animate-pulse" />Claude is reading the transcript and writing the summary, MOM and action items…</div>}
      {m.status === "waiting_room" && <div className="mt-4 text-[13px] text-amber-200/90">The bot is in the waiting room. Ask the host to admit <b>WMT Notetaker</b>.</div>}
    </Card>
  );
}

function TalkTime({ segs, speakers, duration, t, seek }: { segs: any[]; speakers: string[]; duration: number; t: number; seek: (s: number) => void }) {
  const talk = useMemo(() => {
    const r: Record<string, number> = {};
    for (const s of segs) if (s.speaker) r[s.speaker] = (r[s.speaker] || 0) + (s.e - s.s);
    return r;
  }, [segs]);
  const total = Object.values(talk).reduce((a, b) => a + b, 0) || 1;
  return (
    <div className="px-5 py-4 border-t border-line space-y-3">
      <div className="relative h-7 rounded-md bg-panel-2 overflow-hidden cursor-pointer" onClick={e => { const r = e.currentTarget.getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * duration); }}>
        {segs.map((s, i) => <div key={i} className="absolute top-1 bottom-1 rounded-[2px]" style={{ left: `${(s.s / duration) * 100}%`, width: `${Math.max(0.15, ((s.e - s.s) / duration) * 100)}%`, background: speakerColor(s.speaker, speakers), opacity: .85 }} />)}
        <div className="absolute top-0 bottom-0 w-0.5 bg-white" style={{ left: `${(t / duration) * 100}%` }} />
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {Object.entries(talk).sort((a, b) => b[1] - a[1]).map(([n, v]) => (
          <span key={n} className="inline-flex items-center gap-1.5 text-[12.5px]"><span className="size-2 rounded-full" style={{ background: speakerColor(n, speakers) }} /><span>{n}</span><span className="text-faint">{Math.round((v / total) * 100)}%</span></span>
        ))}
      </div>
    </div>
  );
}

function Tabs({ tab, setTab, m }: { tab: Tab; setTab: (t: Tab) => void; m: any }) {
  const items: [Tab, string, any, number?][] = [["summary", "Summary", Sparkles], ["mom", "MOM", FileText], ["actions", "Action items", ListChecks, m.actionItems?.length], ["email", "Email recap", Mail]];
  return (
    <div className="flex gap-1 rounded-xl border border-line bg-panel p-1 w-fit max-w-full overflow-x-auto">
      {items.map(([k, l, I, n]) => (
        <button key={k} onClick={() => setTab(k)} className={cx("inline-flex items-center gap-2 rounded-lg px-3.5 h-9 text-[13.5px] font-medium cursor-pointer whitespace-nowrap", tab === k ? "bg-panel-2 text-ink" : "text-mute hover:text-ink")}>
          <I className="size-4" />{l}{n ? <span className="rounded-full bg-brand/20 text-brand-2 text-[11px] px-1.5">{n}</span> : null}
        </button>
      ))}
    </div>
  );
}

function NoSummary({ m }: { m: any }) {
  const [busy, setBusy] = useState(false);
  if (isLive(m.status)) return <Empty icon={<Sparkles className="size-5" />} title="Notes are on the way" text="They appear automatically once the meeting is transcribed." />;
  return <Empty icon={<Sparkles className="size-5" />} title="No summary yet" text={m.transcript ? "Generate the summary, MOM and action items with local Claude Code." : "Transcribe the meeting first."}
    action={m.transcript && <Button variant="primary" loading={busy} onClick={async () => { setBusy(true); await api(`/api/meetings/${m.id}/summarize`, { body: {} }); }}><Sparkles className="size-4" />Generate notes</Button>} />;
}

function SummaryTab({ m, seek }: { m: any; seek: (s: number) => void }) {
  const [tpl, setTpl] = useState("");
  const s = m.summary;
  if (!s) return <NoSummary m={m} />;
  const toSec = (x: string) => { const p = String(x).split(":").map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : (p[0] || 0) * 60 + (p[1] || 0); };
  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center justify-between gap-3 mb-2">
          <h3 className="font-bold">Overview</h3>
          <div className="flex items-center gap-2">
            <select value={tpl} onChange={e => setTpl(e.target.value)} className="h-8 rounded-lg border border-line bg-panel-2 px-2 text-[12.5px] text-mute">
              <option value="">Template: {s.template || "standard"}</option>
              {["standard", "client_call", "standup", "sprint_planning", "interview"].map(x => <option key={x} value={x}>{x.replace("_", " ")}</option>)}
            </select>
            {tpl && <Button size="sm" variant="outline" onClick={() => { api(`/api/meetings/${m.id}/summarize`, { body: { template: tpl } }); setTpl(""); }}><RefreshCw className="size-3.5" />Regenerate</Button>}
          </div>
        </div>
        <p className="text-[14.5px] leading-relaxed text-ink/90">{s.overview}</p>
        {s.sentiment && <p className="mt-2 text-[13px] text-mute"><b className="text-ink/80">Tone:</b> {s.sentiment}</p>}
      </div>
      {s.key_points?.length > 0 && <List title="Key points" items={s.key_points} />}
      {s.decisions?.length > 0 && <List title="Decisions" items={s.decisions} tone="emerald" />}
      {s.topics?.length > 0 && (
        <div>
          <h3 className="font-bold mb-2">Topics</h3>
          <div className="space-y-1">
            {s.topics.map((tp: any, i: number) => (
              <button key={i} onClick={() => seek(toSec(tp.start))} className="w-full flex gap-3 rounded-lg px-2 py-2 -mx-2 text-left hover:bg-panel-2 cursor-pointer">
                <span className="font-mono text-[12px] text-brand-2 pt-0.5 w-12 shrink-0">{tp.start}</span>
                <span><span className="font-medium text-[14px]">{tp.title}</span><span className="block text-[13px] text-mute">{tp.summary}</span></span>
              </button>
            ))}
          </div>
        </div>
      )}
      {s.next_steps?.length > 0 && <List title="Next steps" items={s.next_steps} />}
    </div>
  );
}
function List({ title, items, tone }: { title: string; items: string[]; tone?: string }) {
  return (
    <div>
      <h3 className="font-bold mb-2">{title}</h3>
      <ul className="space-y-1.5">{items.map((k, i) => <li key={i} className="flex gap-2.5 text-[14px]"><span className={cx("mt-2 size-1.5 shrink-0 rounded-full", tone === "emerald" ? "bg-emerald-400" : "bg-brand-2")} /><span>{k}</span></li>)}</ul>
    </div>
  );
}

function ActionsTab({ m, reload, seek }: { m: any; reload: () => void; seek: (s: number) => void }) {
  if (!m.actionItems?.length) return m.summary ? <Empty icon={<ListChecks className="size-5" />} title="No action items" text="Nothing assignable was agreed in this meeting." /> : <NoSummary m={m} />;
  return (
    <div className="divide-y divide-line -my-2">
      {m.actionItems.map((a: any) => (
        <div key={a.id} className="flex gap-3 py-3">
          <button onClick={async () => { await api(`/api/action-items/${a.id}`, { method: "PATCH", body: { done: !a.done } }); reload(); }}
            className={cx("mt-0.5 size-5 shrink-0 rounded-md border grid place-items-center cursor-pointer", a.done ? "bg-emerald-500 border-emerald-500 text-black" : "border-line hover:border-brand")} aria-label="Toggle done">
            {a.done ? <Check className="size-3.5" /> : null}
          </button>
          <div className="min-w-0 flex-1">
            <div className={cx("text-[14px] font-medium", a.done && "line-through text-mute")}>{a.task}</div>
            <div className="flex flex-wrap gap-1.5 mt-1.5">
              <Pill>{a.owner || "Unassigned"}</Pill>
              {a.due && <Pill>Due {a.due}</Pill>}
              {a.priority === "high" && <Pill className="text-red-300 border-red-500/30">High</Pill>}
              {a.quote_ts != null && <button onClick={() => seek(a.quote_ts)} className="text-[11px] text-brand-2 font-mono cursor-pointer hover:underline">▶ {clock(a.quote_ts)}</button>}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function EmailTab({ m, toast, reload }: { m: any; toast: (t: any) => void; reload: () => void }) {
  const [to, setTo] = useState<string>("");
  const [sending, setSending] = useState(false);
  useEffect(() => { setTo((m.email?.recipients || []).join(", ")); }, [m.email?.recipients?.join(",")]);
  if (!m.email) return m.summary ? <Empty icon={<Mail className="size-5" />} title="No draft" action={<Button variant="outline" onClick={async () => { await api(`/api/meetings/${m.id}/email`, { body: {} }); reload(); }}>Create email draft</Button>} /> : <NoSummary m={m} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {m.email.status === "sent" ? <Pill className="text-emerald-300 border-emerald-500/30"><Check className="size-3" />Sent {fmtWhen(m.email.sent_at)}</Pill> : m.email.status === "failed" ? <Pill className="text-red-300 border-red-500/30">Failed: {m.email.error}</Pill> : <Pill>Draft — review before sending</Pill>}
      </div>
      <label className="block"><div className="text-[12px] text-mute mb-1">To</div><input value={to} onChange={e => setTo(e.target.value)} className={inputCls} placeholder="name@company.com, …" /></label>
      <div className="text-[13px]"><span className="text-mute">Subject:</span> <b>{m.email.subject}</b></div>
      <div className="rounded-xl border border-line bg-white overflow-hidden"><iframe title="email preview" srcDoc={m.email.html} className="w-full h-[460px]" /></div>
      <div className="flex justify-end">
        <Button variant="primary" loading={sending} onClick={async () => {
          setSending(true);
          try { await api(`/api/meetings/${m.id}/email/send`, { body: { recipients: to.split(/[,;\s]+/).filter(x => x.includes("@")) } }); toast({ kind: "success", text: "Recap emailed" }); reload(); }
          catch (e: any) { toast({ kind: "error", text: e.message }); }
          setSending(false);
        }}><Send className="size-4" />{m.email.status === "sent" ? "Send again" : "Send recap"}</Button>
      </div>
    </div>
  );
}

function TranscriptPanel({ m, segs, speakers, t, seek, reload }: { m: any; segs: any[]; speakers: string[]; t: number; seek: (s: number) => void; reload: () => void }) {
  const [q, setQ] = useState("");
  const [follow, setFollow] = useState(true);
  const [rename, setRename] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const activeIdx = segs.findIndex(s => t >= s.s && t <= s.e + 0.3);
  useEffect(() => {
    if (!follow || activeIdx < 0 || !box.current) return;
    const el = box.current.querySelector(`[data-i="${activeIdx}"]`) as HTMLElement | null;
    if (el) box.current.scrollTo({ top: el.offsetTop - box.current.clientHeight / 3, behavior: "smooth" });
  }, [activeIdx, follow]);
  const shown = q ? segs.map((s, i) => [s, i] as const).filter(([s]) => s.text.toLowerCase().includes(q.toLowerCase()) || (s.speaker || "").toLowerCase().includes(q.toLowerCase())) : segs.map((s, i) => [s, i] as const);

  return (
    <Card className="flex flex-col min-h-[520px] xl:h-[calc(100vh-150px)] xl:sticky xl:top-6">
      <div className="flex items-center gap-2 p-3 border-b border-line">
        <div className="relative flex-1"><Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-faint" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search transcript" className={cx(inputCls, "pl-9 h-9")} /></div>
        <button onClick={() => setFollow(!follow)} className={cx("h-9 px-3 rounded-lg text-[12.5px] font-medium border cursor-pointer", follow ? "border-brand/40 text-brand-2 bg-brand/10" : "border-line text-mute")}>Follow</button>
      </div>
      {speakers.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-3 py-2 border-b border-line">
          {speakers.map(s => rename === s
            ? <form key={s} onSubmit={async e => { e.preventDefault(); const to = (new FormData(e.currentTarget).get("n") as string).trim(); if (to && to !== s) { await api(`/api/meetings/${m.id}`, { method: "PATCH", body: { renameSpeaker: { from: s, to } } }); reload(); } setRename(null); }}>
                <input name="n" autoFocus defaultValue={s} onBlur={() => setRename(null)} className="h-7 rounded-md border border-brand/50 bg-panel-2 px-2 text-[12px] w-32 outline-none" />
              </form>
            : <button key={s} onClick={() => setRename(s)} title="Rename speaker" className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 h-7 text-[12px] hover:bg-panel-2 cursor-pointer"><span className="size-2 rounded-full" style={{ background: speakerColor(s, speakers) }} />{s}<Pencil className="size-3 text-faint" /></button>)}
        </div>
      )}
      <div ref={box} className="relative flex-1 overflow-y-auto px-3 py-2" onWheel={() => follow && setFollow(false)}>
        {segs.length === 0 ? <Empty icon={<Bot className="size-5" />} title={isLive(m.status) ? "Transcript appears after the meeting" : "No transcript"} text={isLive(m.status) ? "Recording is saved locally first, then transcribed with the hybrid engine." : undefined} />
          : shown.map(([s, i]) => {
            const prev = segs[i - 1];
            const head = !prev || prev.speaker !== s.speaker || s.s - prev.e > 30;
            const active = i === activeIdx;
            return (
              <div key={i} data-i={i} className={cx("rounded-lg px-2.5 py-1.5 transition-colors", active && "bg-panel-2")}>
                {head && (
                  <div className="flex items-center gap-2 mt-2 mb-1">
                    {s.speaker ? <Avatar name={s.speaker} color={speakerColor(s.speaker, speakers)} /> : null}
                    <span className="text-[13px] font-semibold">{s.speaker || "Speaker"}</span>
                    <button onClick={() => seek(s.s)} className="font-mono text-[11.5px] text-faint hover:text-brand-2 cursor-pointer">{clock(s.s)}</button>
                    {s.lang && s.lang !== "en" && <span className="text-[10.5px] uppercase tracking-wide text-faint border border-line rounded px-1">{s.lang}</span>}
                  </div>
                )}
                <p className="text-[14px] leading-[1.7] text-ink/90">
                  {s.words?.length ? s.words.map((w: any, j: number) => (
                    <span key={j} onClick={() => seek(w.s)} className={cx("cursor-pointer rounded-[3px] hover:bg-panel-2", active && t >= w.s && t < w.e + 0.05 && "word-active", w.p < 0.5 && "word-low")}>{w.w} </span>
                  )) : s.text}
                </p>
              </div>
            );
          })}
      </div>
    </Card>
  );
}

/** Live captions while the bot is in the call: ~6 s chunks transcribed by Groq, pushed over SSE. */
function LiveTranscript({ m }: { m: any }) {
  const [segs, setSegs] = useState<any[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => { api(`/api/meetings/${m.id}/live`).then(setSegs).catch(() => {}); }, [m.id]);
  useEvents((ev, d) => { if (ev === "live" && d.id === m.id) setSegs(s => s.some(x => x.i === d.seg.i) ? s : [...s, d.seg]); });
  useEffect(() => { const el = box.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [segs.length]);
  const names = [...new Set(segs.map(s => s.speaker).filter(Boolean))] as string[];
  return (
    <Card className="flex flex-col min-h-[420px] max-h-[calc(100vh-180px)] xl:sticky xl:top-5">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <div className="flex items-center gap-2 font-semibold"><span className="size-2 rounded-full bg-red-500 pulse-dot" />Live transcript</div>
        <span className="text-[12px] text-mute">{m.status === "recording" ? "updates every few seconds" : "starts when recording begins"}</span>
      </div>
      <div ref={box} onScroll={e => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }} className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5">
        {segs.length === 0
          ? <div className="h-full grid place-items-center text-center text-sm text-mute px-6">{m.status === "recording" ? "Listening… lines appear here a few seconds after someone speaks." : "Waiting for the bot to be in the call."}</div>
          : segs.map(s => (
            <div key={s.i} className="flex gap-3">
              <span className="font-mono text-[11px] text-mute pt-1 w-10 shrink-0">{clock(s.start)}</span>
              <div className="min-w-0">
                {s.speaker && <div className="text-[12px] font-semibold mb-0.5" style={{ color: speakerColor(s.speaker, names) }}>{s.speaker}</div>}
                <p className="text-[14px] leading-relaxed">{s.text}</p>
              </div>
            </div>))}
      </div>
    </Card>
  );
}
