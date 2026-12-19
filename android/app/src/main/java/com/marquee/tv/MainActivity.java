package com.marquee.tv;

import android.app.SearchManager;
import android.content.Intent;
import android.os.Bundle;
import android.view.KeyEvent;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DevicePlugin.class);
        super.onCreate(savedInstanceState);
        // Answer proxy.php inside the app, the way relay.cjs does on the desktop.
        bridge.setWebViewClient(new ProxyWebViewClient(bridge));

        // The Back button on a phone or TV remote closes the player, a dialog or a menu, or goes back a
        // page (window.mqBack in main.js). Only when there is nothing left to close does it leave the app.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                bridge.getWebView().evaluateJavascript("window.mqBack ? window.mqBack() : false", (handled) -> {
                    if ("true".equals(handled)) return;
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                });
            }
        });
    }

    // Leaving the app (Home button, another app) stops playback instead of letting it run on in the
    // background, which would also keep using one of the provider's connections. The voice prompt
    // covering the app doesn't count.
    @Override
    public void onStop() {
        super.onStop();
        if (bridge == null) return;
        PluginHandle h = bridge.getPlugin("MQDevice");
        if (h != null && ((DevicePlugin) h.getInstance()).listening) return;
        bridge.getWebView().evaluateJavascript("window.mqStop && window.mqStop()", null);
    }

    // Remotes whose mic or search button reaches the app (rather than the Google Assistant) start voice
    // search here (window.mqVoice in main.js).
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        // A remote's OK (D-pad centre) never reaches the page while a text box has focus: the WebView keeps it, so
        // OK could not open the keyboard. Hand it over as Enter, which the page gets everywhere (on buttons and
        // links Enter clicks, as OK did).
        if (k == KeyEvent.KEYCODE_DPAD_CENTER) {
            return super.dispatchKeyEvent(new KeyEvent(e.getDownTime(), e.getEventTime(), e.getAction(), KeyEvent.KEYCODE_ENTER,
                e.getRepeatCount(), e.getMetaState(), e.getDeviceId(), e.getScanCode(), e.getFlags(), e.getSource()));
        }
        // The Menu key never reaches the page on its own; hand it over as the ContextMenu key (the player opens
        // the channel list with it).
        if (k == KeyEvent.KEYCODE_MENU && bridge != null) {
            if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0)
                bridge.getWebView().evaluateJavascript("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true }))", null);
            return true;
        }
        if (k == KeyEvent.KEYCODE_SEARCH || k == KeyEvent.KEYCODE_VOICE_ASSIST) {
            if (e.getAction() == KeyEvent.ACTION_UP && bridge != null) voice();
            return true;
        }
        return super.dispatchKeyEvent(e);
    }

    @Override
    public boolean onSearchRequested() {
        voice();
        return true;
    }

    private void voice() {
        bridge.getWebView().evaluateJavascript("window.mqVoice && window.mqVoice()", null);
    }

    // "Search Marquee for …" from the Google Assistant, or a search handed over by another app.
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (bridge == null || intent == null) return;
        String a = intent.getAction();
        if (Intent.ACTION_SEARCH.equals(a) || "com.google.android.gms.actions.SEARCH_ACTION".equals(a)) {
            PluginHandle h = bridge.getPlugin("MQDevice");
            if (h != null) ((DevicePlugin) h.getInstance()).deliver(intent.getStringExtra(SearchManager.QUERY));
        }
    }
}
