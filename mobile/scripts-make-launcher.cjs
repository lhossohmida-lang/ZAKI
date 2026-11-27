// Android launcher icons (legacy PNG, square + round) from the shop logo build/icon-source.webp.
//   electron mobile/scripts-make-launcher.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
// usage: electron scripts-make-launcher.cjs [android project dir, default ./android]
const target = process.argv.slice(2).find((a) => !a.startsWith('-') && !a.endsWith('.cjs'));
const res = path.join(target ? path.resolve(target) : path.join(__dirname, 'android'), 'app/src/main/res');
const SIZES = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
app.whenReady().then(async () => {
  const src = path.join(__dirname, '..', 'build', 'icon-source.webp');
  const url = 'data:image/webp;base64,' + fs.readFileSync(src).toString('base64');
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL('about:blank');
  const out = await win.webContents.executeJavaScript(`(async () => {
    const img = new Image(); img.src = ${JSON.stringify(url)}; await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const r = {};
    for (const [k, s] of Object.entries(${JSON.stringify(SIZES)})) {
      for (const round of [false, true]) {
        const c = document.createElement('canvas'); c.width = c.height = s;
        const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
        if (round) { g.beginPath(); g.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2); g.clip(); }
        g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, s, s);
        r[k + (round ? '_round' : '')] = c.toDataURL('image/png').split(',')[1];
      }
    }
    return r;
  })()`);
  for (const k of Object.keys(SIZES)) {
    const dir = path.join(res, 'mipmap-' + k);
    fs.writeFileSync(path.join(dir, 'ic_launcher.png'), Buffer.from(out[k], 'base64'));
    fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), Buffer.from(out[k + '_round'], 'base64'));
    try { fs.unlinkSync(path.join(dir, 'ic_launcher_foreground.png')); } catch {}
  }
  console.log('launcher icons written');
  app.exit(0);
});
