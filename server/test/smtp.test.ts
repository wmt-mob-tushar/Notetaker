import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { smtpSend } from "../src/smtp.ts";

// Self-signed certificate for the TLS tests (CN=localhost), made once per run.
let cert = "", key = "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "smtp-test-"));
beforeAll(() => {
  const r = Bun.spawnSync(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
    "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout", `${tmp}/key.pem`, "-out", `${tmp}/cert.pem`], { stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error("openssl failed: " + r.stderr.toString());
  cert = fs.readFileSync(`${tmp}/cert.pem`, "utf8"); key = fs.readFileSync(`${tmp}/key.pem`, "utf8");
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

type Opts = { mode?: "plain" | "starttls" | "tls"; auth?: string; user?: string; pass?: string };

/** A small SMTP server: optional STARTTLS / implicit TLS, AUTH PLAIN and LOGIN with one valid account. */
function fakeServer(o: Opts = {}) {
  const got = { commands: [] as string[], data: "", tlsBeforeAuth: false, authed: false };
  const handle = (sock: net.Socket, secure: boolean) => {
    let inData = false, buf = "", login: null | "user" | "pass" = null, loginUser = "";
    const ehlo = () => [`250-fake`, ...(o.mode === "starttls" && !secure ? ["250-STARTTLS"] : []), ...(o.auth ? [`250-AUTH ${o.auth}`] : []), "250 OK"].join("\r\n") + "\r\n";
    const ok = (u: string, p: string) => { got.authed = u === o.user && p === o.pass; got.tlsBeforeAuth = secure; return got.authed ? "235 ok\r\n" : "535 5.7.8 bad credentials\r\n"; };
    const onData = (d: Buffer) => {
      buf += d.toString("latin1");
      while (true) {
        if (inData) {
          const end = buf.indexOf("\r\n.\r\n"); if (end < 0) return;
          got.data = buf.slice(0, end + 2); buf = buf.slice(end + 5); inData = false; sock.write("250 queued\r\n"); continue;
        }
        const nl = buf.indexOf("\r\n"); if (nl < 0) return;
        const line = buf.slice(0, nl); buf = buf.slice(nl + 2); got.commands.push(line);
        if (login === "user") { loginUser = Buffer.from(line, "base64").toString(); login = "pass"; sock.write("334 UGFzc3dvcmQ6\r\n"); }
        else if (login === "pass") { login = null; sock.write(ok(loginUser, Buffer.from(line, "base64").toString())); }
        else if (line.startsWith("EHLO")) sock.write(ehlo());
        else if (line === "STARTTLS") {
          sock.write("220 go ahead\r\n"); sock.removeListener("data", onData);
          const t = new tls.TLSSocket(sock, { isServer: true, cert, key });
          handle(t, true); return;
        }
        else if (line.startsWith("AUTH PLAIN ")) { const [, u, p] = Buffer.from(line.slice(11), "base64").toString().split("\0"); sock.write(ok(u, p)); }
        else if (line === "AUTH LOGIN") { login = "user"; sock.write("334 VXNlcm5hbWU6\r\n"); }
        else if ((line.startsWith("MAIL") || line.startsWith("RCPT")) && o.auth && !got.authed) sock.write("530 auth required\r\n");
        else if (line === "DATA") { inData = true; sock.write("354 go\r\n"); }
        else if (line === "QUIT") { sock.write("221 bye\r\n"); sock.end(); return; }
        else sock.write("250 OK\r\n");
      }
    };
    sock.on("data", onData); sock.on("error", () => {});
  };
  const server = o.mode === "tls"
    ? tls.createServer({ cert, key }, s => { s.write("220 fake ready\r\n"); handle(s, true); })
    : net.createServer(s => { s.write("220 fake ready\r\n"); handle(s, false); });
  return new Promise<{ port: number; got: typeof got; stop: () => void }>(res =>
    server.listen(0, "127.0.0.1", () => res({ port: (server.address() as net.AddressInfo).port, got, stop: () => server.close() })));
}

const msg = { host: "127.0.0.1", from: "a@example.com", to: ["b@example.com"], subject: "Notes", html: "<p>Hi</p>", timeoutMs: 5000 };

describe("smtpSend", () => {
  test("delivers HTML and a large attachment", async () => {
    const s = await fakeServer();
    const transcript = "नमस्ते hello\n".repeat(40_000);
    await smtpSend({ ...msg, port: s.port, subject: "Notes: नमस्ते", attachments: [{ name: "transcript.txt", content: transcript, type: "text/plain" }] });
    s.stop();
    expect(s.got.commands).toContain("MAIL FROM:<a@example.com>");
    expect(s.got.commands).toContain("RCPT TO:<b@example.com>");
    expect(s.got.data).toContain('filename="transcript.txt"');
    const b64 = s.got.data.split('filename="transcript.txt"')[1].split("\r\n\r\n")[1].split("\r\n--")[0].replace(/\r\n/g, "");
    expect(Buffer.from(b64, "base64").toString("utf8")).toBe(transcript);
  });

  test("rejects addresses that could inject SMTP commands", async () => {
    await expect(smtpSend({ ...msg, port: 1, to: ["b@example.com>\r\nDATA"] })).rejects.toThrow("Invalid email");
  });

  test("puts the sender name in the From header", async () => {
    const s = await fakeServer();
    await smtpSend({ ...msg, port: s.port, fromName: "Cadence Notes" });
    s.stop();
    expect(s.got.data).toContain(`From: =?UTF-8?B?${Buffer.from("Cadence Notes").toString("base64")}?= <a@example.com>`);
  });

  test("STARTTLS then AUTH PLAIN (port 587 style)", async () => {
    const s = await fakeServer({ mode: "starttls", auth: "PLAIN LOGIN", user: "notes@example.com", pass: "s3cret" });
    await smtpSend({ ...msg, port: s.port, security: "starttls", user: "notes@example.com", pass: "s3cret", tlsOptions: { ca: cert, servername: "localhost" } });
    s.stop();
    expect(s.got.commands).toContain("STARTTLS");
    expect(s.got.authed).toBe(true);
    expect(s.got.tlsBeforeAuth).toBe(true);           // the password only travelled inside TLS
    expect(s.got.data).toContain("Subject:");
  });

  test("implicit TLS then AUTH LOGIN (port 465 style)", async () => {
    const s = await fakeServer({ mode: "tls", auth: "LOGIN", user: "u", pass: "p" });
    await smtpSend({ ...msg, port: s.port, security: "tls", user: "u", pass: "p", tlsOptions: { ca: cert, servername: "localhost" } });
    s.stop();
    expect(s.got.commands).toContain("AUTH LOGIN");
    expect(s.got.authed).toBe(true);
  });

  test("refuses a certificate it can't verify", async () => {
    const s = await fakeServer({ mode: "tls" });
    await expect(smtpSend({ ...msg, port: s.port, security: "tls" })).rejects.toThrow();
    s.stop();
  });

  test("a wrong password fails without echoing it", async () => {
    const s = await fakeServer({ mode: "starttls", auth: "PLAIN", user: "u", pass: "right" });
    const err = await smtpSend({ ...msg, port: s.port, security: "starttls", user: "u", pass: "wrong-pw", tlsOptions: { ca: cert, servername: "localhost" } }).catch(e => e);
    s.stop();
    expect(String(err.message)).toContain("SMTP login failed: 535");
    expect(String(err.message)).not.toContain("wrong-pw");
  });

  test("STARTTLS required but not offered", async () => {
    const s = await fakeServer();
    await expect(smtpSend({ ...msg, port: s.port, security: "starttls" })).rejects.toThrow("does not offer STARTTLS");
    s.stop();
  });

  test("never sends a password over a plain connection to a remote host", async () => {
    await expect(smtpSend({ ...msg, host: "smtp.example.com", port: 25, user: "u", pass: "p" })).rejects.toThrow("not allowed");
  });

  test("a closed port gives a clear error", async () => {
    const s = await fakeServer(); const port = s.port; s.stop();
    await expect(smtpSend({ ...msg, port })).rejects.toThrow(/refused|closed/);
  });
});
