import { Capacitor, registerPlugin } from '@capacitor/core';

export type DevicePermission = 'camera' | 'microphone';

interface RuntimePermissionsPlugin {
  request(options: { permission: DevicePermission }): Promise<{ granted: boolean }>;
}

const runtimePermissions = registerPlugin<RuntimePermissionsPlugin>('RuntimePermissions');

/** Request Android runtime permission before WebView camera or microphone access. */
export async function requestDevicePermission(permission: DevicePermission): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true;
  const result = await runtimePermissions.request({ permission });
  return result.granted === true;
}
