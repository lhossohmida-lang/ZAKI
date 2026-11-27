// Test helper: opens the phone app (mobile dev server) in a phone-sized Chromium window.
//   electron scripts/phone-window.cjs <url>     (CDP on --remote-debugging-port)
const { app, BrowserWindow } = require('electron');
const path = require('path');
const os = require('os');
app.setPath('userData', path.join(os.tmpdir(), 'shoppos-phone-test-' + process.pid));
app.whenReady().then(() => {
  const w = new BrowserWindow({ width: 400, height: 860, show: true, title: 'phone' });
  w.loadURL(process.argv[process.argv.length - 1]);
});
app.on('window-all-closed', () => app.quit());
