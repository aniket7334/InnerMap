// Shortcuts to the phone's own settings, and airplane-mode events. Only the Android app has them
// (native bridge in android/.../InnerMapSystemPlugin.java); a website cannot, so it shows the
// steps instead and never sees airplane mode.
import { registerPlugin } from '@capacitor/core';

const InnerMapSystem = registerPlugin('InnerMapSystem');

export const isNativeApp = () => Boolean(window.Capacitor?.isNativePlatform?.());
// the Expo app (InnerMap inside Expo's web view) passes messages to the phone itself
const expoApp = () => Boolean(window.__INNERMAP_EXPO__ && window.ReactNativeWebView);
export const canOpenLocationSettings = () => isNativeApp() || expoApp();

/** Opens Android's Location settings. Resolves true when it opened. */
export async function openLocationSettings() {
  if (expoApp()) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'openLocationSettings' }));
    return true;
  }
  if (!isNativeApp()) return false;
  try {
    await InnerMapSystem.openLocationSettings();
    return true;
  } catch {
    return false;
  }
}

/** { on, locationOn } now, or null outside the Android app. */
export async function airplaneState() {
  if (!isNativeApp()) return null;
  try {
    return await InnerMapSystem.isAirplaneModeOn();
  } catch {
    return null;
  }
}

/** Calls fn({ on, locationOn }) whenever airplane mode is switched. Returns an unsubscribe. */
export function onAirplaneModeChange(fn) {
  if (!isNativeApp()) return () => {};
  let handle = null;
  let gone = false;
  Promise.resolve(InnerMapSystem.addListener('airplaneModeChange', fn))
    .then((h) => (gone ? h.remove() : (handle = h)))
    .catch(() => {});
  return () => {
    gone = true;
    handle?.remove();
  };
}

/** The Android notification while the app is in the background (off = "Don't remind me again"). */
export async function setAirplaneReminder(enabled) {
  if (!isNativeApp()) return;
  try {
    await InnerMapSystem.setAirplaneReminder({ enabled });
  } catch {
    /* older app build */
  }
}

/** Ask once for permission to show notifications (Android 13+ shows its own dialog). */
export async function requestNotificationPermission() {
  if (!isNativeApp()) return;
  try {
    await InnerMapSystem.requestNotificationPermission();
  } catch {
    /* older app build */
  }
}
