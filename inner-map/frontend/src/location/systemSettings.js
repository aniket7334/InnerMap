// Shortcuts to the phone's own settings. Only the Android app can open them (native bridge in
// android/.../InnerMapSystemPlugin.java); a website cannot, so it shows the steps instead.
import { registerPlugin } from '@capacitor/core';

const InnerMapSystem = registerPlugin('InnerMapSystem');

export const canOpenLocationSettings = () => Boolean(window.Capacitor?.isNativePlatform?.());

/** Opens Android's Location settings. Resolves true when it opened. */
export async function openLocationSettings() {
  if (!canOpenLocationSettings()) return false;
  try {
    await InnerMapSystem.openLocationSettings();
    return true;
  } catch {
    return false;
  }
}
