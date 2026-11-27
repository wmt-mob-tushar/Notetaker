// Send the bot to a Meet link through the running server and follow it:  bun run bot:test <meet-url>
const url = process.argv[2];
if (!url) { console.error("usage: bun run bot:test https://meet.google.com/abc-defg-hij"); process.exit(1); }
const base = `http://127.0.0.1:${process.env.PORT || 4545}`;
const r = await fetch(`${base}/api/meetings`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url, title: "Bot test" }) });
const { id, error } = await r.json() as any;
if (!id) { console.error(error); process.exit(1); }
console.log("meeting", id, `→ ${base}/#/meetings/${id}`);
let last = "";
while (true) {
  const m: any = await (await fetch(`${base}/api/meetings/${id}`)).json();
  const line = `${m.status}${m.status_detail ? ` — ${m.status_detail}` : ""}${m.error ? ` — ${m.error}` : ""}`;
  if (line !== last) { console.log(new Date().toLocaleTimeString(), line); last = line; }
  if (["ready", "failed"].includes(m.status)) break;
  await Bun.sleep(2000);
}
