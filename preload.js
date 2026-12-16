const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  open: () => ipcRenderer.invoke('open'),
  save: (bytes, existingPath, suggestedName) => ipcRenderer.invoke('save', bytes, existingPath, suggestedName),
  setDirty: (v) => ipcRenderer.send('dirty', v),
  onOpen: (cb) => ipcRenderer.on('open-file', (_e, r) => cb(r)),
});
