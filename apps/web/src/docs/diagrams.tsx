// Architecture diagrams for the Docs page. Plain SVG, themed through the dashboard's CSS variables,
// so they follow light/dark mode. Each diagram is referenced from the Markdown as <!-- diagram:name -->.
import type { ReactNode } from "react";

const INK = "var(--ink)", MUTE = "var(--mute)", LINE = "var(--line)", PANEL = "var(--panel)", PANEL2 = "var(--panel-2)";
const BRAND = "#3557FF", BRAND2 = "#6E86FF";
const TONES: Record<string, { stroke: string; fill: string; text?: string }> = {
  default: { stroke: LINE, fill: PANEL2 },
  brand: { stroke: BRAND, fill: "color-mix(in srgb, #3557FF 14%, var(--panel))" },
  green: { stroke: "#10b981", fill: "color-mix(in srgb, #10b981 13%, var(--panel))" },
  amber: { stroke: "#f59e0b", fill: "color-mix(in srgb, #f59e0b 13%, var(--panel))" },
  red: { stroke: "#ef4444", fill: "color-mix(in srgb, #ef4444 13%, var(--panel))" },
  violet: { stroke: "#8b5cf6", fill: "color-mix(in srgb, #8b5cf6 13%, var(--panel))" },
  sky: { stroke: "#0ea5e9", fill: "color-mix(in srgb, #0ea5e9 13%, var(--panel))" },
};

/** Arrowhead markers shared by every diagram on the page (render once). */
export function DiagramDefs() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
      <defs>
        <marker id="wmt-ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="var(--mute)" />
        </marker>
        <marker id="wmt-ah-brand" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill={BRAND2} />
        </marker>
      </defs>
    </svg>
  );
}

function Frame({ w, h, title, caption, children, minW = 760 }: { w: number; h: number; title: string; caption?: string; children: ReactNode; minW?: number }) {
  return (
    <figure className="my-6 rounded-[10px] border border-line bg-panel p-4 md:p-5">
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={title} style={{ minWidth: minW, width: "100%", height: "auto", display: "block" }}
          fontFamily="Plus Jakarta Sans, ui-sans-serif, system-ui, sans-serif">
          {children}
        </svg>
      </div>
      {caption && <figcaption className="mt-3 text-[12.5px] text-mute">{caption}</figcaption>}
    </figure>
  );
}

type BoxP = { x: number; y: number; w: number; h: number; title?: string; sub?: string; lines?: string[]; tone?: string; group?: boolean; mono?: boolean };
function Box({ x, y, w, h, title, sub, lines, tone = "default", group, mono }: BoxP) {
  const t = TONES[tone] || TONES.default;
  if (group) {
    return (
      <g>
        <rect x={x} y={y} width={w} height={h} rx={16} fill="color-mix(in srgb, var(--panel-2) 45%, transparent)" stroke={t.stroke} strokeDasharray="5 5" />
        {title && <text x={x + 14} y={y + 22} fontSize={11} fontWeight={700} letterSpacing=".08em" fill={tone === "default" ? MUTE : t.stroke}>{title.toUpperCase()}</text>}
      </g>
    );
  }
  const cy = y + h / 2;
  const all = [title, sub, ...(lines || [])].filter(Boolean) as string[];
  const gap = 17, top = cy - ((all.length - 1) * gap) / 2;
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={12} fill={t.fill} stroke={t.stroke} />
      {all.map((s, i) => {
        const isTitle = i === 0 && !!title;
        return (
          <text key={i} x={x + w / 2} y={top + i * gap + 4} textAnchor="middle" fontSize={isTitle ? 13.5 : 11.5} fontWeight={isTitle ? 700 : 500}
            fill={isTitle ? INK : MUTE} fontFamily={mono && !isTitle ? "JetBrains Mono, ui-monospace, monospace" : undefined}>{s}</text>
        );
      })}
    </g>
  );
}

function Chip({ x, y, w, h = 28, text, tone = "default" }: { x: number; y: number; w: number; h?: number; text: string; tone?: string }) {
  const t = TONES[tone] || TONES.default;
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={8} fill={tone === "default" ? PANEL : t.fill} stroke={t.stroke} />
      <text x={x + w / 2} y={y + h / 2 + 4} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={INK}>{text}</text>
    </g>
  );
}

function Arrow({ pts, label, lx, ly, dashed, brand, both, anchor = "middle" }:
  { pts: [number, number][]; label?: string; lx?: number; ly?: number; dashed?: boolean; brand?: boolean; both?: boolean; anchor?: "start" | "middle" | "end" }) {
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0]},${p[1]}`).join(" ");
  const m = brand ? "url(#wmt-ah-brand)" : "url(#wmt-ah)";
  const mid = pts[Math.floor((pts.length - 1) / 2)], nxt = pts[Math.floor((pts.length - 1) / 2) + 1] || mid;
  const tx = lx ?? (mid[0] + nxt[0]) / 2, ty = ly ?? (mid[1] + nxt[1]) / 2 - 7;
  return (
    <g>
      <path d={d} fill="none" stroke={brand ? BRAND2 : MUTE} strokeWidth={1.6} strokeDasharray={dashed ? "5 4" : undefined}
        markerEnd={m} markerStart={both ? m : undefined} strokeLinejoin="round" />
      {label && (
        <text x={tx} y={ty} textAnchor={anchor} fontSize={11} fontWeight={600} fill={brand ? BRAND2 : MUTE}
          paintOrder="stroke" stroke={PANEL} strokeWidth={4} strokeLinejoin="round">{label}</text>
      )}
    </g>
  );
}

const T = ({ x, y, children, size = 11, color = MUTE, anchor = "middle", weight = 500 }:
  { x: number; y: number; children: ReactNode; size?: number; color?: string; anchor?: "start" | "middle" | "end"; weight?: number }) =>
  <text x={x} y={y} fontSize={size} fill={color} textAnchor={anchor} fontWeight={weight}>{children}</text>;

// ---------------------------------------------------------------------------------------------

function SystemDiagram() {
  return (
    <Frame w={1000} h={610} title="WMT Notetaker system architecture"
      caption="Core is the hub: it owns the database and talks to every other service. Everything runs on this PC; only Google, Groq/Sarvam and Anthropic are external.">
      {/* clients */}
      <Box x={30} y={40} w={250} h={64} title="Dashboard" sub="React · http://localhost:4545" tone="brand" />
      <Box x={30} y={124} w={250} h={64} title="Desktop shell (optional)" sub="Electron · tray · reminders" />
      <Box x={30} y={208} w={250} h={64} title="Your Claude Code (optional)" sub="ask about past meetings via MCP" />

      {/* core */}
      <rect x={350} y={30} width={290} height={256} rx={16} fill="color-mix(in srgb, #3557FF 10%, var(--panel))" stroke={BRAND} strokeWidth={1.5} />
      <T x={495} y={58} size={15} color={INK} weight={800}>Core</T>
      <T x={495} y={76}>Bun · 127.0.0.1:4545</T>
      {["REST API + live events (SSE)", "Scheduler · calendar · reminders", "Pipeline: STT → notes → email", "Bot engine client (Attendee)", "Local / in-person capture"].map((s, i) =>
        <Chip key={s} x={370} y={92 + i * 37} w={250} h={29} text={s} />)}

      {/* right column */}
      <Box x={720} y={40} w={250} h={64} title="Google APIs" sub="Calendar · Gmail · OAuth" />
      <Box x={720} y={124} w={250} h={64} title="SQLite" sub="notetaker.sqlite · WAL · FTS5" tone="green" />
      <Box x={720} y={208} w={250} h={64} title="Meeting folders" sub="~/WMT-Notetaker/meetings/<id>/" />

      <Arrow pts={[[280, 72], [350, 72]]} label="HTTP + SSE" both />
      <Arrow pts={[[280, 156], [350, 156]]} label="starts core" />
      <Arrow pts={[[640, 72], [720, 72]]} label="sync · send" />
      <Arrow pts={[[640, 156], [720, 156]]} label="read / write" both />
      <Arrow pts={[[640, 240], [720, 240]]} label="files" />

      {/* attendee */}
      <Box x={30} y={350} w={310} h={176} title="Attendee bot engine · Docker" group tone="brand" />
      <Box x={48} y={386} w={132} h={52} title="API :5120" sub="Django + DRF" />
      <Box x={190} y={386} w={132} h={52} title="Postgres · Redis" sub="state · queue" />
      <Box x={48} y={452} w={132} h={52} title="S3 :5121" sub="recordings" />
      <Box x={190} y={452} w={132} h={52} title="Worker" sub="Chrome · ffmpeg" tone="brand" />
      <Box x={30} y={556} w={310} h={42} title="Google Meet call" tone="sky" />
      <Arrow pts={[[256, 504], [256, 556]]} label="joins as WMT Notetaker" lx={264} ly={545} anchor="start" brand both />

      {/* transcriber */}
      <Box x={375} y={350} w={260} h={176} title="Transcriber · Python :8766" group tone="violet" />
      {["Language detect (Groq)", "Parakeet · Whisper (local)", "Sarvam saaras:v4", "Groq Whisper (cloud)"].map((s, i) =>
        <Chip key={s} x={395} y={384 + i * 34} w={220} h={27} text={s} tone={i === 0 ? "violet" : "default"} />)}

      {/* AI */}
      <Box x={670} y={350} w={300} h={176} title="AI notes" group tone="green" />
      <Box x={690} y={384} w={260} h={50} title="claude -p" sub="Claude Code CLI · prompts/mom.md" />
      <Box x={690} y={462} w={260} h={50} title="MCP server (stdio)" sub="8 tools · mcp/src/index.ts" tone="green" />
      <Arrow pts={[[820, 434], [820, 462]]} both />

      {/* core → services */}
      <Arrow pts={[[400, 286], [400, 318], [16, 318], [16, 412], [48, 412]]} label="POST /bots · poll · leave · MP4" lx={210} ly={311} brand />
      <Arrow pts={[[505, 286], [505, 350]]} label="jobs" lx={512} ly={326} anchor="start" />
      <Arrow pts={[[600, 286], [600, 318], [820, 318], [820, 384]]} label="claude -p" lx={712} ly={311} />
      <Arrow pts={[[950, 487], [985, 487], [985, 156], [970, 156]]} label="read / write" lx={980} ly={330} anchor="end" />
    </Frame>
  );
}

function AttendeeDiagram() {
  return (
    <Frame w={1000} h={300} title="How the Attendee bot records a meeting"
      caption="Core never talks to Chrome directly: it only uses Attendee's REST API, then copies the finished MP4 out of Attendee's S3 storage.">
      <Box x={620} y={8} w={180} h={40} title="Google Meet" tone="sky" />
      <Box x={20} y={86} w={150} h={104} title="Core" sub="attendee.ts" lines={["bot name + WMT logo", "gallery view"]} tone="brand" />
      <Box x={215} y={86} w={160} h={104} title="Attendee API" sub="Django + DRF" lines={[":5120 · Token auth"]} />
      <Box x={420} y={86} w={140} h={104} title="Queue" sub="Redis → Celery" lines={["one task per bot"]} />
      <Box x={600} y={78} w={220} h={120} title="Worker" sub="Chrome 134 on Xvfb" lines={["AudioContext sink per track", "PulseAudio → ffmpeg", "MP4 1080p · H.264 + AAC"]} tone="brand" />
      <Box x={860} y={86} w={125} h={104} title="S3" sub="versitygw" lines={[":5121"]} />
      <Arrow pts={[[170, 125], [215, 125]]} label="POST /bots" lx={192} ly={116} />
      <Arrow pts={[[215, 152], [170, 152]]} label="state / 3 s" lx={192} ly={170} />
      <Arrow pts={[[375, 138], [420, 138]]} />
      <Arrow pts={[[560, 138], [600, 138]]} />
      <Arrow pts={[[710, 78], [710, 48]]} both brand label="join · record" lx={718} ly={68} anchor="start" />
      <Arrow pts={[[820, 138], [860, 138]]} label="upload" lx={840} ly={128} />
      <Arrow pts={[[922, 190], [922, 250], [95, 250], [95, 190]]} brand label="GET /recording → recording.mp4 · audio.flac · speakers.jsonl · roster.json" lx={510} ly={243} />
    </Frame>
  );
}

function PipelineDiagram() {
  const steps: [string, string, string, string][] = [
    ["Capture", "recording.mp4", "speakers.jsonl", "brand"],
    ["Prepare", "audio.flac (ffmpeg)", "roster.json", "default"],
    ["Transcribe", "language router", "transcript.json", "violet"],
    ["Import", "SQLite + search", "speaker names", "default"],
    ["AI notes", "claude -p + MCP", "summary · MOM · actions", "green"],
    ["Recap", "email draft (Gmail)", "status: ready", "default"],
  ];
  const status = ["finalizing", "finalizing", "transcribing", "transcribing", "summarizing", "ready"];
  return (
    <Frame w={1000} h={190} title="Pipeline after a meeting" caption="Each step is resumable: after a restart, core continues meetings stuck in finalizing / transcribing / summarizing.">
      {steps.map(([t, a, b, tone], i) => {
        const x = 8 + i * 166;
        return (
          <g key={t}>
            <Box x={x} y={30} w={140} h={92} title={t} sub={a} lines={[b]} tone={tone} />
            <T x={x + 70} y={150} size={10.5} weight={700} color={tone === "default" ? MUTE : (TONES[tone].stroke)}>{status[i]}</T>
            {i < steps.length - 1 && <Arrow pts={[[x + 140, 76], [x + 166, 76]]} />}
          </g>
        );
      })}
    </Frame>
  );
}

function LifecycleDiagram() {
  const st: [string, string][] = [["scheduled", "default"], ["joining", "sky"], ["waiting_room", "amber"], ["recording", "red"],
    ["finalizing", "violet"], ["transcribing", "brand"], ["summarizing", "green"], ["ready", "green"]];
  const W = 108, G = 16, X0 = 12, Y = 70;
  const cx = (i: number) => X0 + i * (W + G) + W / 2;
  return (
    <Frame w={1000} h={230} title="Meeting status lifecycle" caption="Dashed lines: any live step can end in failed, with a human-readable reason in the meeting's error field.">
      <path d={`M${cx(1)},${Y} C${cx(1)},${Y - 46} ${cx(3)},${Y - 46} ${cx(3)},${Y - 2}`} fill="none" stroke={MUTE} strokeWidth={1.5} strokeDasharray="4 4" markerEnd="url(#wmt-ah)" />
      <T x={cx(2)} y={Y - 40}>admitted straight away</T>
      {st.map(([s, tone], i) => (
        <g key={s}>
          <Chip x={X0 + i * (W + G)} y={Y} w={W} h={38} text={s} tone={tone} />
          {i < st.length - 1 && <Arrow pts={[[X0 + i * (W + G) + W, Y + 19], [X0 + (i + 1) * (W + G), Y + 19]]} />}
        </g>
      ))}
      <Chip x={446} y={176} w={108} h={38} text="failed" tone="red" />
      {[1, 2, 3, 4, 5, 6].map(i => (
        <path key={i} d={`M${cx(i)},${Y + 38} L${cx(i)},${Y + 66} L${500 + (i - 3.5) * 14},${Y + 66} L${500 + (i - 3.5) * 14},174`} fill="none"
          stroke="#ef4444" strokeOpacity={.55} strokeWidth={1.3} strokeDasharray="4 4" />
      ))}
    </Frame>
  );
}

function SequenceDiagram() {
  const lanes: [string, string][] = [["You / host", "default"], ["Core", "brand"], ["Attendee", "brand"], ["Google Meet", "sky"], ["Transcriber", "violet"], ["Claude + MCP", "green"]];
  const X = [70, 245, 420, 595, 770, 925];
  const msgs: [number, number, string, boolean?][] = [
    [0, 1, "paste Meet link · Send bot"],
    [1, 2, "POST /bots (name, logo, gallery view)"],
    [2, 3, "join as “WMT Notetaker”"],
    [0, 3, "host admits the bot"],
    [2, 1, "state: joined_recording", true],
    [0, 1, "Stop · or everyone leaves"],
    [1, 2, "POST /bots/{id}/leave"],
    [2, 1, "ended · MP4 in S3", true],
    [1, 4, "job: audio.flac + speakers.jsonl"],
    [4, 1, "transcript.json", true],
    [1, 5, "claude -p (mom.md + template)"],
    [5, 1, "save_summary · save_action_items", true],
    [1, 0, "toast “Notes ready” · email draft", true],
  ];
  const top = 66, step = 36, h = top + msgs.length * step + 24;
  return (
    <Frame w={1000} h={h} title="Sequence of a bot meeting" caption="Solid arrows are requests, dashed arrows are results coming back. Core polls Attendee every 3 seconds between these steps.">
      {lanes.map(([n, tone], i) => (
        <g key={n}>
          <line x1={X[i]} y1={46} x2={X[i]} y2={h - 8} stroke={LINE} strokeWidth={1.5} strokeDasharray="3 5" />
          <Chip x={X[i] - 66} y={12} w={132} h={34} text={n} tone={tone} />
        </g>
      ))}
      {msgs.map(([a, b, label, back], i) => {
        const y = top + i * step + 14;
        const dir = X[b] > X[a] ? 1 : -1;
        return (
          <g key={i}>
            <T x={14} y={y + 4} size={10} weight={700} anchor="start" color={BRAND2}>{i + 1}</T>
            <Arrow pts={[[X[a] + dir * 4, y], [X[b] - dir * 4, y]]} dashed={back} brand={!back}
              label={label} lx={(X[a] + X[b]) / 2} ly={y - 7} />
          </g>
        );
      })}
    </Frame>
  );
}

function FoldersDiagram() {
  const W = 220;
  const col = (x: number, title: string, sub: string, tone: string, items: [string, string][]) => (
    <g>
      <Box x={x} y={16} w={W} h={56} title={title} sub={sub} tone={tone} />
      {items.map(([n, d], i) => (
        <g key={n}>
          <rect x={x} y={86 + i * 38} width={W} height={32} rx={8} fill={PANEL} stroke={LINE} />
          <text x={x + 10} y={86 + i * 38 + 20} fontSize={11.5} fontWeight={700} fill={INK} fontFamily="JetBrains Mono, ui-monospace, monospace">{n}</text>
          <text x={x + W - 10} y={86 + i * 38 + 20} fontSize={10.5} fill={MUTE} textAnchor="end">{d}</text>
        </g>
      ))}
    </g>
  );
  return (
    <Frame w={1000} h={480} title="Folders" caption="One repo, separate projects: the apps, the server and the bot each build and start on their own. Your data lives in your home folder; deleting a meeting in the UI removes its row and its folder.">
      {col(10, "apps/ · packages/", "what people open", "brand", [["apps/web/", "React website"], ["apps/linux/", "Electron · AppImage/deb"], ["apps/windows/", "Electron · .exe"], ["packages/", "desktop-shell (shared)"], ["docs/", "this guide"], ["scripts/", "setup · bot-test"]])}
      {col(260, "server/", "API · DB · pipeline :4545", "brand", [["src/", "Bun API, scheduler"], ["transcriber/", "Python STT :8766"], ["mcp/", "Claude tools"], ["prompts/", "MOM + templates"], ["assets/", "bot camera logo"], ["test/", "bun test"]])}
      {col(510, "bot/", "meeting bot (ELv2)", "violet", [["bots/", "Meet adapter (patched)"], ["accounts/ attendee/", "Django apps"], ["lab/", "local Docker stack"], ["lab/.api_key", "key the server uses"], ["lab/data/minio/", "bot's S3 data"], ["deploy/", "shared bot server"], ["MODIFIED-BY-WMT.md", "our changes"]])}
      {col(760, "~/WMT-Notetaker/", "your data", "green", [["notetaker.sqlite", "all meetings"], ["meetings/<id>/", "mp4 · flac · transcript"], [".env", "Groq / Sarvam keys"], ["secrets/", "Google token"], ["mcp.json", "for claude -p"], ["core.log", "logs"]])}
      <Arrow pts={[[230, 44], [260, 44]]} label="API" lx={245} ly={36} brand both />
      <Arrow pts={[[480, 44], [510, 44]]} label="BOT_URL" lx={495} ly={36} both />
      <Arrow pts={[[370, 320], [370, 450], [870, 450], [870, 320]]} label="reads · writes" lx={620} ly={443} />
    </Frame>
  );
}

function SttDiagram() {
  const rows: [string, string, string][] = [["English", "Parakeet v2 · local", "default"], ["Other European", "Parakeet v3 · local", "default"],
    ["Hindi · Gujarati · Indian", "Sarvam saaras:v4", "amber"], ["Anything else", "Groq Whisper turbo", "default"]];
  return (
    <Frame w={1000} h={300} title="Transcription routing (hybrid mode)" caption="Per-chunk fallbacks: Parakeet → Groq → Whisper and Sarvam → Groq large-v3 → Whisper. Cloud and offline modes swap the engines (table below).">
      <Box x={10} y={110} w={150} h={70} title="audio.flac" sub="+ speakers.jsonl" tone="brand" />
      <Arrow pts={[[160, 145], [200, 145]]} />
      <Box x={200} y={100} w={170} h={90} title="Language detect" sub="Groq turbo · 3 samples" lines={["majority vote"]} tone="violet" />
      {rows.map(([l, e, tone], i) => {
        const y = 22 + i * 64;
        return (
          <g key={l}>
            <Arrow pts={[[370, 145], [410, 145], [410, y + 23], [450, y + 23]]} />
            <Chip x={450} y={y + 9} w={160} h={28} text={l} />
            <Arrow pts={[[610, y + 23], [640, y + 23]]} />
            <Chip x={640} y={y + 9} w={160} h={28} text={e} tone={tone} />
            <Arrow pts={[[800, y + 23], [822, y + 23], [822, 145], [838, 145]]} />
          </g>
        );
      })}
      <Box x={838} y={100} w={152} h={90} title="Speakers" sub="align words to" lines={["speaking intervals"]} tone="green" />
      <T x={914} y={222} size={11.5} color={INK} weight={700}>→ transcript.json</T>
      <T x={914} y={240}>.srt · .vtt · .txt</T>
    </Frame>
  );
}

function AiDiagram() {
  return (
    <Frame w={1000} h={250} title="AI notes with Claude Code + MCP" caption="Claude only gets the five allow-listed MCP tools. It reads the transcript in pages and writes the results straight into SQLite.">
      <Box x={10} y={84} w={160} h={80} title="Core" sub="summarize.ts" lines={["after transcription"]} tone="brand" />
      <Box x={230} y={60} w={210} h={128} title="claude -p" sub="prompts/mom.md" lines={["+ templates/<name>.md", "--strict-mcp-config", "--max-turns 12"]} />
      <Box x={500} y={60} w={210} h={128} title="MCP server" sub="wmt-notetaker (stdio)" lines={["get_meeting · get_transcript", "get_participants", "save_summary · save_action_items"]} tone="green" />
      <Box x={770} y={30} w={220} h={56} title="SQLite" sub="summaries · action_items" tone="green" />
      <Box x={770} y={110} w={220} h={56} title="Dashboard" sub="Summary · MOM · Actions tabs" />
      <Box x={770} y={186} w={220} h={56} title="Recap email" sub="Gmail · review or auto" />
      <Arrow pts={[[170, 124], [230, 124]]} label="spawn" lx={200} ly={115} />
      <Arrow pts={[[440, 124], [500, 124]]} label="tool calls" lx={470} ly={115} both brand />
      <Arrow pts={[[710, 100], [740, 100], [740, 58], [770, 58]]} both />
      <Arrow pts={[[880, 86], [880, 110]]} />
      <Arrow pts={[[990, 58], [995, 58], [995, 214], [990, 214]]} />
    </Frame>
  );
}

function DbDiagram() {
  const table = (x: number, y: number, name: string, cols: string[], tone = "default") => (
    <g>
      <rect x={x} y={y} width={220} height={30 + cols.length * 19} rx={10} fill={PANEL} stroke={TONES[tone].stroke} />
      <rect x={x} y={y} width={220} height={28} rx={10} fill={TONES[tone].fill} stroke={TONES[tone].stroke} />
      <text x={x + 12} y={y + 19} fontSize={12.5} fontWeight={800} fill={INK} fontFamily="JetBrains Mono, ui-monospace, monospace">{name}</text>
      {cols.map((c, i) => <text key={c} x={x + 12} y={y + 46 + i * 19} fontSize={11} fill={MUTE} fontFamily="JetBrains Mono, ui-monospace, monospace">{c}</text>)}
    </g>
  );
  return (
    <Frame w={1000} h={350} title="SQLite tables" caption="meeting_id foreign keys cascade on delete. settings stores each setting as JSON; search_fts is the FTS5 full-text index.">
      {table(390, 70, "meetings", ["id  PK", "title · source · status", "meeting_url · container", "dir · video_file · audio_file", "attendees (JSON)", "stt_progress · stt_eta"], "brand")}
      {table(20, 20, "transcripts", ["meeting_id  FK", "json · text · speakers"])}
      {table(20, 130, "summaries", ["meeting_id  FK", "overview · decisions", "mom · topics · sentiment"])}
      {table(20, 255, "emails", ["meeting_id  FK", "subject · html · status"])}
      {table(765, 20, "action_items", ["id · meeting_id  FK", "task · owner · due", "quote_ts · priority · done"])}
      {table(765, 150, "calendar_events", ["id · start · end", "meeting_url · auto_join", "meeting_id → meetings"])}
      {table(765, 275, "settings", ["key · value (JSON)"])}
      {table(390, 275, "search_fts", ["FTS5: title · body"], "violet")}
      <Arrow pts={[[240, 50], [310, 50], [310, 110], [390, 110]]} />
      <Arrow pts={[[240, 168], [390, 168]]} />
      <Arrow pts={[[240, 285], [310, 285], [310, 210], [390, 210]]} />
      <Arrow pts={[[765, 50], [690, 50], [690, 110], [610, 110]]} />
      <Arrow pts={[[765, 190], [610, 190]]} dashed />
      <Arrow pts={[[500, 275], [500, 222]]} dashed />
    </Frame>
  );
}

export const DIAGRAMS: Record<string, () => ReactNode> = {
  system: SystemDiagram, attendee: AttendeeDiagram, pipeline: PipelineDiagram, lifecycle: LifecycleDiagram,
  sequence: SequenceDiagram, folders: FoldersDiagram, stt: SttDiagram, ai: AiDiagram, db: DbDiagram,
};
