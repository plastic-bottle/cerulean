// What the start screen may ask of the hub: the tools' state, opening and stopping them, its window.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("hub", {
  state: () => ipcRenderer.invoke("hub:state"),
  name: () => ipcRenderer.invoke("hub:name"),
  open: (id) => ipcRenderer.invoke("hub:open", id),
  stop: (id) => ipcRenderer.invoke("hub:stop", id),
  showLog: (id) => ipcRenderer.invoke("hub:log", id),
  window: (action) => ipcRenderer.send("hub:window", action),
  onState: (cb) => ipcRenderer.on("hub:state", (_e, state) => cb(state)),
  onMaximized: (cb) => ipcRenderer.on("hub:maximized", (_e, on) => cb(on)),
  weather: {
    get: (force = false) => ipcRenderer.invoke("weather:get", force),
    search: (query) => ipcRenderer.invoke("weather:search", query),
    /** { place } (null: no weather) and/or { unit: "F" | "C" }. */
    set: (patch) => ipcRenderer.invoke("weather:set", patch),
  },
});
