// WMT Notetaker server: API + web app (apps/web build) on http://127.0.0.1:4545
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PORT, ROOT, DATA, WEB_DIST } from "./config.ts";
import { db, getMeeting, getSettings, putSettings, updateMeeting, parseMeeting } from "./db.ts";
import { emit, sse, log } from "./events.ts";
import { attendeeStatus } from "./attendee.ts";
import { activeBots, recoverBots, startBot, stopBot } from "./bot.ts";
import * as stt from "./transcribe.ts";
import { claudeAvailable, defaultMomPrompt, defaultTemplatePrompts, TEMPLATES } from "./summarize.ts";
import { afterCapture, resumePipelines, resummarize, importTranscript } from "./pipeline.ts";
import { authUrl, exchangeCode, googleAccount, disconnect, findMeetingLink } from "./google.ts";
import { buildEmail, sendEmail, sendTestEmail } from "./email.ts";
import { forceSync, sendBot, shouldAutoJoin, startScheduler } from "./scheduler.ts";
import { modelsPresent, downloadProgress, keyStatus, setKey, testKey, installStatus, startInstall, type Provider, type ModelName } from "./setup.ts";
import { audioDevices, captureState, importUpload, startCapture, stopCapture, pauseCapture, resumeCapture, addMarker, setMeter, backfillMixes } from "./capture.ts";
import { handleGoogleRoute } from "./gcal-routes.ts";
import { startGoogleJobs } from "./gcal-jobs.ts";

// Settings as sent to the browser: secrets are replaced by "••••" (the browser sends "••••" back for "unchanged").
const publicSettings = () => { const st = getSettings(); return { ...st, googleClientSecret: st.googleClientSecret ? "••••" : "", smtpPass: st.smtpPass || process.env.SMTP_PASS ? "••••" : "" }; };

const DIST = WEB_DIST;
const json = (d: unknown, status = 200) => Response.json(d, { status });
const bad = (msg: string, status = 400) => json({ error: msg }, status);
const MIME: Record<string, string> = { ".mp4": "video/mp4", ".webm": "video/webm", ".flac": "audio/flac", ".mkv": "video/x-matroska",
  ".png": "image/png", ".json": "application/json", ".txt": "text/plain; charset=utf-8", ".srt": "text/plain; charset=utf-8", ".vtt": "text/vtt; charset=utf-8",
  ".m4a": "audio/mp4", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".js": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml", ".jpeg": "image/jpeg", ".jpg": "image/jpeg" };

function serveFile(file: string, req: Request, download = false) {
  if (!fs.existsSync(file)) return bad("not found", 404);
  const size = fs.statSync(file).size;
  const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
  const extra: Record<string, string> = download ? { "content-disposition": `attachment; filename="${path.basename(file)}"` } : {};
  const range = req.headers.get("range");
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range)!;
    const start = m[1] ? Number(m[1]) : 0;
    const end = m[2] ? Math.min(Number(m[2]), size - 1) : Math.min(start + 8 * 1024 * 1024, size - 1);
    return new Response(Bun.file(file).slice(start, end + 1), { status: 206, headers: {
      "content-type": type, "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1), ...extra } });
  }
  return new Response(Bun.file(file), { headers: { "content-type": type, "accept-ranges": "bytes", ...extra } });
}

function meetingDetail(id: string) {
  const m = getMeeting(id);
  if (!m) return null;
  const t = db.query("SELECT json FROM transcripts WHERE meeting_id = ?").get(id) as any;
  const s = db.query("SELECT * FROM summaries WHERE meeting_id = ?").get(id) as any;
  if (s) for (const k of ["key_points", "decisions", "topics", "next_steps"]) try { s[k] = JSON.parse(s[k] || "[]"); } catch { s[k] = []; }
  const items = db.query("SELECT * FROM action_items WHERE meeting_id = ? ORDER BY id").all(id);
  const email = db.query("SELECT meeting_id, subject, html, recipients, status, sent_at, error FROM emails WHERE meeting_id = ?").get(id) as any;
  if (email) email.recipients = JSON.parse(email.recipients || "[]");
  const screens = fs.existsSync(path.join(m.dir, "screens")) ? fs.readdirSync(path.join(m.dir, "screens")).sort().slice(-6) : [];
  return { ...m, transcript: t ? JSON.parse(t.json) : null, summary: s || null, actionItems: items, email: email || null, screens };
}

async function route(req: Request, url: URL, ip: string): Promise<Response> {
  const p = url.pathname, method = req.method;
  let m: RegExpExecArray | null;

  // multi-user Google Calendar sync (sessions, OAuth, webhook, /api/calendar/events)
  const g = await handleGoogleRoute(req, url, ip);
  if (g) return g;

  if (p === "/api/events") return sse();

  // ---- first-run setup: cloud API keys (this computer only) and offline models (desktop app only)
  const loopback = /^(127\.|::1$|::ffff:127\.)/.test(ip);
  if (p === "/api/secrets/status") return json(keyStatus());
  if (p === "/api/secrets" && method === "POST") {
    if (!loopback) return bad("API keys can only be changed from this computer", 403);
    try {
      const b: any = await req.json(); const changed: Provider[] = [];
      for (const prov of ["groq", "sarvam"] as Provider[]) if (prov in b) { setKey(prov, b[prov]); changed.push(prov); }
      if (changed.length) stt.restartTranscriber().catch(() => {});   // the service reads keys at start
      return json(keyStatus());
    } catch (e: any) { return bad(e.message); }
  }
  if (p === "/api/secrets/test" && method === "POST") {
    if (!loopback) return bad("Only from this computer", 403);
    const b: any = await req.json().catch(() => ({}));
    return json(await testKey(b.provider === "sarvam" ? "sarvam" : "groq"));
  }
  const desktop = process.env.WMT_DESKTOP === "1" || req.headers.get("x-wmt-desktop") === "1";
  if (p === "/api/transcriber/install" && method === "GET") return json({ desktop, present: modelsPresent(), progress: downloadProgress(), ...installStatus() });
  if (p === "/api/transcriber/install" && method === "POST") {
    if (!desktop) return bad("Offline models are installed from the Cadence desktop app", 403);
    try { const b: any = await req.json().catch(() => ({})); return json(startInstall(Array.isArray(b.models) ? (b.models as ModelName[]) : [])); } catch (e: any) { return bad(e.message); }
  }

  if (p === "/api/state") {
    const diskInfo = () => { try { const f = fs.statfsSync(DATA); return { free: f.bavail * f.bsize, total: f.blocks * f.bsize, dir: DATA }; } catch { return null; } };
    const [engines, attendee] = await Promise.all([stt.engines().catch(() => null), attendeeStatus()]);
    return json({
      settings: publicSettings(),
      attendee, engines, claude: claudeAvailable(), google: googleAccount(),
      activeBots: activeBots(), capture: captureState(), templates: TEMPLATES, defaultMomPrompt: defaultMomPrompt(), defaultTemplatePrompts: defaultTemplatePrompts(), disk: diskInfo(), models: modelsPresent(),
    });
  }

  if (p === "/api/pick-folder" && method === "POST") {   // native folder picker, so users choose a folder instead of typing a path
    if (!loopback) return bad("Only from this computer", 403);
    const b: any = await req.json().catch(() => ({}));
    let start = typeof b.start === "string" ? b.start.trim() : "";
    if (start.startsWith("~")) start = path.join(os.homedir(), start.slice(1));
    if (!start || !fs.existsSync(start)) start = os.homedir();
    const title = "Choose where to save recordings";
    const cmds: string[][] =
      process.platform === "win32" ? [["powershell", "-NoProfile", "-Command", `Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description='${title}'; $d.SelectedPath='${start.replace(/'/g, "''")}'; if($d.ShowDialog() -eq 'OK'){$d.SelectedPath}`]]
      : process.platform === "darwin" ? [["osascript", "-e", `POSIX path of (choose folder with prompt "${title}" default location POSIX file "${start}")`]]
      : [["zenity", "--file-selection", "--directory", `--title=${title}`, `--filename=${start.replace(/\/?$/, "/")}`], ["kdialog", "--getexistingdirectory", start, "--title", title]];
    for (const cmd of cmds) {
      try {
        const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" });
        const out = (await new Response(proc.stdout).text()).trim();
        await proc.exited;
        return json(out ? { path: out } : { cancelled: true });
      } catch { /* tool not installed: try the next one */ }
    }
    return bad("No folder picker is available on this computer (install zenity, or type the path in Settings)", 501);
  }

  if (p === "/api/email/test" && method === "POST") {
    if (!loopback) return bad("Only from this computer", 403);
    const b: any = await req.json().catch(() => ({}));
    const to = String(b.to || "").trim();
    if (!to.includes("@")) return bad("Enter an email address to send the test to");
    try { await sendTestEmail(to); return json({ ok: true }); } catch (e: any) { return bad(e.message); }
  }

  if (p === "/api/settings" && method === "PUT") {
    const body: any = await req.json();
    if (body.googleClientSecret === "••••") delete body.googleClientSecret;
    if (body.smtpPass === "••••") delete body.smtpPass;
    if (!loopback) for (const k of ["momPrompt", "templatePrompts", "emailMethod", "smtpHost", "smtpPort", "smtpSecurity", "smtpUser", "smtpPass", "smtpFrom", "smtpFromName", "emailOwner", "emailFromChat"]) delete body[k];   // these steer Claude and where recaps go
    if (typeof body.saveDir === "string") {   // new recordings go here: it must be an absolute, writable folder
      let d = body.saveDir.trim();
      if (d.startsWith("~")) d = path.join(os.homedir(), d.slice(1));
      if (d) {
        if (!path.isAbsolute(d)) return bad("Use a full folder path, for example ~/Cadence/Recordings");
        try { fs.mkdirSync(d, { recursive: true }); const t = path.join(d, `.cadence-write-test-${process.pid}`); fs.writeFileSync(t, "ok"); fs.rmSync(t); }
        catch { return bad("That folder can't be created or written to"); }
        d = path.resolve(d);
      }
      body.saveDir = d;
    }
    putSettings(body);
    return json(publicSettings());
  }

  // ---- meetings
  if (p === "/api/meetings" && method === "GET") {
    const q = url.searchParams.get("q")?.trim();
    let rows: any[];
    if (q) {
      const term = q.replace(/["*]/g, " ").split(/\s+/).filter(Boolean).map(w => `"${w}"*`).join(" ");
      rows = db.query(`SELECT m.*, snippet(search_fts, 2, '<mark>', '</mark>', '…', 14) AS snippet FROM search_fts
        JOIN meetings m ON m.id = search_fts.meeting_id WHERE search_fts MATCH ? ORDER BY rank LIMIT 50`).all(term) as any[];
    } else rows = db.query("SELECT * FROM meetings ORDER BY COALESCE(started_at, scheduled_start, created_at) DESC LIMIT 200").all() as any[];
    const sums = new Map((db.query("SELECT meeting_id, overview FROM summaries").all() as any[]).map(r => [r.meeting_id, r.overview]));
    const counts = new Map((db.query("SELECT meeting_id, COUNT(*) n, SUM(done) d FROM action_items GROUP BY meeting_id").all() as any[]).map(r => [r.meeting_id, r]));
    return json(rows.map(r => ({ ...parseMeeting(r), overview: sums.get(r.id) || null, actions: counts.get(r.id) || null })));
  }

  if (p === "/api/meetings" && method === "POST") {
    const b: any = await req.json();
    const link = findMeetingLink({ description: b.url || "" });
    if (!link || link.platform !== "google_meet") return bad("Paste a Google Meet link (meet.google.com/abc-defg-hij). Zoom/Teams are coming next.");
    const id = await sendBot({ title: b.title || "Google Meet", url: link.url });
    return json({ id });
  }

  if ((m = /^\/api\/meetings\/([\w-]+)$/.exec(p))) {
    const id = m[1];
    if (method === "GET") { const d = meetingDetail(id); return d ? json(d) : bad("not found", 404); }
    if (method === "PATCH") {
      const b: any = await req.json();
      if (b.title) { updateMeeting(id, { title: String(b.title).slice(0, 200) }); }
      if (b.renameSpeaker) {
        const { from, to } = b.renameSpeaker;
        const row = db.query("SELECT json FROM transcripts WHERE meeting_id = ?").get(id) as any;
        if (row) {
          const t = JSON.parse(row.json);
          for (const s of t.segments) if (s.speaker === from) s.speaker = to;
          t.speakers = [...new Set(t.segments.map((s: any) => s.speaker).filter(Boolean))];
          fs.writeFileSync(path.join(getMeeting(id)!.dir, "transcript.json"), JSON.stringify(t));
          importTranscript(id);
        }
      }
      emit("meeting", { id });
      return json(meetingDetail(id));
    }
    if (method === "DELETE") {
      const mt = getMeeting(id);
      if (!mt) return bad("not found", 404);
      if (activeBots().includes(id)) return bad("Stop the bot first");
      db.query("DELETE FROM meetings WHERE id = ?").run(id);
      db.query("DELETE FROM search_fts WHERE meeting_id = ?").run(id);
      db.query("UPDATE calendar_events SET meeting_id = NULL WHERE meeting_id = ?").run(id);
      if (url.searchParams.get("files") === "1") fs.rmSync(mt.dir, { recursive: true, force: true });
      emit("meeting", { id, deleted: true });
      return json({ ok: true });
    }
  }
  if ((m = /^\/api\/meetings\/([\w-]+)\/(stop|retranscribe|summarize|email|email\/send|retry|estimate)$/.exec(p))) {
    const [, id, action] = m;
    const mt = getMeeting(id);
    if (!mt) return bad("not found", 404);
    if (action === "stop") {
      if (captureState()?.id === id) await stopCapture(); else await stopBot(id);
      return json({ ok: true });
    }
    if (action === "estimate") return json(await stt.estimate(mt.duration_sec || 0));
    if (action === "retranscribe") { const b: any = await req.json().catch(() => ({})); afterCapture(id, { mode: b.mode, language: b.language, manual: true }); return json({ ok: true }); }
    if (action === "retry") {
      if (mt.status === "failed" && mt.source === "bot" && !mt.video_file && !mt.audio_file) { await startBot(id); return json({ ok: true }); }
      afterCapture(id); return json({ ok: true });
    }
    if (action === "summarize") { const b: any = await req.json().catch(() => ({})); if (b.prompt && !loopback) return bad("Custom prompts can only be used from this computer", 403); resummarize(id, b.template || getSettings().summaryTemplate, typeof b.prompt === "string" ? b.prompt : undefined); return json({ ok: true }); }
    if (action === "email") { return json(buildEmail(id) || { error: "no summary yet" }); }
    if (action === "email/send") {
      const b: any = await req.json().catch(() => ({}));
      try { await sendEmail(id, b.recipients); emit("meeting", { id }); return json({ ok: true }); } catch (e: any) { return bad(e.message); }
    }
  }
  if ((m = /^\/api\/meetings\/([\w-]+)\/files\/([\w.\-/]+)$/.exec(p))) {
    const mt = getMeeting(m[1]);
    if (!mt || m[2].includes("..")) return bad("not found", 404);
    return serveFile(path.join(mt.dir, m[2]), req, url.searchParams.has("download"));
  }

  // ---- action items
  if (p === "/api/action-items" && method === "GET") {
    return json(db.query(`SELECT a.*, m.title AS meeting_title, m.started_at FROM action_items a JOIN meetings m ON m.id = a.meeting_id
      ORDER BY a.done, COALESCE(a.due, '9999'), a.id DESC LIMIT 500`).all());
  }
  if (p === "/api/action-items" && method === "POST") {   // manual item, attached to a meeting
    const b: any = await req.json();
    const task = String(b.task || "").trim().slice(0, 500);
    if (!task) return bad("Write what needs to be done");
    if (!getMeeting(String(b.meeting_id || ""))) return bad("Pick the meeting this belongs to");
    const r = db.query("INSERT INTO action_items (meeting_id, task, owner, due, done, created_at) VALUES (?, ?, ?, ?, 0, ?)").run(b.meeting_id, task, String(b.owner || "").trim() || null, String(b.due || "").trim() || null, Date.now());
    emit("meeting", { id: b.meeting_id });
    return json(db.query("SELECT * FROM action_items WHERE id = ?").get(Number(r.lastInsertRowid)));
  }
  if ((m = /^\/api\/action-items\/(\d+)$/.exec(p)) && method === "DELETE") {
    db.query("DELETE FROM action_items WHERE id = ?").run(Number(m[1]));
    emit("meeting", {});
    return json({ ok: true });
  }
  if ((m = /^\/api\/action-items\/(\d+)$/.exec(p)) && method === "PATCH") {
    const b: any = await req.json();
    for (const k of ["done", "task", "owner", "due"] as const) if (k in b) db.query(`UPDATE action_items SET ${k} = ? WHERE id = ?`).run(k === "done" ? (b.done ? 1 : 0) : b[k], Number(m[1]));
    return json(db.query("SELECT * FROM action_items WHERE id = ?").get(Number(m[1])));
  }

  // ---- calendar
  if (p === "/api/calendar/local-events") {   // legacy single-user calendar (desktop app); per-user events: /api/calendar/events
    const rows = db.query("SELECT * FROM calendar_events WHERE user_id IS NULL AND end > ? ORDER BY start LIMIT 300").all(Date.now() - 12 * 3600e3) as any[];
    return json(rows.map(r => ({ ...r, attendees: JSON.parse(r.attendees || "[]"), willJoin: shouldAutoJoin(r) })));
  }
  if (p === "/api/calendar/sync" && method === "POST") { await forceSync(); return json({ ok: true }); }
  if ((m = /^\/api\/calendar\/events\/(.+)\/(auto-join|join-now)$/.exec(p)) && method === "POST") {
    const ev = db.query("SELECT * FROM calendar_events WHERE id = ? AND user_id IS NULL").get(decodeURIComponent(m[1])) as any;
    if (!ev) return bad("not found", 404);
    if (m[2] === "auto-join") {
      const b: any = await req.json();
      db.query("UPDATE calendar_events SET auto_join = ? WHERE id = ?").run(b.value === null ? null : b.value ? 1 : 0, ev.id);
      return json({ ok: true });
    }
    if (!ev.meeting_url) return bad("No meeting link on this event");
    const id = await sendBot({ title: ev.title, url: ev.meeting_url, eventId: ev.id, start: ev.start, end: ev.end, attendees: JSON.parse(ev.attendees || "[]") });
    return json({ id });
  }

  // ---- Google OAuth
  if (p === "/api/auth/google/start") {
    try { return Response.redirect(authUrl(crypto.randomUUID()), 302); } catch (e: any) { return bad(e.message); }
  }
  if (p === "/api/auth/google/callback") {
    try {
      await exchangeCode(url.searchParams.get("code") || "");
      forceSync().catch(() => {});
      return new Response(`<html><body style="font-family:sans-serif;padding:40px"><h2>Google connected ✓</h2><p>You can close this tab.</p><script>setTimeout(()=>location.href='/#/settings',800)</script></body></html>`, { headers: { "content-type": "text/html" } });
    } catch (e: any) { return bad(e.message); }
  }
  if (p === "/api/auth/google/disconnect" && method === "POST") { disconnect(); return json({ ok: true }); }

  // ---- local capture / in-person / upload
  if (p === "/api/capture/devices") return json(await audioDevices());
  if (p === "/api/capture/start" && method === "POST") {
    try { const b: any = await req.json(); return json({ id: await startCapture(b) }); } catch (e: any) { return bad(e.message); }
  }
  if (p === "/api/capture/stop" && method === "POST") return json({ id: await stopCapture() });
  if (p === "/api/capture/pause" && method === "POST") { try { return json(await pauseCapture()); } catch (e: any) { return bad(e.message); } }
  if (p === "/api/capture/resume" && method === "POST") { try { return json(await resumeCapture()); } catch (e: any) { return bad(e.message); } }
  if (p === "/api/capture/marker" && method === "POST") { try { const b: any = await req.json(); return json(addMarker(b.kind === "note" ? "note" : "marker", String(b.text || ""))); } catch (e: any) { return bad(e.message); } }
  if (p === "/api/capture/meter" && method === "POST") { try { const b: any = await req.json(); return json(await setMeter(!!b.on, b.mode === "inperson" ? "inperson" : "local", b.mic || undefined, b.monitor || undefined)); } catch (e: any) { return bad(e.message); } }
  if (p === "/api/upload" && method === "POST") {
    const form = await req.formData();
    const file = form.get("file") as File | null;
    if (!file) return bad("file required");
    return json({ id: await importUpload(file, String(form.get("title") || file.name), form.get("inperson") === "1") });
  }
  if (p === "/api/estimate") return json(await stt.estimate(Number(url.searchParams.get("duration") || 0)));

  return bad("not found", 404);
}

const server = Bun.serve({
  hostname: process.env.HOST || "127.0.0.1",   // 0.0.0.0 inside the server container
  port: PORT,
  idleTimeout: 0,
  maxRequestBodySize: 4 * 1024 * 1024 * 1024,
  async fetch(req, srv) {
    const url = new URL(req.url);
    const ip = (process.env.TRUST_PROXY === "1" && req.headers.get("x-forwarded-for")?.split(",")[0].trim()) || srv.requestIP(req)?.address || "unknown";
    if (url.pathname.startsWith("/api/")) {
      try { return await route(req, url, ip); } catch (e: any) { log("api error", url.pathname, e); return bad(String(e?.message || e), 500); }
    }
    // dashboard (static build)
    const f = path.join(DIST, url.pathname === "/" ? "index.html" : url.pathname);
    if (f.startsWith(DIST) && fs.existsSync(f) && fs.statSync(f).isFile()) return serveFile(f, req);
    if (fs.existsSync(path.join(DIST, "index.html"))) return new Response(Bun.file(path.join(DIST, "index.html")), { headers: { "content-type": "text/html" } });
    return new Response(`Web app not built — run \`bun run build\` in wmt-notetaker/ (or set WEB_DIST; looked in ${DIST})`, { status: 503 });
  },
});

log(`WMT Notetaker core on http://${server.hostname}:${server.port}`);
startScheduler();
startGoogleJobs();
setTimeout(() => { try { backfillMixes(); } catch (e) { log("mix backfill failed", String(e)); } }, 5000);
recoverBots();
resumePipelines();
stt.ensureTranscriber().then(ok => log("transcriber", ok ? "ready" : "NOT available"));
process.on("SIGTERM", () => { stt.stopTranscriber(); process.exit(0); });
process.on("SIGINT", () => { stt.stopTranscriber(); process.exit(0); });
