package alma.app.worker;

import android.Manifest;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "RuntimePermissions",
    permissions = {
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }),
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO, Manifest.permission.MODIFY_AUDIO_SETTINGS })
    }
)
public class RuntimePermissionsPlugin extends Plugin {
    @PluginMethod
    public void request(PluginCall call) {
        String permission = call.getString("permission", "");
        if ("camera".equals(permission)) {
            if (getPermissionState("camera") == PermissionState.GRANTED) resolve(call, "camera");
            else requestPermissionForAlias("camera", call, "cameraPermissionCallback");
        } else if ("microphone".equals(permission)) {
            if (getPermissionState("microphone") == PermissionState.GRANTED) resolve(call, "microphone");
            else requestPermissionForAlias("microphone", call, "microphonePermissionCallback");
        } else {
            call.reject("Unknown permission");
        }
    }

    @PermissionCallback
    private void cameraPermissionCallback(PluginCall call) {
        resolve(call, "camera");
    }

    @PermissionCallback
    private void microphonePermissionCallback(PluginCall call) {
        resolve(call, "microphone");
    }

    private void resolve(PluginCall call, String alias) {
        JSObject result = new JSObject();
        result.put("granted", getPermissionState(alias) == PermissionState.GRANTED);
        call.resolve(result);
    }
}
