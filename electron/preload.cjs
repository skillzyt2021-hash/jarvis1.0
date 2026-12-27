const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("jarvisDesktop", {
  isDesktop: true,
  getUpdateInfo: () => ipcRenderer.invoke("jarvis:get-update-info"),
  updateFromGitHub: (repoUrl) => ipcRenderer.invoke("jarvis:update-from-github", { repoUrl }),
  restartBridge: () => ipcRenderer.invoke("jarvis:restart-bridge"),
  launchScreensaver: () => ipcRenderer.invoke("jarvis:launch-screensaver"),
  exitScreensaver: () => ipcRenderer.invoke("jarvis:exit-screensaver"),
  getDisplays: () => ipcRenderer.invoke("jarvis:get-displays"),
});
