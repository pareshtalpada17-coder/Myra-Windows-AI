/* ===========================================================================
 * MYRAA — Electron preload (V2)
 * ---------------------------------------------------------------------------
 * Exposes a minimal, explicit API to the renderer via contextBridge.
 * The renderer can call these to control the native window without needing
 * nodeIntegration (which is intentionally off for security).
 * ========================================================================= */

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('myraa', {
  /** True when running inside the Electron desktop shell */
  isDesktop: true,
  platform:  process.platform,
  version:   process.versions.electron,

  /** Window controls — wired to ipcMain handlers in main.cjs */
  minimize:      () => ipcRenderer.send('window-minimize'),
  maximize:      () => ipcRenderer.send('window-maximize'),
  close:         () => ipcRenderer.send('window-close'),
  isMaximized:   () => ipcRenderer.invoke('window-is-maximized'),
});
