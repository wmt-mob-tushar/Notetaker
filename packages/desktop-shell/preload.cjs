// Preload for the "connect to server" window only (the main window loads the web app without it).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("cadenceShell", {
  setServer: (url) => ipcRenderer.invoke("shell:set-server", url),
  resetServer: () => ipcRenderer.invoke("shell:reset-server"),
  retry: () => ipcRenderer.invoke("shell:retry"),
});
