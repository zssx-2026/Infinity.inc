// 预加载脚本：只把需要的文件能力交给渲染进程，不暴露 Node。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('studio', {
  info: () => ipcRenderer.invoke('app:info'),
  readText: (filePath) => ipcRenderer.invoke('fs:readText', filePath),
  readBase64: (filePath) => ipcRenderer.invoke('fs:readBase64', filePath),
  writeText: (filePath, text) => ipcRenderer.invoke('fs:writeText', filePath, text),
  writeBase64: (filePath, base64) => ipcRenderer.invoke('fs:writeBase64', filePath, base64),
  listTree: (root, depth) => ipcRenderer.invoke('fs:listTree', root, depth),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  runProcess: (spec) => ipcRenderer.invoke('proc:run', spec),
  esxRequest: (spec) => ipcRenderer.invoke('esx:request', spec),
  debugList: (spec) => ipcRenderer.invoke('debug:list', spec),
  stopProcess: (id) => ipcRenderer.invoke('proc:stop', id),
  setDownloadDir: (dir) => ipcRenderer.invoke('downloads:setDir', dir),
  onDownload: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('download:update', listener);
    return () => ipcRenderer.removeListener('download:update', listener);
  },
  onProcessOutput: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('proc:out', listener);
    return () => ipcRenderer.removeListener('proc:out', listener);
  },
  onProcessExit: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('proc:exit', listener);
    return () => ipcRenderer.removeListener('proc:exit', listener);
  },
});
