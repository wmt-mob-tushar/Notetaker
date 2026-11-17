import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Circle, Mic, Monitor, Upload, Square, Users, Laptop, FileAudio, HardDrive, Activity, Sparkles, Languages, Speaker, Save, Pause, Play, Bookmark, FileText, Check } from "lucide-react";
import { api, useData, useEvents, clock } from "../api.ts";
import { Button, Toggle, Kbd, cx } from "../ui.tsx";

const BARS = 120;
const empty = () => Array<number>(BARS).fill(0);
/** dBFS (−60…0) → 0…1 */
const norm = (db?: number) => (db === undefined || db <= -60 ? 0 : Math.min(1, (db + 60) / 60));
const fmtDb = (db?: number) => (db === undefined || db <= -80 ? "silent" : `${Math.round(db)} dBFS`);

function Meter({ level, color }: { level: number; color: string }) {
  const n = 14, on = Math.round(level * n);
  return (
    <div className="flex flex-col-reverse gap-[2px] h-[72px] w-2.5" aria-hidden>
      {Array.from({ length: n }, (_, i) => <span key={i} className="flex-1 rounded-[1px]" style={{ background: i < on ? (i >= n - 2 ? "var(--error)" : i >= n - 4 ? "var(--warning)" : color) : "var(--panel-3)" }} />)}
    </div>
  );
}

function Wave({ levels, className, color }: { levels: number[]; className?: string; color: string | ((i: number) => string) }) {
  return (
    <div className={cx("flex items-center gap-[2px]", className)}>
      {levels.map((v, i) => <span key={i} className="flex-1 min-w-[1px] rounded-full" style={{ height: `${Math.max(3, v * 100)}%`, background: typeof color === "function" ? color(i) : color, opacity: 0.4 + 0.6 * (i / levels.length) }} />)}
    </div>
  );
}

function Stat({ icon: I, k, v, ok = true }: { icon: any; k: string; v: string; ok?: boolean }) {
  return (
    <div className="flex items-start gap-3 px-4 py-3.5">
      <I className="size-4 text-faint mt-0.5 shrink-0" />
      <div className="min-w-0"><div className="text-[12px] text-faint">{k}</div><div className="flex items-center gap-1.5 text-[13px] font-medium truncate"><span className={cx("size-1.5 rounded-full", ok ? "bg-ok" : "bg-warn")} />{v}</div></div>
    </div>
  );
}

function Source({ icon: I, tone, name, live, db, levels, device }: { icon: any; tone: string; name: string; live: boolean; db?: number; levels: number[]; device: string }) {
  const sil = db === undefined || db <= -80;
  return (
    <div className="rounded-[10px] border border-line-subtle bg-panel p-4 flex flex-col gap-3 md:flex-row md:items-center">
      <div className="md:w-[270px] shrink-0 space-y-2.5">
        <div className="flex items-center gap-3">
          <span className="size-9 rounded-lg grid place-items-center" style={{ background: `color-mix(in srgb, ${tone} 16%, transparent)`, color: tone }}><I className="size-[18px]" /></span>
          <div><div className="text-[14px] font-semibold">{name}</div>
            <div className={cx("flex items-center gap-1.5 text-[12px]", live ? "text-ok" : "text-faint")}><span className={cx("size-1.5 rounded-full", live ? "bg-ok" : "bg-faint")} />{live ? `${name === "Microphone" ? "Connected" : "Capturing"} · ${fmtDb(db)}` : "Idle"}</div></div>
        </div>
        <div className="h-9 rounded-lg border border-line-subtle bg-panel-2 px-3 flex items-center text-[12.5px] text-mute truncate" title={device}>{device}</div>
      </div>
      <div className="flex-1 min-w-0 h-[88px] rounded-lg bg-bg border border-line-subtle px-3 py-2 overflow-hidden">
        <Wave levels={levels.slice(-70)} color={tone} className="w-full h-full" />
      </div>
      <div className="flex items-end gap-3 md:w-[60px] justify-center"><Meter level={norm(db)} color={tone} /></div>
      {live && sil && <span className="sr-only">No signal</span>}
    </div>
  );
}

export default function Record({ toast, state }: { toast: (t: any) => void; state: any }) {
  const { data: dev } = useData<any>("/api/capture/devices", []);
  const [mode, setMode] = useState<"inperson" | "local">("local");
  const [title, setTitle] = useState("");
  const [mic, setMic] = useState(() => { try { return localStorage.getItem("wmt-mic") || ""; } catch { return ""; } });
  const [screen, setScreen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<null | "start" | "stop">(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<"transcript" | "markers">("transcript");
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [meterOn, setMeterOn] = useState(false);
  const [lv, setLv] = useState<{ mic?: number; monitor?: number }>({});
  const [hist, setHist] = useState({ mic: empty(), monitor: empty() });
  const [markers, setMarkers] = useState<any[]>([]);
  const [skipConfirm, setSkipConfirm] = useState(() => { try { return localStorage.getItem("wmt-skip-start-confirm") === "1"; } catch { return false; } });
  const cap = state?.capture;
  const fileRef = useRef<HTMLInputElement>(null);

  // server-side input levels (the browser microphone is never opened)
  useEvents((ev, d) => {
    if (ev !== "levels") return;
    setLv(d || {});
    setHist(h => ({ mic: [...h.mic.slice(1), norm(d?.mic)], monitor: [...h.monitor.slice(1), norm(d?.monitor)] }));
  });

  // timer: elapsed time is computed by the server (pauses excluded); tick locally between updates
  const capKey = cap ? `${cap.id}|${cap.paused}|${cap.elapsed}` : "";
  const [at, setAt] = useState(Date.now());
  useEffect(() => { setAt(Date.now()); }, [capKey]);
  const [, tick] = useState(0);
  useEffect(() => { if (!cap || cap.paused) return; const i = setInterval(() => tick(x => x + 1), 500); return () => clearInterval(i); }, [capKey]);
  const secs = cap ? Math.floor((cap.elapsed + (cap.paused ? 0 : Date.now() - at)) / 1000) : 0;

  // markers/notes of the running recording
  useEffect(() => {
    if (!cap) { setMarkers([]); return; }
    fetch(`/api/meetings/${cap.id}/files/markers.json`).then(r => r.ok ? r.json() : []).then(setMarkers).catch(() => {});
  }, [cap?.id, cap?.markers]);

  // idle meter switch → server
  useEffect(() => {
    if (cap) return;
    if (meterOn) api("/api/capture/meter", { body: { on: true, mode, mic: mic || undefined } }).catch(e => { setMeterOn(false); toast({ kind: "error", text: e.message }); });
    else api("/api/capture/meter", { body: { on: false } }).catch(() => {});
  }, [meterOn, mode, mic, !!cap]);
  useEffect(() => () => { api("/api/capture/meter", { body: { on: false } }).catch(() => {}); }, []);
  useEffect(() => { if (cap) setMeterOn(false); if (!cap) { setHist({ mic: empty(), monitor: empty() }); setLv({}); } }, [!!cap]);

  const requestStart = () => (skipConfirm ? start() : setDialog("start"));
  async function start() {
    setDialog(null); setErr(null); setBusy(true);
    try { await api("/api/capture/start", { body: { mode, title: title || undefined, mic: mic || undefined, screen } }); }
    catch (e: any) { setErr(e.message); }
    setBusy(false);
  }
  async function stop() {
    setDialog(null); setBusy(true);
    const r = await api("/api/capture/stop", { body: {} }).catch(e => toast({ kind: "error", text: e.message }));
    setBusy(false);
    if (r?.id) location.hash = `/meetings/${r.id}`;
  }
  const togglePause = () => api(cap?.paused ? "/api/capture/resume" : "/api/capture/pause", { body: {} }).catch(e => toast({ kind: "error", text: e.message }));
  const addMark = (kind: "marker" | "note", text = "") => api("/api/capture/marker", { body: { kind, text } }).then(setMarkers).catch(e => toast({ kind: "error", text: e.message }));
  async function upload(f: File) {
    const fd = new FormData();
    fd.append("file", f); fd.append("title", title || f.name.replace(/\.[^.]+$/, "")); fd.append("inperson", mode === "inperson" ? "1" : "0");
    setBusy(true);
    try { const r = await api("/api/upload", { body: fd }); location.hash = `/meetings/${r.id}`; } catch (e: any) { toast({ kind: "error", text: e.message }); }
    setBusy(false);
  }

  // "Start recording" in the top bar lands here with ?start=1
  const auto = useRef(false);
  useEffect(() => {
    if (auto.current || !location.hash.includes("start=1")) return;
    auto.current = true;
    history.replaceState(null, "", "#/record");
    if (!cap) requestStart();
  }, []);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement)?.tagName || "");
      if (cap && e.ctrlKey && e.key === ".") { e.preventDefault(); setDialog("stop"); }
      else if (cap && !typing && e.code === "Space" && !cap.screen) { e.preventDefault(); togglePause(); }
    };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  });

  const live = !!cap, paused = !!cap?.paused;
  const m = cap?.mode ?? mode;
  const metering = live || meterOn;
  const eng = state?.engines || {};
  const stt = eng.groq_turbo?.available ? "Groq turbo (cloud)" : eng.sarvam?.available ? "Sarvam (cloud)" : state?.models?.["parakeet-v2"] ? "Parakeet v2 · on-device" : state?.models?.whisper ? "Whisper · on-device" : "No engine installed";
  const sttOk = !!(eng.groq_turbo?.available || eng.sarvam?.available || state?.models?.["parakeet-v2"] || state?.models?.whisper);
  const micName = mic || dev?.defaultSource || "System default microphone";
  const sysName = dev?.defaultSink ? `${dev.defaultSink}.monitor` : "Default output monitor";
  const tracks = m === "local" ? 2 : 1;
  const free = state?.disk?.free as number | undefined;
  const lowDisk = free !== undefined && free < 5e9;
  const gb = (b: number) => `${(b / 1e9).toFixed(b < 1e10 ? 1 : 0)} GB`;
  const minsLeft = free ? Math.floor(free / (0.5e6 * tracks)) : 0;   // FLAC mono ≈ 0.5 MB/min/track
  const mixLevels = hist.mic.map((v, i) => Math.max(v, m === "local" ? hist.monitor[i] : 0));

  return (
    <div className="fade-in -mx-4 md:-mx-10 -my-6 md:-my-8">
      <div className="flex flex-wrap items-center gap-3 px-4 md:px-10 py-4 border-b border-line-subtle">
        {live ? <div className="h-10 rounded-lg border border-line-subtle bg-panel px-4 grid place-items-center text-[15px] font-semibold">{cap.title || "Untitled recording"}</div>
          : <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Untitled recording" className="h-10 w-[min(360px,100%)] rounded-lg border border-line-subtle bg-panel px-4 text-[15px] font-semibold outline-none focus:border-brand/60 placeholder:text-faint" />}
        <span className="h-8 inline-flex items-center gap-2 rounded-lg bg-panel-2 px-3 text-[12.5px] text-mute">{m === "local" ? <Laptop className="size-3.5" /> : <Users className="size-3.5" />}{m === "local" ? "Call on this computer · 2 tracks" : "In-person meeting · room mic"}</span>
        <span className="flex-1" />
        <div className={cx("h-10 inline-flex items-center gap-3 rounded-lg border px-4 font-mono", live && !paused ? "border-bad/40 bg-bad/10" : paused ? "border-warn/40 bg-warn/10" : "border-line-subtle bg-panel")}>
          <span className={cx("inline-flex items-center gap-2 text-[12px] font-semibold", live && !paused ? "text-bad" : paused ? "text-warn" : "text-faint")}>
            {paused ? <Pause className="size-3.5 fill-current" /> : <span className={cx("size-2 rounded-full", live ? "bg-bad pulse-dot" : "bg-faint")} />}{paused ? "PAUSED" : live ? "REC" : "READY"}</span>
          <span className="w-px h-5 bg-line" /><span className="text-[17px] tabular-nums">{clock(secs)}</span>
        </div>
      </div>

      <div className="grid xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="px-4 md:px-10 py-6 space-y-6 min-w-0">
          {err && <Alert tone="bad" icon={AlertTriangle} title="Couldn't start recording" onDismiss={() => setErr(null)}>{err}</Alert>}
          {lowDisk && <Alert tone="warn" icon={HardDrive} title="Low disk space" meta={`${gb(free!)} left`}>About {Math.floor(minsLeft / 60)} h {minsLeft % 60} min of audio remaining in {state?.disk?.dir}. Free up space before a long recording.</Alert>}
          {live && lv.monitor !== undefined && m === "local" && lv.monitor <= -80 && secs > 8 && !paused && <Alert tone="warn" icon={Speaker} title="No system audio so far">Nothing is playing through your speakers (or the output device changed). Only your microphone is being heard so far; other participants may not be captured.</Alert>}

          {!live && (
            <div className="grid sm:grid-cols-2 gap-3">
              {[
                { k: "local", icon: Laptop, title: "Call on this computer", text: "Your mic and the system audio as two tracks: “Me” vs “Others”. Works with any app." },
                { k: "inperson", icon: Users, title: "In-person meeting", text: "Room microphone. Speakers are separated automatically (Speaker 1, 2…)." },
              ].map(o => (
                <button key={o.k} onClick={() => setMode(o.k as any)} className={cx("text-left rounded-[10px] border p-4 transition-colors cursor-pointer", mode === o.k ? "border-brand/50 bg-brand/12" : "border-line-subtle bg-panel hover:border-line")}>
                  <o.icon className={cx("size-5", mode === o.k ? "text-brand-2" : "text-mute")} />
                  <div className="text-[13px] font-semibold mt-2.5">{o.title}</div>
                  <div className="text-[12px] text-mute mt-1">{o.text}</div>
                </button>
              ))}
            </div>
          )}

          <div className="rounded-[10px] border border-line-subtle bg-panel p-5">
            <div className="flex flex-wrap items-center gap-3 mb-3 text-[14px]">
              <b className="font-semibold">Combined mix</b>
              <span className="inline-flex items-center gap-1.5 text-[12.5px] text-mute"><span className="size-2 rounded-sm bg-brand" />Microphone</span>
              {m === "local" && <span className="inline-flex items-center gap-1.5 text-[12.5px] text-mute"><span className="size-2 rounded-sm bg-info" />System audio</span>}
              <span className="flex-1" />
              <span className="font-mono text-[12px] text-faint">{m === "local" ? "FLAC · 2 tracks" : "FLAC · 1 track"}</span>
              {!live && <Button size="sm" variant={meterOn ? "primary" : "outline"} onClick={() => setMeterOn(v => !v)}><Mic className="size-3.5" />{meterOn ? "Stop level check" : "Check input levels"}</Button>}
            </div>
            <div className="relative h-[190px] rounded-lg bg-bg border border-line-subtle p-3">
              <Wave levels={mixLevels} className="h-full" color={i => (m === "local" && hist.monitor[i] > hist.mic[i] ? "var(--blue)" : "var(--accent)")} />
              {metering && <span className="absolute top-2 bottom-2 right-3 w-px bg-bad" />}
            </div>
            {!metering && <p className="mt-2 text-[12px] text-faint">Levels appear while recording. Use “Check input levels” to test before you start.</p>}
          </div>

          <div>
            <div className="mb-3 flex items-baseline gap-3"><h2 className="text-[15px] font-semibold">Sources</h2><span className="text-[13px] text-faint">{m === "local" ? "Recorded as separate tracks · mixed for playback" : "Room microphone · speakers separated afterwards"}</span></div>
            <div className="space-y-3">
              <Source icon={Mic} tone="var(--accent)" name="Microphone" live={metering} db={lv.mic} levels={hist.mic} device={micName} />
              {m === "local" && <Source icon={Speaker} tone="var(--blue)" name="System audio" live={metering} db={lv.monitor} levels={hist.monitor} device={sysName} />}
            </div>
            {!live && (
              <div className="mt-4 grid sm:grid-cols-2 gap-3">
                <label className="block"><div className="text-[12px] text-faint mb-1.5">Microphone device</div>
                  <select value={mic} onChange={e => setMic(e.target.value)} className="w-full h-9 rounded-lg border border-line bg-panel-2 px-3 text-sm outline-none focus:border-brand/60">
                    <option value="">System default</option>{dev?.mics?.map((x: string) => <option key={x} value={x}>{x}</option>)}
                  </select></label>
                {m === "local" && (
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-line-subtle bg-panel px-3 py-2">
                    <div className="flex gap-2.5 items-center"><Monitor className="size-4 text-mute" /><div><div className="text-[13px] font-medium">Also record the screen</div><div className="text-[11px] text-faint">X11 only · disables pause</div></div></div>
                    <Toggle checked={screen} onChange={setScreen} label="Record screen" />
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 rounded-[10px] border border-line-subtle bg-panel divide-x divide-y lg:divide-y-0 divide-line-subtle overflow-hidden">
            <Stat icon={Activity} k="Recording engine" v={paused ? "Paused" : live ? `Active · ${tracks} track${tracks > 1 ? "s" : ""}` : "Idle"} ok={live && !paused} />
            <Stat icon={HardDrive} k="Local storage" v={free !== undefined ? `${gb(free)} free` : "~/WMT-Notetaker/meetings"} ok={!lowDisk} />
            <Stat icon={Save} k="Autosave" v={live ? "Saving continuously" : "On while recording"} />
            <Stat icon={FileAudio} k="Output file" v={m === "local" && screen ? "MP4 + FLAC tracks" : `FLAC · ${tracks} track${tracks > 1 ? "s" : ""}`} />
          </div>

          <div className="sticky bottom-4 z-10 rounded-[10px] border border-line bg-panel p-4 shadow-[0_-8px_24px_-12px_rgba(0,0,0,.6)]">
            <div className="flex flex-wrap items-center justify-center gap-3">
              {live ? (
                <>
                  <Button variant="outline" onClick={() => addMark("marker")}><Bookmark className="size-4" />Marker</Button>
                  <Button variant={noteOpen ? "primary" : "outline"} onClick={() => setNoteOpen(v => !v)}><FileText className="size-4" />Note</Button>
                  <span className="w-6" />
                  {!cap.screen && <button onClick={togglePause} className={cx("size-14 grid place-items-center rounded-full border cursor-pointer", paused ? "bg-brand border-brand text-white" : "border-line bg-panel-2 text-ink hover:bg-panel-3")} aria-label={paused ? "Resume" : "Pause"}>{paused ? <Play className="size-6 fill-current ml-0.5" /> : <Pause className="size-6 fill-current" />}</button>}
                  <button onClick={() => setDialog("stop")} disabled={busy} className="size-[72px] grid place-items-center rounded-full bg-bad text-white hover:brightness-110 cursor-pointer disabled:opacity-50" aria-label="Stop recording"><Square className="size-7 fill-current" /></button>
                  <span className="w-6" />
                  <span className="hidden md:flex items-center gap-2 text-[12px] text-faint">{!cap.screen && <><Kbd>Space</Kbd>{paused ? "Resume" : "Pause"}</>}<Kbd>Ctrl+.</Kbd>Stop</span>
                </>
              ) : (
                <>
                  <Button variant="outline" className="h-11" onClick={() => fileRef.current?.click()}><Upload className="size-4" />Upload a recording</Button>
                  <button onClick={requestStart} disabled={busy} className="h-14 px-8 inline-flex items-center gap-3 rounded-full bg-bad text-white font-semibold hover:brightness-110 cursor-pointer disabled:opacity-50"><Circle className="size-4 fill-current" />Start recording</button>
                </>
              )}
              <input ref={fileRef} type="file" accept="audio/*,video/*" className="hidden" onChange={e => e.target.files?.[0] && upload(e.target.files[0])} />
            </div>
            {live && noteOpen && (
              <form className="mt-4 flex gap-2" onSubmit={e => { e.preventDefault(); addMark("note", note); setNote(""); setNoteOpen(false); }}>
                <input autoFocus value={note} onChange={e => setNote(e.target.value)} placeholder="Type a note for this moment…" className="flex-1 h-10 rounded-lg border border-line bg-panel-2 px-3 text-sm outline-none focus:border-brand/60" />
                <Button variant="primary"><Check className="size-4" />Add note</Button>
              </form>
            )}
            {paused && <p className="mt-3 text-center text-[12px] text-faint">While paused nothing is written to disk. Paused time is cut from the recording.</p>}
          </div>
        </div>

        <aside className="border-t xl:border-t-0 xl:border-l border-line-subtle min-w-0">
          <div className="flex items-center gap-1 px-5 py-3 border-b border-line-subtle">
            {(["transcript", "markers"] as const).map(t => <button key={t} onClick={() => setTab(t)} className={cx("h-8 rounded-lg px-3 text-[13px] font-medium cursor-pointer", tab === t ? "bg-panel-2 text-ink" : "text-mute hover:text-ink")}>{t === "transcript" ? "Live transcript" : `Markers${markers.length ? ` · ${markers.length}` : ""}`}</button>)}
          </div>
          {tab === "transcript" ? (
            <div className="px-5 py-8 text-center border-b border-line-subtle">
              <div className="size-10 mx-auto rounded-[10px] bg-panel-2 grid place-items-center text-mute mb-3"><Languages className="size-5" /></div>
              <div className="text-[13px] font-semibold">{live ? (paused ? "Paused" : "Recording…") : "Transcript appears after you stop"}</div>
              <p className="text-[12px] text-mute mt-1 max-w-[260px] mx-auto">The transcript, speakers, summary, MOM and action items are produced when the recording ends.</p>
            </div>
          ) : (
            <div className="px-5 py-4 border-b border-line-subtle min-h-[180px]">
              {markers.length === 0 ? <p className="text-[12.5px] text-mute py-6 text-center">{live ? "Use Marker or Note to flag a moment while recording." : "Markers and notes you add while recording appear here."}</p> :
                markers.map((x, i) => <div key={i} className="flex gap-3 py-2 text-[13px]"><span className="font-mono text-[12px] text-brand-2 w-12 shrink-0">{clock(x.t)}</span>{x.kind === "note" ? <FileText className="size-3.5 mt-0.5 text-faint" /> : <Bookmark className="size-3.5 mt-0.5 text-faint" />}<span className="flex-1">{x.text}</span></div>)}
            </div>
          )}
          <div className="px-5 py-5 space-y-4">
            <div className="flex items-center gap-2"><Sparkles className="size-4 text-mute" /><h3 className="flex-1 text-[15px] font-semibold">AI processing</h3><span className={cx("inline-flex h-[22px] items-center rounded-full px-2 text-[11.5px] font-medium", sttOk ? "bg-ok/12 text-ok" : "bg-warn/12 text-warn")}>{sttOk ? "Ready" : "Setup needed"}</span></div>
            {[
              { k: "Transcription", v: stt, ok: sttOk },
              { k: "Language", v: "Detected per recording · override in Settings", ok: true },
              { k: "Speaker separation", v: m === "local" ? "Me vs Others (2 tracks)" : "Automatic (Speaker 1, 2…)", ok: true },
              { k: "Summary & actions", v: state?.claude ? "Claude Code · generated after stop" : "claude CLI not found", ok: !!state?.claude },
            ].map(r => (
              <div key={r.k} className="flex gap-3"><span className={cx("size-1.5 rounded-full mt-1.5 shrink-0", r.ok ? "bg-ok" : "bg-warn")} /><div><div className="text-[12px] text-faint">{r.k}</div><div className="text-[13px] font-medium">{r.v}</div></div></div>
            ))}
          </div>
        </aside>
      </div>

      {dialog === "start" && (
        <Modal icon={Circle} title="Start recording this meeting?" onClose={() => setDialog(null)}
          text={`Your ${m === "local" ? "microphone and system audio will be recorded as separate tracks" : "room microphone will be recorded"}. Let participants know they're being recorded.`}
          rows={[["Microphone", micName], ...(m === "local" ? [["System audio", sysName]] : []), ["Saved to", "~/WMT-Notetaker/meetings"]] as [string, string][]}
          footer={<>
            <label className="mr-auto flex items-center gap-2 whitespace-nowrap text-[12.5px] text-mute cursor-pointer"><input type="checkbox" checked={skipConfirm} onChange={e => { setSkipConfirm(e.target.checked); try { localStorage.setItem("wmt-skip-start-confirm", e.target.checked ? "1" : "0"); } catch {} }} />Don't ask again</label>
            <Button variant="outline" onClick={() => setDialog(null)}>Cancel</Button>
            <Button variant="primary" onClick={start}><Mic className="size-4" />Start recording</Button></>} />
      )}
      {dialog === "stop" && (
        <Modal icon={Square} tone="bad" title="Stop recording?" onClose={() => setDialog(null)}
          text="The recording will be finalized and saved locally. Transcription and the AI summary run afterwards."
          rows={[["Duration", clock(secs)], ["Tracks", `${tracks} (${m === "local" ? "mic + system" : "room mic"})`], ["After stop", state?.claude ? "Transcribe + summarize with Claude Code" : "Transcribe"]]}
          footer={<><Button variant="outline" onClick={() => setDialog(null)}>Keep recording</Button><Button variant="danger" loading={busy} onClick={stop}><Square className="size-3.5 fill-current" />Stop &amp; save</Button></>} />
      )}
    </div>
  );
}

function Alert({ tone, icon: I, title, meta, children, onDismiss }: { tone: "bad" | "warn"; icon: any; title: string; meta?: string; children: any; onDismiss?: () => void }) {
  return (
    <div className={cx("flex items-start gap-3 rounded-[10px] border px-4 py-3", tone === "bad" ? "border-bad/30 bg-bad/10" : "border-warn/30 bg-warn/10")}>
      <span className={cx("size-8 rounded-lg grid place-items-center shrink-0", tone === "bad" ? "bg-bad/15 text-bad" : "bg-warn/15 text-warn")}><I className="size-4" /></span>
      <div className="min-w-0 flex-1"><div className="text-[13.5px] font-semibold">{title}{meta && <span className="ml-2 font-mono text-[11px] text-warn">{meta}</span>}</div><div className="text-[12.5px] text-mute mt-0.5">{children}</div></div>
      {onDismiss && <Button size="sm" variant="outline" onClick={onDismiss}>Dismiss</Button>}
    </div>
  );
}

function Modal({ icon: I, tone, title, text, rows, footer, onClose }: { icon: any; tone?: "bad"; title: string; text: string; rows: [string, string][]; footer: any; onClose: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, []);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-[400px] rounded-xl border border-line bg-panel p-6 shadow-2xl fade-in" onClick={e => e.stopPropagation()}>
        <span className={cx("size-10 rounded-lg grid place-items-center mb-4", tone === "bad" ? "bg-bad/12 text-bad" : "bg-brand/12 text-brand-2")}><I className="size-[18px]" /></span>
        <h2 className="text-[16px] font-semibold">{title}</h2>
        <p className="text-[13px] text-mute mt-1.5">{text}</p>
        <div className="mt-4 rounded-lg border border-line-subtle bg-panel-2 divide-y divide-line-subtle">
          {rows.map(([k, v]) => <div key={k} className="flex gap-3 px-3.5 py-2.5 text-[12.5px]"><span className="text-mute w-24 shrink-0">{k}</span><span className="ml-auto text-right font-medium break-all">{v}</span></div>)}
        </div>
        <div className="mt-5 flex items-center justify-end gap-2">{footer}</div>
      </div>
    </div>
  );
}
