// Recap email: HTML summary + decisions + action items + MOM, transcript attached.
import fs from "node:fs";
import path from "node:path";
import { db, getMeeting, getSettings } from "./db.ts";
import { gmailSend, googleAccount } from "./google.ts";
import { smtpSend } from "./smtp.ts";

// One place that actually delivers: SMTP when configured, otherwise the connected Google account.
async function deliver(to: string[], subject: string, html: string, att: { name: string; content: string; type: string }[]) {
  const st = getSettings();
  if (st.emailMethod === "smtp") {
    if (!st.smtpHost || !st.smtpFrom) throw new Error("Set the SMTP host and From address in Settings → Email");
    return smtpSend({
      host: st.smtpHost, port: st.smtpPort || 25, security: st.smtpSecurity || "none",
      user: st.smtpUser || undefined, pass: process.env.SMTP_PASS || st.smtpPass || undefined,
      from: st.smtpFrom, fromName: st.smtpFromName, to, subject, html, attachments: att,
    });
  }
  if (!googleAccount().connected) throw new Error("Connect a Google account in Settings → Email, or switch to SMTP");
  return gmailSend(to, subject, html, att);
}

export async function sendTestEmail(to: string) {
  const html = `<div style="font-family:Arial,sans-serif"><h2>Cadence test email</h2><p>If you can read this, email sending from Cadence works.</p><p style="color:#64748b">Sent ${new Date().toLocaleString()}</p></div>`;
  await deliver([to], "Cadence: test email", html, []);
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const list = (v: string | null) => { try { return JSON.parse(v || "[]") as any[]; } catch { return []; } };

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/** Addresses typed in text, lower-cased, without duplicates. */
export const extractEmails = (text: string) => [...new Set((text.match(EMAIL) || []).map(e => e.replace(/\.+$/, "").toLowerCase()))];

/** The Meet chat saved by the bot: [{t, name, text}]. */
export function readChat(dir: string): { t: number; name: string; text: string }[] {
  try { const c = JSON.parse(fs.readFileSync(path.join(dir, "chat.json"), "utf8")); return Array.isArray(c) ? c : []; } catch { return []; }
}

/** Your own address: Settings → Email → "Your email", otherwise the connected Google account. */
export function ownerEmail(): string {
  const own = getSettings().emailOwner?.trim();
  if (own) return own.toLowerCase();
  const g: any = googleAccount();
  return g.connected && g.email ? String(g.email).toLowerCase() : "";
}

/** Everyone the recap goes to: you, calendar attendees, people who typed their email in the chat, and Always CC. */
export function recapRecipients(m: any): string[] {
  const st = getSettings();
  const fromChat = st.emailFromChat !== false ? readChat(m.dir).flatMap(c => extractEmails(c.text)) : [];
  const all = [ownerEmail(), ...((m.attendees || []) as any[]).map(a => a.email), ...fromChat, ...st.emailExtraRecipients];
  return [...new Set(all.filter(Boolean).map((e: string) => e.trim().toLowerCase()))].filter(e => /^[^\s<>,;:"]+@[^\s<>,;:"]+$/.test(e));
}

// Small Markdown → HTML for the MOM block, line by line: headings, bullet and numbered lists, tables,
// paragraphs, **bold** and `code`. Everything is escaped first, so the notes can't inject HTML into the email.
const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:0 3px;border-radius:3px">$1</code>');
const cells = (row: string) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());
const TD = "padding:6px 8px;border-top:1px solid #e2e8f0;vertical-align:top";
export function mdToHtml(md: string) {
  const lines = md.replace(/\r\n/g, "\n").split("\n"), out: string[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) out.push(`<p style="margin:6px 0">${para.map(inline).join("<br>")}</p>`); para = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (!line.trim()) { flush(); continue; }
    if (h) { flush(); const lvl = Math.min(6, h[1].length + 2); out.push(`<h${lvl} style="margin:16px 0 6px;color:#0f172a">${inline(h[2])}</h${lvl}>`); continue; }
    if (/^\s*\|/.test(line)) {                                    // table: header row, separator row, body rows
      flush(); const rows: string[] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(lines[i++]);
      i--;
      const body = rows.filter(r => !cells(r).every(c => /^:?-+:?$/.test(c)));   // drop the |---|---| separator
      const [head, ...rest] = body;
      out.push(`<table style="border-collapse:collapse;width:100%;margin:6px 0"><tr style="background:#f1f5f9;text-align:left">${cells(head).map(c => `<th style="padding:6px 8px">${inline(c)}</th>`).join("")}</tr>${rest.map(r => `<tr>${cells(r).map(c => `<td style="${TD}">${inline(c)}</td>`).join("")}</tr>`).join("")}</table>`);
      continue;
    }
    const bullet = /^\s*[-*]\s+/, num = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || num.test(line)) {
      flush(); const re = bullet.test(line) ? bullet : num, tag = re === bullet ? "ul" : "ol", items: string[] = [];
      while (i < lines.length && re.test(lines[i])) items.push(lines[i++].replace(re, ""));
      i--;
      out.push(`<${tag} style="margin:6px 0;padding-left:20px">${items.map(t => `<li>${inline(t)}</li>`).join("")}</${tag}>`);
      continue;
    }
    para.push(line);
  }
  flush();
  return out.join("");
}

// refresh: replace an already-sent recap with a new draft (the notes were regenerated).
export function buildEmail(id: string, opts: { refresh?: boolean } = {}) {
  const m = getMeeting(id)!;
  const s = db.query("SELECT * FROM summaries WHERE meeting_id = ?").get(id) as any;
  if (!s) return null;
  const items = db.query("SELECT * FROM action_items WHERE meeting_id = ? ORDER BY id").all(id) as any[];
  const date = new Date(m.started_at || m.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
  const kp = list(s.key_points), dec = list(s.decisions);
  const chat = readChat(m.dir);
  const clock = (ms: number) => { const t = Math.round(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
  const html = `<div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:680px;margin:auto;color:#1e293b;font-size:14px;line-height:1.55">
  <div style="background:#2E4BF5;color:#fff;padding:20px 24px;border-radius:12px 12px 0 0">
    <div style="font-size:12px;opacity:.8;letter-spacing:.08em;text-transform:uppercase">Cadence · Meeting notes</div>
    <div style="font-size:20px;font-weight:700;margin-top:4px">${esc(m.title)}</div>
    <div style="font-size:13px;opacity:.85;margin-top:2px">${esc(date)} · ${Math.round((m.duration_sec || 0) / 60)} min</div>
  </div>
  <div style="border:1px solid #e2e8f0;border-top:0;padding:20px 24px;border-radius:0 0 12px 12px">
    <h3 style="margin:0 0 6px">Summary</h3><p style="margin:0">${esc(s.overview)}</p>
    ${kp.length ? `<h3 style="margin:18px 0 6px">Key points</h3><ul style="margin:0;padding-left:20px">${kp.map(k => `<li>${esc(k)}</li>`).join("")}</ul>` : ""}
    ${dec.length ? `<h3 style="margin:18px 0 6px">Decisions</h3><ul style="margin:0;padding-left:20px">${dec.map(k => `<li>${esc(k)}</li>`).join("")}</ul>` : ""}
    ${items.length ? `<h3 style="margin:18px 0 6px">Action items</h3><table style="border-collapse:collapse;width:100%">
      <tr style="background:#f1f5f9;text-align:left"><th style="padding:6px 8px">Task</th><th style="padding:6px 8px">Owner</th><th style="padding:6px 8px">Due</th></tr>
      ${items.map(i => `<tr><td style="padding:6px 8px;border-top:1px solid #e2e8f0">${esc(i.task)}</td><td style="padding:6px 8px;border-top:1px solid #e2e8f0">${esc(i.owner || "—")}</td><td style="padding:6px 8px;border-top:1px solid #e2e8f0">${esc(i.due || "—")}</td></tr>`).join("")}
    </table>` : ""}
    ${s.mom ? `<h3 style="margin:22px 0 4px">Minutes of Meeting</h3>${mdToHtml(s.mom)}` : ""}
    ${chat.length ? `<h3 style="margin:22px 0 6px">Meeting chat</h3><table style="border-collapse:collapse;width:100%;font-size:13px">
      ${chat.map(c => `<tr><td style="padding:5px 8px;border-top:1px solid #e2e8f0;color:#64748b;white-space:nowrap;vertical-align:top">${clock(c.t)}</td><td style="padding:5px 8px;border-top:1px solid #e2e8f0;white-space:nowrap;vertical-align:top"><b>${esc(c.name)}</b></td><td style="padding:5px 8px;border-top:1px solid #e2e8f0">${esc(c.text)}</td></tr>`).join("")}
    </table>` : ""}
    <p style="margin-top:22px;font-size:12px;color:#64748b">Full transcript attached. Generated by Cadence — please reply with corrections.</p>
  </div></div>`;
  const rec = recapRecipients(m);
  const subject = `Meeting notes: ${m.title} (${new Date(m.started_at || m.created_at).toLocaleDateString("en-IN")})`;
  const existing = db.query("SELECT status FROM emails WHERE meeting_id = ?").get(id) as any;
  if (existing?.status === "sent" && !opts.refresh) return { subject, html, recipients: rec };
  db.query("INSERT INTO emails(meeting_id, subject, html, recipients, status) VALUES(?,?,?,?, 'draft') ON CONFLICT(meeting_id) DO UPDATE SET subject=excluded.subject, html=excluded.html, recipients=excluded.recipients, status='draft', error=NULL")
    .run(id, subject, html, JSON.stringify(rec));
  return { subject, html, recipients: rec };
}

export async function sendEmail(id: string, recipients?: string[]) {
  const m = getMeeting(id)!;
  const e = db.query("SELECT * FROM emails WHERE meeting_id = ?").get(id) as any;
  if (!e) throw new Error("No email draft — generate the summary first");
  const to = recipients?.length ? recipients : JSON.parse(e.recipients || "[]");
  if (!to.length) throw new Error("No recipients");
  const txt = path.join(m.dir, "transcript.txt");
  const att = fs.existsSync(txt) ? [{ name: "transcript.txt", content: fs.readFileSync(txt, "utf8"), type: "text/plain" }] : [];
  try {
    await deliver(to, e.subject, e.html, att);
    db.query("UPDATE emails SET status='sent', sent_at=?, recipients=?, error=NULL WHERE meeting_id=?").run(Date.now(), JSON.stringify(to), id);
  } catch (err: any) {
    db.query("UPDATE emails SET status='failed', error=? WHERE meeting_id=?").run(String(err.message), id);
    throw err;
  }
}

/** Sends the recap to you only (Settings → "Send me a copy automatically"), leaving the draft for everyone else untouched. */
export async function sendOwnerCopy(id: string) {
  const to = ownerEmail();
  if (!to) return false;
  const m = getMeeting(id)!;
  const e = db.query("SELECT * FROM emails WHERE meeting_id = ?").get(id) as any;
  if (!e) return false;
  const txt = path.join(m.dir, "transcript.txt");
  const att = fs.existsSync(txt) ? [{ name: "transcript.txt", content: fs.readFileSync(txt, "utf8"), type: "text/plain" }] : [];
  await deliver([to], e.subject, e.html, att);
  return true;
}
