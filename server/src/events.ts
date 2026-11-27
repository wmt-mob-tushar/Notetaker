// Server-sent events to the dashboard / Electron shell.
type Client = { send: (ev: string, data: unknown) => void };
const clients = new Set<Client>();

export function emit(event: string, data: unknown) {
  for (const c of clients) try { c.send(event, data); } catch { clients.delete(c); }
}

export function sse(): Response {
  let client: Client;
  let ping: Timer;
  const stream = new ReadableStream({
    start(ctrl) {
      const enc = new TextEncoder();
      client = { send: (ev, data) => ctrl.enqueue(enc.encode(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`)) };
      clients.add(client);
      client.send("hello", { at: Date.now() });
      ping = setInterval(() => { try { ctrl.enqueue(enc.encode(": ping\n\n")); } catch { clearInterval(ping); } }, 20000);
    },
    cancel() { clients.delete(client); clearInterval(ping); },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" } });
}

export function log(...a: unknown[]) {
  console.log(`[core ${new Date().toISOString().slice(11, 19)}]`, ...a);
}
