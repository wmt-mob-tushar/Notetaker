#!/usr/bin/env bun
// "wmt-notetaker" MCP server (stdio). Used by the core's headless `claude -p` summarizer and can
// also be added to your own Claude Code:  claude mcp add wmt-notetaker -- bun <path>/mcp/src/index.ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { Database } from "bun:sqlite";
import os from "node:os";
import path from "node:path";

const db = new Database(process.env.WMT_DB || path.join(os.homedir(), "WMT-Notetaker/notetaker.sqlite"));
db.exec("PRAGMA busy_timeout = 5000;");

const text = (o: unknown) => ({ content: [{ type: "text" as const, text: typeof o === "string" ? o : JSON.stringify(o, null, 1) }] });
const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

const server = new McpServer({ name: "wmt-notetaker", version: "0.1.0" });

server.tool("list_meetings", "List recent meetings (id, title, date, status, duration).",
  { limit: z.number().int().min(1).max(100).default(20) },
  async ({ limit }) => text(db.query(`SELECT id, title, source, status, datetime(COALESCE(started_at, created_at)/1000, 'unixepoch', 'localtime') AS date,
    ROUND(duration_sec/60.0, 1) AS minutes, language FROM meetings ORDER BY COALESCE(started_at, created_at) DESC LIMIT ?`).all(limit)));

server.tool("get_meeting", "Meeting metadata: title, date, duration, language, attendees, and existing summary if any.",
  { meeting_id: z.string() },
  async ({ meeting_id }) => {
    const m: any = db.query("SELECT id, title, source, platform, started_at, duration_sec, language, attendees, status FROM meetings WHERE id = ?").get(meeting_id);
    if (!m) return text(`No meeting ${meeting_id}`);
    const s = db.query("SELECT overview, key_points, decisions, mom FROM summaries WHERE meeting_id = ?").get(meeting_id);
    const t: any = db.query("SELECT speakers, length(text) AS chars FROM transcripts WHERE meeting_id = ?").get(meeting_id);
    return text({ ...m, date: m.started_at ? new Date(m.started_at).toString() : null, attendees: JSON.parse(m.attendees || "[]"),
      transcript_speakers: t ? JSON.parse(t.speakers || "[]") : [], transcript_chars: t?.chars || 0, existing_summary: s || null });
  });

server.tool("get_transcript", "The meeting transcript as timestamped lines '[m:ss] Speaker (lang): text'. Use offset/limit (in lines) for very long meetings.",
  { meeting_id: z.string(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(5000).default(2000) },
  async ({ meeting_id, offset, limit }) => {
    const row: any = db.query("SELECT json FROM transcripts WHERE meeting_id = ?").get(meeting_id);
    if (!row) return text("No transcript yet.");
    const t = JSON.parse(row.json);
    const lines = t.segments.map((s: any) => `[${clock(s.s)}] ${s.speaker || "Unknown"}${s.lang ? ` (${s.lang})` : ""}: ${s.text}`);
    const page = lines.slice(offset, offset + limit);
    return text(`${page.join("\n")}\n\n— lines ${offset}–${offset + page.length} of ${lines.length}${offset + page.length < lines.length ? " (call again with a higher offset for more)" : ""}`);
  });

server.tool("get_participants", "Participants: calendar attendees (with emails) and speakers detected in the transcript, with talk time.",
  { meeting_id: z.string() },
  async ({ meeting_id }) => {
    const m: any = db.query("SELECT attendees FROM meetings WHERE id = ?").get(meeting_id);
    const row: any = db.query("SELECT json FROM transcripts WHERE meeting_id = ?").get(meeting_id);
    const talk: Record<string, number> = {};
    if (row) for (const s of JSON.parse(row.json).segments) talk[s.speaker || "Unknown"] = (talk[s.speaker || "Unknown"] || 0) + (s.e - s.s);
    return text({ attendees: JSON.parse(m?.attendees || "[]"), speakers_talk_seconds: Object.fromEntries(Object.entries(talk).map(([k, v]) => [k, Math.round(v)])) });
  });

server.tool("search_transcripts", "Full-text search across all meeting transcripts.",
  { query: z.string(), limit: z.number().int().min(1).max(50).default(10) },
  async ({ query, limit }) => {
    const term = query.replace(/["*]/g, " ").split(/\s+/).filter(Boolean).map(w => `"${w}"*`).join(" ");
    return text(db.query(`SELECT meeting_id, title, snippet(search_fts, 2, '«', '»', '…', 20) AS snippet FROM search_fts WHERE search_fts MATCH ? ORDER BY rank LIMIT ?`).all(term, limit));
  });

server.tool("save_summary", "Save the meeting summary and Minutes of Meeting. Call exactly once per meeting after reading the full transcript. All text in English.",
  {
    meeting_id: z.string(),
    title: z.string().optional().describe("Better meeting title if the current one is generic"),
    overview: z.string().describe("3–6 sentence executive summary"),
    key_points: z.array(z.string()).describe("Key discussion points"),
    decisions: z.array(z.string()).describe("Decisions that were made (empty if none)"),
    topics: z.array(z.object({ title: z.string(), start: z.string().describe("m:ss"), summary: z.string() })).describe("Chapters/topics in order"),
    next_steps: z.array(z.string()).default([]),
    sentiment: z.string().optional().describe("One line on tone/sentiment, esp. for client calls"),
    mom: z.string().describe("Formal Minutes of Meeting in Markdown (date, attendees, agenda, discussion, decisions, action items, next meeting)"),
  },
  async (a) => {
    db.query(`INSERT INTO summaries(meeting_id, overview, key_points, decisions, topics, mom, next_steps, sentiment, created_at) VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(meeting_id) DO UPDATE SET overview=excluded.overview, key_points=excluded.key_points, decisions=excluded.decisions, topics=excluded.topics,
      mom=excluded.mom, next_steps=excluded.next_steps, sentiment=excluded.sentiment, created_at=excluded.created_at`)
      .run(a.meeting_id, a.overview, JSON.stringify(a.key_points), JSON.stringify(a.decisions), JSON.stringify(a.topics), a.mom,
        JSON.stringify(a.next_steps || []), a.sentiment || null, Date.now());
    if (a.title) {
      const cur: any = db.query("SELECT title FROM meetings WHERE id = ?").get(a.meeting_id);
      if (cur && /^(google meet|call recording|in-person meeting|meeting|upload)/i.test(cur.title)) db.query("UPDATE meetings SET title = ? WHERE id = ?").run(a.title, a.meeting_id);
    }
    return text("Summary saved.");
  });

server.tool("save_action_items", "Replace the meeting's action items. Each item: concrete task, owner (person's name as spoken, or null), due (YYYY-MM-DD or phrase, or null), quote_ts (seconds where it was said).",
  {
    meeting_id: z.string(),
    items: z.array(z.object({
      task: z.string(), owner: z.string().nullable().default(null), due: z.string().nullable().default(null),
      quote_ts: z.number().nullable().default(null), priority: z.enum(["high", "medium", "low"]).default("medium"),
    })),
  },
  async ({ meeting_id, items }) => {
    db.query("DELETE FROM action_items WHERE meeting_id = ? AND done = 0").run(meeting_id);
    const q = db.query("INSERT INTO action_items(meeting_id, task, owner, due, quote_ts, priority, created_at) VALUES(?,?,?,?,?,?,?)");
    for (const i of items) q.run(meeting_id, i.task, i.owner, i.due, i.quote_ts, i.priority, Date.now());
    return text(`${items.length} action items saved.`);
  });

server.tool("list_action_items", "Open (or all) action items across meetings, optionally for one owner.",
  { owner: z.string().optional(), include_done: z.boolean().default(false) },
  async ({ owner, include_done }) => text(db.query(`SELECT a.task, a.owner, a.due, a.done, m.title AS meeting FROM action_items a JOIN meetings m ON m.id = a.meeting_id
    WHERE (? OR a.done = 0) AND (? IS NULL OR a.owner LIKE ?) ORDER BY a.id DESC LIMIT 200`).all(include_done ? 1 : 0, owner ?? null, `%${owner ?? ""}%`)));

await server.connect(new StdioServerTransport());
