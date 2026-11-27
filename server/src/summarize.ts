// AI layer: run local Claude Code headless with our MCP server. Claude reads the transcript
// through MCP tools and writes the summary / MOM / action items back into SQLite.
import fs from "node:fs";
import path from "node:path";
import { ROOT, DATA, DB_PATH } from "./config.ts";
import { db, getMeeting, getSettings } from "./db.ts";
import { log } from "./events.ts";

export function claudeAvailable() { return !!Bun.which("claude"); }

export const TEMPLATES = ["standard", "client_call", "standup", "sprint_planning", "interview"];

function mcpConfig() {
  const file = path.join(DATA, "mcp.json");
  fs.writeFileSync(file, JSON.stringify({
    mcpServers: {
      "wmt-notetaker": {
        command: Bun.which("bun") || "bun",
        args: [path.join(ROOT, "mcp/src/index.ts")],
        env: { WMT_DB: DB_PATH },
      },
    },
  }, null, 1));
  return file;
}

const TOOLS = ["get_meeting", "get_transcript", "get_participants", "save_summary", "save_action_items"]
  .map(t => `mcp__wmt-notetaker__${t}`).join(",");

export function defaultMomPrompt() { return fs.readFileSync(path.join(ROOT, "prompts/mom.md"), "utf8"); }
export function defaultTemplatePrompts() {
  return Object.fromEntries(TEMPLATES.map(t => {
    const f = path.join(ROOT, `prompts/templates/${t}.md`);
    return [t, fs.existsSync(f) ? fs.readFileSync(f, "utf8") : ""];
  })) as Record<string, string>;
}

// customPrompt (from the meeting page) beats the saved prompt in Settings, which beats the built-in prompts/mom.md
export async function summarize(meetingId: string, template = "standard", customPrompt?: string): Promise<{ ok: boolean; error?: string; costUsd?: number }> {
  if (!claudeAvailable()) return { ok: false, error: "Claude Code CLI (`claude`) not found on PATH" };
  const m = getMeeting(meetingId);
  if (!m) return { ok: false, error: "meeting not found" };
  const base0 = (customPrompt || "").trim() || getSettings().momPrompt.trim() || defaultMomPrompt();
  // Edited prompts may drop the parts the app depends on, so add them back.
  let base = base0.includes("{{MEETING_ID}}") ? base0 : `${base0}\n\nThe meeting id is \`{{MEETING_ID}}\`.`;
  if (!base.includes("{{TEMPLATE}}")) base += "\n\n{{TEMPLATE}}";
  if (!base.includes("save_summary")) base += "\n\nRead the meeting with `get_meeting`, `get_participants` and `get_transcript`, then you must call `save_summary` once and `save_action_items` once.";
  const tplKey = TEMPLATES.includes(template) ? template : "standard";
  const tpl = getSettings().templatePrompts?.[tplKey]?.trim() || defaultTemplatePrompts()[tplKey] || "";
  const prompt = base.replaceAll("{{MEETING_ID}}", meetingId).replace("{{TEMPLATE}}", () => tpl);
  const before = db.query("SELECT created_at FROM summaries WHERE meeting_id = ?").get(meetingId) as any;
  const p = Bun.spawn(["claude", "-p", prompt, "--mcp-config", mcpConfig(), "--strict-mcp-config",
    "--allowedTools", TOOLS, "--output-format", "json", "--max-turns", "12"], {
    cwd: DATA, stdout: "pipe", stderr: "pipe", env: { ...process.env },
  });
  const timeout = setTimeout(() => p.kill(), 10 * 60 * 1000);
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  clearTimeout(timeout);
  const code = await p.exited;
  fs.writeFileSync(path.join(m.dir, "claude.log"), out + "\n--- stderr ---\n" + err);
  let res: any = {};
  try { res = JSON.parse(out); } catch {}
  const after = db.query("SELECT created_at FROM summaries WHERE meeting_id = ?").get(meetingId) as any;
  const saved = after && (!before || after.created_at !== before.created_at);
  log("claude exit", code, "saved", !!saved, res.total_cost_usd ? `$${res.total_cost_usd}` : "");
  if (!saved) return { ok: false, error: res.is_error ? String(res.result).slice(0, 300) : (err.slice(0, 300) || "Claude finished without saving a summary") };
  db.query("UPDATE summaries SET template = ?, model = ? WHERE meeting_id = ?").run(template, "claude-code", meetingId);
  return { ok: true, costUsd: res.total_cost_usd };
}
