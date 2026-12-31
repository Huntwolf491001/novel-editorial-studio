const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('geminiPickerAPI', {
  bindCurrentUrl: (payload) => ipcRenderer.invoke('studio:gemini-picker-bind', payload),
  syncHistory: (payload) => ipcRenderer.invoke('studio:gemini-picker-sync', payload),
  pushLatestReply: (payload) => ipcRenderer.invoke('studio:gemini-picker-push-reply', payload),
  getPendingPrompt: () => ipcRenderer.invoke('studio:gemini-picker-get-prompt'),
  applyGeminiProxy: (opts) => ipcRenderer.invoke('studio:gemini-apply-proxy', opts),
  getGeminiNetDiag: () => ipcRenderer.invoke('studio:gemini-net-diag'),
  openGeminiDevTools: () => ipcRenderer.invoke('studio:gemini-open-devtools'),
  onNavigate: (cb) => {
    const handler = (_evt, url) => cb(url);
    ipcRenderer.on('studio:gemini-picker-navigate', handler);
    return () => ipcRenderer.removeListener('studio:gemini-picker-navigate', handler);
  },
});
