import { useEffect, useState } from "react";
import { Download, Mic, Sparkles, Zap, Check, ArrowRight, ShieldCheck, WifiOff, Cloud, Clock, Monitor, Terminal, Globe, Smartphone, FileText, ChevronDown, ExternalLink, Plus, Minus, KeyRound, ListChecks, Lock, Building2 } from "lucide-react";
import { cx } from "../ui.tsx";
import { useData } from "../api.ts";

const NAV = [["Features", "features"], ["How it works", "how"], ["Privacy", "privacy"], ["Setup guide", "setup"], ["Release notes", "releases"]];

const RELEASES = [
  { v: "2.4.0", date: "Nov 2026", items: ["New Cadence look: sidebar, overview, recorder, meetings list and meeting pages", "Live Recorder: separate mic and system-audio meters, pause/resume, markers and notes", "Recording page with combined mix plus separate microphone and system-audio tracks", "Google Calendar sync every minute; the bot joins 4 minutes before, on by default", "Offline transcription (Parakeet, Whisper) set up by transcriber/setup.sh"] },
  { v: "2.3.0", date: "Oct 2026", items: ["Attendee bot engine bundled in one folder", "Multi-user Google sign-in and encrypted calendar tokens"] },
];

const STEPS = [
  { icon: Mic, title: "Capture", text: "Record from your computer with mic and system audio on separate tracks — or send the bot to Meet, Zoom and Teams from your calendar.", tags: ["Desktop recorder", "Cloud bot"] },
  { icon: Sparkles, title: "Understand", text: "Live transcripts with real speaker names, then a summary written by a local model the moment the call ends.", tags: ["Whisper", "Ollama", "Speakers"] },
  { icon: Zap, title: "Follow through", text: "Decisions, action items and a follow-up email — synced to Linear and searchable across every meeting you've had.", tags: ["Action items", "Ask AI"] },
];

const FEATURES = [
  { eyebrow: "Two sources, never mixed up", title: "Your voice and theirs, on separate tracks.", text: "The desktop recorder captures your microphone and system audio independently, with live meters for each — so if a source drops, you'll know instantly, not after the call.", bullets: ["Live waveforms and level meters per source", "Crash recovery up to the last autosave", "Works fully offline, syncs later"], img: "recorder.png" },
  { eyebrow: "A bot that shows up for you", title: "Even when your laptop is closed.", text: "Cadence Notetaker joins Google Meet, Zoom and Teams straight from your calendar, records video and audio, and handles waiting rooms — then hands everything to the same notes pipeline.", bullets: ["Auto-join rules per calendar and guest type", "Video recordings with synced transcript", "Announces itself so everyone knows"], img: "meeting.png", flip: true },
  { eyebrow: "Ask your meetings anything", title: "Every decision, one question away.", text: "Search across months of calls in plain language. Answers cite the exact meeting and timestamp, so you can jump straight to the moment it was said.", bullets: ["Cited answers with timestamps", "Runs on a local model by default", "Turn any answer into a report or email"], img: "meetings.png" },
];

const PRIVACY = [
  { icon: ShieldCheck, title: "On-device AI", text: "Whisper and llama run locally on x64." },
  { icon: WifiOff, title: "Works offline", text: "Record and transcribe on a plane; sync when you land." },
  { icon: Cloud, title: "Cloud AI is opt-in", text: "Pick a cloud provider per meeting, or never use one." },
  { icon: Clock, title: "You control retention", text: "Audio auto-deletes after 90 days by default; change it in Settings." },
];

const SETUP = [
  { icon: Download, title: "Download & install", text: "Run the Windows installer, or install the .deb, .rpm or AppImage on Linux." },
  { icon: KeyRound, title: "Sign in with WebMob SSO", text: "Use your @webmobtech.com Google account. Your workspace is picked automatically." },
  { icon: Mic, title: "Allow mic & system audio", text: "Grant both permissions so every participant ends up in the transcript." },
  { icon: ListChecks, title: "Connect your calendar", text: "Optional. Lets the bot join your scheduled calls for you." },
];

const FAQ = [
  ["Do participants know they're being recorded?", "Yes. The bot joins under a clear name and posts a message in chat, and the desktop recorder asks you to confirm before it starts."],
  ["Who can see my recordings?", "Only you, by default. Recordings and notes live on your computer; you choose what to share with teammates."],
  ["Does it work without the internet?", "Recording and on-device transcription work offline. Calendar sync, the cloud bot and sharing need a connection."],
  ["Which AI models does it use?", "Whisper or Parakeet for transcription and a local model through Claude Code or Ollama for summaries. Cloud engines are opt-in."],
  ["Where do I report a bug or get help?", "Ask in #cadence-help on Slack, or use Report a bug in the app's Help menu."],
];

const Logo = ({ size = 28 }: { size?: number }) => <img src="/logo.svg" alt="" width={size} height={size} />;
const btnPrimary = "inline-flex items-center justify-center gap-2 h-11 rounded-lg bg-[#7062FF] px-5 text-[14px] font-medium text-white hover:bg-[#8275FF] transition-colors";
const btnGhost = "inline-flex items-center justify-center gap-2 h-11 rounded-lg border border-white/12 bg-white/[.04] px-5 text-[14px] font-medium text-white hover:bg-white/[.08] transition-colors";
const Shot = ({ src, className }: { src: string; className?: string }) => (
  <div className={cx("rounded-xl border border-white/10 bg-[#0B0D12] p-1.5 shadow-[0_30px_90px_-30px_rgba(112,98,255,.45)]", className)}>
    <img src={`/landing/${src}`} alt="" loading="lazy" className="w-full rounded-lg" />
  </div>
);
const Eyebrow = ({ children }: { children: string }) => <div className="font-mono text-[11px] uppercase tracking-[.2em] text-[#636A7B]">{children}</div>;

/** Scroll to a section. The app uses hash routing, so a plain #anchor link would change the route. */
const scrollTo = (id: string) => (e?: { preventDefault: () => void }) => {
  e?.preventDefault();
  const el = document.getElementById(id); if (!el) return;
  const box = (el.closest(".overflow-y-auto") as HTMLElement | null) || document.documentElement;
  // land on the section's content, not on its (large) top padding, just below the sticky header
  const pad = parseFloat(getComputedStyle(el).paddingTop) || 0;
  const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop + pad - 88;
  box.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
};

export default function Landing() {
  const [open, setOpen] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const { data: st } = useData<any>("/api/state", []);
  const enter = st?.settings?.onboarded ? "#/" : "#/onboarding";   // first visit: start the setup guide; afterwards: the app
  const soon = (what: string) => (e: { preventDefault: () => void }) => { e.preventDefault(); setNote(`${what} isn't published yet. Ask IT (#cadence-help) for the build.`); setTimeout(() => setNote(null), 4000); };
  // the landing page is always dark, whatever the app theme is
  useEffect(() => {
    const prev = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = "dark";
    return () => { if (prev) document.documentElement.dataset.theme = prev; };
  }, []);

  return (
    <div className="landing-top min-h-full bg-[#0B0D12] text-[#F5F6FA] selection:bg-[#7062FF]/40">
      <div className="absolute inset-x-0 top-0 h-[620px] bg-[radial-gradient(ellipse_at_50%_-10%,rgba(112,98,255,.28),transparent_65%)] pointer-events-none" />

      <div className="sticky top-0 z-30 border-b border-transparent bg-[#0B0D12]/70 backdrop-blur"><header className="mx-auto flex max-w-[1120px] items-center gap-8 px-6 h-16">
        <a href="#/landing" onClick={e => { e.preventDefault(); document.querySelector(".landing-top")?.scrollIntoView({ behavior: "smooth" }); }} className="flex items-center gap-2.5"><Logo /><span className="leading-tight"><span className="block text-[15px] font-semibold">Cadence</span><span className="block font-mono text-[8.5px] uppercase tracking-[.18em] text-[#636A7B]">by WebMob Technologies</span></span></a>
        <nav className="hidden md:flex gap-7 ml-6 text-[13px] text-[#9299AA]">{NAV.map(([l, id]) => <a key={l} href={`#/landing`} onClick={scrollTo(id)} className="hover:text-white">{l}</a>)}</nav>
        <span className="flex-1" />
        <a href={enter} className="hidden sm:inline text-[13px] text-[#9299AA] hover:text-white">Sign in with SSO</a>
        <a href="#/landing" onClick={scrollTo("setup")} className="inline-flex h-9 items-center gap-2 rounded-lg bg-white px-3.5 text-[13px] font-medium text-[#0B0D12]"><Download className="size-3.5" />Download</a>
      </header></div>

      <main className="relative z-10">
        {/* hero */}
        <section className="mx-auto max-w-[1120px] px-6 pt-16 text-center">
          <a href="#/landing" onClick={scrollTo("releases")} className="mx-auto inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[.04] py-1 pl-1 pr-3 text-[12px] text-[#9299AA]"><span className="rounded-full bg-[#7062FF] px-2 py-0.5 text-[11px] font-medium text-white">v2.4.0</span>Now available internally — Teams bot &amp; 2× faster local transcription<ArrowRight className="size-3" /></a>
          <h1 className="mx-auto mt-7 max-w-[720px] text-[44px] sm:text-[64px] font-semibold leading-[1.05] tracking-[-0.03em]">Be in the meeting.<br />Not in your notes.</h1>
          <p className="mx-auto mt-6 max-w-[620px] text-[16px] leading-relaxed text-[#9299AA]">WebMob's in-house meeting assistant. It records your calls — your mic and everyone else on separate tracks — and turns them into decisions, action items and answers you can search. Runs on your computer.</p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <a href="#/landing" onClick={scrollTo("setup")} className={btnPrimary}><Download className="size-4" />Download for Windows</a>
            <a href={enter} className={btnGhost}><Globe className="size-4" />Open web app</a>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-[12px] text-[#636A7B]">
            <span className="inline-flex items-center gap-1.5"><Monitor className="size-3.5" />Windows 10/11 · Ubuntu 22.04+ · Fedora 39+</span>
            <span className="inline-flex items-center gap-1.5"><Lock className="size-3.5" />Sign in with your WebMob account</span>
            <span className="inline-flex items-center gap-1.5"><Building2 className="size-3.5" />Internal use only</span>
          </div>
          <Shot src="recorder.png" className="mt-14" />
        </section>

        {/* how it works */}
        <section id="how" className="scroll-mt-20 mx-auto max-w-[1120px] px-6 pt-32">
          <Eyebrow>How it works</Eyebrow>
          <h2 className="mt-4 max-w-[560px] text-[36px] font-semibold leading-[1.12] tracking-[-0.02em]">From conversation to follow-through, without lifting a pen.</h2>
          <div className="mt-12 grid gap-px overflow-hidden rounded-2xl border border-white/10 bg-white/10 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <div key={s.title} className="relative bg-[#0E1118] p-7">
                <span className="absolute right-6 top-6 font-mono text-[11px] text-[#636A7B]">0{i + 1}</span>
                <span className="grid size-10 place-items-center rounded-lg bg-[#7062FF]/15 text-[#ABA2FF]"><s.icon className="size-5" /></span>
                <h3 className="mt-6 text-[18px] font-semibold">{s.title}</h3>
                <p className="mt-2 text-[14px] leading-relaxed text-[#9299AA]">{s.text}</p>
                <div className="mt-5 flex flex-wrap gap-2">{s.tags.map(t => <span key={t} className="rounded-md border border-white/10 bg-white/[.03] px-2 py-1 text-[11px] text-[#9299AA]">{t}</span>)}</div>
              </div>
            ))}
          </div>
        </section>

        {/* features */}
        <div id="features" className="scroll-mt-20">
          {FEATURES.map(f => (
            <section key={f.title} className="mx-auto grid max-w-[1120px] items-center gap-14 px-6 pt-36 md:grid-cols-2">
              <div className={cx(f.flip && "md:order-2")}>
                <Eyebrow>{f.eyebrow}</Eyebrow>
                <h2 className="mt-4 text-[34px] font-semibold leading-[1.15] tracking-[-0.02em]">{f.title}</h2>
                <p className="mt-4 text-[15px] leading-relaxed text-[#9299AA]">{f.text}</p>
                <ul className="mt-6 space-y-2.5">{f.bullets.map(b => <li key={b} className="flex items-center gap-2.5 text-[14px]"><Check className="size-4 text-[#29C98B]" />{b}</li>)}</ul>
              </div>
              <Shot src={f.img} className={cx(f.flip && "md:order-1")} />
            </section>
          ))}
        </div>

        {/* privacy */}
        <section id="privacy" className="scroll-mt-20 mx-auto max-w-[1120px] px-6 pt-36">
          <div className="rounded-3xl border border-white/10 bg-[radial-gradient(ellipse_at_0%_0%,rgba(41,201,139,.12),transparent_55%)] bg-[#0E1118] p-8 md:p-12">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-[#29C98B]/12 px-2 py-1 text-[11px] text-[#29C98B]"><ShieldCheck className="size-3.5" />Private by default</span>
            <div className="mt-6 grid gap-8 md:grid-cols-[1.3fr_1fr] md:items-end">
              <h2 className="text-[34px] font-semibold leading-[1.15] tracking-[-0.02em]">Your meetings stay on your computer unless you choose otherwise.</h2>
              <p className="text-[14px] leading-relaxed text-[#9299AA]">Transcription runs on Whisper and summaries on Ollama, both on-device. Cloud AI and sync are opt-in, per meeting.</p>
            </div>
            <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {PRIVACY.map(p => (
                <div key={p.title} className="rounded-xl border border-white/10 bg-white/[.03] p-5">
                  <p.icon className="size-4 text-[#29C98B]" /><div className="mt-4 text-[14px] font-semibold">{p.title}</div><div className="mt-1 text-[13px] text-[#9299AA]">{p.text}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* setup */}
        <section id="setup" className="scroll-mt-20 mx-auto max-w-[1120px] px-6 pt-36">
          <Eyebrow>Get set up</Eyebrow>
          <h2 className="mt-4 text-[36px] font-semibold tracking-[-0.02em]">Ready in about three minutes.</h2>
          <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {SETUP.map((s, i) => (
              <div key={s.title} className="rounded-xl border border-white/10 bg-white/[.03] p-5">
                <div className="flex items-center"><span className="grid size-6 place-items-center rounded-full bg-white/10 text-[12px]">{i + 1}</span><span className="flex-1" /><s.icon className="size-4 text-[#636A7B]" /></div>
                <div className="mt-4 text-[14px] font-semibold">{s.title}</div><div className="mt-1 text-[13px] leading-relaxed text-[#9299AA]">{s.text}</div>
              </div>
            ))}
          </div>
          <div className="mt-6 divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[.03]">
            {[
              { icon: Monitor, name: "Windows app", sub: "2.4.0 · 64-bit installer (.exe) · 92 MB", actions: [["Download .exe", true]] },
              { icon: Terminal, name: "Linux app", sub: "2.4.0 · x86_64 · .deb (Ubuntu/Debian) · .rpm (Fedora) · AppImage", actions: [["Download .deb", false], [".rpm", false], ["AppImage", false]] },
              { icon: Globe, name: "Web app", sub: "Meetings, search, Ask AI and team admin in the browser", actions: [["Open", false, "ENTER"]] },
              { icon: Smartphone, name: "Mobile", sub: "Today view, notes and live bot status on your phone", actions: [["Install guide", false]] },
              { icon: FileText, name: "Release notes", sub: "What changed in each internal build", actions: [["View", false]] },
            ].map(r => (
              <div key={r.name} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <r.icon className="size-4 text-[#9299AA]" />
                <div className="min-w-0 flex-1"><div className="text-[14px] font-semibold">{r.name}</div><div className="text-[12.5px] text-[#636A7B]">{r.sub}</div></div>
                <div className="flex gap-2">{r.actions.map(([l, primary, href]: any) => <a key={l} href={href === "ENTER" ? enter : href || "#/landing"} onClick={href ? undefined : l === "View" ? scrollTo("releases") : soon(l === "Install guide" ? "The mobile app" : `The ${l} installer`)} className={cx("inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-medium", primary ? "bg-[#7062FF] text-white hover:bg-[#8275FF]" : "border border-white/10 text-[#F5F6FA] hover:bg-white/[.06]")}>{primary && <Download className="size-3.5" />}{l}{l === "Open" && <ExternalLink className="size-3" />}</a>)}</div>
              </div>
            ))}
          </div>
        </section>

        {/* release notes */}
        <section id="releases" className="scroll-mt-20 mx-auto max-w-[1120px] px-6 pt-36">
          <Eyebrow>Release notes</Eyebrow>
          <h2 className="mt-4 text-[34px] font-semibold tracking-[-0.02em]">What changed in each build.</h2>
          <div className="mt-8 space-y-3">
            {RELEASES.map(r => (
              <div key={r.v} className="rounded-xl border border-white/10 bg-white/[.03] p-5">
                <div className="flex items-center gap-3"><span className="rounded-md bg-[#7062FF] px-2 py-0.5 font-mono text-[12px]">v{r.v}</span><span className="text-[12.5px] text-[#636A7B]">{r.date}</span></div>
                <ul className="mt-3 space-y-1.5">{r.items.map(i => <li key={i} className="flex gap-2.5 text-[13.5px] text-[#9299AA]"><Check className="mt-0.5 size-3.5 shrink-0 text-[#29C98B]" />{i}</li>)}</ul>
              </div>
            ))}
          </div>
        </section>

        {/* faq */}
        <section className="mx-auto grid max-w-[1120px] gap-10 px-6 pt-36 md:grid-cols-[1fr_1.6fr]">
          <div><h2 className="text-[34px] font-semibold leading-[1.1] tracking-[-0.02em]">Questions,<br />answered.</h2><p className="mt-3 text-[13px] text-[#636A7B]">Something else? Ask in #cadence-help on Slack.</p></div>
          <div className="divide-y divide-white/10 border-y border-white/10">
            {FAQ.map(([q, a], i) => (
              <div key={q}>
                <button onClick={() => setOpen(open === i ? -1 : i)} className="flex w-full items-center gap-4 py-5 text-left cursor-pointer"><span className="flex-1 text-[15px] font-medium">{q}</span>{open === i ? <Minus className="size-4 text-[#636A7B]" /> : <Plus className="size-4 text-[#636A7B]" />}</button>
                {open === i && <p className="pb-5 pr-8 text-[14px] leading-relaxed text-[#9299AA]">{a}</p>}
              </div>
            ))}
          </div>
        </section>

        {/* cta */}
        <section className="mx-auto max-w-[1120px] px-6 pt-36">
          <div className="rounded-3xl border border-[#7062FF]/30 bg-[radial-gradient(ellipse_at_50%_0%,rgba(112,98,255,.32),transparent_65%)] bg-[#0E1118] px-6 py-16 text-center">
            <span className="mx-auto grid size-14 place-items-center rounded-2xl border border-white/10 bg-[#0B0D12]"><Logo size={32} /></span>
            <h2 className="mx-auto mt-6 max-w-[560px] text-[36px] font-semibold leading-[1.12] tracking-[-0.02em]">Your next meeting can take its own notes.</h2>
            <p className="mx-auto mt-3 max-w-[520px] text-[14px] text-[#9299AA]">Download the app, sign in with your work account, and your next calendar call takes its own notes.</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3"><a href="#/landing" onClick={scrollTo("setup")} className={btnPrimary}><Download className="size-4" />Download for Windows</a><a href="#/landing" onClick={scrollTo("setup")} className={btnGhost}><Terminal className="size-4" />Download for Linux</a></div>
          </div>
        </section>
      </main>

      {note && <div role="status" className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 rounded-lg border border-white/10 bg-[#161A23] px-4 py-3 text-[13px] shadow-2xl">{note}</div>}
      <footer className="relative z-10 mx-auto mt-32 max-w-[1120px] px-6 pb-10">
        <div className="grid gap-10 md:grid-cols-[1.6fr_1fr_1fr_1fr]">
          <div><div className="flex items-center gap-2"><Logo size={22} /><span className="text-[14px] font-semibold">Cadence</span></div><p className="mt-3 max-w-[280px] text-[12.5px] text-[#636A7B]">Internal meeting assistant, built by WebMob Technologies.</p></div>
          {[["Product", ["Desktop recorder", "Cloud bot", "Ask AI", "Release notes"]], ["Help", ["Setup guide", "#cadence-help", "IT helpdesk", "Report a bug"]], ["Policies", ["Recording policy", "Data retention", "Acceptable use", "Security contact"]]].map(([h, items]: any) => (
            <div key={h}><div className="text-[12.5px] font-semibold">{h}</div><ul className="mt-3 space-y-2">{items.map((i: string) => <li key={i}><a href={i === "Setup guide" ? "#/docs" : i === "Release notes" ? "#/landing" : "#/landing"} onClick={i === "Release notes" ? scrollTo("releases") : i === "Desktop recorder" ? scrollTo("features") : i === "Cloud bot" ? scrollTo("features") : i === "Ask AI" ? scrollTo("features") : i === "Setup guide" ? undefined : soon(i)} className="text-[12.5px] text-[#636A7B] hover:text-white">{i}</a></li>)}</ul></div>
          ))}
        </div>
        <div className="mt-12 border-t border-white/10 pt-6 text-[12px] text-[#636A7B]">© 2026 WebMob Technologies · Internal tool for WebMob employees only. Please don't share outside the company.</div>
      </footer>
    </div>
  );
}
