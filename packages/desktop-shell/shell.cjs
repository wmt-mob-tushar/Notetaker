// Shared Electron shell for the Cadence desktop apps (apps/linux, apps/windows).
// It connects to a WMT Notetaker server (on this computer or a remote one), shows the web app in a window,
// lives in the tray, turns reminders into native notifications and keeps the machine awake while recording.
//
// Server URL, in order: WMT_SERVER_URL env → "serverUrl" in <userData>/config.json → http://127.0.0.1:4545.
// When that URL is on this computer and nothing answers, the shell starts the server itself (bun server/src/server.ts)
// if it can find the server folder: WMT_SERVER_DIR env → "serverDir" in config.json → ../../server next to the app
// (when run from the repo). Otherwise it shows a small window to pick another server.
const { app, BrowserWindow, Tray, Menu, Notification, powerSaveBlocker, shell, nativeImage, session, ipcMain } = require("electron");
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const DEFAULT_URL = `http://127.0.0.1:${Number(process.env.PORT || 4545)}`;
const LIVE = ["joining", "waiting_room", "recording"];

function start({ appDir, shellDir, appName = "Cadence" }) {
  const ICON = path.join(shellDir, "assets/icon.png");
  const TRAY = path.join(shellDir, "assets/tray.png");
  let win = null, connectWin = null, tray = null, server = null, blocker = null, quitting = false;

  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  app.on("second-instance", () => showWindow());

  // ---- config ------------------------------------------------------------------------------------
  const configFile = () => path.join(app.getPath("userData"), "config.json");
  function readConfig() { try { return JSON.parse(fs.readFileSync(configFile(), "utf8")); } catch { return {}; } }
  function writeConfig(patch) {
    fs.mkdirSync(path.dirname(configFile()), { recursive: true });
    fs.writeFileSync(configFile(), JSON.stringify({ ...readConfig(), ...patch }, null, 2));
  }
  const cfg = readConfig();
  const URL_ = String(process.env.WMT_SERVER_URL || cfg.serverUrl || DEFAULT_URL).replace(/\/$/, "");
  const isLocal = (() => { try { return ["127.0.0.1", "localhost", "[::1]", "::1"].includes(new URL(URL_).hostname); } catch { return false; } })();

  function serverDir() {
    const dirs = [process.env.WMT_SERVER_DIR, cfg.serverDir, app.isPackaged ? null : path.resolve(appDir, "../../server")];
    return dirs.find((d) => d && fs.existsSync(path.join(d, "src/server.ts"))) || null;
  }

  // ---- talking to the server (through the window's session, so the sign-in cookie is sent) --------
  async function get(p) {
    try { const r = await session.defaultSession.fetch(URL_ + p); return r.ok ? await r.json() : null; } catch { return null; }
  }
  async function post(p, body = {}) {
    try { await session.defaultSession.fetch(URL_ + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); } catch {}
  }
  async function reachable() {
    try { const r = await session.defaultSession.fetch(URL_ + "/api/state", { signal: AbortSignal.timeout(3000) }); return r.status < 500; } catch { return false; }
  }

  async function ensureServer() {
    if (await reachable()) return { ok: true };
    if (!isLocal) return { ok: false, error: `No WMT Notetaker server answered at ${URL_}.` };
    const dir = serverDir();
    if (!dir) return { ok: false, error: `No server is running at ${URL_}, and the server folder was not found on this computer.` };
    const home = os.homedir();
    const bun = [process.env.BUN_PATH, path.join(home, ".bun/bin/bun"), path.join(home, ".bun/bin/bun.exe"), "/usr/local/bin/bun"]
      .find((b) => b && fs.existsSync(b)) || "bun";
    const data = process.env.WMT_DATA || path.join(home, "WMT-Notetaker");
    fs.mkdirSync(data, { recursive: true });
    const log = fs.openSync(path.join(data, "core.log"), "a");
    server = spawn(bun, [path.join(dir, "src/server.ts")], { cwd: dir, stdio: ["ignore", log, log], env: { ...process.env, WMT_DESKTOP: "1" }, windowsHide: true });
    server.on("error", () => {});
    for (let i = 0; i < 60; i++) { if (await reachable()) return { ok: true }; await new Promise((r) => setTimeout(r, 250)); }
    return { ok: false, error: `The local server did not start (see ${path.join(data, "core.log")}).` };
  }

  // ---- windows --------------------------------------------------------------------------------------
  function showWindow() {
    if (connectWin && !connectWin.isDestroyed()) { connectWin.show(); connectWin.focus(); return; }
    if (!win) createWindow();
    win.show(); win.focus();
  }

  function createWindow() {
    win = new BrowserWindow({
      width: 1400, height: 900, minWidth: 900, minHeight: 600, backgroundColor: "#0a0c11", title: appName,
      icon: ICON, autoHideMenuBar: true, webPreferences: { contextIsolation: true },
    });
    win.loadURL(URL_);
    win.webContents.on("did-finish-load", () => win.webContents.executeJavaScript("window.wmtDesktop = true"));
    win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
    win.webContents.on("will-navigate", (e, url) => {
      if (!url.startsWith(URL_)) { e.preventDefault(); shell.openExternal(url); }   // Google sign-in opens in the default browser
    });
    win.on("close", (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  }

  function openConnect(error) {
    if (connectWin && !connectWin.isDestroyed()) { connectWin.show(); connectWin.focus(); return; }
    connectWin = new BrowserWindow({
      width: 560, height: 460, resizable: false, backgroundColor: "#0a0c11", title: `${appName} — Server`, icon: ICON, autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, preload: path.join(shellDir, "preload.cjs") },
    });
    connectWin.loadFile(path.join(shellDir, "connect.html"), { query: { url: URL_, error: error || "" } });
  }

  ipcMain.handle("shell:set-server", (_e, raw) => {
    let u;
    try { u = new URL(String(raw).trim()); } catch { return "That is not a valid URL."; }
    if (!/^https?:$/.test(u.protocol)) return "The URL must start with http:// or https://";
    writeConfig({ serverUrl: u.origin });
    relaunch();
    return "";
  });
  ipcMain.handle("shell:reset-server", () => { writeConfig({ serverUrl: undefined }); relaunch(); return ""; });
  ipcMain.handle("shell:retry", () => { relaunch(); return ""; });
  function relaunch() { quitting = true; app.relaunch(); app.exit(0); }

  // ---- live events from the server → notifications, tray, power-save blocker -------------------------
  async function listen() {
    try {
      const r = await session.defaultSession.fetch(URL_ + "/api/events");
      if (r.ok && r.body) {
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, i); buf = buf.slice(i + 2);
            const ev = /event: (.*)/.exec(block)?.[1];
            const data = /data: (.*)/.exec(block)?.[1];
            if (ev && data) { try { onEvent(ev, JSON.parse(data)); } catch {} }
          }
        }
      }
    } catch {}
    setTimeout(listen, 3000);
  }

  function notify(title, body, actions, onAction, onClick) {
    const n = new Notification({ title, body, icon: ICON, actions: actions || [], urgency: "normal" });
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
      notify(appName, d.text, [], null, () => { showWindow(); if (d.meetingId && win) win.loadURL(`${URL_}/#/meetings/${d.meetingId}`); });
    }
    if (ev === "meeting" || ev === "capture") refresh();
  }

  async function refresh() {
    const now = Date.now();
    const [state, meetings, events] = await Promise.all([get("/api/state"), get("/api/meetings"), get(`/api/calendar/events?meetings=1&from=${now}&to=${now + 86400e3}`)]);
    const live = (Array.isArray(meetings) ? meetings : []).filter((m) => LIVE.includes(m.status) || (state?.capture && m.id === state.capture.id));
    if (live.length && blocker === null) blocker = powerSaveBlocker.start("prevent-app-suspension");
    if (!live.length && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
    const next = (Array.isArray(events) ? events : []).find((e) => e.start > Date.now() && e.platform === "google_meet");
    const nextLabel = next ? `Next: ${next.title.slice(0, 40)} · ${new Date(next.start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}${next.bot_enabled ? " (bot joins)" : ""}` : "No upcoming Meet calls";
    tray?.setToolTip(live.length ? `${appName} — ${live.length} recording` : appName);
    // Local recording (mic + system audio, in-person) runs inside the server, so it is only offered when the server is this computer.
    const recordItems = !isLocal ? [] : [
      state?.capture
        ? { label: "Stop recording", click: () => post("/api/capture/stop") }
        : { label: "Record this call (mic + system audio)", click: () => post("/api/capture/start", { mode: "local" }) },
      { label: "Record in-person meeting", enabled: !state?.capture, click: () => post("/api/capture/start", { mode: "inperson" }) },
    ];
    tray?.setContextMenu(Menu.buildFromTemplate([
      { label: live.length ? `● Recording ${live.length} meeting${live.length > 1 ? "s" : ""}` : appName, enabled: false },
      { label: nextLabel, enabled: false },
      { type: "separator" },
      { label: "Open dashboard", click: showWindow },
      ...recordItems,
      { type: "separator" },
      { label: `Server: ${URL_.replace(/^https?:\/\//, "")}`, enabled: false },
      { label: "Change server…", click: () => openConnect("") },
      { label: "Quit", click: () => { quitting = true; app.quit(); } },
    ]));
  }

  app.whenReady().then(async () => {
    tray = new Tray(nativeImage.createFromPath(TRAY));
    tray.on("click", showWindow);
    const st = await ensureServer();
    if (!st.ok) { refresh(); openConnect(st.error); return; }
    createWindow();
    listen();
    refresh();
    setInterval(refresh, 60_000);
  });
  app.on("window-all-closed", (e) => e.preventDefault());
  app.on("before-quit", () => { quitting = true; if (server) server.kill("SIGTERM"); });
}

module.exports = { start };
