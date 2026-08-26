const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nativeBridge', {
  isDesktop: true,
  renderVideoNative: (options) => ipcRenderer.invoke('render-video-native', options),
  onRenderProgress: (callback) => ipcRenderer.on('render-progress', (event, data) => callback(data))
});
