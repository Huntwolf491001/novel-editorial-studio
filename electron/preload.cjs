const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  pickDirectory: (defaultPath) => ipcRenderer.invoke('studio:pick-directory', defaultPath),
  pickTextFiles: () => ipcRenderer.invoke('studio:pick-text-files'),
  readClipboard: () => ipcRenderer.invoke('studio:read-clipboard'),
  writeClipboard: (text) => ipcRenderer.invoke('studio:write-clipboard', text),
  openExternal: (url) => ipcRenderer.invoke('studio:open-external', url),
  revealInFolder: (filePath) => ipcRenderer.invoke('studio:reveal-in-folder', filePath),
  saveExportFile: (opts) => ipcRenderer.invoke('studio:save-export-file', opts),
  openAgyLogin: () => ipcRenderer.invoke('studio:open-agy-login'),
  openGeminiWindow: (opts) => ipcRenderer.invoke('studio:open-gemini-window', opts),
  applyGeminiProxy: (opts) => ipcRenderer.invoke('studio:gemini-apply-proxy', opts),
  getGeminiNetDiag: () => ipcRenderer.invoke('studio:gemini-net-diag'),
  openGeminiDevTools: () => ipcRenderer.invoke('studio:gemini-open-devtools'),
  getAppInfo: () => ipcRenderer.invoke('studio:get-app-info'),
});
