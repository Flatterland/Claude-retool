const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nativeBridge', {
  isDesktop: true,
  decode422Video: (filePath) => ipcRenderer.invoke('decode-422-video', filePath),
  renderVideoNative: (options) => ipcRenderer.invoke('render-video-native', options),
  onRenderProgress: (callback) => ipcRenderer.on('render-progress', (event, data) => callback(data))
});
