import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('api', {
  invoke: (channel: string, ...args: any[]) => ipcRenderer.invoke(channel, ...args),
  onSettings: (open: () => void) => { ipcRenderer.on('menu:settings', () => open()); },
});
