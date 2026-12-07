import { contextBridge, ipcRenderer } from 'electron';
import type { LensAPI } from '../shared';
const api: LensAPI = {
  weeklyStatus: () => ipcRenderer.invoke('lens:weekly-status'),
  weeklyScan: (startDate, endDate) => ipcRenderer.invoke('lens:weekly-scan', startDate, endDate),
  weeklyCancel: () => ipcRenderer.invoke('lens:weekly-cancel'),
  weeklyExport: format => ipcRenderer.invoke('lens:weekly-export', format),
  checkpoint: (action, sessionId, value) => ipcRenderer.invoke('lens:checkpoint', action, sessionId, value),
  chooseDirectories: () => ipcRenderer.invoke('lens:choose-directories'),
  alias: (id, label) => ipcRenderer.invoke('lens:alias', id, label),
  recover: action => ipcRenderer.invoke('lens:recover', action),
  snapshot: () => ipcRenderer.invoke('lens:snapshot'),
  preferences: value => ipcRenderer.invoke('lens:preferences', value),
  select: id => ipcRenderer.invoke('lens:select', id),
  clear: () => ipcRenderer.invoke('lens:clear'),
  rescan: () => ipcRenderer.invoke('lens:rescan'),
};
contextBridge.exposeInMainWorld('lens', api);
