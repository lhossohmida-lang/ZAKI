// Runs sandboxed: may only require 'electron'. Keep it self-contained.
import { contextBridge, ipcRenderer } from 'electron';

const CHANNEL_RE = /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)*:[a-zA-Z0-9.]+$/;

contextBridge.exposeInMainWorld('api', {
  invoke(channel: string, args?: unknown): Promise<unknown> {
    if (typeof channel !== 'string' || !CHANNEL_RE.test(channel)) {
      return Promise.reject(new Error('Invalid IPC channel'));
    }
    return ipcRenderer.invoke(channel, args);
  },
  /** main asks the UI before closing (stay signed in?) */
  onCloseRequest(cb: () => void): () => void {
    const h = () => cb();
    ipcRenderer.on('app:closeRequest', h);
    return () => ipcRenderer.removeListener('app:closeRequest', h);
  },
});
