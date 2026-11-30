package com.innermap.app;

import android.content.Intent;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Small bridge to Android system settings for the web app (src/location/systemSettings.js).
 * Android does not let apps switch Location on or off themselves; the app can only open the
 * settings screen where the user does it with one tap.
 */
@CapacitorPlugin(name = "InnerMapSystem")
public class InnerMapSystemPlugin extends Plugin {

    /** Opens Android's Location settings (the on/off switch for the phone's location). */
    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open the Location settings: " + e.getMessage());
        }
    }

    /** Is airplane mode on? (for later use: reminders when airplane mode is switched on) */
    @PluginMethod
    public void isAirplaneModeOn(PluginCall call) {
        boolean on = Settings.Global.getInt(getContext().getContentResolver(), Settings.Global.AIRPLANE_MODE_ON, 0) != 0;
        JSObject ret = new JSObject();
        ret.put("on", on);
        call.resolve(ret);
    }
}
