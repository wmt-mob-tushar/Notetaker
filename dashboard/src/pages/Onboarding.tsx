import { useEffect, useMemo, useRef, useState } from "react";
import { Download, KeyRound, Loader2, Check, ArrowLeft, Mic, Speaker, Bot, Laptop, Hand, ShieldCheck, AudioLines, Cloud, GitBranch, CalendarDays, RefreshCw, Cpu, X, FolderOpen, Sparkles, Headphones, Volume2, CheckCircle2, MinusCircle, ChevronRight } from "lucide-react";
import { api, useData, useEvents, isDesktop, connectGoogle } from "../api.ts";
import { Toggle, Select, confirmDialog, cx } from "../ui.tsx";

const STEPS = [
  { t: "Welcome", s: "Get to know Cadence" },
  { t: "Audio access", s: "Microphone & system audio" },
  { t: "AI setup", s: "Local models or cloud" },
  { t: "Calendar", s: "Auto-join scheduled calls" },
  { t: "Recording", s: "Defaults & storage" },
  { t: "Done", s: "Open your workspace" },
];
const SAVE_KEY = "wmt-onboarding";
type Saved = { step?: number; reached?: number; onboarded?: boolean; mic?: string; monitor?: string; mode?: "local" | "hybrid" | "cloud"; auto?: boolean; method?: "bot" | "desktop" | "ask"; confirm?: boolean };
const saved: Saved = (() => { try { return JSON.parse(localStorage.getItem(SAVE_KEY) || "{}"); } catch { return {}; } })();
const isAlreadyOnboarded = () => {
  try {
    return localStorage.getItem("wmt-onboarded") === "1" || saved.onboarded === true;
  } catch {
    return false;
  }
};
const getStepFromHash = (): number | null => {
  try {
    const h = window.location.hash || "";
    const m = h.match(/[?&]step=([^&]+)/);
    if (!m) return null;
    const v = m[1].toLowerCase();
    const map: Record<string, number> = {
      welcome: 0,
      audio: 1, mic: 1,
      ai: 2, models: 2,
      calendar: 3, cal: 3,
      recording: 4, record: 4,
      done: 5, summary: 5,
    };
    if (map[v] !== undefined) return map[v];
    const n = parseInt(v, 10);
    if (!isNaN(n) && n >= 0 && n <= 5) return n;
  } catch {}
  return null;
};
const ls = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} } };
const norm = (db?: number) => (db === undefined || db <= -60 ? 0 : Math.min(1, (db + 60) / 60));

function Level({ db, color }: { db?: number; color: string }) {
  const n = 30, on = Math.round(norm(db) * n);
  return <div className="flex gap-[3px]">{Array.from({ length: n }, (_, i) => <span key={i} className="h-2.5 flex-1 rounded-[2px]" style={{ background: i < on ? (i >= n - 4 ? "var(--warning)" : color) : "var(--panel-3)" }} />)}</div>;
}
const Badge = ({ tone, children }: { tone: "ok" | "warn" | "bad" | "mute"; children: any }) => (
  <span className={cx("inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium", tone === "ok" && "bg-ok/12 text-ok", tone === "warn" && "bg-warn/12 text-warn", tone === "bad" && "bg-bad/12 text-bad", tone === "mute" && "bg-panel-2 text-mute")}><span className="size-1.5 rounded-full bg-current" />{children}</span>
);
function Radio({ on, icon: I, title, sub, tag, onClick, disabled }: { on: boolean; icon: any; title: string; sub: string; tag?: string; onClick: () => void; disabled?: boolean }) {
  // the border marks the selected card (no radio dot); the tag sits on the top-right edge, outside the card body
  return (
    <button onClick={onClick} disabled={disabled} aria-pressed={on} className={cx("relative h-full min-h-[96px] w-full flex items-center text-left rounded-xl border p-4 cursor-pointer transition-colors disabled:opacity-50", on ? "border-brand bg-brand/10" : "border-line-subtle bg-panel hover:border-line")}>
      {tag && <span className="absolute -top-2.5 right-3 rounded-md border border-brand/40 bg-bg px-2 py-0.5 text-[11px] font-medium leading-4 text-brand-2">{tag}</span>}
      <div className="flex w-full items-center gap-3">
        <div className="min-w-0 flex-1"><div className="text-[15px] font-semibold">{title}</div><div className="mt-0.5 text-[13px] text-mute">{sub}</div></div>
        <I className={cx("size-[18px] shrink-0", on ? "text-brand-2" : "text-mute")} />
      </div>
    </button>
  );
}

export default function Onboarding() {
  const hashStep = getStepFromHash();
  const initiallyOnboarded = isAlreadyOnboarded();
  const [step, setStep] = useState(() => {
    if (hashStep !== null) return hashStep;
    if (saved.step !== undefined && saved.step > 0) return Math.min(5, saved.step);
    if (initiallyOnboarded) return 5;
    return 0;
  });
  const [reached, setReached] = useState(() => {
    if (initiallyOnboarded) return 5;
    return Math.min(5, Math.max(saved.reached ?? 0, saved.step ?? 0));
  });
  useEffect(() => { setReached(r => Math.max(r, step)); }, [step]);
  const { data: state, reload: reloadState } = useData<any>("/api/state", ["capture"]);
  const { data: dev, reload: rescan } = useData<any>("/api/capture/devices", []);
  const { data: gs, reload: reloadGs } = useData<any>("/api/google/status", ["calendar"]);
  const [discBusy, setDiscBusy] = useState(false);
  async function disconnectCal() {
    if (!(await confirmDialog({ title: `Disconnect ${gs?.connection?.googleEmail || "this calendar"}?`, text: "Its synced meetings are removed from Cadence. You can connect another calendar afterwards.", confirmLabel: "Disconnect", danger: true }))) return;
    setDiscBusy(true);
    try { await api("/api/google/disconnect", { method: "POST", body: {} }); } catch {}
    setDiscBusy(false); reloadGs(); reloadCals();
  }
  const syncedAgo = (t?: number | null) => { if (!t) return "not synced yet"; const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
  const [mic, setMic] = useState(saved.mic ?? (ls.get("wmt-mic") || ""));
  const [monitor, setMonitor] = useState(saved.monitor ?? (ls.get("wmt-monitor") || ""));
  const [lv, setLv] = useState<{ mic?: number; monitor?: number }>({});
  const [peak, setPeak] = useState({ mic: -90, monitor: -90 });
  const [mode, setMode] = useState<"local" | "hybrid" | "cloud">(saved.mode ?? "hybrid");
  const [auto, setAuto] = useState(saved.auto ?? true);
  const [method, setMethod] = useState<"bot" | "desktop" | "ask">(saved.method ?? ((ls.get("wmt-method") as any) || "bot"));
  const [confirm, setConfirm] = useState(saved.confirm ?? ls.get("wmt-skip-start-confirm") !== "1");
  const [saving, setSaving] = useState(false);
  const [saveDir, setSaveDir] = useState<string | null>(null);   // null = untouched (show what is configured)
  const [keepDays, setKeepDays] = useState<number | null>(null);   // null = untouched (show what is configured)
  const [dirMsg, setDirMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const desktop = isDesktop();
  const { data: keys, reload: reloadKeys } = useData<{ groq: boolean; sarvam: boolean }>("/api/secrets/status", ["install"]);
  const { data: inst, reload: reloadInst } = useData<any>("/api/transcriber/install", ["install"]);
  const [keyIn, setKeyIn] = useState({ groq: "", sarvam: "" });
  const [keyBusy, setKeyBusy] = useState<string | null>(null);
  const [keyMsg, setKeyMsg] = useState<Record<string, { ok: boolean; text: string }>>({});
  const loaded = useRef(false);

  const isOnboarded = Boolean(state?.settings?.onboarded || initiallyOnboarded);

  useEffect(() => {
    if (!state) return;
    if (state.settings?.onboarded) {
      try { localStorage.setItem("wmt-onboarded", "1"); } catch {}
      setReached(5);
      if (step === 0 && hashStep === null && (saved.step === undefined || saved.step === 0)) {
        setStep(5);
      }
    }
  }, [state?.settings?.onboarded]);

  // start from what's already configured
  useEffect(() => {
    if (!state || loaded.current) return;
    loaded.current = true;
    if (saved.mode !== undefined) return;   // the user already chose in an earlier visit
    const s = state.settings || {};
    if (s.sttMode) setMode(s.sttMode);
    setAuto(s.autoJoin !== "off");
    if (!ls.get("wmt-method")) setMethod(s.autoJoin === "off" ? "ask" : "bot");
  }, [state]);

  // live levels from the server (the browser microphone is never opened). Only on the audio step.
  useEvents((ev, d) => {
    if (ev !== "levels") return;
    setLv(d || {});
    setPeak(p => ({ mic: Math.max(p.mic, d?.mic ?? -90), monitor: Math.max(p.monitor, d?.monitor ?? -90) }));
  });
  useEffect(() => {
    if (step !== 1) return;
    setPeak({ mic: -90, monitor: -90 });
    api("/api/capture/meter", { body: { on: true, mode: "local", mic: mic || undefined, monitor: monitor || undefined } }).catch(() => {});
    return () => { api("/api/capture/meter", { body: { on: false } }).catch(() => {}); };
  }, [step, mic, monitor]);

  const mics: string[] = dev?.mics || [];
  const sinks: string[] = (dev?.monitors || []).map((m: string) => m.replace(/\.monitor$/, ""));
  const micName = mic || dev?.defaultSource || "";
  const sysName = (monitor || (dev?.defaultSink ? `${dev.defaultSink}.monitor` : "")).replace(/\.monitor$/, "");
  const eng = state?.engines || {};
  const offline = !!(inst?.present?.["parakeet-v2"] || inst?.present?.["parakeet-v3"] || inst?.present?.whisper);
  const { data: cals, error: calsErr, reload: reloadCals, setData: setCals } = useData<any>(gs?.connection?.status === "active" ? "/api/google/calendars" : null, ["calendar"]);
  const [calBusy, setCalBusy] = useState(false);
  async function toggleCal(id: string) {
    if (!cals?.calendars || calBusy) return;
    const ids = cals.calendars.filter((c: any) => (c.id === id ? !c.watched : c.watched)).map((c: any) => c.id);
    if (!ids.length) return;   // keep at least one calendar
    setCals({ calendars: cals.calendars.map((c: any) => c.id === id ? { ...c, watched: !c.watched } : c) });
    setCalBusy(true);
    try { setCals(await api("/api/google/calendars", { method: "PUT", body: { ids } })); } catch { reloadCals(); }
    setCalBusy(false);
  }
  const gConnected = gs?.connection?.status === "active";

  const patch = (b: any) => api("/api/settings", { method: "PUT", body: b });
  async function next() {
    setSaving(true);
    try {
      if (step === 1) { ls.set("wmt-mic", mic); ls.set("wmt-monitor", monitor); }
      if (step === 2) await patch({ sttMode: mode });
      if (step === 3) await patch({ autoJoin: auto ? (state?.settings?.autoJoin && state.settings.autoJoin !== "off" ? state.settings.autoJoin : "all") : "off" });
      if (step === 4) {
        ls.set("wmt-method", method); ls.set("wmt-skip-start-confirm", confirm ? "0" : "1");
        await patch({ autoJoin: auto && method === "bot" ? (state?.settings?.autoJoin && state.settings.autoJoin !== "off" ? state.settings.autoJoin : "all") : "off" });
      }
    } catch {}
    setSaving(false);
    setStep(s => Math.min(5, s + 1));
  }
  // remember it on the server (so the website and the desktop app agree), then reload to refresh the app state
  // keep the progress: leaving for Google sign-in (or a reload) must not throw the wizard back to step 1
  useEffect(() => {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        step,
        reached,
        onboarded: isOnboarded,
        mic,
        monitor,
        mode,
        auto,
        method,
        confirm,
      }));
    } catch {}
  }, [step, reached, isOnboarded, mic, monitor, mode, auto, method, confirm]);

  const finish = async (to: string) => {
    try {
      localStorage.setItem("wmt-onboarded", "1");
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        step: 5,
        reached: 5,
        onboarded: true,
        mic,
        monitor,
        mode,
        auto,
        method,
        confirm,
      }));
    } catch {}
    await patch({ onboarded: true }).catch(() => {});
    location.hash = to;
    if (!state?.settings?.onboarded) {
      location.reload();
    }
  };

  const defaultDir = state?.disk?.dir ? `${state.disk.dir.replace(/^\/home\/[^/]+/, "~")}/meetings` : "~/WMT-Notetaker/meetings";
  const shownDir = saveDir ?? (state?.settings?.saveDir ? state.settings.saveDir.replace(/^\/home\/[^/]+/, "~") : defaultDir);
  const prettyDev = (id: string) => {
    const n = id.replace(/^(alsa|bluez)_(input|output)\./, "").replace(/\.monitor$/, "").replace(/\.(analog|iec958|mono|stereo|multichannel|hdmi).*$/, "");
    if (/^pci-/.test(n)) return /hdmi/i.test(id) ? "Built-in HDMI audio" : "Built-in audio";
    return n.replace(/^usb-/, "").replace(/[_-]\d{6,}[-_]\d+$/, "").replace(/[_-]+/g, " ").trim() || id;   // drop the serial number
  };
  const devKind = (id: string) => /bluez/.test(id) ? { icon: Headphones, sub: "Bluetooth" } : /usb/.test(id) ? { icon: Mic, sub: "USB" } : { icon: Laptop, sub: "Built-in" };
  const devices = [
    ...mics.map(id => ({ id, kind: "input", inUse: id === (mic || dev?.defaultSource) })),
    ...(dev?.monitors || []).map((id: string) => ({ id, kind: "output", inUse: id === (monitor || `${dev?.defaultSink}.monitor`) })),
  ].map(d => ({ ...d, ...devKind(d.id), name: prettyDev(d.id), sub: `${devKind(d.id).sub} · ${d.kind}` }));
  const [ringing, setRinging] = useState(false);
  function playTestSound() {   // a short two-note chime through the default output; the system-audio meter picks it up on its own
    try {
      const ctx = new AudioContext(); setRinging(true);
      [[880, 0], [1175, 0.35]].forEach(([f, t]) => {
        const o = ctx.createOscillator(), g = ctx.createGain(), at = ctx.currentTime + t;
        o.type = "sine"; o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
        g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.35, at + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.6);
        o.start(at); o.stop(at + 0.65);
      });
      setTimeout(() => { setRinging(false); ctx.close(); }, 1200);
    } catch { setRinging(false); }
  }
  const keepShown = keepDays ?? state?.settings?.retentionDays ?? 0;
  async function changeKeep(d: number) {
    const prev = keepDays; setKeepDays(d);
    try { await patch({ retentionDays: d }); } catch { setKeepDays(prev); }
  }
  async function pickDir() {
    setDirMsg(null);
    try {
      const r = await api<{ path?: string; cancelled?: boolean }>("/api/pick-folder", { method: "POST", body: { start: shownDir } });
      if (!r.path) return;   // dialog closed without a choice
      setSaveDir(r.path);
      await patch({ saveDir: r.path === defaultDir ? "" : r.path });
      setDirMsg({ ok: true, text: "New recordings will be saved here" });
      reloadState();
    } catch (e: any) { setDirMsg({ ok: false, text: e.message }); }
  }
  async function saveKey(p: "groq" | "sarvam") {
    setKeyBusy(p); setKeyMsg(m => ({ ...m, [p]: undefined as any }));
    try {
      await api("/api/secrets", { body: { [p]: keyIn[p] } });
      setKeyIn(k => ({ ...k, [p]: "" }));
      const t = await api("/api/secrets/test", { body: { provider: p } });
      setKeyMsg(m => ({ ...m, [p]: { ok: t.ok, text: t.message } }));
      if (!t.ok) await api("/api/secrets", { body: { [p]: null } });   // don't keep a key that was rejected
    } catch (e: any) { setKeyMsg(m => ({ ...m, [p]: { ok: false, text: e.message } })); }
    setKeyBusy(null); reloadKeys(); reloadState();
  }
  async function removeKey(p: "groq" | "sarvam") { await api("/api/secrets", { body: { [p]: null } }).catch(() => {}); setKeyMsg(m => ({ ...m, [p]: undefined as any })); reloadKeys(); reloadState(); }
  async function download(models: string[]) { await api("/api/transcriber/install", { body: { models } }).catch(e => setKeyMsg(m => ({ ...m, install: { ok: false, text: e.message } }))); reloadInst(); }
  // poll while a download runs (the installer also pushes "install" events)
  useEffect(() => { if (!inst?.running) { if (inst) reloadState(); return; } const t = setInterval(reloadInst, 2000); return () => clearInterval(t); }, [inst?.running]);

  const micOk = mics.length > 0;
  const sysLive = (peak.monitor ?? -90) > -75;
  const cloudKey = !!(keys?.groq || keys?.sarvam);
  const aiOk = mode === "local" ? offline : mode === "cloud" ? cloudKey : offline || cloudKey;
  const canContinue = step === 0 ? true : step === 1 ? micOk && sysLive : step === 2 ? aiOk : true;
  const evPath = useMemo(() => { const t = Math.floor(Date.now() / 1000); return step === 5 && gConnected ? `/api/calendar/events?from=${t}&to=${t + 14 * 86400}` : null; }, [step, gConnected]);   // stable: a changing URL would refetch on every render
  const { data: upcoming } = useData<any[]>(evPath, ["calendar"]);
  const next1 = (upcoming || []).filter((e: any) => !e.declined && !e.all_day && e.meeting_url && e.end > Date.now()).sort((a: any, b: any) => a.start - b.start)[0];
  const whenLabel = (t: number) => { const d = new Date(t), day = new Date(); const hm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
    return d.toDateString() === day.toDateString() ? `Today at ${hm}` : d.toDateString() === new Date(day.getTime() + 86400e3).toDateString() ? `Tomorrow at ${hm}` : `${d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} at ${hm}`; };
  const firstName = ((gs?.user?.name || "") as string).trim().split(/\s+/)[0];
  const devName = (id: string, fallback: string) => id ? prettyDev(id) : fallback;
  const watchedN = (cals?.calendars || []).filter((c: any) => c.watched).length;
  const keepLabel = KEEP_OPTIONS.find(o => o[0] === keepShown)?.[1] || "";
  const summary = [
    { icon: Mic, label: "Microphone", value: micOk ? devName(mic || dev?.defaultSource || "", "System default") : "No microphone found", ok: micOk, step: 1 },
    { icon: Speaker, label: "System audio", value: sysLive ? `Capturing · ${devName((monitor || `${dev?.defaultSink}.monitor`) as string, "System default")}` : "Not tested · mic only", ok: sysLive, step: 1 },
    { icon: Cpu, label: "Local AI", value: offline ? "Offline models installed" : "No offline models", ok: offline, step: 2 },
    { icon: Cloud, label: "Cloud AI", value: cloudKey ? `${[keys?.groq && "Groq", keys?.sarvam && "Sarvam"].filter(Boolean).join(" + ")} key added` : "Skipped · add later in Settings", ok: cloudKey, step: 2 },
    { icon: CalendarDays, label: "Calendar", value: gConnected ? `Google · ${watchedN || 1} calendar${(watchedN || 1) === 1 ? "" : "s"} watched` : "Not connected · add it later in Calendar", ok: gConnected, step: 3 },
    { icon: Bot, label: "Recording", value: `${method === "bot" ? "Cloud bot" : method === "desktop" ? "Desktop recorder" : "Ask every time"} · FLAC · keep ${keepLabel.toLowerCase().replace("until i delete them", "until I delete")}`, ok: true, step: 4 },
  ];

  return (
    <div className="h-full flex bg-bg text-ink">
      <aside className="hidden md:flex w-[290px] shrink-0 flex-col border-r border-line-subtle bg-sidebar p-5">
        <div className="flex items-center justify-between px-2 pt-1 pb-6">
          <div className="flex items-center gap-3">
            <img src="/logo.svg" alt="" className="size-8" />
            <span className="text-[18px] font-semibold tracking-tight">Cadence</span>
          </div>
          {isOnboarded && (
            <a href="#/" className="inline-flex items-center gap-1 text-[12px] text-mute hover:text-ink transition-colors" title="Return to dashboard">
              <ArrowLeft className="size-3.5" /> Dashboard
            </a>
          )}
        </div>
        <nav className="space-y-1 flex-1">
          {STEPS.map((s, i) => {
            const isDone = isOnboarded ? i !== step : (i < reached || (i === reached && i < step));
            return (
              <button
                key={s.t}
                onClick={() => (i <= reached || isOnboarded) && setStep(i)}
                className={cx(
                  "w-full flex items-center gap-3.5 rounded-xl border px-3.5 py-3 text-left transition-colors",
                  i === step ? "border-line-subtle bg-panel shadow-xs" : "border-transparent hover:bg-panel-2/50",
                  i > reached && !isOnboarded ? "opacity-60 cursor-default" : "cursor-pointer"
                )}
              >
                <span
                  className={cx(
                    "size-8 shrink-0 rounded-full grid place-items-center text-[13px] font-semibold transition-colors",
                    i === step ? "bg-brand text-white" : isDone ? "bg-ok/15 text-ok" : "bg-panel-2 text-mute"
                  )}
                >
                  {i === step ? i + 1 : isDone ? <Check className="size-4" strokeWidth={2.5} /> : i + 1}
                </span>
                <span>
                  <span className="block text-[15px] font-medium">{s.t}</span>
                  <span className="block text-[12.5px] text-mute">{i === 5 && isOnboarded ? "Setup summary & status" : s.s}</span>
                </span>
              </button>
            );
          })}
        </nav>
        {isOnboarded ? (
          <a
            href="#/"
            className="mb-3 self-start inline-flex items-center gap-2 px-2 text-[13px] text-mute hover:text-ink cursor-pointer transition-colors"
          >
            <ArrowLeft className="size-3.5" /> Back to dashboard
          </a>
        ) : (
          <button onClick={() => finish("/")} className="mb-3 self-start px-2 text-[13px] text-faint hover:text-ink cursor-pointer">
            Skip setup
          </button>
        )}
        <div className="rounded-xl border border-line-subtle bg-panel p-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold"><ShieldCheck className="size-4 text-ok" />Private by default</div>
          <p className="mt-2 text-[12.5px] leading-relaxed text-mute">Recordings stay on this computer. Nothing leaves your device unless you enable cloud sync or a cloud AI provider.</p>
        </div>
      </aside>

      <section className="flex-1 min-w-0 flex flex-col">
        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[860px] px-6 md:px-10 py-14">
            {step === 0 && <Welcome onSignIn={connectGoogle} onboarded={isOnboarded} onReview={() => setStep(5)} />}
            {step === 1 && (
              <Page eyebrow="Step 2 of 6" title="Let Cadence hear your meetings" text="Your voice and everyone else's are captured as two separate sources. Both need access so transcripts include every participant.">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="rounded-xl border border-line-subtle bg-panel p-5 space-y-4">
                    <div className="flex items-center gap-3"><span className="size-10 rounded-lg bg-brand/12 text-brand-2 grid place-items-center"><Mic className="size-5" /></span><div className="flex-1"><div className="text-[16px] font-semibold">Microphone</div><div className="text-[13px] text-mute">Your voice</div></div>{micOk ? <Badge tone="ok">Detected</Badge> : <Badge tone="bad">Not found</Badge>}</div>
                    <p className="text-[13px] text-mute">Used for your side of the conversation. Recorded on its own track.</p>
                    <select value={mic} onChange={e => setMic(e.target.value)} className="w-full h-10 rounded-lg border border-line bg-panel-2 px-3 text-[14px] outline-none focus:border-brand/60">
                      <option value="">{dev?.defaultSource ? `System default · ${dev.defaultSource}` : "System default"}</option>{mics.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                    <div><div className="mb-1.5 flex justify-between text-[12px] text-mute"><span>Input level</span><span className="font-mono">{lv.mic !== undefined && lv.mic > -80 ? `${Math.round(lv.mic)} dBFS` : "—"}</span></div><Level db={lv.mic} color="var(--success)" /></div>
                    <div className="flex items-center gap-3"><span className="inline-flex h-9 items-center gap-2 rounded-lg border border-line-subtle bg-panel-2 px-3 text-[13px]"><AudioLines className="size-4 text-mute" />Testing… speak now</span>{peak.mic > -45 && <span className="inline-flex items-center gap-1.5 text-[13px] text-ok"><Check className="size-4" />Sounds good</span>}</div>
                  </div>
                  <div className={cx("rounded-xl border p-5 space-y-4", sysLive ? "border-line-subtle bg-panel" : "border-warn/40 bg-panel")}>
                    <div className="flex items-center gap-3"><span className="size-10 rounded-lg bg-info/12 text-info grid place-items-center"><Speaker className="size-5" /></span><div className="flex-1"><div className="text-[16px] font-semibold">System audio</div><div className="text-[13px] text-mute">Other participants</div></div>{sysLive ? <Badge tone="ok">Capturing</Badge> : <Badge tone="warn">Not capturing</Badge>}</div>
                    <p className="text-[13px] text-mute">Pick the output your meetings play through. Cadence captures it with a PipeWire monitor on Linux (WASAPI loopback on Windows).</p>
                    <select value={monitor} onChange={e => setMonitor(e.target.value)} className="w-full h-10 rounded-lg border border-line bg-panel-2 px-3 text-[14px] outline-none focus:border-brand/60">
                      <option value="">{dev?.defaultSink ? `System default · ${dev.defaultSink}` : "System default output"}</option>{(dev?.monitors || []).map((m: string) => <option key={m} value={m}>{m.replace(/\.monitor$/, "")}</option>)}
                    </select>
                    <div><div className="mb-1.5 flex justify-between text-[12px] text-mute"><span>Input level</span><span className="font-mono">{lv.monitor !== undefined && lv.monitor > -80 ? `${Math.round(lv.monitor)} dBFS` : "—"}</span></div><Level db={lv.monitor} color="var(--blue)" /></div>
                    <div className="flex flex-wrap items-center gap-3">
                      <button type="button" onClick={playTestSound} disabled={ringing}
                        className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-line-subtle bg-panel-2 px-3 text-[13px] transition hover:border-brand/60 disabled:cursor-default disabled:opacity-70">
                        <Volume2 className={cx("size-4", ringing ? "text-brand" : "text-mute")} />{ringing ? "Playing…" : "Play test sound"}
                      </button>
                      {sysLive ? <span className="inline-flex items-center gap-1.5 text-[13px] text-ok"><Check className="size-4" />Detected automatically</span>
                        : <span className="text-[12.5px] text-mute">Press the button — Cadence listens and detects it by itself.</span>}
                    </div>
                  </div>
                </div>
                <div className="mt-8">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-[14px] font-semibold">Detected devices</h3>
                    <button type="button" onClick={() => rescan()} className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] text-mute transition hover:text-white"><RefreshCw className="size-3.5" />Rescan</button>
                  </div>
                  <div className="divide-y divide-line-subtle rounded-xl border border-line-subtle bg-panel">
                    {devices.length === 0 && <div className="px-4 py-4 text-[13px] text-mute">No audio devices found. Plug one in, then press Rescan.</div>}
                    {devices.map(d => (
                      <div key={d.id} className="flex items-center gap-3 px-4 py-3">
                        <d.icon className="size-5 shrink-0 text-mute" />
                        <div className="min-w-0 flex-1"><div className="truncate text-[14px] font-medium">{d.name}</div><div className="truncate text-[12px] text-mute">{d.sub}</div></div>
                        <span className={cx("inline-flex items-center gap-1.5 text-[13px]", d.inUse ? "text-ok" : "text-mute")}><span className={cx("size-1.5 rounded-full", d.inUse ? "bg-ok" : "bg-faint")} />{d.inUse ? "In use" : "Available"}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </Page>
            )}
            {step === 2 && (
              <Page eyebrow="Step 3 of 6" title="Choose where AI runs" text="Transcribe and summarize on this computer with local models, or use cloud engines for larger models. You can change this per meeting later.">
                <div className="grid gap-3 md:grid-cols-3">
                  <Radio on={mode === "local"} icon={Laptop} title="Local only" sub="Private · works offline · needs an offline model" onClick={() => setMode("local")} />
                  <Radio on={mode === "hybrid"} icon={GitBranch} title="Hybrid" sub="Local for English, cloud for other languages" onClick={() => setMode("hybrid")} />
                  <Radio on={mode === "cloud"} icon={Cloud} title="Cloud" sub="Best quality · needs internet and a key" onClick={() => setMode("cloud")} />
                </div>

                {mode !== "cloud" && <>
                <div className="mt-6 flex items-baseline gap-3"><h3 className="text-[15px] font-semibold">On-device models</h3><span className="text-[13px] text-faint">{mode === "local" ? "Required: everything runs on this computer" : "Used for English and as a fallback"}</span></div>
                <div className="mt-3 divide-y divide-line-subtle rounded-xl border border-line-subtle bg-panel">
                  {[
                    { id: "parakeet-v2", key: "parakeet", name: "Parakeet v2", sub: "English · fast on CPU", size: "0.7 GB" },
                    { id: "parakeet-v3", key: "parakeet3", name: "Parakeet v3", sub: "European languages", size: "0.7 GB" },
                    { id: "whisper", key: "whisper", name: "Whisper large-v3-turbo", sub: "99 languages incl. Hindi", size: "1.6 GB" },
                  ].map(m => {
                    const st = inst?.models?.[m.id], have = !!inst?.present?.[m.id] && st !== "downloading";
                    return (
                      <div key={m.id} className="flex items-center gap-4 px-5 py-4">
                        <Cpu className="size-4 text-mute" />
                        <div className="min-w-0 flex-1"><div className="text-[14px] font-medium">{m.name} <span className="font-mono text-[12px] text-faint">{m.size}</span></div><div className="text-[12.5px] text-mute">{m.sub}</div></div>
                        {have ? <Badge tone="ok">Installed</Badge>
                          : st === "downloading" ? <span className="inline-flex items-center gap-2 text-[13px] text-brand-2"><Loader2 className="size-4 animate-spin" />Downloading{inst?.current === m.id && inst.progress != null ? ` ${Math.round(inst.progress * 100)}%` : "…"}</span>
                          : st === "failed" ? <Badge tone="bad">Failed</Badge>
                          : desktop ? <button disabled={inst?.running} onClick={() => download([m.id])} className="inline-flex h-9 items-center gap-2 rounded-lg border border-line px-3.5 text-[13px] hover:bg-panel-2 disabled:opacity-50 cursor-pointer"><Download className="size-4" />Download</button>
                          : <Badge tone="warn">Not installed</Badge>}
                      </div>
                    );
                  })}
                </div>
                {desktop ? (
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <button disabled={inst?.running || (inst?.present?.["parakeet-v2"] && inst?.present?.["parakeet-v3"] && inst?.present?.whisper)} onClick={() => download([])} className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand px-4 text-[14px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-40 disabled:pointer-events-none cursor-pointer"><Download className="size-4" />Download all offline models</button>
                    <span className="text-[12.5px] text-mute">About 3 GB, once. Needs internet while downloading.</span>
                  </div>
                ) : <p className="mt-3 text-[12.5px] text-mute">Offline models are installed from the Cadence desktop app. In the browser you can use cloud engines, or models already installed on this computer.</p>}
                {inst?.running && <div className="mt-3 rounded-lg border border-line-subtle bg-panel p-3"><div className="flex items-center gap-2 text-[13px]"><Loader2 className="size-4 animate-spin text-brand-2" />Downloading {inst.current || "…"}</div><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-panel-3"><div className="h-full rounded-full bg-brand transition-all duration-500" style={{ width: `${Math.round((inst.progress ?? 0.03) * 100)}%` }} /></div><div className="mt-2 text-[11.5px] text-faint">{inst.progress != null ? `${Math.round(inst.progress * 100)}% of the current model` : "Starting…"} · {Object.values(inst.models || {}).filter((v: any) => v === "ok").length} of {Object.keys(inst.models || {}).length} done</div></div>}
                {inst && !inst.running && inst.exit != null && inst.exit !== 0 && <p className="mt-3 text-[12.5px] text-bad">Some downloads failed. Check the internet connection and try again.</p>}
                {keyMsg.install && <p className="mt-3 text-[12.5px] text-bad">{keyMsg.install.text}</p>}
                </>}

                {mode !== "local" && <>
                <div className="mt-8 flex items-baseline gap-3"><h3 className="text-[15px] font-semibold">Cloud providers</h3><span className="text-[13px] text-faint">{mode === "cloud" ? "Required: add at least one key" : "Used for other languages and as a fallback"}</span></div>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  {([["groq", "Groq", "gsk_…", "Fast Whisper large-v3 in the cloud"], ["sarvam", "Sarvam", "API key", "Indian languages and mixed speech"]] as const).map(([p, n, ph, desc]) => {
                    const on = !!keys?.[p], msg = keyMsg[p];
                    return (
                      <div key={p} className={cx("rounded-xl border bg-panel p-4", msg && !msg.ok ? "border-bad/40" : "border-line-subtle")}>
                        <div className="flex items-center gap-2"><KeyRound className="size-4 text-mute" /><span className="flex-1 text-[15px] font-semibold">{n}</span>{on ? <Badge tone="ok">Key saved</Badge> : <span className="text-[13px] text-faint">Not configured</span>}</div>
                        <p className="mt-1 text-[12.5px] text-mute">{desc}</p>
                        {on ? (
                          <div className="mt-3 flex items-center gap-2"><span className="flex-1 truncate rounded-lg border border-line-subtle bg-panel-2 px-3 py-2 font-mono text-[13px] text-faint">••••••••••••••••</span><button onClick={() => removeKey(p)} className="h-9 rounded-lg border border-line px-3 text-[13px] text-mute hover:text-ink cursor-pointer">Remove</button></div>
                        ) : (
                          <form className="mt-3 flex gap-2" onSubmit={e => { e.preventDefault(); if (keyIn[p].trim()) saveKey(p); }}>
                            <input type="password" autoComplete="off" spellCheck={false} value={keyIn[p]} onChange={e => setKeyIn(k => ({ ...k, [p]: e.target.value }))} placeholder={`Paste ${n} API key (${ph})`} className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-panel-2 px-3 font-mono text-[13px] outline-none focus:border-brand/60 placeholder:font-sans placeholder:text-faint" />
                            <button disabled={!keyIn[p].trim() || keyBusy === p} className="h-10 rounded-lg bg-brand px-4 text-[13px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-40 cursor-pointer">{keyBusy === p ? "Checking…" : "Connect"}</button>
                          </form>
                        )}
                        {msg && <p className={cx("mt-2 text-[12.5px]", msg.ok ? "text-ok" : "text-bad")}>{msg.text}</p>}
                      </div>
                    );
                  })}
                </div>
                <p className="mt-3 text-[12px] text-faint">Keys are stored only on this computer, in <span className="font-mono">~/WMT-Notetaker/.env</span>, and are never shown again.</p>
                </>}
              </Page>
            )}
            {step === 3 && (
              <Page eyebrow="Step 4 of 6" title="Connect your calendar" text="Cadence uses your calendar to know when meetings start and, if you allow it, to send the bot automatically.">
                <div className="grid gap-4 items-start">
                  <div className="rounded-xl border border-line-subtle bg-panel p-5">
                    <div className="flex items-center gap-3"><span className="size-10 rounded-lg bg-info/12 text-info grid place-items-center"><CalendarDays className="size-5" /></span><div className="min-w-0 flex-1"><div className="text-[15px] font-semibold">Google Calendar</div><div className="truncate text-[12.5px] text-mute">{gConnected ? gs.connection.googleEmail : gs?.configured === false ? "Google sign-in isn't configured on this server" : "Not connected"}</div></div>
                      {gConnected ? <div className="flex items-center gap-3"><Badge tone="ok">Connected</Badge></div> : <button disabled={gs?.configured === false} onClick={connectGoogle} className="h-9 rounded-lg bg-brand px-4 text-[13px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer">Connect calendar</button>}</div>
                    <div className="mt-5 grid grid-cols-2 gap-4 text-[13px]">
                      <div><div className="mb-2 text-faint">Reads</div>{["Event times & titles", "Meeting links", "Attendee emails"].map(x => <div key={x} className="flex items-center gap-2 py-1"><Check className="size-3.5 text-ok" />{x}</div>)}</div>
                      <div><div className="mb-2 text-faint">Never</div>{["Edits or deletes events", "Reads event attachments"].map(x => <div key={x} className="flex items-center gap-2 py-1 text-mute"><X className="size-3.5" />{x}</div>)}</div>
                    </div>
                    {gConnected && (
                      <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line-subtle pt-4 text-[12.5px] text-mute">
                        <span className="flex-1 min-w-0">Last synced {syncedAgo(gs?.connection?.lastSyncedAt)}{gs?.connection?.realtime ? " · live updates on" : ""}</span>
                        <button type="button" onClick={disconnectCal} disabled={discBusy} className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-line px-3 text-[13px] text-bad transition hover:bg-bad/10 disabled:opacity-60">{discBusy ? <Loader2 className="size-4 animate-spin" /> : <X className="size-4" />}Disconnect calendar</button>
                      </div>
                    )}
                  </div>
                </div>
                {gConnected && (
                  <div className="mt-8">
                    <h3 className="mb-3 text-[14px] font-semibold">Watch these calendars</h3>
                    {calsErr ? (
                      <div className="flex items-center gap-3 rounded-xl border border-line-subtle bg-panel px-5 py-4 text-[13px] text-mute">
                        <span className="flex-1">{calsErr}</span>
                        <button onClick={reloadCals} className="h-9 cursor-pointer rounded-lg border border-line px-4 text-[13px] hover:bg-panel-2">Retry</button>
                      </div>
                    ) : !cals ? <div className="flex items-center gap-2 rounded-xl border border-line-subtle bg-panel px-5 py-4 text-[13px] text-mute"><Loader2 className="size-4 animate-spin" />Loading your calendars…</div>
                    : (
                      <div className="divide-y divide-line-subtle rounded-xl border border-line-subtle bg-panel">
                        {cals.calendars.map((c: any) => (
                          <button key={c.id} type="button" role="checkbox" aria-checked={c.watched} onClick={() => toggleCal(c.id)} className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition hover:bg-panel-2/60">
                            <span className={cx("grid size-5 shrink-0 place-items-center rounded-md border", c.watched ? "border-transparent text-white" : "border-line bg-transparent")} style={c.watched ? { background: c.color || "var(--accent)" } : undefined}>{c.watched && <Check className="size-3.5" />}</span>
                            <span className="min-w-0 flex-1"><span className={cx("block truncate text-[14px] font-medium", !c.watched && "text-mute")}>{c.name}</span>
                              <span className="block truncate text-[12px] text-mute">{c.primary ? "Primary" : c.role === "owner" ? "Yours" : c.role === "reader" || c.role === "freeBusyReader" ? "Read-only" : "Shared"}{c.eventsThisWeek != null ? ` · ${c.eventsThisWeek} event${c.eventsThisWeek === 1 ? "" : "s"} this week` : ""}</span></span>
                          </button>
                        ))}
                        {cals.canListMore === false && (
                          <div className="flex items-center gap-3 px-4 py-3 text-[12.5px] text-mute"><span className="flex-1">Want to watch other calendars too? Allow Cadence to see your calendar list.</span>
                            <button onClick={connectGoogle} className="h-8 cursor-pointer rounded-lg border border-line px-3 text-[12.5px] text-white hover:bg-panel-2">Allow</button></div>
                        )}
                      </div>
                    )}
                  </div>
                )}
                <div className="mt-6 flex items-center gap-4 rounded-xl border border-line-subtle bg-panel px-5 py-4">
                  <div className="flex-1"><div className="text-[15px] font-semibold">Automatically detect meetings</div><div className="text-[13px] text-mute">Events with a Google Meet link are picked up, and the bot joins 4 minutes before they start.</div></div>
                  <Toggle checked={auto} onChange={setAuto} label="Automatically detect meetings" />
                </div>
              </Page>
            )}
            {step === 4 && (
              <Page eyebrow="Step 5 of 6" title="How should Cadence record?" text="Pick sensible defaults now. Every meeting can still be changed individually.">
                <h3 className="mb-3 text-[14px] font-semibold">Default recording method</h3>
                <div className="grid gap-3 md:grid-cols-3">
                  <Radio on={method === "bot"} icon={Bot} title="Cloud bot" tag="Recommended" sub="Joins online meetings from your calendar. Works when this computer is off." onClick={() => setMethod("bot")} />
                  <Radio on={method === "desktop"} icon={Laptop} title="Desktop recorder" sub="Records mic + system audio on this computer. Works offline." onClick={() => setMethod("desktop")} />
                  <Radio on={method === "ask"} icon={Hand} title="Ask every time" sub="Choose per meeting from a notification." onClick={() => setMethod("ask")} />
                </div>
                <div className="mt-6 divide-y divide-line-subtle rounded-xl border border-line-subtle bg-panel">
                  <Row title="Automatically record meetings that match my rules" sub="Meetings with a Meet link join on their own; you can switch any meeting off."><Toggle checked={auto && method === "bot"} onChange={v => { setAuto(v); if (v && method !== "bot") setMethod("bot"); }} label="Auto record" /></Row>
                  <Row title="Require confirmation before recording starts"><Toggle checked={confirm} onChange={setConfirm} label="Confirm before recording" /></Row>
                  <Row title="Audio format"><div className="inline-flex rounded-lg bg-panel-2 p-0.5 font-mono text-[12px]">{["WAV", "FLAC", "M4A", "MP3"].map(f => <span key={f} title={f === "FLAC" ? "" : "Only FLAC for now"} className={cx("rounded-md px-3 py-1.5", f === "FLAC" ? "bg-panel-3 text-ink" : "text-faint")}>{f}</span>)}</div></Row>
                  <Row title="Save recordings to" sub={dirMsg ? <span className={dirMsg.ok ? "text-ok" : "text-bad"}>{dirMsg.text}</span> : undefined}>
                    <button type="button" onClick={pickDir} title="Choose a folder" aria-label={`Save recordings to ${shownDir}. Choose a folder`}
                      className={cx("flex h-9 w-[300px] max-w-full cursor-pointer items-center gap-2 rounded-lg border bg-panel-2 px-3 text-left font-mono text-[13px] outline-none transition hover:border-brand/60 focus-visible:border-brand/60", dirMsg && !dirMsg.ok ? "border-bad/60" : "border-line-subtle")}>
                      <FolderOpen size={15} className="shrink-0 text-muted" />
                      <span className="min-w-0 flex-1 truncate">{shownDir}</span>
                      <span className="shrink-0 font-sans text-[12px] text-brand">Change</span>
                    </button>
                  </Row>
                  <Row title="Keep recordings for" sub="Transcripts and notes are kept until you delete them.">
                    <Select value={keepShown} options={KEEP_OPTIONS} onChange={changeKeep} label="Keep recordings for" className="w-[200px] max-w-full" />
                  </Row>
                </div>
              </Page>
            )}
            {step === 5 && (
              <div className="fade-in">
                <span className="grid size-[88px] place-items-center rounded-full border border-ok/40 bg-ok/10 text-ok"><Check className="size-10" strokeWidth={2.2} /></span>
                <div className="mt-8 font-mono text-[12px] uppercase tracking-[.18em] text-brand-2">
                  {isOnboarded ? "Setup complete" : "Step 6 of 6"}
                </div>
                <h1 className="mt-4 text-[36px] font-semibold leading-tight tracking-[-0.02em]">
                  {isOnboarded ? "Your setup summary" : `You're all set${firstName ? `, ${firstName}` : ""}`}
                </h1>
                <p className="mt-3 text-[15px] text-mute">
                  {isOnboarded
                    ? "Here are your current setup options. Click any option below or in the sidebar to review or change settings."
                    : "Here's what Cadence will do from now on."}
                </p>
                <div className="mt-8 divide-y divide-line-subtle rounded-xl border border-line-subtle bg-panel overflow-hidden">
                  {summary.map(r => (
                    <button
                      key={r.label}
                      type="button"
                      onClick={() => setStep(r.step)}
                      className="w-full flex items-center gap-4 px-5 py-4 text-left hover:bg-panel-2/70 transition-colors cursor-pointer group"
                    >
                      <r.icon className="size-[18px] shrink-0 text-mute group-hover:text-brand-2 transition-colors" />
                      <span className="w-36 shrink-0 text-[15px] font-medium text-ink">{r.label}</span>
                      <span className="min-w-0 flex-1 truncate text-[14px] text-mute group-hover:text-ink transition-colors">{r.value}</span>
                      <span className="text-[12.5px] font-medium text-brand-2 opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1 shrink-0">
                        Configure <ChevronRight className="size-3.5" />
                      </span>
                      {r.ok ? <CheckCircle2 className="size-5 shrink-0 text-ok" /> : <MinusCircle className="size-5 shrink-0 text-faint" />}
                    </button>
                  ))}
                </div>
                {next1 && (
                  <div className="mt-6 flex items-center gap-4 rounded-xl border border-brand/40 bg-brand/10 px-5 py-4">
                    <Bot className="size-[18px] shrink-0 text-brand-2" />
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-medium">First up: {next1.title || "Untitled meeting"}</div>
                      <div className="truncate text-[13.5px] text-mute">{whenLabel(next1.start)}{next1.platform === "google_meet" ? " on Google Meet" : ""}{next1.bot_enabled ? " · the bot will join automatically" : ""}</div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <footer className="flex items-center gap-4 border-t border-line-subtle px-6 md:px-10 py-4">
          {step > 0 ? (
            <button onClick={() => setStep(s => s - 1)} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line px-4 text-[14px] hover:bg-panel-2 cursor-pointer">
              <ArrowLeft className="size-4" />Back
            </button>
          ) : (
            <span />
          )}
          <span className="flex-1" />
          {isOnboarded && step > 0 && step < 5 && (
            <button onClick={() => setStep(5)} className="h-10 px-3.5 text-[14px] text-mute hover:text-ink cursor-pointer">
              Back to summary
            </button>
          )}
          {!isOnboarded && step > 0 && step < 5 && (
            <button onClick={() => setStep(s => s + 1)} className="h-10 px-3 text-[14px] text-mute hover:text-ink cursor-pointer">
              Skip for now
            </button>
          )}
          {step === 5 ? (
            <button onClick={() => finish("/")} className="h-10 rounded-lg bg-brand px-5 text-[14px] font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer">
              {isOnboarded ? "Back to dashboard" : "Go to workspace"}
            </button>
          ) : (
            <button onClick={next} disabled={!canContinue || saving} className="h-10 rounded-lg bg-brand px-5 text-[14px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-40 disabled:pointer-events-none cursor-pointer">
              {step === 0 ? (isOnboarded ? "Review setup" : "Start setup") : (isOnboarded ? "Save & Continue" : "Continue")}
            </button>
          )}
        </footer>
      </section>
    </div>
  );
}

function Page({ eyebrow, title, text, children }: { eyebrow: string; title: string; text: string; children: any }) {
  return (
    <div className="fade-in">
      <div className="font-mono text-[12px] uppercase tracking-[.18em] text-brand-2">{eyebrow}</div>
      <h1 className="mt-4 text-[36px] font-semibold leading-tight tracking-[-0.02em]">{title}</h1>
      <p className="mt-3 max-w-[640px] text-[15px] leading-relaxed text-mute">{text}</p>
      <div className="mt-8">{children}</div>
    </div>
  );
}
const KEEP_OPTIONS: [number, string][] = [[30, "30 days"], [90, "90 days"], [120, "120 days"], [180, "6 months"], [365, "12 months"], [0, "Until I delete them"]];
const Row = ({ title, sub, children }: { title: string; sub?: any; children: any }) => (
  <div className="flex items-center gap-4 px-5 py-4"><div className="min-w-0 flex-1"><div className="text-[14.5px] font-medium">{title}</div>{sub && <div className="text-[12.5px] text-mute">{sub}</div>}</div>{children}</div>
);

function Welcome({ onSignIn, onboarded, onReview }: { onSignIn: () => void; onboarded?: boolean; onReview?: () => void }) {
  return (
    <div className="fade-in">
      <div className="font-mono text-[12px] uppercase tracking-[.18em] text-brand-2">WebMob internal tool</div>
      <h1 className="mt-5 text-[44px] font-semibold leading-[1.1] tracking-[-0.02em]">Meetings that take their own notes</h1>
      <p className="mt-4 max-w-[640px] text-[16px] leading-relaxed text-mute">Cadence records your calls, transcribes them on this computer, and turns every meeting into decisions and follow-ups you can search.</p>
      {onboarded && (
        <div className="mt-6 flex items-center justify-between gap-4 rounded-xl border border-ok/30 bg-ok/10 px-5 py-3.5 text-[14px]">
          <div className="flex items-center gap-2 text-ok font-medium">
            <CheckCircle2 className="size-4 shrink-0" />
            Cadence setup is already complete.
          </div>
          <button onClick={onReview} className="h-8 rounded-lg bg-brand px-3 text-[13px] font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer">
            Open setup summary
          </button>
        </div>
      )}
      <div className="mt-8 divide-y divide-line-subtle rounded-xl border border-line-subtle bg-panel">
        {[
          [AudioLines, "Two sources, never mixed up", "Your mic and the other side are recorded as separate tracks, so every speaker is clear."],
          [Bot, "A bot that shows up for you", "Cadence Notetaker joins Google Meet from your calendar, even when your laptop is closed."],
          [ShieldCheck, "Private by default", "Transcription and summaries run locally. Cloud AI is optional and per meeting."],
        ].map(([I, t, d]: any) => <div key={t} className="flex gap-4 px-6 py-5"><span className="size-11 shrink-0 rounded-lg bg-brand/12 text-brand-2 grid place-items-center"><I className="size-5" /></span><div><div className="text-[16px] font-semibold">{t}</div><div className="mt-0.5 text-[14px] text-mute">{d}</div></div></div>)}
      </div>
      <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-[14px] text-mute"><span>Works with</span>{[["Google Meet", "var(--success)"], ["Google Calendar", "var(--blue)"], ["Claude Code", "var(--accent-text)"], ["Whisper · Parakeet", "var(--faint)"]].map(([n, c]) => <span key={n} className="inline-flex items-center gap-2 text-ink"><span className="size-2 rounded-full" style={{ background: c }} />{n}</span>)}</div>
      <p className="mt-8 text-[14px] text-mute">Already use Cadence on another device? <button onClick={onSignIn} className="text-brand-2 hover:underline cursor-pointer">Sign in to your workspace</button></p>
    </div>
  );
}
