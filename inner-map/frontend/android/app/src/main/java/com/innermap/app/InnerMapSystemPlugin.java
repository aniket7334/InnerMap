package com.innermap.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.os.Build;
import android.provider.Settings;

import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Small bridge to Android system settings for the web app (src/location/systemSettings.js).
 *
 * - Opens the Location settings screen. Android does not let apps switch Location on or off
 *   themselves; the app can only open the screen where the user does it with one tap.
 * - Airplane mode: tells the web app when it is switched on or off (event "airplaneModeChange").
 *   While the app is not on screen (but still running), it also shows an Android notification
 *   "Airplane mode is on - turn off location" with a button to the Location settings.
 *   A closed app is not woken up by Android for this.
 */
@CapacitorPlugin(name = "InnerMapSystem")
public class InnerMapSystemPlugin extends Plugin {

    private static final String CHANNEL_ID = "airplane_reminder";
    private static final int NOTIFICATION_ID = 7101;
    private static final String PREFS = "innermap_system";

    private BroadcastReceiver airplaneReceiver;
    private boolean inForeground = true;

    @Override
    public void load() {
        airplaneReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                boolean on = intent.getBooleanExtra("state", isAirplaneOn());
                onAirplaneChanged(on);
            }
        };
        ContextCompat.registerReceiver(
            getContext(),
            airplaneReceiver,
            new IntentFilter(Intent.ACTION_AIRPLANE_MODE_CHANGED),
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    @Override
    protected void handleOnDestroy() {
        if (airplaneReceiver != null) {
            try {
                getContext().unregisterReceiver(airplaneReceiver);
            } catch (Exception ignored) {
                // already unregistered
            }
            airplaneReceiver = null;
        }
    }

    @Override
    protected void handleOnResume() {
        inForeground = true;
        // back in the app: the in-app card takes over from the notification
        NotificationManagerCompat.from(getContext()).cancel(NOTIFICATION_ID);
    }

    @Override
    protected void handleOnPause() {
        inForeground = false;
    }

    private boolean isAirplaneOn() {
        return Settings.Global.getInt(getContext().getContentResolver(), Settings.Global.AIRPLANE_MODE_ON, 0) != 0;
    }

    private boolean isLocationOn() {
        LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) return lm.isLocationEnabled();
        return lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
    }

    private boolean remindersEnabled() {
        SharedPreferences p = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return p.getBoolean("airplaneReminder", true);
    }

    private void onAirplaneChanged(boolean on) {
        boolean locationOn = isLocationOn();
        JSObject data = new JSObject();
        data.put("on", on);
        data.put("locationOn", locationOn);
        notifyListeners("airplaneModeChange", data, true);
        if (on && locationOn && !inForeground && remindersEnabled()) showNotification();
        if (!on) NotificationManagerCompat.from(getContext()).cancel(NOTIFICATION_ID);
    }

    private void showNotification() {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= 33
            && ContextCompat.checkSelfPermission(ctx, "android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            return; // the user did not allow notifications - the in-app card shows when the app opens
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Flight reminders", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Reminds you to turn off location when airplane mode is switched on");
            ctx.getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        Intent settings = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent openSettings = PendingIntent.getActivity(ctx, 1, settings, flags);
        Intent app = new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openApp = PendingIntent.getActivity(ctx, 2, app, flags);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_airplane)
            .setContentTitle("Airplane mode is on")
            .setContentText("Location is still on. Turn it off so no app can record where you are.")
            .setStyle(new NotificationCompat.BigTextStyle().bigText(
                "Airplane mode does not turn location off. Turn it off so no app can record where you are during the flight. InnerMap has stopped its own GPS."))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(openApp)
            .addAction(0, "Turn off location", openSettings);
        try {
            NotificationManagerCompat.from(ctx).notify(NOTIFICATION_ID, b.build());
        } catch (SecurityException ignored) {
            // notifications not allowed
        }
    }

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

    /** { on, locationOn } - airplane mode and the phone's location switch right now. */
    @PluginMethod
    public void isAirplaneModeOn(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("on", isAirplaneOn());
        ret.put("locationOn", isLocationOn());
        call.resolve(ret);
    }

    /** Turn the background notification on or off ("Don't remind me again" in the app). */
    @PluginMethod
    public void setAirplaneReminder(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("airplaneReminder", enabled).apply();
        call.resolve();
    }

    /** Ask once for permission to show notifications (Android 13 and newer). */
    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT >= 33
            && ContextCompat.checkSelfPermission(getContext(), "android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED
            && getActivity() != null) {
            ActivityCompat.requestPermissions(getActivity(), new String[] { "android.permission.POST_NOTIFICATIONS" }, 7102);
            ret.put("asked", true);
        } else {
            ret.put("asked", false);
        }
        call.resolve(ret);
    }
}
