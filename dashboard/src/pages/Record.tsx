import { useEffect, useRef, useState } from "react";
import { Mic, Monitor, Upload, Square, Users, Laptop, FileAudio } from "lucide-react";
import { api, useData, clock } from "../api.ts";
import { Button, Card, Toggle, Field, inputCls, cx } from "../ui.tsx";

export default function Record({ toast, state }: { toast: (t: any) => void; state: any }) {
  const { data: dev } = useData<any>("/api/capture/devices", []);
  const [mode, setMode] = useState<"inperson" | "local">("inperson");
  const [title, setTitle] = useState("");
  const [mic, setMic] = useState("");
  const [screen, setScreen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const cap = state?.capture;
  useEffect(() => { if (!cap) return; const i = setInterval(() => setTick(x => x + 1), 1000); return () => clearInterval(i); }, [cap]);
  const fileRef = useRef<HTMLInputElement>(null);

  async function start() {
    setBusy(true);
    try { await api("/api/capture/start", { body: { mode, title: title || undefined, mic: mic || undefined, screen } }); }
    catch (e: any) { toast({ kind: "error", text: e.message }); }
    setBusy(false);
  }
  async function stop() {
    setBusy(true);
    const r = await api("/api/capture/stop", { body: {} }).catch(e => toast({ kind: "error", text: e.message }));
    setBusy(false);
    if (r?.id) location.hash = `/meetings/${r.id}`;
  }
  async function upload(f: File) {
    const fd = new FormData();
    fd.append("file", f); fd.append("title", title || f.name.replace(/\.[^.]+$/, "")); fd.append("inperson", mode === "inperson" ? "1" : "0");
    setBusy(true);
    try { const r = await api("/api/upload", { body: fd }); location.hash = `/meetings/${r.id}`; } catch (e: any) { toast({ kind: "error", text: e.message }); }
    setBusy(false);
  }

  if (cap) {
    const secs = Math.floor((Date.now() - cap.started) / 1000) + tick * 0;
    return (
      <div className="fade-in max-w-xl mx-auto pt-10 text-center">
        <div className="relative mx-auto size-40 grid place-items-center">
          <span className="absolute inset-0 rounded-full bg-red-500/15 animate-ping" />
          <span className="absolute inset-4 rounded-full bg-red-500/20" />
          <span className="relative size-24 rounded-full bg-red-500 grid place-items-center shadow-[0_0_60px_-10px] shadow-red-500"><Mic className="size-10 text-white" /></span>
        </div>
        <div className="mt-8 font-mono text-5xl font-medium tabular-nums">{clock(secs)}</div>
        <div className="mt-2 text-mute">{cap.mode === "local" ? "Recording your mic and this computer's audio as separate tracks" : "Recording the room microphone"}</div>
        <Button variant="danger" className="mt-8 h-12 px-8" loading={busy} onClick={stop}><Square className="size-4 fill-current" />Stop &amp; process</Button>
      </div>
    );
  }

  return (
    <div className="fade-in space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Record</h1>
        <p className="text-mute text-sm mt-1">For meetings the bot can't join: physical meetings, or calls on any app on this computer.</p>
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        {[
          { k: "inperson", icon: Users, title: "In-person meeting", text: "Room microphone. Speakers are separated automatically (Speaker 1, 2…)." },
          { k: "local", icon: Laptop, title: "Call on this computer", text: "Your mic and the system audio as two tracks: “Me” vs “Others”. Works with any app." },
        ].map(o => (
          <button key={o.k} onClick={() => setMode(o.k as any)} className={cx("text-left rounded-2xl border p-5 transition-all cursor-pointer", mode === o.k ? "border-brand/60 bg-brand/8 glow-brand" : "border-line bg-panel hover:border-faint")}>
            <o.icon className={cx("size-6", mode === o.k ? "text-brand-2" : "text-mute")} />
            <div className="font-semibold mt-3">{o.title}</div>
            <div className="text-[13px] text-mute mt-1">{o.text}</div>
          </button>
        ))}
      </div>
      <Card className="p-5 space-y-4">
        <Field label="Title"><input value={title} onChange={e => setTitle(e.target.value)} placeholder={mode === "inperson" ? "e.g. Client visit — Acme" : "e.g. WhatsApp call with vendor"} className={inputCls} /></Field>
        <Field label="Microphone" hint={dev ? `Default: ${dev.defaultSource}` : undefined}>
          <select value={mic} onChange={e => setMic(e.target.value)} className={inputCls}>
            <option value="">System default</option>
            {dev?.mics?.map((m: string) => <option key={m} value={m}>{m}</option>)}
          </select>
        </Field>
        {mode === "local" && (
          <div className="flex items-center justify-between gap-4 rounded-xl bg-panel-2/60 px-4 py-3">
            <div className="flex gap-3"><Monitor className="size-5 text-mute mt-0.5" /><div><div className="text-sm font-medium">Also record the screen</div><div className="text-[12px] text-mute">X11 only. System audio comes from <span className="font-mono">{dev?.defaultSink}.monitor</span></div></div></div>
            <Toggle checked={screen} onChange={setScreen} label="Record screen" />
          </div>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          <Button variant="primary" className="h-11 px-6" loading={busy} onClick={start}><Mic className="size-4" />Start recording</Button>
          <Button variant="outline" className="h-11" onClick={() => fileRef.current?.click()}><Upload className="size-4" />Upload a recording</Button>
          <input ref={fileRef} type="file" accept="audio/*,video/*" className="hidden" onChange={e => e.target.files?.[0] && upload(e.target.files[0])} />
        </div>
      </Card>
      <p className="text-[12.5px] text-faint flex gap-2"><FileAudio className="size-4 shrink-0" />Audio is saved to ~/WMT-Notetaker/meetings first and transcribed after you stop, using your transcription settings.</p>
    </div>
  );
}
