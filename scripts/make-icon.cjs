// Renders build/icon.png (256×256) from inline SVG using Electron itself.
// electron-builder converts it to .ico for the Windows installer/shortcuts.
//   electron scripts/make-icon.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2f9789"/><stop offset="1" stop-color="#1b423e"/></linearGradient></defs>
  <rect x="8" y="8" width="240" height="240" rx="52" fill="url(#g)"/>
  <path d="M62 92h132l-12 92a14 14 0 0 1-14 12H88a14 14 0 0 1-14-12z" fill="#fff"/>
  <path d="M96 100V82a32 32 0 0 1 64 0v18" fill="none" stroke="#fff" stroke-width="14" stroke-linecap="round"/>
  <rect x="98" y="122" width="10" height="50" rx="2" fill="#1f625b"/><rect x="114" y="122" width="5" height="50" fill="#1f625b"/>
  <rect x="125" y="122" width="12" height="50" rx="2" fill="#1f625b"/><rect x="143" y="122" width="5" height="50" fill="#1f625b"/>
  <rect x="154" y="122" width="8" height="50" rx="2" fill="#1f625b"/>
</svg>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 256, height: 256, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`));
  await new Promise((r) => setTimeout(r, 300));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: 256, height: 256 });
  const out = path.join(__dirname, '..', 'build', 'icon.png');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, img.resize({ width: 256, height: 256 }).toPNG());
  console.log('icon written:', out);
  app.exit(0);
});
