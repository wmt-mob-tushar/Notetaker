import { useEffect, useState, type ReactNode } from "react";
import { Send } from "lucide-react";
import { Bot, CalendarDays, Languages, Sparkles, FileText, Mail, HardDrive, Check, X, Cpu, Cloud, Copy } from "lucide-react";
import { api } from "../api.ts";
import { Button, Card, Field, Toggle, Pill, inputCls, cx } from "../ui.tsx";

function Section({ show, icon, title, desc, children }: { show: boolean; icon: ReactNode; title: string; desc: string; children: ReactNode }) {
  if (!show) return null;
  return (
    <Card className="p-6">
      <div className="flex gap-3 mb-5">
        <div className="size-9 rounded-[10px] bg-brand/12 text-brand-2 grid place-items-center shrink-0">{icon}</div>
        <div><h2 className="font-bold">{title}</h2><p className="text-[13px] text-mute">{desc}</p></div>
      </div>
      <div className="space-y-5">{children}</div>
    </Card>
  );
}
const SMTP_PRESETS = [
  { label: "Local test inbox (Mailpit)", smtpHost: "127.0.0.1", smtpPort: 1025, values: { smtpHost: "127.0.0.1", smtpPort: 1025, smtpSecurity: "none", smtpUser: "", smtpPass: "" } },
  { label: "Gmail / Google Workspace", smtpHost: "smtp.gmail.com", smtpPort: 587, values: { smtpHost: "smtp.gmail.com", smtpPort: 587, smtpSecurity: "starttls" } },
  { label: "Microsoft 365", smtpHost: "smtp.office365.com", smtpPort: 587, values: { smtpHost: "smtp.office365.com", smtpPort: 587, smtpSecurity: "starttls" } },
];
function smtpNote(s: any) {
  const host = String(s.smtpHost || "");
  if (/^(127\.|localhost$)/.test(host)) return <p className="rounded-lg border border-line bg-panel-2/40 px-3 py-2 text-[12.5px]">Local test server: mail stays on this computer. Start it with <code className="font-mono">bun run mail:start</code> and read it at <a className="text-brand-2 font-medium" href="http://127.0.0.1:8025" target="_blank" rel="noreferrer">127.0.0.1:8025</a>.</p>;
  if ((s.smtpSecurity || "none") === "none") return <p className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[12.5px]">This connection is not encrypted, so anyone on the network path can read the notes. Use STARTTLS or SSL/TLS for a real server.</p>;
  if (!s.smtpUser) return <p className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[12.5px]">Most real servers reject mail without a login. Add the username and password.</p>;
  return null;
}
function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1 rounded-[10px] border border-line bg-panel-2/50 p-1 w-fit">
      {options.map(([k, l]) => <button key={k} type="button" onClick={() => onChange(k)} className={cx("px-3 h-8 rounded-lg text-[13px] font-medium cursor-pointer", value === k ? "bg-panel text-ink shadow" : "text-mute hover:text-ink")}>{l}</button>)}
    </div>
  );
}
const PAGES: [string, string, string, ReactNode][] = [
  ["bot", "Meeting Bot", "Name and join behavior", <Bot className="size-4" />],
  ["calendar", "Calendar & Auto-Join", "Which meetings to join", <CalendarDays className="size-4" />],
  ["transcription", "Transcription", "Languages and engines", <Languages className="size-4" />],
  ["notes", "AI Notes", "Automatic notes", <Sparkles className="size-4" />],
  ["prompts", "Prompts", "MOM and meeting types", <FileText className="size-4" />],
  ["email", "Email", "How recaps are sent", <Mail className="size-4" />],
  ["storage", "Storage", "Where files are saved", <HardDrive className="size-4" />],
];
const PROMPTS: [string, string][] = [["mom", "MOM (main)"], ["standard", "Standard"], ["client_call", "Client call"], ["standup", "Stand-up"], ["sprint_planning", "Sprint"], ["interview", "Interview"]];
const Dot = ({ ok }: { ok: boolean }) => ok ? <Check className="size-4 text-ok" /> : <X className="size-4 text-bad" />;

export default function Settings({ state, toast, reloadState }: { state: any; toast: (t: any) => void; reloadState: () => Promise<void> }) {
  const [s, setS] = useState<any>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [page, setPage] = useState("bot");
  const [promptKey, setPromptKey] = useState("mom");
  const [testTo, setTestTo] = useState("");
  const [testing, setTesting] = useState(false);
  useEffect(() => { if (state?.settings && !dirty) setS(state.settings); }, [state]);
  if (!s) return <div className="h-96 rounded-[10px] shimmer" />;
  const set = (k: string, v: any) => { setS({ ...s, [k]: v }); setDirty(true); };
  const setMany = (patch: Record<string, any>) => { setS({ ...s, ...patch }); setDirty(true); };

  async function save() {
    setSaving(true);
    try { await api("/api/settings", { method: "PUT", body: s }); await reloadState(); setDirty(false); toast({ kind: "success", text: "Settings saved" }); } catch (e: any) { toast({ kind: "error", text: e.message }); }
    setSaving(false);
  }
  async function sendTest() {
    setTesting(true);
    try { await api("/api/email/test", { method: "POST", body: { to: testTo.trim() } }); toast({ kind: "success", text: `Test email sent to ${testTo.trim()}` }); }
    catch (e: any) { toast({ kind: "error", text: e.message }); }
    setTesting(false);
  }
  const defaultMom = state?.defaultMomPrompt || "";
  const promptDefault = promptKey === "mom" ? defaultMom : state?.defaultTemplatePrompts?.[promptKey] || "";
  const promptCustom = promptKey === "mom" ? s.momPrompt : s.templatePrompts?.[promptKey] || "";
  const promptValue = promptCustom || promptDefault;
  const setPrompt = (v: string) => {
    const next = v.trim() === promptDefault.trim() ? "" : v;
    if (promptKey === "mom") set("momPrompt", next);
    else { const { [promptKey]: _old, ...rest } = s.templatePrompts || {}; set("templatePrompts", next ? { ...rest, [promptKey]: next } : rest); }
  };
  const eng = state?.engines || {};
  const mcpCmd = `claude mcp add wmt-notetaker -- bun ${location.hostname ? "~/WMT/WorkSpace/Demo/wmt-notetaker" : ""}/mcp/src/index.ts`;

  return (
    <div className="fade-in space-y-6 max-w-6xl pb-24">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-mute text-sm mt-1">Everything runs on this computer. Recordings live in <span className="font-mono text-ink/80">~/WMT-Notetaker</span>.</p>
      </div>

      <div className="grid md:grid-cols-[230px_1fr] gap-5 items-start">
        <nav aria-label="Settings sections" className="md:sticky md:top-4 flex md:flex-col gap-1 overflow-x-auto rounded-[10px] border border-line-subtle bg-panel p-1.5">
          {PAGES.map(([k, label, sub, icon]) => (
            <button key={k} type="button" aria-current={page === k ? "page" : undefined} onClick={() => setPage(k)} className={cx("shrink-0 md:w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left cursor-pointer", page === k ? "bg-panel-2 text-ink" : "text-mute hover:text-ink")}>
              {icon}<span><span className="block text-[13.5px] font-medium whitespace-nowrap">{label}</span><span className="hidden md:block text-[11.5px] text-faint">{sub}</span></span>
            </button>
          ))}
        </nav>
        <div className="min-w-0 space-y-6">
      <Section show={page === "bot"} icon={<Bot className="size-5" />} title="Meeting Bot" desc="How the notetaker bot joins a Google Meet and records it.">
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Bot display name"><input className={inputCls} value={s.botName} onChange={e => set("botName", e.target.value)} /></Field>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Give up waiting room after" hint="seconds"><input type="number" className={inputCls} value={s.lobbyTimeoutSec} onChange={e => set("lobbyTimeoutSec", +e.target.value)} /></Field>
          <Field label="Leave after everyone else leaves" hint="seconds"><input type="number" className={inputCls} value={s.everyoneLeftSec ?? 15} onChange={e => set("everyoneLeftSec", +e.target.value)} /></Field>
        </div>
        <Field label="Chat message when the bot joins" hint="Lets everyone know the meeting is being recorded. Leave empty to post nothing."><input className={inputCls} value={s.chatNotice} onChange={e => set("chatNotice", e.target.value)} /></Field>
      </Section>

      <Section show={page === "calendar"} icon={<CalendarDays className="size-5" />} title="Calendar & Auto-Join" desc="Connect your Google Calendar, and choose which meetings the bot joins on its own.">
        <div className="rounded-[10px] border border-line bg-panel-2/40 p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-60"><div className="font-medium text-sm">Google account</div><div className="text-[12.5px] text-mute">{state?.google?.connected ? `Connected as ${state.google.email} (Calendar read + Gmail send)` : "Used for Google Calendar and sending recap emails."}</div></div>
            {state?.google?.connected ? <Button variant="outline" onClick={async () => { await api("/api/auth/google/disconnect", { body: {} }); location.reload(); }}>Disconnect</Button>
              : <Button variant="primary" disabled={!s.googleClientId || dirty} onClick={() => { location.href = "/api/auth/google/start"; }}>Connect calendar</Button>}
          </div>
          {!state?.google?.connected && <div className="grid sm:grid-cols-2 gap-3">
            <Field label="OAuth client ID" hint="Google Cloud → Credentials → OAuth client (Desktop app). Save before connecting."><input className={inputCls} value={s.googleClientId} onChange={e => set("googleClientId", e.target.value)} placeholder="xxxx.apps.googleusercontent.com" /></Field>
            <Field label="OAuth client secret"><input className={inputCls} type="password" value={s.googleClientSecret} onChange={e => set("googleClientSecret", e.target.value)} /></Field>
          </div>}
        </div>
        <Field label="Auto-join"><Seg value={s.autoJoin} options={[["all", "All Meet calls"], ["hosted", "Only ones I host"], ["external", "Only with external guests"], ["off", "Off — remind only"]]} onChange={v => set("autoJoin", v)} /></Field>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Remind me before" hint="minutes"><input type="number" className={inputCls} value={s.reminderMinutes} onChange={e => set("reminderMinutes", +e.target.value)} /></Field>
          <Field label="Bot joins early by" hint="seconds before start"><input type="number" className={inputCls} value={s.joinBeforeSec} onChange={e => set("joinBeforeSec", +e.target.value)} /></Field>
        </div>
        <Field label="Never auto-join meetings whose title contains" hint="Comma-separated"><input className={inputCls} value={s.excludeKeywords.join(", ")} onChange={e => set("excludeKeywords", e.target.value.split(",").map((x: string) => x.trim()).filter(Boolean))} /></Field>
      </Section>

      <Section show={page === "transcription"} icon={<Languages className="size-5" />} title="Transcription" desc="Recordings are saved first, then transcribed. Hybrid picks the best engine for each language.">
        <Field label="Mode"><Seg value={s.sttMode} options={[["hybrid", "Hybrid (recommended)"], ["cloud", "Cloud only"], ["local", "Offline only"]]} onChange={v => set("sttMode", v)} /></Field>
        <div className="rounded-[10px] border border-line overflow-hidden text-[13px]">
          <div className="grid grid-cols-[1.2fr_1fr] bg-panel-2/60 px-4 py-2 font-semibold text-mute"><span>Detected language</span><span>Engine ({s.sttMode})</span></div>
          {(s.sttMode === "hybrid" ? [["English", "Parakeet v2 · local, free"], ["Other European", "Parakeet v3 · local, free"], ["Hindi, Gujarati & Indian", "Sarvam saaras:v4"], ["Anything else", "Groq Whisper turbo"]]
            : s.sttMode === "cloud" ? [["Hindi, Gujarati & Indian", "Sarvam saaras:v4"], ["Everything else", "Groq Whisper large-v3"]]
              : [["English", "Parakeet v2"], ["Other European", "Parakeet v3"], ["Hindi", "Whisper large-v3-turbo"], ["Gujarati", "Indic model if installed, else Whisper (low accuracy)"]]).map(([a, b]) => (
            <div key={a} className="grid grid-cols-[1.2fr_1fr] px-4 py-2 border-t border-line"><span>{a}</span><span className="text-mute">{b}</span></div>
          ))}
          <div className="px-4 py-2 border-t border-line text-[12px] text-faint">Language is detected with Groq turbo on three short samples (majority vote). In “Mixed”, every ~2-minute section is detected and routed on its own.</div>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Language"><select className={inputCls} value={s.language} onChange={e => set("language", e.target.value)}>
            <option value="auto">Auto-detect</option><option value="mixed">Mixed — code-switching (per section)</option><option value="en">English</option><option value="hi">Hindi</option><option value="gu">Gujarati</option>
          </select></Field>
          <Field label="Vocabulary" hint="Names, products, jargon — improves accuracy"><input className={inputCls} value={s.vocabulary} onChange={e => set("vocabulary", e.target.value)} /></Field>
        </div>
        <label className="flex items-center gap-3 text-sm"><Toggle checked={s.localFallback} onChange={v => set("localFallback", v)} />Fall back to offline Whisper if every cloud engine fails</label>
        <div className="grid sm:grid-cols-2 gap-2">
          {Object.entries(eng).map(([k, v]: any) => (
            <div key={k} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2 text-[13px]" title={v.reason}>
              {v.offline ? <Cpu className="size-4 text-mute" /> : <Cloud className="size-4 text-mute" />}<span className="flex-1 truncate">{v.label}</span><Dot ok={v.available} />
            </div>
          ))}
        </div>
        <p className="text-[12px] text-faint">API keys are read from <span className="font-mono">~/WMT-Notetaker/.env</span> (GROQ_API_KEY, SARVAM_API_KEY). Offline models download on first use.</p>
      </Section>

      <Section show={page === "notes"} icon={<Sparkles className="size-5" />} title="AI Notes" desc="Claude Code on this computer writes the summary, Minutes of Meeting (MOM) and action items.">
        <div className="flex items-center gap-2 text-sm"><Dot ok={!!state?.claude} />{state?.claude ? "Claude Code CLI found" : "Claude Code CLI not found — install it and sign in"}</div>
        <label className="flex items-center gap-3 text-sm"><Toggle checked={s.autoSummarize} onChange={v => set("autoSummarize", v)} />Write notes automatically after every meeting</label>
        <Field label="Default template" hint="Which kind of meeting the notes are written for"><Seg value={s.summaryTemplate} options={[["standard", "Standard"], ["client_call", "Client call"], ["standup", "Stand-up"], ["sprint_planning", "Sprint"], ["interview", "Interview"]]} onChange={v => set("summaryTemplate", v)} /></Field>
        <div className="rounded-[10px] bg-panel-2/60 p-3 text-[12.5px]">
          <div className="text-mute mb-1.5">Ask Claude about your meetings from any Claude Code session:</div>
          <div className="flex items-center gap-2"><code className="flex-1 font-mono text-[12px] truncate">{mcpCmd}</code><button className="text-mute hover:text-ink cursor-pointer" onClick={() => navigator.clipboard.writeText(mcpCmd)} aria-label="Copy"><Copy className="size-4" /></button></div>
        </div>
      </Section>

      <Section show={page === "prompts"} icon={<FileText className="size-5" />} title="Prompts" desc="The instructions Claude follows. MOM is the main prompt; each meeting type adds its own extra instructions.">
        <div><div className="text-[13px] font-medium mb-1.5">Prompt to edit</div><Seg value={promptKey} options={PROMPTS as [string, string][]} onChange={setPromptKey} /></div>
        <Field label={PROMPTS.find(x => x[0] === promptKey)![1]} hint={promptKey === "mom" ? "Used for the MOM, summary and action items." : "Added to the main prompt for this type of meeting."}>
          <textarea rows={16} className={inputCls + " h-auto py-2 font-mono text-[12.5px] leading-relaxed"} value={promptValue}
            onChange={e => setPrompt(e.target.value)} />
        </Field>
        <div className="flex items-center gap-3 text-[12.5px] text-mute">
          <Button variant="outline" size="sm" disabled={!promptCustom} onClick={() => setPrompt("")}>Reset to default</Button>
          <span>{promptCustom ? "Using your custom prompt" : "Using the built-in prompt"}</span>
        </div>
      </Section>

      <Section show={page === "email"} icon={<Mail className="size-5" />} title="Email" desc="Who sends the recap email after a meeting, and how it is sent.">
        <Field label="Send emails through"><Seg value={s.emailMethod} options={[["gmail", "My Google account (Gmail)"], ["smtp", "SMTP server"]]} onChange={v => set("emailMethod", v)} /></Field>
        {s.emailMethod === "gmail" ? (
          <div className="rounded-[10px] border border-line bg-panel-2/40 p-4 text-sm">
            {state?.google?.connected ? <>Sending as <b>{state.google.email}</b>. Connect or switch accounts in Calendar &amp; Auto-Join.</> : <>Not connected. Connect your Google account in <b>Calendar &amp; Auto-Join</b> first.</>}
          </div>
        ) : (
          <>
            <Field label="Quick setup" hint="Fills in the server details. Real providers need your login (for Gmail and Office 365, an app password).">
              <div className="flex flex-wrap gap-2">
                {SMTP_PRESETS.map(p => (
                  <Button key={p.label} size="sm" variant={s.smtpHost === p.smtpHost && s.smtpPort === p.smtpPort ? "primary" : "outline"} onClick={() => setMany(p.values)}>{p.label}</Button>
                ))}
              </div>
            </Field>
            <div className="grid sm:grid-cols-3 gap-4">
              <Field label="SMTP host"><input className={inputCls} value={s.smtpHost} placeholder="smtp.example.com" onChange={e => set("smtpHost", e.target.value.trim())} /></Field>
              <Field label="Port"><input type="number" className={inputCls} value={s.smtpPort} onChange={e => set("smtpPort", +e.target.value)} /></Field>
              <Field label="Security">
                <select className={inputCls} value={s.smtpSecurity || "none"} onChange={e => set("smtpSecurity", e.target.value)}>
                  <option value="none">None (local test server)</option>
                  <option value="starttls">STARTTLS (port 587)</option>
                  <option value="tls">SSL/TLS (port 465)</option>
                </select>
              </Field>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Username" hint="Leave empty if the server needs no login"><input className={inputCls} value={s.smtpUser || ""} autoComplete="off" placeholder="notes@company.com" onChange={e => set("smtpUser", e.target.value.trim())} /></Field>
              <Field label="Password" hint="Stored on this computer only. SMTP_PASS in the environment takes priority."><input type="password" className={inputCls} value={s.smtpPass || ""} autoComplete="new-password" placeholder={s.smtpUser ? "App password" : ""} onChange={e => set("smtpPass", e.target.value)} /></Field>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="From address"><input className={inputCls} value={s.smtpFrom} placeholder="notes@example.com" onChange={e => set("smtpFrom", e.target.value.trim())} /></Field>
              <Field label="Sender name"><input className={inputCls} value={s.smtpFromName || ""} placeholder="Cadence Notes" onChange={e => set("smtpFromName", e.target.value)} /></Field>
            </div>
            {smtpNote(s)}
          </>
        )}
        <Field label="When notes are ready"><Seg value={s.emailMode} options={[["review", "Draft for review"], ["auto", "Send automatically"], ["off", "Off"]]} onChange={v => set("emailMode", v)} /></Field>
        <Field label="Your email" hint={state?.google?.connected ? `Leave empty to use your Google account (${state.google.email})` : "Where your own copy of every recap goes"}>
          <input className={inputCls} type="email" value={s.emailOwner ?? ""} placeholder={state?.google?.email || "you@company.com"} onChange={e => set("emailOwner", e.target.value.trim())} />
        </Field>
        <label className="flex items-center gap-3 text-sm"><Toggle checked={s.emailOwnerCopy !== false} onChange={v => set("emailOwnerCopy", v)} />Send me the recap automatically as soon as the notes are ready</label>
        <label className="flex items-center gap-3 text-sm"><Toggle checked={s.emailFromChat !== false} onChange={v => set("emailFromChat", v)} />Also send it to anyone who types their email in the Meet chat (the chat is included in the recap)</label>
        <Field label="Always CC" hint="Comma-separated, e.g. a project mailing list"><input className={inputCls} value={s.emailExtraRecipients.join(", ")} onChange={e => set("emailExtraRecipients", e.target.value.split(",").map((x: string) => x.trim()).filter(Boolean))} /></Field>
        <div className="rounded-[10px] border border-line p-4 space-y-2">
          <div className="text-sm font-medium">Send a test email</div>
          <div className="flex flex-wrap gap-2">
            <input className={inputCls + " flex-1 min-w-60"} type="email" value={testTo} placeholder="you@example.com" onChange={e => setTestTo(e.target.value)} />
            <Button variant="outline" loading={testing} disabled={dirty || !testTo.includes("@")} onClick={sendTest}><Send className="size-4" />Send test</Button>
          </div>
          {dirty && <div className="text-[12px] text-faint">Save your settings first, then send the test.</div>}
        </div>
      </Section>

      <Section show={page === "storage"} icon={<HardDrive className="size-5" />} title="Storage" desc="Each meeting is a folder: recording.mp4, audio.flac, speakers.jsonl, transcript.json/.srt/.vtt/.txt.">
        <div className="text-sm font-mono text-mute">~/WMT-Notetaker/meetings/</div>
      </Section>

        </div>
      </div>

      {dirty && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 md:left-[calc(50%+116px)] z-40 flex items-center gap-3 rounded-[10px] border border-line bg-panel px-4 py-3 shadow-2xl fade-in">
          <span className="text-sm text-mute">Unsaved changes</span>
          <Button variant="ghost" size="sm" onClick={() => { setS(state.settings); setDirty(false); }}>Discard</Button>
          <Button variant="primary" size="sm" loading={saving} onClick={save}>Save</Button>
        </div>
      )}
    </div>
  );
}
