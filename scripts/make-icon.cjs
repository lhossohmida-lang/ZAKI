// Windows icons from the shop logo build/icon-source.(webp|png|jpg):
//   build/icon.ico  16…256 px — exe, desktop / start-menu shortcuts, installer.
//                   Sizes ≤128 stored as 32-bit BMP (Windows 7 + NSIS safe), 256 as PNG.
//   build/icon.png  512 px
// Chromium (inside Electron) decodes WebP and resamples by repeated halving → sharp small sizes.
//   npm run icon
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const buildDir = path.join(__dirname, '..', 'build');
const SIZES = [256, 128, 96, 64, 48, 40, 32, 24, 20, 16];
const MIME = { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };

// Runs inside the page. Returns PNG + raw RGBA (base64) for every size.
function render(src, sizes) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('cannot decode the source image'));
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight); // centered square crop
      const base = document.createElement('canvas');
      base.width = base.height = side;
      base.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, side, side);
      const draw = (from, size) => {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const g = c.getContext('2d');
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = 'high';
        g.drawImage(from, 0, 0, size, size);
        return c;
      };
      const scaled = (size) => {
        let cur = base;
        while (cur.width / 2 >= size) cur = draw(cur, Math.floor(cur.width / 2));
        return draw(cur, size);
      };
      const b64 = (bytes) => {
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return btoa(s);
      };
      const out = { png512: scaled(512).toDataURL('image/png').split(',')[1], images: [] };
      for (const size of sizes) {
        const c = scaled(size);
        out.images.push({
          size,
          png: c.toDataURL('image/png').split(',')[1],
          rgba: b64(c.getContext('2d').getImageData(0, 0, size, size).data),
        });
      }
      resolve(out);
    };
    img.src = src;
  });
}

/** 32-bit BMP icon image: BITMAPINFOHEADER + bottom-up BGRA + 1-bit AND mask. */
function bmpImage(size, rgba) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // XOR + AND masks
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const pixels = Buffer.alloc(size * size * 4);
  const maskStride = Math.ceil(size / 32) * 4;
  const mask = Buffer.alloc(maskStride * size);
  for (let y = 0; y < size; y++) {
    const srcRow = size - 1 - y;
    for (let x = 0; x < size; x++) {
      const s = (srcRow * size + x) * 4;
      const d = (y * size + x) * 4;
      pixels[d] = rgba[s + 2];
      pixels[d + 1] = rgba[s + 1];
      pixels[d + 2] = rgba[s];
      pixels[d + 3] = rgba[s + 3];
      if (rgba[s + 3] < 128) mask[y * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  header.writeUInt32LE(pixels.length + mask.length, 20);
  return Buffer.concat([header, pixels, mask]);
}

function buildIco(images) {
  const parts = images.map(({ size, png, rgba }) => ({
    size,
    data: size >= 256 ? Buffer.from(png, 'base64') : bmpImage(size, Buffer.from(rgba, 'base64')),
  }));
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2); // icon
  head.writeUInt16LE(parts.length, 4);
  const dir = Buffer.alloc(16 * parts.length);
  let offset = head.length + dir.length;
  parts.forEach((p, i) => {
    const o = i * 16;
    dir.writeUInt8(p.size >= 256 ? 0 : p.size, o);
    dir.writeUInt8(p.size >= 256 ? 0 : p.size, o + 1);
    dir.writeUInt16LE(1, o + 4); // planes
    dir.writeUInt16LE(32, o + 6); // bits per pixel
    dir.writeUInt32LE(p.data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += p.data.length;
  });
  return Buffer.concat([head, dir, ...parts.map((p) => p.data)]);
}

app.whenReady().then(async () => {
  try {
    const src = ['icon-source.webp', 'icon-source.png', 'icon-source.jpg', 'icon-source.jpeg']
      .map((f) => path.join(buildDir, f))
      .find((f) => fs.existsSync(f));
    if (!src) throw new Error('put the logo at build/icon-source.webp (or .png / .jpg)');
    const dataUrl = `data:${MIME[path.extname(src).toLowerCase()]};base64,${fs.readFileSync(src).toString('base64')}`;
    const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
    await win.loadURL('about:blank');
    const out = await win.webContents.executeJavaScript(`(${render.toString()})(${JSON.stringify(dataUrl)}, ${JSON.stringify(SIZES)})`);
    fs.writeFileSync(path.join(buildDir, 'icon.png'), Buffer.from(out.png512, 'base64'));
    const ico = buildIco(out.images);
    fs.writeFileSync(path.join(buildDir, 'icon.ico'), ico);
    console.log(`icon.ico: ${SIZES.join(', ')} px, ${ico.length} bytes; icon.png: 512 px — from ${path.basename(src)}`);
    app.exit(0);
  } catch (e) {
    console.error('[make-icon]', e);
    app.exit(1);
  }
});
