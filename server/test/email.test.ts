import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { db, putSettings } from "../src/db.ts";
import { buildEmail, extractEmails, recapRecipients, sendOwnerCopy } from "../src/email.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "wmt-mail-"));
const chat = (d: string, rows: any[]) => fs.writeFileSync(path.join(d, "chat.json"), JSON.stringify(rows));

beforeEach(() => putSettings({ emailOwner: "", emailOwnerCopy: true, emailFromChat: true, emailExtraRecipients: [] } as any));

describe("chat emails", () => {
  test("pulls addresses out of chat text", () => {
    expect(extractEmails("send to Priya@Example.com, and qa-team@webmob.in.")).toEqual(["priya@example.com", "qa-team@webmob.in"]);
    expect(extractEmails("no address here, just @mentions")).toEqual([]);
  });

  test("recipients: you + attendees + chat + Always CC, deduplicated", () => {
    const d = dir();
    chat(d, [{ t: 1000, name: "Priya", text: "my mail: priya@example.com" }, { t: 2000, name: "Raj", text: "raj@example.com pls" }, { t: 3000, name: "Priya", text: "PRIYA@example.com" }]);
    putSettings({ emailOwner: "Me@WebMob.in", emailExtraRecipients: ["pm@example.com"] } as any);
    expect(recapRecipients({ dir: d, attendees: [{ name: "Yash", email: "yash@example.com" }, { name: "Anon" }] }))
      .toEqual(["me@webmob.in", "yash@example.com", "priya@example.com", "raj@example.com", "pm@example.com"]);
  });

  test("chat addresses can be switched off", () => {
    const d = dir(); chat(d, [{ t: 0, name: "X", text: "x@example.com" }]);
    putSettings({ emailFromChat: false, emailOwner: "me@example.com" } as any);
    expect(recapRecipients({ dir: d, attendees: [] })).toEqual(["me@example.com"]);
  });
});

describe("recap email", () => {
  function meeting() {
    const d = dir(); const id = `t-${Math.random().toString(36).slice(2)}`;
    db.query("INSERT INTO meetings(id, title, source, status, dir, created_at, updated_at, attendees) VALUES(?,?,?,?,?,?,?,?)")
      .run(id, "Demo sync", "bot", "ready", d, Date.now(), Date.now(), "[]");
    db.query("INSERT INTO summaries(meeting_id, overview) VALUES(?, ?)").run(id, "We agreed to ship.");
    chat(d, [{ t: 65000, name: "Priya", text: "Send me the notes: priya@example.com <b>thanks</b>" }]);
    return { id, d };
  }

  test("includes the meeting chat (escaped) and the chat address", () => {
    putSettings({ emailOwner: "me@example.com" } as any);
    const { id } = meeting();
    const e = buildEmail(id)!;
    expect(e.recipients).toEqual(["me@example.com", "priya@example.com"]);
    expect(e.html).toContain("Meeting chat");
    expect(e.html).toContain("1:05");
    expect(e.html).toContain("&lt;b&gt;thanks&lt;/b&gt;");
  });

  test("sends you a copy, and only you", async () => {
    const got: string[] = [];
    const server = net.createServer(s => {
      s.write("220 ok\r\n"); let buf = "", inData = false;
      s.on("data", d => {
        buf += d.toString(); let nl;
        while ((nl = buf.indexOf("\r\n")) >= 0) {
          const line = buf.slice(0, nl); buf = buf.slice(nl + 2);
          if (inData) { if (line === ".") { inData = false; s.write("250 ok\r\n"); } continue; }
          got.push(line);
          if (line === "DATA") { inData = true; s.write("354 go\r\n"); } else if (line === "QUIT") { s.write("221 bye\r\n"); s.end(); } else s.write("250 ok\r\n");
        }
      });
    });
    await new Promise<void>(r => server.listen(0, "127.0.0.1", () => r()));
    putSettings({ emailMethod: "smtp", smtpHost: "127.0.0.1", smtpPort: (server.address() as net.AddressInfo).port, smtpSecurity: "none", smtpUser: "", smtpFrom: "notes@example.com", emailOwner: "me@example.com" } as any);
    const { id } = meeting(); buildEmail(id);
    expect(await sendOwnerCopy(id)).toBe(true);
    server.close();
    expect(got.filter(l => l.startsWith("RCPT"))).toEqual(["RCPT TO:<me@example.com>"]);
    expect((db.query("SELECT status FROM emails WHERE meeting_id = ?").get(id) as any).status).toBe("draft");   // others still to review
  });
});
