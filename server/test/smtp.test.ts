import { describe, expect, test } from "bun:test";
import { smtpSend } from "../src/smtp.ts";

function fakeServer() {
  const got = { commands: [] as string[], data: "" };
  let inData = false, buf = "";
  const server = Bun.listen({
    hostname: "127.0.0.1", port: 0,
    socket: {
      open(s) { s.write("220 fake ready\r\n"); },
      data(s, d) {
        buf += d.toString("latin1");
        while (true) {
          if (inData) {
            const end = buf.indexOf("\r\n.\r\n");
            if (end < 0) return;
            got.data = buf.slice(0, end + 2); buf = buf.slice(end + 5); inData = false; s.write("250 queued\r\n");
            continue;
          }
          const nl = buf.indexOf("\r\n");
          if (nl < 0) return;
          const line = buf.slice(0, nl); buf = buf.slice(nl + 2); got.commands.push(line);
          if (line.startsWith("EHLO")) s.write("250-fake\r\n250 OK\r\n");
          else if (line === "DATA") { inData = true; s.write("354 go\r\n"); }
          else if (line === "QUIT") { s.write("221 bye\r\n"); s.end(); return; }
          else s.write("250 OK\r\n");
        }
      },
    },
  });
  return { server, got };
}

describe("smtpSend", () => {
  test("delivers HTML and a large attachment", async () => {
    const { server, got } = fakeServer();
    const transcript = "नमस्ते hello\n".repeat(40_000);
    await smtpSend({ host: "127.0.0.1", port: server.port, from: "a@example.com", to: ["b@example.com"], subject: "Notes: नमस्ते", html: "<p>Hi</p>", attachments: [{ name: "transcript.txt", content: transcript, type: "text/plain" }] });
    server.stop(true);
    expect(got.commands).toContain("MAIL FROM:<a@example.com>");
    expect(got.commands).toContain("RCPT TO:<b@example.com>");
    expect(got.data).toContain('filename="transcript.txt"');
    const b64 = got.data.split('filename="transcript.txt"')[1].split("\r\n\r\n")[1].split("\r\n--")[0].replace(/\r\n/g, "");
    expect(Buffer.from(b64, "base64").toString("utf8")).toBe(transcript);
  });

  test("rejects addresses that could inject SMTP commands", async () => {
    await expect(smtpSend({ host: "127.0.0.1", port: 1, from: "a@example.com", to: ["b@example.com>\r\nDATA"], subject: "x", html: "x" })).rejects.toThrow("Invalid email");
  });
});
