// Advisly desktop shell. The app itself is the same signed-in web client; the shell adds
// a native window, notifications and a locked-down browsing surface.
const { app, BrowserWindow, Menu, Notification, ipcMain, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_URL = "http://localhost:8000";

function configuredUrl() {
  if (process.env.MAGELLAN_URL) return process.env.MAGELLAN_URL;
  try {
    const file = path.join(app.getPath("userData"), "config.json");
    return JSON.parse(fs.readFileSync(file, "utf8")).url || DEFAULT_URL;
  } catch {
    return DEFAULT_URL;
  }
}

function createWindow() {
  const target = new URL(configuredUrl());
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 900,
    minHeight: 600,
    title: "Advisly",
    backgroundColor: "#121211",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Only the configured server may load in this window. Everything else opens in the browser.
  win.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== target.origin) {
      event.preventDefault();
      if (url.startsWith("https://")) void shell.openExternal(url);
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (new URL(url).origin === target.origin) return { action: "allow" };
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("did-fail-load", (_event, code, _description, url) => {
    if (code !== -3 && url.startsWith(target.origin)) {
      void win.loadFile(path.join(__dirname, "offline.html"), { query: { url: target.origin } });
    }
  });

  void win.loadURL(target.href);
  return win;
}

ipcMain.on("notify", (_event, title, body) => {
  if (Notification.isSupported()) new Notification({ title: String(title).slice(0, 80), body: String(body).slice(0, 200) }).show();
});

app.on("web-contents-created", (_event, contents) => {
  contents.session.setPermissionRequestHandler((_c, _permission, callback) => callback(false));
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "File", submenu: [{ role: "quit" }] },
    { label: "View", submenu: [{ role: "reload" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { role: "togglefullscreen" }] },
  ]));
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
