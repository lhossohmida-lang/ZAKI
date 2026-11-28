import { app, dialog, type BrowserWindow } from 'electron';
import { autoUpdater } from 'electron-updater';

/** Downloads public GitHub releases and asks before restarting into the update. */
export function startAutoUpdates(getWindow: () => BrowserWindow | null): void {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.on('error', (error) => console.warn('[updates]', error.message));
  autoUpdater.on('update-downloaded', async (info) => {
    const options = {
      type: 'info',
      title: 'تحديث ShopPOS جاهز',
      message: `تم تنزيل الإصدار ${info.version}. أعد تشغيل البرنامج لتثبيته.`,
      buttons: ['إعادة التشغيل والتحديث', 'لاحقاً'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    };
    const win = getWindow();
    const result = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
    if (result.response === 0) autoUpdater.quitAndInstall(false, true);
  });
  setTimeout(() => void autoUpdater.checkForUpdates().catch((error: unknown) => console.warn('[updates]', error)), 12_000);
}
