// Only the editor gets these two calls. No filesystem paths cross back into
// the page. The save destination always comes from the main process.
const { contextBridge, ipcRenderer, webUtils } = require('electron');
if (process.isMainFrame && location.protocol === 'bento:' && location.host === 'app'
    && /\/edit-pdf-text(?:\.html)?$/.test(location.pathname)) {
  contextBridge.exposeInMainWorld('sovaFile', {
    open: file => ipcRenderer.invoke('sova-open', webUtils.getPathForFile(file), file.name),
    save: (bytes, as) => ipcRenderer.invoke('sova-save', bytes, as),
  });
}
