import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('api', {
  invoke: (channel: string, ...args: any[]) => ipcRenderer.invoke(channel, ...args),
  onSaveAndLeave: (save: (how: string) => void) => { ipcRenderer.on('save-and-leave', (_e, how: string) => save(how)); },
  onSettings: (open: () => void) => { ipcRenderer.on('menu:settings', () => open()); },
});
