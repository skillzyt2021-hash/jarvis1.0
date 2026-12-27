const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("jarvisDesktop", {
  isDesktop: true,
  getUpdateInfo: () => ipcRenderer.invoke("jarvis:get-update-info"),
  updateFromGitHub: (repoUrl) => ipcRenderer.invoke("jarvis:update-from-github", { repoUrl }),
  restartBridge: () => ipcRenderer.invoke("jarvis:restart-bridge"),
});
