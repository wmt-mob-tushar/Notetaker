// Cadence for Linux. For now the window shows the web app (apps/web) served by the WMT Notetaker server;
// the shared desktop logic is in packages/desktop-shell (copied into the package as shell/ by electron-builder).
const path = require("node:path");
const { app } = require("electron");

const shellDir = app.isPackaged ? path.join(__dirname, "shell") : path.join(__dirname, "../../packages/desktop-shell");
require(path.join(shellDir, "shell.cjs")).start({ appDir: __dirname, shellDir, appName: "Cadence" });
