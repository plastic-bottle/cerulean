// The find bar's line to the hub: what to look for, and how many matches the page has.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("finder", {
  query: (text, opts = {}) => ipcRenderer.send("find:query", { text, ...opts }),
  close: () => ipcRenderer.send("find:close"),
  onResult: (cb) => ipcRenderer.on("find:result", (_e, r) => cb(r)),
  onOpen: (cb) => ipcRenderer.on("find:open", () => cb()),
});
