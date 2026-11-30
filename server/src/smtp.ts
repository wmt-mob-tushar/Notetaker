// SMTP sender used when Settings → Email → "Send through" is SMTP. Gmail API sending lives in google.ts.
// Works with a local test server (Mailpit: 127.0.0.1:1025, no login) and with real providers:
//   security "starttls" (port 587) or "tls" (port 465), plus AUTH PLAIN / AUTH LOGIN.

import net from "node:net";
import tls from "node:tls";

export type Attachment = { name: string; content: string; type: string };
export type SmtpSecurity = "none" | "starttls" | "tls";
export type SmtpMessage = {
  host: string; port: number; from: string; fromName?: string; to: string[]; subject: string; html: string;
  attachments?: Attachment[]; timeoutMs?: number;
  security?: SmtpSecurity;               // default "none" (plain connection)
  user?: string; pass?: string;          // login; required by real providers, refused over an unencrypted link
  tlsOptions?: tls.ConnectionOptions;    // extra TLS options (tests pass their own CA)
};

const ADDRESS = /^[^\s<>,;:"]+@[^\s<>,;:"]+$/;
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n");
const encHeader = (s: string) => `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
const safeName = (s: string) => s.replace(/[^\w.-]/g, "_");
const isLoopback = (h: string) => h === "localhost" || h === "::1" || /^127\./.test(h);

export function buildMessage(m: SmtpMessage) {
  const boundary = `wmt-${crypto.randomUUID()}`;
  const parts = [
    `--${boundary}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(m.html),
    ...(m.attachments || []).flatMap(a => {
      const name = safeName(a.name);
      return [`--${boundary}`, `Content-Type: ${a.type}; charset=UTF-8; name="${name}"`, "Content-Transfer-Encoding: base64",
        `Content-Disposition: attachment; filename="${name}"`, "", b64(a.content)];
    }),
    `--${boundary}--`,
  ];
  const from = m.fromName?.trim() ? `${encHeader(m.fromName.trim())} <${m.from}>` : m.from;
  const headers = [
    `From: ${from}`, `To: ${m.to.join(", ")}`, `Subject: ${encHeader(m.subject)}`,
    `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomUUID()}@wmt-notetaker>`,
    "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ];
  // dot-stuffing (RFC 5321): a line starting with "." must be doubled
  return (headers.join("\r\n") + "\r\n\r\n" + parts.join("\r\n") + "\r\n").replace(/(^|\r\n)\./g, "$1..");
}

/** Reads SMTP replies from a socket; the socket can be swapped after STARTTLS. */
class Replies {
  private buf = "";
  private waiting: { resolve: (r: string) => void; reject: (e: Error) => void } | null = null;
  private failure: Error | null = null;
  private onData = (d: Buffer) => { this.buf += d.toString("latin1"); this.pump(); };
  private onError = (e: Error) => this.fail(e);
  private onClose = () => this.fail(new Error(`SMTP server ${this.where} closed the connection`));
  private sock: net.Socket | null = null;
  constructor(private where: string) {}
  attach(s: net.Socket) {
    if (this.sock) { this.sock.off("data", this.onData); this.sock.off("error", this.onError); this.sock.off("close", this.onClose); }
    this.sock = s; this.buf = "";
    s.on("data", this.onData); s.on("error", this.onError); s.on("close", this.onClose);
  }
  detach() { this.attach(new net.Socket()); }   // stop listening to the plain socket while TLS takes it over
  fail(e: Error) { this.failure ??= e; this.waiting?.reject(this.failure); this.waiting = null; }
  next(): Promise<string> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => { this.waiting = { resolve, reject }; this.pump(); });
  }
  private pump() {
    if (!this.waiting) return;
    const lines = this.buf.split("\r\n");
    for (let i = 0; i < lines.length - 1; i++) {       // multi-line replies end with "250 " (space), earlier lines use "250-"
      if (/^\d{3}( |$)/.test(lines[i])) {
        const reply = lines.slice(0, i + 1).join("\r\n");
        this.buf = lines.slice(i + 1).join("\r\n");
        const w = this.waiting; this.waiting = null; w.resolve(reply); return;
      }
    }
  }
}

const connected = (s: net.Socket, event: "connect" | "secureConnect") =>
  new Promise<void>((resolve, reject) => { s.once(event, () => resolve()); s.once("error", reject); });

/** Capabilities from an EHLO reply, e.g. { STARTTLS: "", AUTH: "PLAIN LOGIN" }. */
function capabilities(ehlo: string) {
  const caps: Record<string, string> = {};
  for (const line of ehlo.split("\r\n").slice(1)) {
    const [k, ...rest] = line.slice(4).trim().split(/\s+/);
    if (k) caps[k.toUpperCase()] = rest.join(" ").toUpperCase();
  }
  return caps;
}

export async function smtpSend(m: SmtpMessage): Promise<void> {
  for (const a of [m.from, ...m.to]) if (!ADDRESS.test(a)) throw new Error(`Invalid email address: ${a}`);
  if (m.fromName && /[\r\n]/.test(m.fromName)) throw new Error("Invalid sender name");
  const security = m.security || "none";
  const where = `${m.host}:${m.port}`;
  if (m.user && security === "none" && !isLoopback(m.host))
    throw new Error("SMTP login over an unencrypted connection is not allowed. Choose STARTTLS (port 587) or SSL/TLS (port 465).");

  const replies = new Replies(where);
  const tlsOpts = { servername: net.isIP(m.host) ? undefined : m.host, ...m.tlsOptions };
  let sock: net.Socket = security === "tls" ? tls.connect({ host: m.host, port: m.port, ...tlsOpts }) : net.connect({ host: m.host, port: m.port });
  replies.attach(sock);

  const timeoutMs = m.timeoutMs ?? 30_000;
  const timer = setTimeout(() => {
    replies.fail(new Error(`Could not reach SMTP server ${where} (timed out). The network may block this port.`));
    sock.destroy();
  }, timeoutMs);

  const cmd = async (line: string, ok: number[], label = line.split(/[ :]/)[0]) => {
    sock.write(line + "\r\n");
    const r = await replies.next();
    if (!ok.includes(Number(r.slice(0, 3)))) throw new Error(`SMTP ${label} failed: ${r.slice(0, 200)}`);
    return r;
  };

  try {
    // the greeting is read after the connection is up; a refused or timed-out connect rejects here
    const greeting = replies.next();
    greeting.catch(() => {});
    await connected(sock, security === "tls" ? "secureConnect" : "connect").catch(e => {
      throw /ECONNREFUSED/.test(String(e?.message)) ? new Error(`SMTP server ${where} refused the connection. Is it running?`) : e;
    });
    const greet = await greeting;
    if (!greet.startsWith("220")) throw new Error(`SMTP greeting failed: ${greet.slice(0, 200)}`);
    let caps = capabilities(await cmd("EHLO wmt-notetaker.local", [250]));

    if (security === "starttls") {
      if (!("STARTTLS" in caps)) throw new Error(`SMTP server ${where} does not offer STARTTLS. Try SSL/TLS (port 465) or check the port.`);
      await cmd("STARTTLS", [220]);
      replies.detach();
      const secure = tls.connect({ socket: sock, ...tlsOpts });
      await connected(secure, "secureConnect");
      sock = secure; replies.attach(sock);
      caps = capabilities(await cmd("EHLO wmt-notetaker.local", [250]));
    }

    if (m.user) {
      const methods = (caps.AUTH || "").split(/\s+/);
      if (methods.includes("PLAIN") || !methods.includes("LOGIN")) {
        await cmd(`AUTH PLAIN ${Buffer.from(`\0${m.user}\0${m.pass || ""}`, "utf8").toString("base64")}`, [235], "login");
      } else {
        await cmd("AUTH LOGIN", [334], "login");
        await cmd(Buffer.from(m.user, "utf8").toString("base64"), [334], "login");
        await cmd(Buffer.from(m.pass || "", "utf8").toString("base64"), [235], "login");
      }
    }

    await cmd(`MAIL FROM:<${m.from}>`, [250]);
    for (const to of m.to) await cmd(`RCPT TO:<${to}>`, [250, 251]);
    await cmd("DATA", [354]);
    await cmd(buildMessage(m) + ".", [250], "message");
    await cmd("QUIT", [221]).catch(() => {});           // the message is already accepted
  } finally {
    clearTimeout(timer);
    sock.end();
  }
}
