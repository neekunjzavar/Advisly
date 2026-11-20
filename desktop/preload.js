const { contextBridge, ipcRenderer } = require("electron");

// The only native capability exposed to the page.
contextBridge.exposeInMainWorld("magellanDesktop", {
  apiUrl: "",
  notify: (title, body) => ipcRenderer.send("notify", title, body),
});
