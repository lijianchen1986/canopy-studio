const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("canopyStudio", {
  selectDirectory: (options) =>
    ipcRenderer.invoke("canopy-studio:select-directory", options),
  restartApp: (route) => ipcRenderer.invoke("canopy-studio:app:restart", route),
  updates: {
    getStatus: () => ipcRenderer.invoke("canopy-studio:updates:get-status"),
    check: () => ipcRenderer.invoke("canopy-studio:updates:check"),
    install: () => ipcRenderer.invoke("canopy-studio:updates:install"),
    onStatus: (callback) => {
      const listener = (_event, status) => callback(status);
      ipcRenderer.on("canopy-studio:updates:status", listener);
      return () => ipcRenderer.removeListener("canopy-studio:updates:status", listener);
    },
  },
});
