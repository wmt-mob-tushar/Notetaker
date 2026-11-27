// Minimal SMTP sender (plain connection, no login) for test inboxes such as smtp.freesmtpservers.com.
// Used when Settings → Email → "Send through" is SMTP. Gmail sending lives in google.ts.

export type Attachment = { name: string; content: string; type: string };
export type SmtpMessage = { host: string; port: number; from: string; to: string[]; subject: string; html: string; attachments?: Attachment[]; timeoutMs?: number };

const ADDRESS = /^[^\s<>,;:"]+@[^\s<>,;:"]+$/;
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n");
const encHeader = (s: string) => `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
const safeName = (s: string) => s.replace(/[^\w.-]/g, "_");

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
  const headers = [
    `From: ${m.from}`, `To: ${m.to.join(", ")}`, `Subject: ${encHeader(m.subject)}`,
    `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomUUID()}@wmt-notetaker>`,
    "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ];
  // dot-stuffing (RFC 5321): a line starting with "." must be doubled
  return (headers.join("\r\n") + "\r\n\r\n" + parts.join("\r\n") + "\r\n").replace(/(^|\r\n)\./g, "$1..");
}

export async function smtpSend(m: SmtpMessage): Promise<void> {
  for (const a of [m.from, ...m.to]) if (!ADDRESS.test(a)) throw new Error(`Invalid email address: ${a}`);
  const where = `${m.host}:${m.port}`;
  let buf = "";
  let out: Buffer = Buffer.alloc(0);
  let pending: { resolve: (r: string) => void; reject: (e: Error) => void } | null = null;
  let failure: Error | null = null;
  const fail = (e: Error) => { failure ??= e; pending?.reject(failure); pending = null; };
  const tryRead = () => {
    if (!pending) return;
    const lines = buf.split("\r\n");
    for (let i = 0; i < lines.length - 1; i++) {        // multi-line replies end with "250 " (space), earlier lines use "250-"
      if (/^\d{3} /.test(lines[i])) {
        const reply = lines.slice(0, i + 1).join("\r\n");
        buf = lines.slice(i + 1).join("\r\n");
        const p = pending; pending = null; p.resolve(reply); return;
      }
    }
  };
  const readReply = () => new Promise<string>((resolve, reject) => {
    if (failure) return reject(failure);
    pending = { resolve, reject }; tryRead();
  });

  const timeoutMs = m.timeoutMs ?? 30_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const connecting = Bun.connect({
    hostname: m.host, port: m.port,
    socket: {
      data(_s, d) { buf += Buffer.from(d).toString("latin1"); tryRead(); },
      drain(s) { flush(s); },
      error(_s, e) { fail(e instanceof Error ? e : new Error(String(e))); },
      close() { fail(new Error(`SMTP server ${where} closed the connection`)); },
    },
  });
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const e = new Error(`Could not reach SMTP server ${where} (timed out). The network may block this port.`);
      fail(e); reject(e);
    }, timeoutMs);
  });
  connecting.then(s => { if (failure) s.end(); }).catch(() => {});

  let socket: Awaited<typeof connecting> | undefined;
  function flush(s: NonNullable<typeof socket>) { if (out.length) out = out.subarray(s.write(out)); }   // large messages need several writes
  const send = (text: string) => { out = Buffer.concat([out, Buffer.from(text, "latin1")]); flush(socket!); };
  const cmd = async (line: string, ok: number[]) => {
    send(line + "\r\n");
    const r = await readReply();
    if (!ok.includes(Number(r.slice(0, 3)))) throw new Error(`SMTP ${line.split(/[ :]/)[0]} failed: ${r.slice(0, 200)}`);
  };

  try {
    socket = await Promise.race([connecting, timedOut]);
    const greet = await Promise.race([readReply(), timedOut]);
    if (!greet.startsWith("220")) throw new Error(`SMTP greeting failed: ${greet.slice(0, 200)}`);
    await cmd("EHLO wmt-notetaker.local", [250]);
    await cmd(`MAIL FROM:<${m.from}>`, [250]);
    for (const to of m.to) await cmd(`RCPT TO:<${to}>`, [250, 251]);
    await cmd("DATA", [354]);
    await cmd(buildMessage(m) + ".", [250]);
    await cmd("QUIT", [221]).catch(() => {});           // the message is already accepted
  } finally {
    clearTimeout(timer);
    socket?.end();
  }
}
