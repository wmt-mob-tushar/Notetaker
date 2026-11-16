import { useEffect, useState, type ReactNode } from "react";
import { Bot, CalendarDays, Languages, Sparkles, Mail, HardDrive, Check, X, LogIn, Cpu, Cloud, Copy } from "lucide-react";
import { api } from "../api.ts";
import { Button, Card, Field, Toggle, Pill, inputCls, cx } from "../ui.tsx";

function Section({ icon, title, desc, children }: { icon: ReactNode; title: string; desc: string; children: ReactNode }) {
  return (
    <Card className="p-6">
      <div className="flex gap-3 mb-5">
        <div className="size-9 rounded-xl bg-brand/12 text-brand-2 grid place-items-center shrink-0">{icon}</div>
        <div><h2 className="font-bold">{title}</h2><p className="text-[13px] text-mute">{desc}</p></div>
      </div>
      <div className="space-y-5">{children}</div>
    </Card>
  );
}
function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1 rounded-xl border border-line bg-panel-2/50 p-1 w-fit">
      {options.map(([k, l]) => <button key={k} type="button" onClick={() => onChange(k)} className={cx("px-3 h-8 rounded-lg text-[13px] font-medium cursor-pointer", value === k ? "bg-panel text-ink shadow" : "text-mute hover:text-ink")}>{l}</button>)}
    </div>
  );
}
const Dot = ({ ok }: { ok: boolean }) => ok ? <Check className="size-4 text-emerald-400" /> : <X className="size-4 text-red-400" />;

export default function Settings({ state, toast }: { state: any; toast: (t: any) => void }) {
  const [s, setS] = useState<any>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [login, setLogin] = useState<{ mode: "window" | "vnc"; port?: number } | null>(null);
  useEffect(() => { if (login?.mode === "window" && state && !state.botLoginOpen) setLogin(null); }, [state?.botLoginOpen]);
  useEffect(() => { if (state?.settings && !dirty) setS(state.settings); }, [state]);
  if (!s) return <div className="h-96 rounded-2xl shimmer" />;
  const set = (k: string, v: any) => { setS({ ...s, [k]: v }); setDirty(true); };

  async function save() {
    setSaving(true);
    try { await api("/api/settings", { method: "PUT", body: s }); setDirty(false); toast({ kind: "success", text: "Settings saved" }); } catch (e: any) { toast({ kind: "error", text: e.message }); }
    setSaving(false);
  }
  const eng = state?.engines || {};
  const mcpCmd = `claude mcp add wmt-notetaker -- bun ${location.hostname ? "~/WMT/WorkSpace/Demo/wmt-notetaker" : ""}/mcp/src/index.ts`;

  return (
    <div className="fade-in space-y-6 max-w-4xl pb-24">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Settings</h1>
        <p className="text-mute text-sm mt-1">Everything runs on this computer. Recordings live in <span className="font-mono text-ink/80">~/WMT-Notetaker</span>.</p>
      </div>

      <Section icon={<Bot className="size-5" />} title="Meeting bot" desc="How WMT Notetaker joins and records Google Meet.">
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Bot display name"><input className={inputCls} value={s.botName} onChange={e => set("botName", e.target.value)} /></Field>
          <Field label="Bot engine"><Seg value={s.botEngine || "attendee"} options={[["attendee", "Attendee (recommended)"], ["builtin", "Built-in Docker bot"]]} onChange={v => set("botEngine", v)} /></Field>
          <Field label="Video quality"><Seg value={s.quality} options={[["1080p", "1080p HD"], ["720p", "720p"]]} onChange={v => set("quality", v)} /></Field>
        </div>
        <div className="rounded-xl border border-line bg-panel-2/40 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-60">
              <div className="font-medium text-sm flex items-center gap-2">Bot Google account {state?.botAccount ? <Pill className="text-emerald-300 border-emerald-500/30">Signed in</Pill> : <Pill className="text-amber-300 border-amber-500/30">Guest mode</Pill>}</div>
              {state?.botAccount
                ? <p className="text-[12.5px] text-mute mt-1">The bot joins as <span className="text-ink font-medium">{state?.botAccountInfo?.name || state?.botAccountInfo?.email || "the signed-in Google account"}</span>{state?.botAccountInfo?.email && state?.botAccountInfo?.name ? <span className="font-mono"> · {state.botAccountInfo.email}</span> : null}. Meet shows that account's name, so a dedicated account named "WMT Notetaker" looks best.</p>
                : <p className="text-[12.5px] text-mute mt-1">Sign the bot into a Google account so Google stops refusing it, and so it skips the waiting room in your Workspace. A dedicated account (e.g. notetaker@webmobtech.com) is best; any account works. Without one the bot joins as a guest.</p>}
            </div>
            {!login ? (
              <div className="flex gap-2">
                <Button variant={state?.botAccount ? "outline" : "primary"} onClick={async () => { try { setLogin(await api("/api/bot/login/start", { body: { mode: "window" } })); } catch (e: any) { toast({ kind: "error", text: e.message }); } }}><LogIn className="size-4" />{state?.botAccount ? "Switch account" : "Sign in bot account"}</Button>
                {state?.botAccount && <Button variant="ghost" onClick={async () => { await api("/api/bot/account", { method: "DELETE" }); toast({ kind: "info", text: "Bot account removed — guest mode" }); }}>Sign out</Button>}
              </div>
            ) : (
              <Button variant="primary" onClick={async () => { const r = await api("/api/bot/login/stop", { body: {} }); setLogin(null); toast({ kind: r.ready ? "success" : "info", text: r.ready ? `Bot account saved${r.account?.email ? ` (${r.account.email})` : ""}` : "Closed — no sign-in detected" }); }}>Done — save session</Button>
            )}
          </div>
          {login?.mode === "window" && (
            <div className="mt-4 rounded-lg border border-brand/30 bg-brand/5 p-4 text-sm space-y-1.5">
              <div className="font-medium">A Chrome window opened on your desktop</div>
              <ol className="list-decimal ml-5 text-mute text-[13px] space-y-0.5">
                <li>Sign in to the Google account the bot should use (phone prompts / 2-step work normally).</li>
                <li>When you land on the Meet home page, close that window, or click <span className="text-ink">Done — save session</span>.</li>
              </ol>
              <p className="text-[12px] text-mute">It's a separate profile, not your normal Chrome. The session is saved on this computer only.</p>
            </div>
          )}
          {login?.mode === "vnc" && <iframe title="bot login" className="mt-4 w-full aspect-[16/10] rounded-lg border border-line bg-black" src={`http://127.0.0.1:${login.port}/vnc.html?autoconnect=true&resize=scale`} />}
          <label className="mt-3 flex items-center gap-3 text-sm"><Toggle checked={s.botAuthenticated} onChange={v => set("botAuthenticated", v)} />Use the signed-in account when available</label>
          <div className="mt-4 grid sm:grid-cols-[minmax(0,1fr)_auto] gap-3 items-end">
            <Field label="Bot account email" hint="the account signed in above">
              <input className={inputCls} placeholder="notetaker@webmobtech.com" value={s.botEmail || ""} onChange={e => set("botEmail", e.target.value)} />
            </Field>
            <label className="flex items-center gap-3 text-sm pb-2"><Toggle checked={s.inviteBot ?? true} onChange={v => set("inviteBot", v)} />Add the bot to my calendar invites</label>
          </div>
          <p className="text-[12px] text-mute mt-2">This is what Otter and Fireflies do: with the bot's email on the invite, it joins without waiting to be admitted, even when the host has turned off "ask to join". Only meetings you organise are changed, and guests aren't emailed.</p>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Give up waiting room after" hint="seconds"><input type="number" className={inputCls} value={s.lobbyTimeoutSec} onChange={e => set("lobbyTimeoutSec", +e.target.value)} /></Field>
          <Field label="Leave after everyone else leaves" hint="seconds"><input type="number" className={inputCls} value={s.everyoneLeftSec ?? 15} onChange={e => set("everyoneLeftSec", +e.target.value)} /></Field>
          <Field label="Leave if nobody joins within" hint="seconds"><input type="number" className={inputCls} value={s.aloneTimeoutSec} onChange={e => set("aloneTimeoutSec", +e.target.value)} /></Field>
        </div>
        <Field label="Chat message when the bot joins" hint="Lets everyone know the meeting is being recorded. Leave empty to post nothing."><input className={inputCls} value={s.chatNotice} onChange={e => set("chatNotice", e.target.value)} /></Field>
      </Section>

      <Section icon={<CalendarDays className="size-5" />} title="Calendar & auto-join" desc="Reminders before meetings, and which meetings the bot joins on its own.">
        <div className="rounded-xl border border-line bg-panel-2/40 p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-60"><div className="font-medium text-sm">Google account</div><div className="text-[12.5px] text-mute">{state?.google?.connected ? `Connected as ${state.google.email} (Calendar read + Gmail send)` : "Used for Google Calendar and sending recap emails."}</div></div>
            {state?.google?.connected ? <Button variant="outline" onClick={async () => { await api("/api/auth/google/disconnect", { body: {} }); location.reload(); }}>Disconnect</Button>
              : <Button variant="primary" disabled={!s.googleClientId || dirty} onClick={() => { location.href = "/api/auth/google/start"; }}>Connect Google</Button>}
          </div>
          {!state?.google?.connected && <div className="grid sm:grid-cols-2 gap-3">
            <Field label="OAuth client ID" hint="Google Cloud → Credentials → OAuth client (Desktop app). Save before connecting."><input className={inputCls} value={s.googleClientId} onChange={e => set("googleClientId", e.target.value)} placeholder="xxxx.apps.googleusercontent.com" /></Field>
            <Field label="OAuth client secret"><input className={inputCls} type="password" value={s.googleClientSecret} onChange={e => set("googleClientSecret", e.target.value)} /></Field>
          </div>}
          <div className="text-[12px] text-faint">Microsoft Outlook calendar: planned for phase 2 (Microsoft Graph).</div>
        </div>
        <Field label="Auto-join"><Seg value={s.autoJoin} options={[["all", "All Meet calls"], ["hosted", "Only ones I host"], ["external", "Only with external guests"], ["off", "Off — remind only"]]} onChange={v => set("autoJoin", v)} /></Field>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Remind me before" hint="minutes"><input type="number" className={inputCls} value={s.reminderMinutes} onChange={e => set("reminderMinutes", +e.target.value)} /></Field>
          <Field label="Bot joins early by" hint="seconds before start"><input type="number" className={inputCls} value={s.joinBeforeSec} onChange={e => set("joinBeforeSec", +e.target.value)} /></Field>
        </div>
        <Field label="Never auto-join meetings whose title contains" hint="Comma-separated"><input className={inputCls} value={s.excludeKeywords.join(", ")} onChange={e => set("excludeKeywords", e.target.value.split(",").map((x: string) => x.trim()).filter(Boolean))} /></Field>
      </Section>

      <Section icon={<Languages className="size-5" />} title="Transcription" desc="Recordings are saved first, then transcribed. Hybrid picks the best engine for each language.">
        <Field label="Mode"><Seg value={s.sttMode} options={[["hybrid", "Hybrid (recommended)"], ["cloud", "Cloud only"], ["local", "Offline only"]]} onChange={v => set("sttMode", v)} /></Field>
        <div className="rounded-xl border border-line overflow-hidden text-[13px]">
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

      <Section icon={<Sparkles className="size-5" />} title="AI notes (local Claude Code)" desc="Summaries, MOM and action items are written by Claude Code running on this machine through the WMT Notetaker MCP server.">
        <div className="flex items-center gap-2 text-sm"><Dot ok={!!state?.claude} />{state?.claude ? "Claude Code CLI found" : "Claude Code CLI not found — install it and sign in"}</div>
        <label className="flex items-center gap-3 text-sm"><Toggle checked={s.autoSummarize} onChange={v => set("autoSummarize", v)} />Write notes automatically after every meeting</label>
        <Field label="Default template"><Seg value={s.summaryTemplate} options={[["standard", "Standard"], ["client_call", "Client call"], ["standup", "Stand-up"], ["sprint_planning", "Sprint"], ["interview", "Interview"]]} onChange={v => set("summaryTemplate", v)} /></Field>
        <div className="rounded-xl bg-panel-2/60 p-3 text-[12.5px]">
          <div className="text-mute mb-1.5">Ask Claude about your meetings from any Claude Code session:</div>
          <div className="flex items-center gap-2"><code className="flex-1 font-mono text-[12px] truncate">{mcpCmd}</code><button className="text-mute hover:text-ink cursor-pointer" onClick={() => navigator.clipboard.writeText(mcpCmd)} aria-label="Copy"><Copy className="size-4" /></button></div>
        </div>
      </Section>

      <Section icon={<Mail className="size-5" />} title="Email recap" desc="Send the summary, action items, MOM and transcript to participants after each meeting (via your Gmail).">
        <Field label="When notes are ready"><Seg value={s.emailMode} options={[["review", "Draft for review"], ["auto", "Send automatically"], ["off", "Off"]]} onChange={v => set("emailMode", v)} /></Field>
        <Field label="Always CC" hint="Comma-separated, e.g. a project mailing list"><input className={inputCls} value={s.emailExtraRecipients.join(", ")} onChange={e => set("emailExtraRecipients", e.target.value.split(",").map((x: string) => x.trim()).filter(Boolean))} /></Field>
      </Section>

      <Section icon={<HardDrive className="size-5" />} title="Storage" desc="Each meeting is a folder: recording.mp4, audio.flac, speakers.jsonl, transcript.json/.srt/.vtt/.txt.">
        <div className="text-sm font-mono text-mute">~/WMT-Notetaker/meetings/</div>
      </Section>

      {dirty && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 md:left-[calc(50%+116px)] z-40 flex items-center gap-3 rounded-2xl border border-line bg-panel px-4 py-3 shadow-2xl fade-in">
          <span className="text-sm text-mute">Unsaved changes</span>
          <Button variant="ghost" size="sm" onClick={() => { setS(state.settings); setDirty(false); }}>Discard</Button>
          <Button variant="primary" size="sm" loading={saving} onClick={save}>Save</Button>
        </div>
      )}
    </div>
  );
}
