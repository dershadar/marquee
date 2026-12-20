package com.marquee.tv;

// Tells the web app whether it is running on a TV box, before the page loads, so the layout can be
// sized for a TV from the first frame. On a TV the WebView honours the page's viewport width, which
// is how the app shrinks its whole interface to fit the screen (see web/js/native/shim.js).
//
// Also does voice search: listen() opens the system's speech recogniser (the same one the remote's mic
// uses) and returns what was said, and deliver() hands the web app a search that came from outside,
// such as "search Marquee for The Office" said to the Google Assistant.

import android.app.UiModeManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import android.content.res.Configuration;
import android.speech.RecognizerIntent;
import android.os.Handler;
import android.os.Looper;
import android.speech.SpeechRecognizer;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import org.json.JSONObject;

@CapacitorPlugin(name = "MQDevice")
public class DevicePlugin extends Plugin {

    private volatile String pendingQuery = null;
    /** True while the voice prompt is on screen (MainActivity leaves playback alone then). */
    volatile boolean listening = false;

    @Override
    public void load() {
        boolean tv = isTv(getContext());
        WebView wv = bridge.getWebView();
        if (tv) {
            WebSettings s = wv.getSettings();
            s.setUseWideViewPort(true);
            s.setLoadWithOverviewMode(true);
        }
        // Plugins load before the page does, so this is already there when shim.js runs.
        wv.addJavascriptInterface(new Device(tv, canListen(getContext())), "MQAndroid");
        wv.setFocusable(true);
        wv.setFocusableInTouchMode(true);
        wv.requestFocus();
    }

    static boolean isTv(Context ctx) {
        UiModeManager ui = (UiModeManager) ctx.getSystemService(Context.UI_MODE_SERVICE);
        if (ui != null && ui.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION) return true;
        PackageManager pm = ctx.getPackageManager();
        return pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK) || !pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN);
    }

    static boolean canListen(Context ctx) {
        if (SpeechRecognizer.isRecognitionAvailable(ctx)) return true;
        return !ctx.getPackageManager().queryIntentActivities(new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH), 0).isEmpty();
    }

    /*
     * App updates: downloads the APK from the release link (GitHub answers with a redirect to its file server)
     * into the app's cache, checks it is a Marquee APK, and opens Android's installer on it. TV boxes often can't
     * download it any other way. Progress reaches the page as window "mqupdate" events: {got, total}.
     * Rejects with code "permission" after opening the screen where installing apps from Marquee is allowed.
     */
    private volatile boolean updating = false;

    @PluginMethod
    public void installUpdate(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("https://")) { call.reject("Missing download link"); return; }
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
            } catch (Exception ignored) { }
            call.reject("Allow Marquee to install apps, then choose Download and install again.", "permission");
            return;
        }
        if (updating) { call.reject("The update is already downloading."); return; }
        updating = true;
        new Thread(() -> {
            File dir = new File(getContext().getCacheDir(), "update");
            File apk = new File(dir, "Marquee.apk");
            try {
                dir.mkdirs();
                apk.delete();
                HttpURLConnection c = null;
                URL u = new URL(url);
                for (int hop = 0; hop < 8; hop++) {
                    c = (HttpURLConnection) u.openConnection();
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(60000);
                    c.setRequestProperty("User-Agent", "Marquee");
                    int code = c.getResponseCode();
                    String loc = c.getHeaderField("Location");
                    if (code >= 300 && code < 400 && loc != null) { c.disconnect(); u = new URL(u, loc); continue; }
                    if (code != 200) throw new Exception("The download link answered " + code);
                    break;
                }
                long total = c.getContentLengthLong(), got = 0, last = 0;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
                    byte[] buf = new byte[64 * 1024];
                    for (int n; (n = in.read(buf)) > 0; ) {
                        out.write(buf, 0, n);
                        got += n;
                        long now = System.currentTimeMillis();
                        if (now - last > 400) { last = now; progress(got, total); }
                    }
                } finally { c.disconnect(); }
                progress(got, total);
                if (total > 0 && got != total) throw new Exception("The download stopped early. Try again.");
                PackageManager pm = getContext().getPackageManager();
                PackageInfo info = pm.getPackageArchiveInfo(apk.getPath(), 0);
                if (info == null || !getContext().getPackageName().equals(info.packageName)) throw new Exception("The downloaded file is not a Marquee app.");
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "application/vnd.android.package-archive");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                JSObject r = new JSObject();
                r.put("version", info.versionName);
                call.resolve(r);
            } catch (Exception e) {
                apk.delete();
                call.reject(e.getMessage() != null ? e.getMessage() : "The download failed. Try again.");
            } finally { updating = false; }
        }).start();
    }

    private void progress(long got, long total) {
        bridge.triggerWindowJSEvent("mqupdate", "{\"got\":" + got + ",\"total\":" + total + "}");
    }

    @PluginMethod
    public void listen(PluginCall call) {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_WEB_SEARCH);
        i.putExtra(RecognizerIntent.EXTRA_PROMPT, "Say a channel, movie or show");
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        try {
            listening = true;
            startActivityForResult(call, i, "heard");
        } catch (ActivityNotFoundException e) {
            listening = false;
            call.reject("Voice search is not available on this device");
        }
    }

    @ActivityCallback
    private void heard(PluginCall call, ActivityResult result) {
        listening = false;
        if (call == null) return;
        Intent data = result.getData();
        ArrayList<String> said = data != null ? data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS) : null;
        JSObject out = new JSObject();
        out.put("text", said != null && !said.isEmpty() ? said.get(0) : "");
        call.resolve(out);
    }

    /** A search from outside the app. Kept until the page has taken it, in case it is still loading. */
    void deliver(String query) {
        if (query == null || query.trim().isEmpty()) return;
        pendingQuery = query;
        bridge.getWebView().post(() -> bridge.getWebView().evaluateJavascript(
            "window.mqHeard ? (mqHeard(" + JSONObject.quote(query) + "), true) : false",
            (r) -> { if ("true".equals(r)) pendingQuery = null; }));
    }

    class Device {
        private final boolean tv, voice;

        Device(boolean tv, boolean voice) {
            this.tv = tv;
            this.voice = voice;
        }

        @JavascriptInterface
        public boolean isTv() {
            return tv;
        }

        @JavascriptInterface
        public boolean canListen() {
            return voice;
        }

        /** Keeps the screen on while something plays (TV boxes and phones dim and sleep otherwise). */
        @JavascriptInterface
        public void keepAwake(boolean on) {
            getActivity().runOnUiThread(() -> {
                if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        /** Closes the app completely: off the recent-apps list and the process ended, not left waiting in the background. */
        @JavascriptInterface
        public void exit() {
            getActivity().runOnUiThread(() -> {
                getActivity().finishAndRemoveTask();
                new Handler(Looper.getMainLooper()).postDelayed(() -> android.os.Process.killProcess(android.os.Process.myPid()), 400);
            });
        }

        /** Closes the on-screen keyboard, when the page moves on to another box (see focusLikeRemote in spatial.js). */
        @JavascriptInterface
        public void hideKeyboard() {
            getActivity().runOnUiThread(() -> {
                WebView wv = bridge.getWebView();
                InputMethodManager imm = (InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
                if (imm != null) imm.hideSoftInputFromWindow(wv.getWindowToken(), 0);
            });
        }

        /** The search the app was opened with, if the page has not had it yet. */
        @JavascriptInterface
        public String takeQuery() {
            String q = pendingQuery;
            pendingQuery = null;
            return q == null ? "" : q;
        }
    }
}
