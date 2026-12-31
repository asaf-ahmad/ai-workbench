const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  invoke: (channel, args) => ipcRenderer.invoke(channel, args),
  on: (channel, fn) => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  },
  // Path of a file dropped on the window (for "drop files to learn from").
  pathOf: file => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
});
