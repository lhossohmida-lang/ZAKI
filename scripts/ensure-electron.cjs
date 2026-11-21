// Workaround: on Node 23+/24, electron's own installer (extract-zip) exits before
// unzipping finishes → node_modules/electron/dist is incomplete and path.txt is missing.
// This re-extracts the (cached) zip with Windows' built-in tar.exe.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = path.join(__dirname, '..', 'node_modules', 'electron');
const dist = path.join(dir, 'dist');
const exe = path.join(dist, 'electron.exe');

if (process.platform !== 'win32' || !fs.existsSync(dir)) process.exit(0);
if (fs.existsSync(path.join(dir, 'path.txt')) && fs.existsSync(exe)) process.exit(0);

const { downloadArtifact } = require(require.resolve('@electron/get', { paths: [dir] }));
const { version } = require(path.join(dir, 'package.json'));

downloadArtifact({ version, artifactName: 'electron', platform: 'win32', arch: process.arch })
  .then((zip) => {
    fs.rmSync(dist, { recursive: true, force: true });
    fs.mkdirSync(dist, { recursive: true });
    execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', dist]);
    fs.writeFileSync(path.join(dir, 'path.txt'), 'electron.exe');
    console.log(`[ensure-electron] Electron ${version} extracted.`);
  })
  .catch((err) => {
    console.error('[ensure-electron] failed:', err);
    process.exit(1);
  });
