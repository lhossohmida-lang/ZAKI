import { app, BrowserWindow, clipboard, dialog, Menu, session } from 'electron';
import fs from 'fs';
import path from 'path';
import { closeDatabase, openDatabase } from './db';
import { registerIpc } from './ipc';
import { handle } from './ipc/registry';
import { getSession } from './auth/session';
import { remember, rememberedUserId } from './auth/remember';
import { autoBackup } from './modules/backup';
import { startAutoUpdates } from './modules/appUpdate';
import { startCloudSync } from './cloud';
import { runSmoke } from './smoke';

const DEV_URL = process.env.VITE_DEV_SERVER_URL || '';
const isDev = DEV_URL !== '';
const isSmoke = process.argv.includes('--smoke');
// --capture=<file.png> [--route=/path] : render the built UI, save a screenshot, quit (verification aid)
const captureArg = process.argv.find((a) => a.startsWith('--capture='))?.slice('--capture='.length) ?? '';
const routeArg = process.argv.find((a) => a.startsWith('--route='))?.slice('--route='.length) ?? '';

// Unpackaged runs (dev, tests) never touch the real shop database.
// SHOPPOS_USER_DATA points any build (dev or installed) at another data folder (tests, portable use).
if (process.env.SHOPPOS_USER_DATA) {
  app.setPath('userData', process.env.SHOPPOS_USER_DATA);
} else if (!app.isPackaged) {
  app.setPath('userData', path.join(app.getPath('appData'), 'ShopPOS-dev'));
}

// Old Windows 7 GPU drivers sometimes give a blank/black window → launch with --disable-gpu.
if (process.argv.includes('--disable-gpu')) app.disableHardwareAcceleration();

let win: BrowserWindow | null = null;

function dbPath(): string {
  return path.join(app.getPath('userData'), 'data', 'shop.db');
}

/** 100% offline: block every network request except the Vite dev server in dev. */
function lockDownSession(): void {
  const ses = session.defaultSession;
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, cb) => {
    const allowed = isDev && /^(https?|wss?):\/\/(127\.0\.0\.1|localhost):5173\//.test(details.url);
    const updateHost = /^https:\/\/(api\.github\.com|github\.com|[^/]+\.githubusercontent\.com)\//.test(details.url);
    cb({ cancel: !allowed && !updateHost });
  });
  // Camera and microphone are used only after an explicit in-app action (barcode scan or voice question).
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media'));
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'media');
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1366,
    height: 768,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: 'نقطة البيع',
    backgroundColor: '#f1f5f9',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.setMenu(null);

  win.once('ready-to-show', () => {
    win?.maximize();
    win?.show();
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // right-click menu in text boxes (cut / copy / paste): Electron has none by default
  win.webContents.on('context-menu', (_e, p) => {
    const items: Electron.MenuItemConstructorOptions[] = p.isEditable
      ? [
          { label: 'قص', role: 'cut', enabled: p.editFlags.canCut },
          { label: 'نسخ', role: 'copy', enabled: p.editFlags.canCopy },
          { label: 'لصق', role: 'paste', enabled: p.editFlags.canPaste },
          { type: 'separator' },
          { label: 'تحديد الكل', role: 'selectAll' },
        ]
      : p.selectionText.trim()
        ? [{ label: 'نسخ', role: 'copy' }]
        : [];
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win! });
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!(isDev && url.startsWith(DEV_URL))) e.preventDefault();
  });
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown') return;
    if (!app.isPackaged && input.key === 'F12') win?.webContents.toggleDevTools();
    if (input.control && input.shift && input.key.toLowerCase() === 'i' && app.isPackaged) _e.preventDefault();
  });

  if (isDev) {
    void win.loadURL(DEV_URL);
  } else {
    void win.loadFile(path.join(__dirname, '../../dist/index.html'), routeArg ? { hash: routeArg } : undefined);
  }

  if (captureArg) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const img = await win!.webContents.capturePage();
        fs.writeFileSync(captureArg, img.toPNG());
        app.quit();
      }, 1500);
    });
  }

  // Closing while signed in (and not already remembered): ask in the UI whether to stay signed in.
  // A second click on × while the card is open closes anyway (UI frozen → never trapped).
  win.on('close', (e) => {
    if (closeConfirmed || captureArg) return;
    const u = getSession();
    if (!u || rememberedUserId() === u.id || closePromptOpen) return;
    e.preventDefault();
    closePromptOpen = true;
    win?.webContents.send('app:closeRequest');
  });

  win.on('closed', () => {
    win = null;
  });
}

let closeConfirmed = false;
let closePromptOpen = false;

function registerCloseAnswer(): void {
  // "paste" buttons (e.g. the Gemini key): read the Windows clipboard from main
  handle<void, string>('app:clipboardText', {}, () => clipboard.readText().slice(0, 5000));

  handle<{ remember: boolean | null }, true>('app:closeAnswer', { auth: false }, (a) => {
    closePromptOpen = false;
    if (a?.remember == null) return true; // cancelled: keep working
    const u = getSession();
    if (a.remember && u) remember(u.id);
    closeConfirmed = true;
    setImmediate(() => win?.close());
    return true;
  });
}

async function boot(): Promise<void> {
  await app.whenReady();

  if (isSmoke) {
    const code = runSmoke();
    app.exit(code);
    return;
  }

  try {
    openDatabase(dbPath());
  } catch (err) {
    dialog.showErrorBox(
      'خطأ في قاعدة البيانات',
      `تعذّر فتح قاعدة البيانات:\n${dbPath()}\n\n${err instanceof Error ? err.message : String(err)}`,
    );
    app.exit(1);
    return;
  }

  lockDownSession();
  registerIpc({ isDev });
  registerCloseAnswer();
  createWindow();
  startAutoUpdates(() => win);
  setTimeout(() => void autoBackup(), 5000);
  startCloudSync();
}

if (!isSmoke && !app.requestSingleInstanceLock()) {
  // Second launch: focus the running window instead (avoids two writers on one DB).
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => closeDatabase());
  void boot();
}
