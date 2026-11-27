// Cadence for Windows. For now the window shows the web app (apps/web) served by the WMT Notetaker server;
// the shared desktop logic is in packages/desktop-shell (copied into the package as shell/ by electron-builder).
const path = require("node:path");
const { app } = require("electron");

// Windows only shows toast notifications for apps with an AppUserModelID; it must match build.appId.
app.setAppUserModelId("com.webmobtech.cadence");

const shellDir = app.isPackaged ? path.join(__dirname, "shell") : path.join(__dirname, "../../packages/desktop-shell");
require(path.join(shellDir, "shell.cjs")).start({ appDir: __dirname, shellDir, appName: "Cadence" });
