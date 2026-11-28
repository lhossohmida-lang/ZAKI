package alma.app.worker;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    @PluginMethod
    public void installApkFromUrl(PluginCall call) {
        String value = call.getString("url", "");
        if (value == null || !value.startsWith("https://github.com/lhossohmida-lang/ZAKI/releases/download/")) {
            call.reject("رابط تحديث غير موثوق");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
                getActivity().startActivity(settings);
                JSObject result = new JSObject();
                result.put("needsPermission", true);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("فعّل تثبيت التطبيقات من هذا المصدر من إعدادات Android");
            }
            return;
        }
        Executors.newSingleThreadExecutor().execute(() -> downloadAndInstall(value, call));
    }

    private void downloadAndInstall(String address, PluginCall call) {
        File apk = new File(getContext().getCacheDir(), "shoppos-update.apk");
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(address).openConnection();
            connection.setConnectTimeout(20000);
            connection.setReadTimeout(60000);
            connection.setRequestProperty("User-Agent", "ShopPOS-Android-Updater");
            connection.setInstanceFollowRedirects(true);
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) throw new Exception("تعذّر تنزيل ملف التحديث");
            long total = 0;
            try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(apk)) {
                byte[] buffer = new byte[16 * 1024];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    total += count;
                    if (total > 150L * 1024L * 1024L) throw new Exception("ملف التحديث أكبر من الحد المسموح");
                    output.write(buffer, 0, count);
                }
            }
            if (total < 1024) throw new Exception("ملف التحديث فارغ أو غير مكتمل");
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(uri, "application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().runOnUiThread(() -> {
                try {
                    getActivity().startActivity(install);
                    JSObject result = new JSObject();
                    result.put("needsPermission", false);
                    result.put("started", true);
                    call.resolve(result);
                } catch (Exception e) {
                    call.reject("تعذّر فتح مثبت تطبيقات Android");
                }
            });
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "فشل تنزيل التحديث" : e.getMessage());
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
}
