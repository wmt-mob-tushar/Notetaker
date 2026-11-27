import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Video, Lightbulb, GitCommitHorizontal, CheckCircle2, Maximize2, VolumeX, AudioLines, ChevronRight, Play, Pause, RotateCcw, RotateCw, Volume2, Bookmark, ListTree, CalendarDays, Laptop, Download, Sparkles, FileText, ListChecks, Mail, RefreshCw, Trash2, Square, Search, Languages, Cpu, Cloud, AlertTriangle, Send, Pencil, Check, Users, Clock, Bot } from "lucide-react";
import { api, useData, useEvents, fmtWhen, fmtDur, clock, LANG, ENGINE } from "../api.ts";
import { Toggle, Button, Card, StatusChip, Kbd, isLive, Pill, Progress, Avatar, speakerColor, Empty, cx, inputCls, confirmDialog } from "../ui.tsx";
import { Markdown } from "../md.tsx";

type Tab = "transcript" | "summary" | "mom" | "actions" | "email" | "artifacts";

export default function MeetingDetail({ id, toast }: { id: string; toast: (t: any) => void }) {
  const { data: m, reload } = useData<any>(`/api/meetings/${id}`, ["meeting"]);
  const [progress, setProgress] = useState<any>(null);
  const [tab, setTab] = useState<Tab>("transcript");
  const [t, setT] = useState(0);
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEvents((ev, d) => { if (ev === "progress" && d.id === id) setProgress(d); });

  const seek = (s: number) => { if (media.current) { media.current.currentTime = s; media.current.play().catch(() => {}); } };

  if (!m) return <div className="space-y-4"><div className="h-10 w-80 rounded-lg shimmer" /><div className="h-[60vh] rounded-[10px] shimmer" /></div>;
  const live = isLive(m.status);
  const segs = m.transcript?.segments || [];
  const speakers: string[] = m.transcript?.speakers || [];
  const mediaFile = m.video_file || m.audio_file;
  const src = mediaFile ? `/api/meetings/${id}/files/${mediaFile}` : null;

  const panel = (k: Tab) => k === "summary" ? <SummaryTab m={m} seek={seek} />
    : k === "mom" ? (m.summary?.mom ? <Markdown text={m.summary.mom} /> : <NoSummary m={m} />)
    : k === "actions" ? <ActionsTab m={m} reload={reload} seek={seek} />
    : k === "email" ? <EmailTab m={m} toast={toast} reload={reload} />
    : k === "artifacts" ? <ArtifactsTab m={m} reload={reload} seek={seek} toast={toast} /> : null;

  return (
    <div className="fade-in space-y-5">
      <nav className="flex items-center gap-2 text-[13px] text-faint -mt-1">
        <a href="#/meetings" className="hover:text-ink">All Meetings</a><ChevronRight className="size-3.5" /><span className="text-ink truncate">{m.title}</span>
      </nav>
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1">
          <Title m={m} reload={reload} />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-3 text-[13.5px] text-mute">
            <span className="inline-flex items-center gap-1.5"><CalendarDays className="size-4 text-faint" />{fmtWhen(m.started_at || m.created_at)}</span>
            {m.duration_sec ? <span className="inline-flex items-center gap-1.5"><Clock className="size-4 text-faint" />{fmtDur(m.duration_sec)}</span> : null}
            <span className="inline-flex items-center gap-1.5">{m.source === "bot" ? <Bot className="size-4 text-faint" /> : <Laptop className="size-4 text-faint" />}{m.source === "bot" ? "Cloud bot" : m.source === "local" ? "Desktop recorder" : m.source === "inperson" ? "In person" : "Upload"}</span>
            {(speakers.length > 0 || m.attendees?.length > 0) && <span className="inline-flex items-center gap-1.5"><Users className="size-4 text-faint" />{speakers.length || m.attendees.length} participants</span>}
            <StatusChip status={m.status} />
            {m.language && <Pill><Languages className="size-3" />{LANG[m.language] || m.language}</Pill>}
            {m.engines && Object.keys(m.engines).map((e: string) => <Pill key={e}>{e.startsWith("groq") || e.startsWith("sarvam") ? <Cloud className="size-3" /> : <Cpu className="size-3" />}{ENGINE[e] || e}</Pill>)}
          </div>
        </div>
        <Toolbar m={m} toast={toast} />
      </div>

      {m.error && <div className="flex gap-3 rounded-[10px] border border-bad/30 bg-red-500/8 px-4 py-3 text-sm"><AlertTriangle className="size-5 text-bad shrink-0" /><div><b className="text-bad">Something went wrong.</b> {m.error}</div></div>}
      {m.warnings?.length > 0 && m.status === "ready" && (
        <details className="rounded-[10px] border border-amber-500/25 bg-amber-500/5 px-4 py-2.5 text-[13px] text-amber-200/90">
          <summary className="cursor-pointer">{m.warnings.length} note{m.warnings.length > 1 ? "s" : ""} from processing</summary>
          <ul className="mt-2 list-disc pl-5 space-y-1 text-mute">{m.warnings.slice(0, 12).map((w: string, i: number) => <li key={i}>{w}</li>)}</ul>
        </details>
      )}
      {live && <Pipeline m={m} progress={progress} />}

      {m.video_file ? (
        /* video meeting (bot): video + who spoke when on the left, tabbed panel on the right */
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_440px] items-start">
          <div className="space-y-5 min-w-0">
            <VideoCard m={m} media={media} src={src} t={t} setT={setT} seek={seek} />
            {speakers.length > 0 && segs.length > 0 && <TalkTime segs={segs} speakers={speakers} duration={m.duration_sec || segs[segs.length - 1].e} t={t} seek={seek} />}
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
              <Chapters m={m} seek={seek} t={t} />
              <FileDetails m={m} src={src} />
            </div>
          </div>
          <div className="space-y-4 min-w-0 xl:sticky xl:top-[68px]">
            <Tabs tab={tab} setTab={setTab} m={m} withTranscript />
            {tab === "transcript"
              ? <TranscriptPanel m={m} segs={segs} speakers={speakers} t={t} seek={seek} reload={reload} footer={<KeyMoments m={m} seek={seek} />} />
              : <Card className="p-5">{panel(tab)}</Card>}
          </div>
        </div>
      ) : (
        <>
          <PlayerCard m={m} media={media} src={src} audioSrc={m.audio_file ? `/api/meetings/${id}/files/${m.audio_file}` : null} t={t} setT={setT} live={live}
            segs={segs} speakers={speakers} seek={seek} />
          {speakers.length > 0 && segs.length > 0 && <TalkTime segs={segs} speakers={speakers} duration={m.duration_sec || segs[segs.length - 1].e} t={t} seek={seek} />}
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
            <Chapters m={m} seek={seek} t={t} />
            <FileDetails m={m} src={src} />
          </div>
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <div className="space-y-5 min-w-0">
              <Tabs tab={tab === "transcript" ? "summary" : tab} setTab={setTab} m={m} />
              <Card className="p-5 md:p-6">{panel(tab === "transcript" ? "summary" : tab)}</Card>
            </div>
            <TranscriptPanel m={m} segs={segs} speakers={speakers} t={t} seek={seek} reload={reload} />
          </div>
        </>
      )}
    </div>
  );
}

function KeyMoments({ m, seek }: { m: any; seek: (s: number) => void }) {
  const topics: any[] = (m.summary?.topics || []).slice(0, 4);
  if (!topics.length) return null;
  const icons = [Lightbulb, GitCommitHorizontal, CheckCircle2, Lightbulb];
  return (
    <div className="border-t border-line-subtle px-5 py-4">
      <div className="flex items-center gap-2 mb-2"><Sparkles className="size-4 text-brand-2" /><h3 className="text-[14px] font-semibold">Key moments</h3></div>
      {topics.map((tp, i) => { const I = icons[i % icons.length]; return (
        <button key={i} onClick={() => seek(toSecs(tp.start))} className="w-full flex items-center gap-3 py-2 text-left cursor-pointer text-mute hover:text-ink">
          <span className="w-12 font-mono text-[12.5px] text-brand-2">{tp.start}</span><I className="size-3.5 text-faint shrink-0" /><span className="flex-1 truncate text-[13.5px]">{tp.title}</span><Play className="size-3 opacity-60" />
        </button>); })}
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
  return <h1 className="group text-2xl font-semibold tracking-tight flex items-center gap-2">{m.title}<button onClick={() => setEdit(true)} className="opacity-0 group-hover:opacity-100 text-mute hover:text-ink cursor-pointer" aria-label="Rename"><Pencil className="size-4" /></button></h1>;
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
      {!busy && <Button variant="ghost" className="bg-bad !text-white hover:bg-bad hover:brightness-110" onClick={async () => { if (await confirmDelete()) { await api(`/api/meetings/${m.id}?files=1`, { method: "DELETE" }); location.hash = "/meetings"; } }} aria-label="Delete"><Trash2 className="size-4" /></Button>}
      {menu === "export" && (
        <div className="absolute right-0 top-12 z-20 w-56 rounded-[10px] border border-line bg-panel p-1.5 shadow-2xl fade-in">
          {[["recording.mp4", "Video (MP4)", !!m.video_file], [m.audio_file, "Audio", !!m.audio_file], ["transcript.txt", "Transcript (TXT)", true], ["transcript.srt", "Captions (SRT)", true], ["transcript.vtt", "Captions (VTT)", true], ["transcript.json", "Transcript (JSON)", true]]
            .filter(x => x[2]).map(([f, l]) => <a key={String(l)} href={`/api/meetings/${m.id}/files/${f === "recording.mp4" ? m.video_file : f}?download=1`} className="block rounded-lg px-3 py-2 text-sm hover:bg-panel-2">{l}</a>)}
        </div>
      )}
      {menu === "redo" && (
        <div className="absolute right-0 top-12 z-20 w-80 rounded-[10px] border border-line bg-panel p-3 shadow-2xl fade-in space-y-1">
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
const confirmDelete = () => confirmDialog({ title: "Delete this meeting?", text: "Its recording and notes are deleted from this computer. This can't be undone.", confirmLabel: "Delete", danger: true });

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
              i < cur ? "text-ok bg-ok/12" : i === cur ? "text-ink bg-brand/15 ring-1 ring-brand/40" : "text-faint bg-panel-2")}>
              {i < cur ? <Check className="size-3.5" /> : <span className={cx("size-1.5 rounded-full bg-current", i === cur && "pulse-dot")} />}{k === "joining" && m.status === "waiting_room" ? "Waiting room" : l}
            </div>
            {i < steps.length - 1 && <div className={cx("h-px w-6", i < cur ? "bg-emerald-500/40" : "bg-line")} />}
          </div>
        ))}
      </div>
      {m.status === "transcribing" && <div className="mt-4"><div className="flex justify-between text-[13px] mb-1.5"><span className="text-mute truncate">{progress?.message || m.status_detail}</span><span className="font-mono text-mute">{Math.round(p * 100)}%{eta ? ` · ${eta < 60 ? `${eta}s` : `${Math.round(eta / 60)} min`} left` : ""}</span></div><Progress value={p} /></div>}
      {m.status === "summarizing" && <div className="mt-4 flex items-center gap-2 text-[13px] text-mute"><Sparkles className="size-4 text-ok animate-pulse" />Claude is reading the transcript and writing the summary, MOM and action items…</div>}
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
  const names = Object.entries(talk).sort((a, b) => b[1] - a[1]).map(([n]) => n);
  return (
    <div className="rounded-xl border border-line-subtle bg-panel p-5">
      <div className="flex items-baseline gap-3 mb-4"><h3 className="text-[15px] font-semibold">Who spoke when</h3><span className="text-[12.5px] text-faint">Click a segment to jump the video</span></div>
      <div className="space-y-3">
        {names.map(n => {
          const col = speakerColor(n, speakers);
          return (
            <div key={n} className="flex items-center gap-4">
              <span className="w-[120px] shrink-0 flex items-center gap-2.5 text-[14px] truncate"><span className="size-2 rounded-full shrink-0" style={{ background: col }} />{n}</span>
              <div className="relative h-6 flex-1 min-w-0 rounded bg-panel-2 overflow-hidden">
                {segs.filter(s => s.speaker === n).map((s, i) => (
                  <button key={i} onClick={() => seek(s.s)} title={`${n} · ${clock(s.s)}`} className="absolute top-0 bottom-0 cursor-pointer hover:brightness-125"
                    style={{ left: `${(s.s / duration) * 100}%`, width: `${Math.max(0.3, ((s.e - s.s) / duration) * 100)}%`, background: col, opacity: s.e <= t ? 1 : 0.45 }} />
                ))}
                <span className="pointer-events-none absolute top-0 bottom-0 w-px bg-ink/80" style={{ left: `${Math.min(100, (t / duration) * 100)}%` }} />
              </div>
              <span className="w-10 text-right font-mono text-[12.5px] text-faint">{Math.round((talk[n] / total) * 100)}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Tabs({ tab, setTab, m, withTranscript }: { tab: Tab; setTab: (t: Tab) => void; m: any; withTranscript?: boolean }) {
  const items: [Tab, string, number?][] = [...(withTranscript ? [["transcript", "Recording"] as [Tab, string]] : []), ["summary", "Summary"], ["mom", "MOM"], ["actions", "Action items", m.actionItems?.length], ["email", "Email"], ["artifacts", "Artifacts"]];
  return (
    <div className={cx("flex gap-1 rounded-[10px] border border-line-subtle bg-panel p-1 overflow-x-auto", withTranscript ? "w-full" : "w-fit max-w-full")}>
      {items.map(([k, l, n]) => (
        <button key={k} onClick={() => setTab(k)} className={cx("h-9 rounded-lg px-3.5 text-[14px] font-medium cursor-pointer whitespace-nowrap", withTranscript && "flex-1", tab === k ? "bg-panel-2 text-ink" : "text-mute hover:text-ink")}>
          {l}{n ? <span className="text-faint"> · {n}</span> : null}
        </button>
      ))}
    </div>
  );
}

type Artifact = "mom" | "summary" | "actions" | "email";

// Like Claude's Artifacts: each document of the meeting, a live preview, and a prompt editor that regenerates them.
function ArtifactsTab({ m, reload, seek, toast }: { m: any; reload: () => void; seek: (s: number) => void; toast: (t: any) => void }) {
  const { data: st } = useData<any>("/api/state", []);
  const saved = st?.settings?.momPrompt || st?.defaultMomPrompt || "";
  const [sel, setSel] = useState<Artifact>("mom");
  const [prompt, setPrompt] = useState<string | null>(null);   // null = the saved prompt
  const [busy, setBusy] = useState(false);
  const [template, setTemplate] = useState<string>("");
  const tplValue = template || m.summary?.template || st?.settings?.summaryTemplate || "standard";
  const shown = prompt ?? saved;
  const list: [Artifact, string, string, boolean, ReactNode][] = [
    ["mom", "Minutes of Meeting", m.summary?.mom ? "Ready" : "Not written yet", !!m.summary?.mom, <FileText className="size-4" />],
    ["summary", "Summary", m.summary ? "Ready" : "Not written yet", !!m.summary, <Sparkles className="size-4" />],
    ["actions", "Action items", `${m.actionItems?.length || 0} items`, !!m.summary, <ListChecks className="size-4" />],
    ["email", "Email recap", m.email ? (m.email.status === "sent" ? "Sent" : "Draft") : "No draft", !!m.email, <Mail className="size-4" />],
  ];
  const body = sel === "mom" ? (m.summary?.mom ? <Markdown text={m.summary.mom} /> : <NoSummary m={m} />)
    : sel === "summary" ? <SummaryTab m={m} seek={seek} />
    : sel === "actions" ? <ActionsTab m={m} reload={reload} seek={seek} />
    : <EmailTab m={m} toast={toast} reload={reload} />;
  return (
    <div className="space-y-6">
      <div className="grid md:grid-cols-[210px_1fr] gap-5">
        <div className="space-y-1.5">
          {list.map(([k, title, sub, ready, icon]) => (
            <button key={k} onClick={() => setSel(k)} className={cx("w-full text-left rounded-[10px] border px-3 py-2.5 cursor-pointer flex gap-2.5 items-start", sel === k ? "border-brand/50 bg-brand/10" : "border-line hover:bg-panel-2")}>
              <span className={cx("mt-0.5", ready ? "text-brand-2" : "text-faint")}>{icon}</span>
              <span className="min-w-0"><span className="block text-[13.5px] font-medium">{title}</span><span className="block text-[12px] text-mute">{sub}</span></span>
            </button>
          ))}
        </div>
        <div className="min-w-0">{body}</div>
      </div>

      <div className="border-t border-line-subtle pt-5 space-y-3">
        <div>
          <div className="font-semibold text-[14px]">Change the prompt and regenerate</div>
          <p className="text-[12.5px] text-mute">Edit the instructions below, then regenerate the MOM, summary and action items for this meeting. It runs in the background.</p>
        </div>
        <label className="block max-w-xs"><div className="text-[12px] text-mute mb-1">Meeting type</div>
          <select className={inputCls} value={tplValue} onChange={e => setTemplate(e.target.value)}>
            {[["standard", "Standard"], ["client_call", "Client call"], ["standup", "Stand-up"], ["sprint_planning", "Sprint"], ["interview", "Interview"]].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <textarea aria-label="Prompt for this meeting" rows={10} value={shown} onChange={e => setPrompt(e.target.value)} className={inputCls + " h-auto py-2 font-mono text-[12.5px] leading-relaxed"} />
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" loading={busy} disabled={!m.transcript || !shown.trim()} onClick={async () => {
            setBusy(true);
            try { await api(`/api/meetings/${m.id}/summarize`, { body: { template: tplValue, prompt: shown } }); toast({ kind: "success", text: "Regenerating the MOM and notes…" }); }
            catch (e: any) { toast({ kind: "error", text: e.message }); }
            setBusy(false);
          }}><RefreshCw className="size-4" />Regenerate MOM &amp; notes</Button>
          <Button variant="ghost" disabled={prompt === null} onClick={() => setPrompt(null)}>Discard changes</Button>
          <Button variant="ghost" disabled={!m.summary?.mom} onClick={() => { navigator.clipboard.writeText(m.summary.mom); toast({ kind: "success", text: "MOM copied" }); }}>Copy MOM</Button>
        </div>
      </div>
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
      <ul className="space-y-1.5">{items.map((k, i) => <li key={i} className="flex gap-2.5 text-[14px]"><span className={cx("mt-2 size-1.5 shrink-0 rounded-full", tone === "emerald" ? "bg-ok" : "bg-brand-2")} /><span>{k}</span></li>)}</ul>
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
              {a.priority === "high" && <Pill className="text-bad border-bad/30">High</Pill>}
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
        {m.email.status === "sent" ? <Pill className="text-ok border-emerald-500/30"><Check className="size-3" />Sent {fmtWhen(m.email.sent_at)}</Pill> : m.email.status === "failed" ? <Pill className="text-bad border-bad/30">Failed: {m.email.error}</Pill> : <Pill>Draft — review before sending</Pill>}
      </div>
      <label className="block"><div className="text-[12px] text-mute mb-1">To</div><input value={to} onChange={e => setTo(e.target.value)} className={inputCls} placeholder="name@company.com, …" /></label>
      <div className="text-[13px]"><span className="text-mute">Subject:</span> <b>{m.email.subject}</b></div>
      <div className="rounded-[10px] border border-line bg-white overflow-hidden"><iframe title="email preview" srcDoc={m.email.html} className="w-full h-[460px]" /></div>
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

function TranscriptPanel({ m, segs, speakers, t, seek, reload, footer }: { m: any; segs: any[]; speakers: string[]; t: number; seek: (s: number) => void; reload: () => void; footer?: any }) {
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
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
    <div className="flex flex-col min-h-[520px] xl:h-[calc(100vh-190px)] rounded-xl border border-line-subtle bg-panel overflow-hidden">
      <div className="flex items-center gap-3 px-5 py-4">
        <h3 className="flex-1 text-[16px] font-semibold">Transcript</h3>
        <label className="flex items-center gap-2 text-[13px] text-mute cursor-pointer"><Toggle checked={follow} onChange={setFollow} label="Follow video" />Follow video</label>
        <button onClick={() => { setSearching(v => !v); setQ(""); }} className={cx("size-9 grid place-items-center rounded-lg border cursor-pointer", searching ? "border-brand/50 text-brand-2" : "border-line text-mute hover:text-ink")} aria-label="Search transcript"><Search className="size-4" /></button>
      </div>
      {searching && <div className="px-5 pb-3"><input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search transcript" className={cx(inputCls, "h-9")} /></div>}
      {speakers.length > 1 && (
        <div className="flex flex-wrap gap-1.5 px-5 pb-3">
          {speakers.map(s => rename === s
            ? <form key={s} onSubmit={async e => { e.preventDefault(); const to = (new FormData(e.currentTarget).get("n") as string).trim(); if (to && to !== s) { await api(`/api/meetings/${m.id}`, { method: "PATCH", body: { renameSpeaker: { from: s, to } } }); reload(); } setRename(null); }}>
                <input name="n" autoFocus defaultValue={s} onBlur={() => setRename(null)} className="h-7 rounded-md border border-brand/50 bg-panel-2 px-2 text-[12px] w-32 outline-none" />
              </form>
            : <button key={s} onClick={() => setRename(s)} title="Rename speaker" className="inline-flex items-center gap-1.5 rounded-full border border-line-subtle px-2.5 h-7 text-[12px] text-mute hover:bg-panel-2 cursor-pointer"><span className="size-2 rounded-full" style={{ background: speakerColor(s, speakers) }} />{s}<Pencil className="size-3 text-faint" /></button>)}
        </div>
      )}
      <div ref={box} className="relative flex-1 overflow-y-auto border-t border-line-subtle px-3 py-3 space-y-1" onWheel={() => follow && setFollow(false)}>
        {segs.length === 0 ? <Empty icon={<Bot className="size-5" />} title={isLive(m.status) ? "Transcript appears after the meeting" : "No transcript"} text={isLive(m.status) ? "Recording is saved locally first, then transcribed with the hybrid engine." : undefined} />
          : shown.map(([s, i]) => {
            const active = i === activeIdx, col = speakerColor(s.speaker, speakers);
            return (
              <div key={i} data-i={i} onClick={() => seek(s.s)} className={cx("rounded-[10px] border px-4 py-3 cursor-pointer transition-colors", active ? "border-brand/40 bg-brand/12" : "border-transparent hover:bg-panel-2/60")}>
                <div className="flex items-center gap-2.5">
                  <span className="size-2 rounded-full shrink-0" style={{ background: col }} />
                  <span className="text-[14px] font-semibold">{s.speaker || "Speaker"}</span>
                  {s.lang && s.lang !== "en" && <span className="text-[10.5px] uppercase text-faint border border-line rounded px-1">{s.lang}</span>}
                  <span className="flex-1" />
                  <span className={cx("font-mono text-[12px]", active ? "text-brand-2" : "text-faint")}>{clock(s.s)}</span>
                </div>
                <p className="mt-1.5 text-[14.5px] leading-[1.6] text-ink/90">
                  {s.words?.length ? s.words.map((w: any, j: number) => (
                    <span key={j} onClick={e => { e.stopPropagation(); seek(w.s); }} className={cx("rounded-[3px]", active && t >= w.s && t < w.e + 0.05 && "word-active", w.p < 0.5 && "word-low")}>{w.w} </span>
                  )) : s.text}
                </p>
              </div>
            );
          })}
      </div>
      {footer}
    </div>
  );
}

const hms = (x: number) => { x = Math.max(0, Math.floor(x || 0)); const h = Math.floor(x / 3600), mi = Math.floor((x % 3600) / 60), se = x % 60; return `${h ? h + ":" : ""}${String(mi).padStart(h ? 2 : 1, "0")}:${String(se).padStart(2, "0")}`; };
const toSecs = (x: string) => { const p = String(x).split(":").map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : (p[0] || 0) * 60 + (p[1] || 0); };

/** Peaks of the recording (decoded in the browser). Skipped for large files to keep the page light. */
function usePeaks(url: string | null, n = 400) {
  const [peaks, setPeaks] = useState<number[] | null>(null);
  useEffect(() => {
    setPeaks(null);
    if (!url) return;
    let dead = false, ctx: AudioContext | null = null;
    (async () => {
      try {
        const head = await fetch(url, { method: "HEAD" });
        if (!head.ok || Number(head.headers.get("content-length") || 0) > 60e6) return;
        const buf = await (await fetch(url)).arrayBuffer();
        ctx = new AudioContext();
        const ab = await ctx.decodeAudioData(buf);
        const ch = ab.getChannelData(0), step = Math.max(1, Math.floor(ch.length / n)), out: number[] = [];
        for (let i = 0; i < n; i++) { let mx = 0; for (let j = i * step; j < Math.min(ch.length, (i + 1) * step); j += 8) mx = Math.max(mx, Math.abs(ch[j])); out.push(mx); }
        if (!dead) setPeaks(out);   // raw 0…1 amplitudes; callers scale them
      } catch { /* no waveform: the scrub bar still works */ }
      finally { ctx?.close().catch(() => {}); }
    })();
    return () => { dead = true; };
  }, [url]);
  return peaks;
}

function PlayerCard({ m, media, src, audioSrc, t, setT, live, segs, speakers, seek }: any) {
  const rawPeaks = usePeaks(audioSrc || (m.video_file ? null : src));
  const base = `/api/meetings/${m.id}/files/`;
  const micPeaks = usePeaks(m.source === "local" ? base + "mic.flac" : null);
  const sysPeaks = usePeaks(m.source === "local" ? base + "system.flac" : null);
  const peaks = rawPeaks && (() => { const top = Math.max(...rawPeaks, 0.001); return rawPeaks.map(v => v / top); })();
  const abs = (a: number[] | null) => a && a.map(v => Math.min(1, v * 2));   // tracks share one scale so a quiet mic looks quiet
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [vol, setVol] = useState(0.8);
  const [dur, setDur] = useState(m.duration_sec || 0);
  const total = dur || m.duration_sec || 1;
  const el = media.current as HTMLMediaElement | null;
  useEffect(() => { if (el) { el.playbackRate = rate; el.volume = vol; } }, [rate, vol, el, src]);
  const toggle = () => { if (!el) return; el.paused ? el.play().catch(() => {}) : el.pause(); };
  const jump = (d: number) => { if (el) el.currentTime = Math.min(total, Math.max(0, el.currentTime + d)); };

  const [isDragging, setIsDragging] = useState(false);
  const isDraggingRef = useRef(false);
  const wasPlayingRef = useRef(false);
  const activeTargetRef = useRef<HTMLElement | null>(null);

  const getTimeFromPointer = (clientX: number, target: HTMLElement) => {
    const r = target.getBoundingClientRect();
    if (r.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    return ratio * total;
  };

  const startScrub = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const target = e.currentTarget;
    activeTargetRef.current = target;
    const wasPlaying = el ? !el.paused : false;
    wasPlayingRef.current = wasPlaying;
    if (el && wasPlaying) el.pause();
    isDraggingRef.current = true;
    setIsDragging(true);

    const time = getTimeFromPointer(e.clientX, target);
    setT(time);
    if (el) el.currentTime = time;
  };

  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e: PointerEvent) => {
      if (!activeTargetRef.current) return;
      const time = getTimeFromPointer(e.clientX, activeTargetRef.current);
      setT(time);
      if (el) el.currentTime = time;
    };
    const onUp = () => {
      isDraggingRef.current = false;
      setIsDragging(false);
      activeTargetRef.current = null;
      if (wasPlayingRef.current && el) {
        el.play().catch(() => {});
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [isDragging, total, el, setT]);

  const onWheel = (e: React.WheelEvent<HTMLElement>) => {
    e.preventDefault();
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (delta === 0) return;
    const dir = delta > 0 ? 1 : -1;
    const nextTime = Math.max(0, Math.min(total, (el?.currentTime ?? t) + dir * 2));
    setT(nextTime);
    if (el) el.currentTime = nextTime;
  };

  const pct = Math.min(100, (t / total) * 100);
  const topics: any[] = m.summary?.topics || [];
  // as many bars as fit (one per 4 px): a fixed count collapses to zero-width bars in a narrow card
  const wrap = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(120);
  useEffect(() => {
    const e = wrap.current; if (!e) return;
    const f = () => setCols(Math.max(20, Math.floor(e.clientWidth / 4)));
    f(); const ro = new ResizeObserver(f); ro.observe(e); return () => ro.disconnect();
  }, [src]);
  const fit = (raw: number[]) => Array.from({ length: cols }, (_, i) => { const a = Math.floor(i * raw.length / cols), b = Math.max(a + 1, Math.floor((i + 1) * raw.length / cols)); let mx = 0; for (let j = a; j < b; j++) mx = Math.max(mx, raw[j]); return mx; });
  const bars = fit(peaks || Array.from({ length: 400 }, () => 0.12));
  const tracks = [{ name: "Microphone", sub: "mic.flac", peaks: abs(micPeaks), color: "var(--accent)" }, { name: "System audio", sub: "system.flac", peaks: abs(sysPeaks), color: "var(--blue)" }].filter(x => x.peaks);
  const mediaProps = {
    ref: media,
    src: src || undefined,
    onTimeUpdate: (e: any) => {
      if (!isDraggingRef.current) setT(e.currentTarget.currentTime);
    },
    onLoadedMetadata: (e: any) => setDur(e.currentTarget.duration || 0),
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
  };
  return (
    <div className="rounded-xl border border-line-subtle bg-panel overflow-hidden">
      {src && m.video_file && <video {...mediaProps} onClick={toggle} className="w-full aspect-video bg-black cursor-pointer" />}
      {src && !m.video_file && <audio {...mediaProps} className="hidden" />}
      {!src && <div className="aspect-[16/6] grid place-items-center text-mute text-sm bg-bg/40">{live ? "Recording in progress — the recording appears when the meeting ends." : "No recording"}</div>}
      {src && (
        <div className="p-5 space-y-4">
          <div className="grid gap-4 md:grid-cols-[170px_minmax(0,1fr)] items-center">
            <div>
              <div className="text-[14px] font-semibold">Combined mix</div>
              <div className="text-[12px] text-faint">{m.video_file ? "Recording · audio + video" : "Playback track"}</div>
              <div className="mt-3 font-mono text-[26px] tabular-nums">{hms(t)}<span className="text-[13px] text-faint"> / {hms(total)}</span></div>
            </div>
            <div className="min-w-0">
              {topics.length > 0 && (
                <div className="relative h-7 mb-2">{topics.map((tp, i) => { const a = toSecs(tp.start), b = topics[i + 1] ? toSecs(topics[i + 1].start) : total; const on = t >= a && t < b;
                  return <button key={i} onClick={() => seek(a)} title={tp.title} className={cx("absolute top-0 h-full truncate rounded-md px-2 text-left text-[11.5px] cursor-pointer", on ? "bg-brand/20 text-brand-2" : "bg-panel-2 text-faint hover:text-ink")} style={{ left: `${(a / total) * 100}%`, width: `calc(${((b - a) / total) * 100}% - 3px)` }}>{tp.title}</button>; })}</div>
              )}
              <div
                ref={wrap}
                className="relative h-[72px] cursor-pointer select-none touch-none group"
                onPointerDown={startScrub}
                onWheel={onWheel}
              >
                <div className="absolute inset-0 flex items-center gap-[2px]">
                  {bars.map((v, i) => <span key={i} className="flex-1 min-w-[1px] rounded-full" style={{ height: `${Math.max(6, v * 100)}%`, background: i / bars.length * 100 <= pct ? "var(--accent)" : "var(--panel-3)" }} />)}
                </div>
                <span className="absolute top-0 bottom-0 w-px bg-bad" style={{ left: `${pct}%` }} />
              </div>
              <div
                className="relative py-2 -my-1 cursor-pointer select-none touch-none group"
                onPointerDown={startScrub}
                onWheel={onWheel}
              >
                <div className="h-1.5 group-hover:h-2 transition-all rounded-full bg-panel-3 overflow-hidden">
                  <div className="h-full bg-brand rounded-full" style={{ width: `${pct}%` }} />
                </div>
                <div
                  className={cx(
                    "absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-3.5 rounded-full bg-white shadow-md ring-2 ring-brand-2 pointer-events-none transition-transform duration-75",
                    isDragging ? "scale-125 opacity-100" : "scale-100 opacity-90 group-hover:scale-110 group-hover:opacity-100"
                  )}
                  style={{ left: `${pct}%` }}
                />
              </div>
            </div>
          </div>
          {tracks.length > 0 && (
            <div className="space-y-2">
              {tracks.map(tr => (
                <div key={tr.name} className="grid gap-4 md:grid-cols-[170px_minmax(0,1fr)] items-center">
                  <div className="rounded-lg bg-panel-2 px-3 py-2"><div className="flex items-center gap-2 text-[12.5px] font-semibold"><span className="w-[3px] h-4 rounded-full" style={{ background: tr.color }} />{tr.name}</div><div className="text-[11px] text-faint mt-0.5">{tr.sub}</div></div>
                  <div
                    className="relative h-11 min-w-0 cursor-pointer select-none touch-none"
                    onPointerDown={startScrub}
                    onWheel={onWheel}
                  >
                    <div className="absolute inset-0 flex items-center gap-[2px]">{fit(tr.peaks!).map((v, i) => <span key={i} className="flex-1 min-w-[1px] rounded-full" style={{ height: `${Math.max(5, v * 100)}%`, background: i / cols * 100 <= pct ? tr.color : "var(--panel-3)", opacity: i / cols * 100 <= pct ? 1 : 0.8 }} />)}</div>
                    <span className="absolute top-0 bottom-0 w-px bg-bad" style={{ left: `${pct}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-line-subtle">
            <select value={rate} onChange={e => setRate(Number(e.target.value))} className="h-9 rounded-lg border border-line-subtle bg-panel-2 px-2 font-mono text-[13px] outline-none">
              {[0.75, 1, 1.25, 1.5, 2].map(r => <option key={r} value={r}>{r}×</option>)}
            </select>
            <span className="flex-1" />
            <button onClick={() => jump(-10)} className="size-10 grid place-items-center rounded-full text-mute hover:text-ink hover:bg-panel-2 cursor-pointer" aria-label="Back 10 seconds"><RotateCcw className="size-[18px]" /></button>
            <button onClick={toggle} className="size-12 grid place-items-center rounded-full bg-ink text-bg cursor-pointer" aria-label={playing ? "Pause" : "Play"}>{playing ? <Pause className="size-5 fill-current" /> : <Play className="size-5 fill-current ml-0.5" />}</button>
            <button onClick={() => jump(10)} className="size-10 grid place-items-center rounded-full text-mute hover:text-ink hover:bg-panel-2 cursor-pointer" aria-label="Forward 10 seconds"><RotateCw className="size-[18px]" /></button>
            <span className="flex-1" />
            <Volume2 className="size-4 text-mute" />
            <input type="range" min={0} max={1} step={0.01} value={vol} onChange={e => setVol(Number(e.target.value))} className="w-28 accent-[var(--accent)]" aria-label="Volume" />
            <span className="w-9 text-right font-mono text-[12px] text-faint">{Math.round(vol * 100)}%</span>
          </div>
        </div>
      )}
    </div>
  );
}

function Chapters({ m, seek, t }: { m: any; seek: (s: number) => void; t: number }) {
  const topics: any[] = m.summary?.topics || [];
  const [marks, setMarks] = useState<any[]>([]);
  useEffect(() => { fetch(`/api/meetings/${m.id}/files/markers.json`).then(r => r.ok ? r.json() : []).then(setMarks).catch(() => {}); }, [m.id]);
  const items = [...topics.map(tp => ({ at: toSecs(tp.start), label: tp.title, kind: "chapter" as const })), ...marks.map(x => ({ at: x.t as number, label: x.text as string, kind: x.kind as "marker" | "note" }))].sort((a, b) => a.at - b.at);
  return (
    <section className="min-w-0">
      <div className="flex items-baseline gap-3 mb-3"><h2 className="text-[15px] font-semibold">Chapters &amp; markers</h2>{items.length > 0 && <span className="text-[13px] text-faint">{topics.length} chapter{topics.length === 1 ? "" : "s"}{marks.length ? `, ${marks.length} marker${marks.length === 1 ? "" : "s"}` : ""}</span>}</div>
      {items.length === 0 ? <div className="rounded-[10px] border border-line-subtle bg-panel px-4 py-6 text-[13px] text-mute">Chapters appear here once the notes are generated.</div> : (
        <div>
          {items.map((it, i) => { const nxt = items[i + 1]?.at ?? Infinity; const on = t >= it.at && t < nxt;
            return (
              <button key={i} onClick={() => seek(it.at)} className={cx("w-full flex items-center gap-4 rounded-lg px-3 h-[50px] text-left cursor-pointer", on ? "bg-panel-2" : "hover:bg-panel-2/60")}>
                <span className={cx("w-14 font-mono text-[13px]", it.kind === "chapter" ? (on ? "text-brand-2" : "text-faint") : "text-warn")}>{hms(it.at)}</span>
                {it.kind === "chapter" ? <ListTree className="size-3.5 text-faint shrink-0" /> : it.kind === "note" ? <FileText className="size-3.5 text-faint shrink-0" /> : <Bookmark className="size-3.5 text-faint shrink-0" />}
                <span className="flex-1 truncate text-[14px]">{it.kind === "chapter" ? it.label : `${it.kind === "note" ? "Note" : "Marker"} · “${it.label}”`}</span>
                {on && <Play className="size-3 text-brand-2 fill-current" />}
              </button>
            ); })}
        </div>
      )}
    </section>
  );
}

function FileDetails({ m, src }: { m: any; src: string | null }) {
  const [size, setSize] = useState<number | null>(null);
  useEffect(() => { setSize(null); if (!src) return; fetch(src, { method: "HEAD" }).then(r => setSize(Number(r.headers.get("content-length") || 0) || null)).catch(() => {}); }, [src]);
  const rows: [string, string][] = [
    ["Size", size ? `${(size / 1e6).toFixed(1)} MB` : "—"],
    ["Duration", m.duration_sec ? hms(m.duration_sec) : "—"],
    ["Format", (m.video_file || m.audio_file || "—").split(".").pop()?.toUpperCase() || "—"],
    ["Tracks", m.source === "local" ? "2 (mic + system)" : m.source === "bot" ? "Combined (bot)" : "1"],
    ["Recorded", fmtWhen(m.started_at || m.created_at)],
    ["Language", m.language ? LANG[m.language] || m.language : "—"],
    ["Engine", m.engines ? Object.keys(m.engines).map((e: string) => ENGINE[e] || e).join(", ") : "—"],
  ];
  return (
    <aside className="rounded-xl border border-line-subtle bg-panel p-5 h-fit">
      <h3 className="text-[15px] font-semibold mb-3">File details</h3>
      <dl className="space-y-2.5 text-[13px]">{rows.map(([k, v]) => <div key={k} className="flex gap-3"><dt className="w-20 text-faint shrink-0">{k}</dt><dd className="font-mono text-[12.5px] break-words">{v}</dd></div>)}</dl>
    </aside>
  );
}

function VideoCard({ m, media, src, t, setT, seek }: any) {
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [vol, setVol] = useState(1);
  const [audioOnly, setAudioOnly] = useState(false);
  const [dur, setDur] = useState(m.duration_sec || 0);
  const total = dur || m.duration_sec || 1;
  const el = media.current as HTMLVideoElement | null;
  useEffect(() => { if (el) { el.playbackRate = rate; el.volume = vol; } }, [rate, vol, el, src]);
  const toggle = () => { if (el) (el.paused ? el.play().catch(() => {}) : el.pause()); };
  const jump = (d: number) => { if (el) el.currentTime = Math.min(total, Math.max(0, el.currentTime + d)); };
  const topics: any[] = m.summary?.topics || [];
  const chapters = topics.length ? topics.map((tp, i) => ({ a: toSecs(tp.start), b: topics[i + 1] ? toSecs(topics[i + 1].start) : total, title: tp.title as string })) : [{ a: 0, b: total, title: "" }];
  const lead = chapters[0].a > 0;
  if (lead) chapters.unshift({ a: 0, b: chapters[0].a, title: "" });
  const ci = Math.max(0, chapters.findIndex(c => t >= c.a && t < c.b));
  const next = chapters[ci + 1];
  const speeds = [0.75, 1, 1.25, 1.5, 2];
  const ctl = "size-9 grid place-items-center rounded-lg text-mute hover:text-ink hover:bg-panel-2 cursor-pointer";

  const [isDragging, setIsDragging] = useState(false);
  const isDraggingRef = useRef(false);
  const wasPlayingRef = useRef(false);
  const barRef = useRef<HTMLDivElement>(null);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number | null>(null);

  const getTimeFromPointer = (clientX: number) => {
    if (!barRef.current) return 0;
    const rect = barRef.current.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * total;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const wasPlaying = el ? !el.paused : false;
    wasPlayingRef.current = wasPlaying;
    if (el && wasPlaying) el.pause();
    isDraggingRef.current = true;
    setIsDragging(true);

    const time = getTimeFromPointer(e.clientX);
    setT(time);
    if (el) el.currentTime = time;
  };

  useEffect(() => {
    if (!isDragging) return;

    const onPointerMove = (e: PointerEvent) => {
      const time = getTimeFromPointer(e.clientX);
      setT(time);
      if (el) el.currentTime = time;
    };

    const onPointerUp = () => {
      isDraggingRef.current = false;
      setIsDragging(false);
      if (wasPlayingRef.current && el) {
        el.play().catch(() => {});
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [isDragging, total, el, setT]);

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!barRef.current) return;
    const rect = barRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverTime(ratio * total);
    setHoverX(ratio * 100);
  };

  const onPointerLeave = () => {
    setHoverTime(null);
    setHoverX(null);
  };

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (delta === 0) return;
    const dir = delta > 0 ? 1 : -1;
    const nextTime = Math.max(0, Math.min(total, (el?.currentTime ?? t) + dir * 2));
    setT(nextTime);
    if (el) el.currentTime = nextTime;
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      jump(-5);
    } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      jump(5);
    } else if (e.key === " " || e.key === "k") {
      e.preventDefault();
      toggle();
    }
  };

  return (
    <div className="rounded-xl border border-line-subtle bg-panel overflow-hidden">
      <div className="p-3">
        {src ? (
          <video
            ref={media}
            src={src}
            onClick={toggle}
            onTimeUpdate={e => {
              if (!isDraggingRef.current) setT(e.currentTarget.currentTime);
            }}
            onLoadedMetadata={e => setDur(e.currentTarget.duration || 0)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            className={cx("w-full rounded-lg bg-black cursor-pointer", audioOnly ? "h-0 opacity-0 pointer-events-none" : "aspect-video")}
          />
        ) : (
          <div className="aspect-video grid place-items-center rounded-lg bg-bg/60 text-mute text-sm">No recording</div>
        )}
        {audioOnly && (
          <div className="grid place-items-center h-40 rounded-lg bg-bg/60 text-mute">
            <div className="text-center">
              <AudioLines className="size-8 mx-auto text-brand-2" />
              <div className="text-[13px] mt-2">Audio only · {m.title}</div>
            </div>
          </div>
        )}
      </div>
      <div className="px-5 pb-4 space-y-3">
        <div>
          <div
            ref={barRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerLeave={onPointerLeave}
            onWheel={onWheel}
            onKeyDown={onKeyDown}
            tabIndex={0}
            role="slider"
            aria-label="Video scrubber"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={Math.round(t)}
            aria-valuetext={hms(t)}
            className="group relative py-2.5 -my-2 cursor-pointer select-none touch-none outline-none"
          >
            {/* Hover tooltip */}
            {hoverTime !== null && hoverX !== null && !isDragging && (
              <div
                className="absolute -top-7 -translate-x-1/2 pointer-events-none px-2 py-0.5 rounded bg-panel-2 border border-line text-[11.5px] font-mono text-ink shadow-lg whitespace-nowrap z-20 flex items-center gap-1.5"
                style={{ left: `${Math.min(95, Math.max(5, hoverX))}%` }}
              >
                <span className="text-brand-2 font-semibold">{hms(hoverTime)}</span>
                {(() => {
                  const hc = chapters.find(c => hoverTime >= c.a && hoverTime < c.b);
                  return hc?.title ? <span className="text-mute truncate max-w-[200px]">· {hc.title}</span> : null;
                })()}
              </div>
            )}

            {/* Chapters track */}
            <div className="flex gap-1 h-1.5 group-hover:h-2 transition-all duration-150 rounded-full overflow-hidden bg-panel-3">
              {chapters.map((c, i) => {
                const fill = Math.min(1, Math.max(0, (t - c.a) / Math.max(0.001, c.b - c.a)));
                const hoverFill = hoverTime !== null ? Math.min(1, Math.max(0, (hoverTime - c.a) / Math.max(0.001, c.b - c.a))) : 0;
                return (
                  <div
                    key={i}
                    title={c.title}
                    className="relative h-full bg-panel-3 rounded-full overflow-hidden"
                    style={{ flex: Math.max(1, c.b - c.a) }}
                  >
                    {/* Hover ghost preview */}
                    {hoverTime !== null && !isDragging && (
                      <div
                        className="absolute inset-y-0 left-0 bg-brand/35 rounded-full pointer-events-none"
                        style={{ width: `${hoverFill * 100}%` }}
                      />
                    )}
                    {/* Played fill */}
                    <div
                      className="relative h-full bg-brand rounded-full pointer-events-none"
                      style={{ width: `${fill * 100}%` }}
                    />
                  </div>
                );
              })}
            </div>

            {/* Scrubber thumb / handle */}
            <div
              className={cx(
                "absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-3.5 rounded-full bg-white shadow-md ring-2 ring-brand-2 pointer-events-none transition-transform duration-75",
                isDragging ? "scale-125 opacity-100" : "scale-100 opacity-90 group-hover:scale-110 group-hover:opacity-100"
              )}
              style={{ left: `${Math.min(100, Math.max(0, (t / total) * 100))}%` }}
            />
          </div>

          <div className="mt-1 flex items-center justify-between gap-4 text-[12.5px] text-mute">
            <span className="truncate">{chapters[ci]?.title ? `Chapter ${ci + (lead ? 0 : 1)} · ${chapters[ci].title}` : ""}</span>
            {next?.title && <span className="truncate text-faint">Next: {next.title} at {hms(next.a)}</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={toggle} className="size-11 grid place-items-center rounded-full bg-ink text-bg cursor-pointer" aria-label={playing ? "Pause" : "Play"}>{playing ? <Pause className="size-5 fill-current" /> : <Play className="size-5 fill-current ml-0.5" />}</button>
          <button onClick={() => jump(-10)} className={ctl} aria-label="Back 10 seconds"><RotateCcw className="size-[18px]" /></button>
          <button onClick={() => jump(10)} className={ctl} aria-label="Forward 10 seconds"><RotateCw className="size-[18px]" /></button>
          <button onClick={() => setVol(v => (v > 0 ? 0 : 1))} className={ctl} aria-label="Mute">{vol > 0 ? <Volume2 className="size-[18px]" /> : <VolumeX className="size-[18px]" />}</button>
          <span className="ml-1 font-mono text-[14px] tabular-nums">{hms(t)} <span className="text-faint">/ {hms(total)}</span></span>
          <span className="flex-1" />
          <div className="inline-flex rounded-lg bg-panel-2 p-0.5">
            {([["Video", false, Video], ["Audio only", true, AudioLines]] as [string, boolean, any][]).map(([l, v, I]) => (
              <button key={l} onClick={() => setAudioOnly(v)} className={cx("h-8 inline-flex items-center gap-1.5 rounded-md px-3 text-[13px] cursor-pointer", audioOnly === v ? "bg-panel-3 text-ink" : "text-mute hover:text-ink")}><I className="size-3.5" />{l}</button>
            ))}
          </div>
          <button onClick={() => setRate(r => speeds[(speeds.indexOf(r) + 1) % speeds.length])} className="h-9 px-2.5 rounded-lg font-mono text-[13px] text-mute hover:text-ink hover:bg-panel-2 cursor-pointer" aria-label="Playback speed">{rate}×</button>
          <button onClick={() => el?.requestFullscreen?.()} className={ctl} aria-label="Fullscreen"><Maximize2 className="size-[18px]" /></button>
        </div>
      </div>
    </div>
  );
}
