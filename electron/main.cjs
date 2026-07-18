/* ===========================================================================
 * MYRAA — Electron main process (V2 — Dev + Prod unified)
 * ---------------------------------------------------------------------------
 * Dev  mode : bat starts tsx + Python agent; Electron polls port 3000 only.
 * Prod mode : Electron spawns the bundled server.cjs + Python agent .exe.
 *
 * Features:
 *   - Single-instance guard
 *   - Beautiful splash screen while backend boots
 *   - System tray (minimize-to-tray, right-click menu)
 *   - Mic + camera permissions granted automatically (voice assistant needs it)
 *   - External links always open in the real browser
 *   - Full cleanup on quit (kills Node server + Python agent)
 * ========================================================================= */

'use strict';

const {
  app, BrowserWindow, Menu, Tray,
  shell, dialog, ipcMain, session,
  nativeImage,
} = require('electron');
const path   = require('path');
const http   = require('http');
const { spawn } = require('child_process');
const fs     = require('fs');

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const SERVER_PORT             = 3000;
const SERVER_ORIGIN           = `http://localhost:${SERVER_PORT}`;
const SERVER_READY_TIMEOUT_MS = 60_000; // 60s — tsx compile takes a moment

const IS_DEV = !app.isPackaged;

const APP_ROOT = IS_DEV
  ? path.join(__dirname, '..')
  : path.join(process.resourcesPath, 'app');

const SERVER_ENTRY = path.join(APP_ROOT, 'dist', 'server.cjs');

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
/** @type {import('child_process').ChildProcess | null} */
let serverProcess = null;
/** @type {BrowserWindow | null} */
let mainWindow    = null;
/** @type {BrowserWindow | null} */
let splashWindow  = null;
/** @type {Tray | null} */
let tray          = null;
let isQuitting    = false;

// ---------------------------------------------------------------------------
// Single-instance guard
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
  app.whenReady().then(bootstrap);
}

// ---------------------------------------------------------------------------
// Backend lifecycle  (PROD only — dev mode uses bat-launched tsx server)
// ---------------------------------------------------------------------------
function startBackend() {
  if (IS_DEV) {
    // In dev mode the bat file already started `tsx server.ts` on port 3000.
    // We just poll for it; no need to spawn anything here.
    console.log('[electron] Dev mode — bat already started tsx server, polling port 3000...');
    return;
  }

  if (!fs.existsSync(SERVER_ENTRY)) {
    throw new Error(
      `Backend bundle not found at ${SERVER_ENTRY}.\nRun "npm run build" first.`,
    );
  }

  const dataDir  = app.getPath('userData');
  const agentExe = path.join(process.resourcesPath, 'agent', 'myraa-agent.exe');

  const env = {
    ...process.env,
    NODE_ENV:             'production',
    ELECTRON_RUN_AS_NODE: '1',
    MYRAA_LAUNCHED_BY:    'electron',
    MYRAA_DATA_DIR:       dataDir,
    MYRAA_APP_ROOT:       APP_ROOT,
  };
  if (fs.existsSync(agentExe)) env.MYRAA_AGENT_EXE = agentExe;

  serverProcess = spawn(process.execPath, [SERVER_ENTRY], {
    cwd:         APP_ROOT,
    env,
    stdio:       ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  serverProcess.stdout?.on('data', (d) => process.stdout.write(`[server] ${d}`));
  serverProcess.stderr?.on('data', (d) => process.stderr.write(`[server] ${d}`));
  serverProcess.on('exit', (code, signal) => {
    if (!isQuitting) {
      dialog.showErrorBox(
        'MYRAA backend stopped',
        `The server exited unexpectedly (code ${code}, signal ${signal}).`,
      );
      app.quit();
    }
  });
}

function stopBackend() {
  if (serverProcess && !serverProcess.killed) {
    try {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(serverProcess.pid), '/T', '/F']);
      } else {
        serverProcess.kill('SIGTERM');
      }
    } catch { /* best-effort */ }
  }
  serverProcess = null;
}

// ---------------------------------------------------------------------------
// Poll until the Node server answers HTTP
// ---------------------------------------------------------------------------
function waitForBackend(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const req = http.get(SERVER_ORIGIN, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() > deadline) {
          reject(new Error(
            'MYRAA server did not start in time.\n' +
            'Make sure start-myraa.bat is running and tsx is installed.'
          ));
        } else {
          setTimeout(tryOnce, 500);
        }
      });
      req.setTimeout(2000, () => req.destroy());
    };
    tryOnce();
  });
}

// ---------------------------------------------------------------------------
// Permissions — grant mic + camera automatically (voice assistant needs them)
// ---------------------------------------------------------------------------
function setupPermissions() {
  session.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback) => {
      const alwaysAllow = [
        'media', 'microphone', 'camera',
        'display-capture', 'mediaKeySystem',
      ];
      callback(alwaysAllow.includes(permission));
    },
  );
  // Also handle permission checks (for already-granted permissions)
  session.defaultSession.setPermissionCheckHandler(
    (_webContents, permission) => {
      const alwaysAllow = ['media', 'microphone', 'camera', 'display-capture'];
      return alwaysAllow.includes(permission);
    },
  );
}

// ---------------------------------------------------------------------------
// Splash window
// ---------------------------------------------------------------------------
function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width:          460,
    height:         320,
    frame:          false,
    transparent:    true,
    resizable:      false,
    center:         true,
    show:           true,
    alwaysOnTop:    true,
    skipTaskbar:    true,
    backgroundColor:'#00000000',
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  splashWindow.loadFile(path.join(__dirname, 'splash.html'));
  splashWindow.on('closed', () => (splashWindow = null));
}

// ---------------------------------------------------------------------------
// Tray icon (minimal programmatic icon — no external file needed)
// ---------------------------------------------------------------------------
function createTray() {
  // 16x16 purple square as placeholder tray icon
  const iconDataUrl =
    'data:image/png;base64,' +
    'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAMklEQVQ4T2NkYGBg' +
    'JpJmIFJXQtIAAAAASUVORK5CYII=';
  const icon = nativeImage.createFromDataURL(iconDataUrl);

  tray = new Tray(icon);
  tray.setToolTip('MYRAA — AI Companion');

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Open MYRAA',
      click: () => { mainWindow?.show(); mainWindow?.focus(); },
    },
    { type: 'separator' },
    {
      label: 'Quit MYRAA',
      click: () => { isQuitting = true; app.quit(); },
    },
  ]);
  tray.setContextMenu(contextMenu);

  // Left-click on tray icon shows/focuses the window
  tray.on('click', () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) {
      mainWindow.focus();
    } else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

// ---------------------------------------------------------------------------
// Main window
// ---------------------------------------------------------------------------
function createMainWindow() {
  mainWindow = new BrowserWindow({
    width:          1280,
    height:         820,
    minWidth:       960,
    minHeight:      620,
    show:           false,       // revealed after ready-to-show (avoids white flash)
    backgroundColor:'#020205',  // matches MYRAA dark bg exactly
    autoHideMenuBar: true,
    title:          'MYRAA',
    webPreferences: {
      preload:              path.join(__dirname, 'preload.cjs'),
      contextIsolation:     true,
      nodeIntegration:      false,
      spellcheck:           true,
      // Allow screen capture + getUserMedia inside the app window
      experimentalFeatures: true,
    },
  });

  // Remove default application menu bar entirely
  Menu.setApplicationMenu(null);

  // Open external / non-local links in the user's real browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http') && !url.startsWith(SERVER_ORIGIN)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  // Intercept navigation away from the app origin
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(SERVER_ORIGIN)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  // Reveal window only after the React app has fully rendered (avoids flash)
  mainWindow.once('ready-to-show', () => {
    if (splashWindow) splashWindow.close();
    mainWindow?.show();
    mainWindow?.focus();
  });

  // Close-to-tray: hide the window instead of destroying it
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('closed', () => (mainWindow = null));

  mainWindow.loadURL(SERVER_ORIGIN);
}

// ---------------------------------------------------------------------------
// IPC handlers (renderer can call these via preload)
// ---------------------------------------------------------------------------
function setupIpc() {
  ipcMain.on('window-minimize', () => mainWindow?.minimize());
  ipcMain.on('window-maximize', () => {
    if (mainWindow?.isMaximized()) mainWindow.unmaximize();
    else mainWindow?.maximize();
  });
  ipcMain.on('window-close', () => {
    if (!isQuitting) mainWindow?.hide();
  });
  ipcMain.handle('window-is-maximized', () => mainWindow?.isMaximized() ?? false);
}

// ---------------------------------------------------------------------------
// Bootstrap sequence
// ---------------------------------------------------------------------------
async function bootstrap() {
  app.setAppUserModelId('com.myraa.desktop');

  setupPermissions();
  setupIpc();
  createSplashWindow();
  createTray();

  try {
    startBackend();                            // no-op in dev mode
    await waitForBackend(SERVER_READY_TIMEOUT_MS);
    createMainWindow();
  } catch (err) {
    if (splashWindow) splashWindow.close();
    dialog.showErrorBox(
      'MYRAA failed to start',
      `${err instanceof Error ? err.message : String(err)}\n\nTip: Run start-myraa.bat first, then relaunch.`,
    );
    app.quit();
  }
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  else { mainWindow?.show(); mainWindow?.focus(); }
});

// On Windows: keep alive via tray (close-to-tray is handled above)
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && isQuitting) app.quit();
});

app.on('before-quit', () => {
  isQuitting = true;
  stopBackend();
});

process.on('exit', stopBackend);
