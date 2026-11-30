package com.innermap.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Inner Map's own native bridge (Location settings shortcut), before the web app starts
        registerPlugin(InnerMapSystemPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
