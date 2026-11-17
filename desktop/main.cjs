// Cadence desktop shell: starts the core (Bun), shows the dashboard, lives in the tray,
// turns reminders into native notifications and keeps the machine awake while recording.
const { app, BrowserWindow, Tray, Menu, Notification, powerSaveBlocker, shell, nativeImage, session } = require("electron");
const { spawn } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const PORT = Number(process.env.PORT || 4545);
const URL = `http://127.0.0.1:${PORT}`;
const ROOT = path.resolve(__dirname, "..");
let win = null, tray = null, core = null, blocker = null, quitting = false;

if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => showWindow());

function get(p) {
  return new Promise((resolve) => {
    http.get(URL + p, (r) => { let b = ""; r.on("data", (c) => (b += c)); r.on("end", () => { try { resolve(JSON.parse(b)); } catch { resolve(null); } }); })
      .on("error", () => resolve(null));
  });
}
function post(p, body = {}) {
  return new Promise((resolve) => {
    const req = http.request(URL + p, { method: "POST", headers: { "content-type": "application/json" } }, (r) => { r.resume(); r.on("end", resolve); });
    req.on("error", resolve); req.end(JSON.stringify(body));
  });
}

async function ensureCore() {
  if (await get("/api/state")) return;
  const bun = [process.env.BUN_PATH, path.join(os.homedir(), ".bun/bin/bun"), "/usr/local/bin/bun", "bun"].find((b) => b && (b === "bun" || fs.existsSync(b)));
  const log = fs.openSync(path.join(os.homedir(), "WMT-Notetaker", "core.log"), "a");
  core = spawn(bun, [path.join(ROOT, "core/src/server.ts")], { cwd: ROOT, stdio: ["ignore", log, log], env: { ...process.env, WMT_DESKTOP: "1" } });
  for (let i = 0; i < 60; i++) { if (await get("/api/state")) return; await new Promise((r) => setTimeout(r, 250)); }
}

function showWindow() {
  if (!win) createWindow();
  win.show(); win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 900, minHeight: 600, backgroundColor: "#0a0c11", title: "Cadence",
    icon: path.join(__dirname, "icon.png"), autoHideMenuBar: true,
    webPreferences: { contextIsolation: true },
  });
  win.loadURL(URL);
  win.webContents.on("did-finish-load", () => win.webContents.executeJavaScript("window.wmtDesktop = true"));
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(URL)) {   // Google sign-in opens in the default browser, never inside this window
       e.preventDefault(); shell.openExternal(url); }
  });
  win.on("close", (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
}

// ---- SSE from the core → notifications, tray, power-save blocker
function listen() {
  const req = http.get(URL + "/api/events", (res) => {
    let buf = "";
    res.on("data", (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = /event: (.*)/.exec(block)?.[1];
        const data = /data: (.*)/.exec(block)?.[1];
        if (ev && data) onEvent(ev, JSON.parse(data));
      }
    });
    res.on("end", () => setTimeout(listen, 3000));
  });
  req.on("error", () => setTimeout(listen, 3000));
}

function notify(title, body, actions, onAction, onClick) {
  const n = new Notification({ title, body, icon: path.join(__dirname, "icon.png"), actions: actions || [], urgency: "normal" });
  if (onAction) n.on("action", (_e, idx) => onAction(idx));
  n.on("click", () => { if (onClick) onClick(); else showWindow(); });
  n.show();
}

function onEvent(ev, d) {
  if (ev === "reminder") {
    const actions = d.autoJoin ? [{ type: "button", text: "Skip this one" }] : [{ type: "button", text: "Send bot" }];
    notify(d.title, d.text, actions, async () => {
      if (d.autoJoin) await post(`/api/calendar/events/${encodeURIComponent(d.eventId)}/auto-join`, { value: false });
      else await post(`/api/calendar/events/${encodeURIComponent(d.eventId)}/join-now`);
    });
  }
  if (ev === "toast" && (d.kind === "success" || d.kind === "error")) {
    notify("Cadence", d.text, [], null, () => { showWindow(); if (d.meetingId) win.loadURL(`${URL}/#/meetings/${d.meetingId}`); });
  }
  if (ev === "meeting" || ev === "capture") refresh();
}

// The signed-in user's calendar needs the window's session cookie, so it is fetched through Electron's session
async function getAuthed(p) {
  try { const r = await session.defaultSession.fetch(URL + p); return r.ok ? await r.json() : null; } catch { return null; }
}

async function refresh() {
  const now = Date.now();
  const [state, meetings, events] = await Promise.all([get("/api/state"), get("/api/meetings"), getAuthed(`/api/calendar/events?meetings=1&from=${now}&to=${now + 86400e3}`)]);
  const live = (meetings || []).filter((m) => ["joining", "waiting_room", "recording"].includes(m.status) || (state?.capture && m.id === state.capture.id));
  if (live.length && blocker === null) blocker = powerSaveBlocker.start("prevent-app-suspension");
  if (!live.length && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
  const next = (Array.isArray(events) ? events : []).find((e) => e.start > Date.now() && e.platform === "google_meet");
  const nextLabel = next ? `Next: ${next.title.slice(0, 40)} · ${new Date(next.start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}${next.bot_enabled ? " (bot joins)" : ""}` : "No upcoming Meet calls";
  tray?.setToolTip(live.length ? `Cadence — ${live.length} recording` : "Cadence");
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: live.length ? `● Recording ${live.length} meeting${live.length > 1 ? "s" : ""}` : "Cadence", enabled: false },
    { label: nextLabel, enabled: false },
    { type: "separator" },
    { label: "Open dashboard", click: showWindow },
    state?.capture
      ? { label: "Stop recording", click: () => post("/api/capture/stop") }
      : { label: "Record this call (mic + system audio)", click: () => post("/api/capture/start", { mode: "local" }) },
    { label: "Record in-person meeting", enabled: !state?.capture, click: () => post("/api/capture/start", { mode: "inperson" }) },
    { type: "separator" },
    { label: "Quit", click: () => { quitting = true; app.quit(); } },
  ]));
}

app.whenReady().then(async () => {
  await ensureCore();
  const img = nativeImage.createFromPath(path.join(__dirname, "tray.png"));
  tray = new Tray(img);
  tray.on("click", showWindow);
  createWindow();
  listen();
  refresh();
  setInterval(refresh, 60_000);
});
app.on("window-all-closed", (e) => e.preventDefault());
app.on("before-quit", () => { quitting = true; if (core) core.kill("SIGTERM"); });
