package com.marquee.tv;

// The Android app's answer to proxy.php (the desktop app's is relay.cjs, the website's is proxy.php):
// fetches playlists, streams and images from your provider with a video-player user agent, rewrites
// HLS playlists so every piece flows back through here, and drops fake "decoy" HD variants.

import android.net.Uri;
import android.util.Base64;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class ProxyWebViewClient extends BridgeWebViewClient {

    private static final String USER_AGENT = "VLC/3.0.20 LibVLC/3.0.20";
    private static final int B64 = Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP;
    private static final Pattern BANDWIDTH = Pattern.compile("[:,]BANDWIDTH=(\\d+)");
    private static final Pattern RESOLUTION = Pattern.compile("RESOLUTION=(\\d+)x(\\d+)");
    private static final Pattern URI_ATTR = Pattern.compile("URI=\"([^\"]+)\"");

    public ProxyWebViewClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri u = request.getUrl();
        if ("localhost".equals(u.getHost()) && "/proxy.php".equals(u.getPath())) {
            try {
                return handle(u, request);
            } catch (Exception e) {
                return text(502, "Bad Gateway", "text/plain", String.valueOf(e.getMessage()));
            }
        }
        return super.shouldInterceptRequest(view, request);
    }

    private WebResourceResponse handle(Uri u, WebResourceRequest request) throws Exception {
        if (u.getQueryParameter("health") != null) {
            return text(200, "OK", "application/json", "{\"ok\":true,\"keyRequired\":false,\"engine\":\"android\"}");
        }
        String raw = u.getQueryParameter("u");
        String target = raw != null ? new String(Base64.decode(raw, B64), StandardCharsets.UTF_8) : u.getQueryParameter("url");
        if (target == null || !target.matches("(?i)^https?://.*")) {
            return text(400, "Bad Request", "text/plain", "Missing or invalid target URL.");
        }
        String range = null;
        for (Map.Entry<String, String> h : request.getRequestHeaders().entrySet()) {
            if ("range".equalsIgnoreCase(h.getKey())) range = h.getValue();
        }

        HttpURLConnection conn = null;
        Exception lastErr = null;
        for (int attempt = 1; attempt <= 3; attempt++) {
            try {
                conn = open(target, range);
                if (conn.getResponseCode() < 500) break;
                conn.disconnect();
                conn = null;
            } catch (Exception e) {
                lastErr = e;
                conn = null;
            }
            Thread.sleep(250L * attempt);
        }
        if (conn == null) {
            String host = Uri.parse(target).getHost();
            return text(502, "Bad Gateway", "text/plain", "Could not reach " + host + ": " + (lastErr != null ? lastErr.getMessage() : "error"));
        }

        int status = conn.getResponseCode();
        String reason = conn.getResponseMessage();
        if (reason == null || reason.isEmpty()) reason = status < 400 ? "OK" : "Error";
        String type = conn.getContentType() != null ? conn.getContentType() : "";
        String finalUrl = conn.getURL().toString();
        String path = conn.getURL().getPath().toLowerCase();
        boolean isPlaylist = type.toLowerCase().contains("mpegurl") || path.endsWith(".m3u8") || path.endsWith(".m3u");

        Map<String, String> out = new HashMap<>();
        out.put("Cache-Control", "no-store");
        out.put("Access-Control-Allow-Origin", "*");

        if (isPlaylist && status < 400) {
            String body = new String(readAll(conn.getInputStream()), StandardCharsets.UTF_8);
            conn.disconnect();
            if (body.contains("#EXT-X-")) body = rewriteHls(body, finalUrl);
            String mime = type.isEmpty() ? "application/vnd.apple.mpegurl" : mimeOf(type);
            return new WebResourceResponse(mime, "utf-8", status, reason, out, new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
        }

        for (String h : new String[] { "Content-Range", "Accept-Ranges", "Last-Modified", "ETag" }) {
            String v = conn.getHeaderField(h);
            if (v != null) out.put(h, v);
        }
        // HttpURLConnection decodes gzip bodies itself, so only pass the length on when there was no encoding.
        String len = conn.getHeaderField("Content-Length");
        if (len != null && conn.getHeaderField("Content-Encoding") == null) out.put("Content-Length", len);
        InputStream body = status < 400 ? conn.getInputStream() : conn.getErrorStream();
        if (body == null) body = new ByteArrayInputStream(new byte[0]);
        String mime = type.isEmpty() ? "application/octet-stream" : mimeOf(type);
        return new WebResourceResponse(mime, charsetOf(type), status, reason, out, body);
    }

    /** Opens the target, following redirects by hand (HttpURLConnection won't cross http <-> https). */
    private static HttpURLConnection open(String target, String range) throws Exception {
        URL url = new URL(target);
        for (int hop = 0; hop < 8; hop++) {
            HttpURLConnection c = (HttpURLConnection) url.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", USER_AGENT);
            c.setRequestProperty("Accept", "*/*");
            if (range != null) c.setRequestProperty("Range", range);
            int code = c.getResponseCode();
            String loc = c.getHeaderField("Location");
            if (code >= 300 && code < 400 && loc != null) {
                c.disconnect();
                url = new URL(url, loc);
                continue;
            }
            return c;
        }
        throw new Exception("Too many redirects");
    }

    static String dropDecoys(String text) {
        if (!text.contains("#EXT-X-STREAM-INF")) return text;
        String[] lines = text.split("\\r?\\n", -1);
        List<Integer> bad = new ArrayList<>();
        int good = 0;
        for (int i = 0; i < lines.length; i++) {
            String l = lines[i];
            if (!l.startsWith("#EXT-X-STREAM-INF")) continue;
            Matcher b = BANDWIDTH.matcher(l);
            long bw = b.find() ? Long.parseLong(b.group(1)) : 0;
            Matcher r = RESOLUTION.matcher(l);
            long px = r.find() ? Long.parseLong(r.group(1)) * Long.parseLong(r.group(2)) : 0;
            if (bw > 0 && px > 0 && bw < px * 0.25) bad.add(i);
            else good++;
        }
        if (bad.isEmpty() || good == 0) return text;
        Set<Integer> drop = new HashSet<>();
        for (int i : bad) {
            drop.add(i);
            for (int j = i + 1; j < lines.length; j++) {
                String t = lines[j].trim();
                if (!t.isEmpty() && t.charAt(0) != '#') { drop.add(j); break; }
            }
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < lines.length; i++) {
            if (drop.contains(i)) continue;
            if (sb.length() > 0) sb.append('\n');
            sb.append(lines[i]);
        }
        return sb.toString();
    }

    static String rewriteHls(String text, String base) throws Exception {
        URL b = new URL(base);
        String[] lines = dropDecoys(text).split("\\r?\\n", -1);
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i];
            String t = line.trim();
            if (i > 0) sb.append('\n');
            if (t.isEmpty()) {
                sb.append(line);
            } else if (t.charAt(0) == '#') {
                Matcher m = URI_ATTR.matcher(line);
                StringBuffer rb = new StringBuffer();
                while (m.find()) m.appendReplacement(rb, Matcher.quoteReplacement("URI=\"" + proxied(new URL(b, m.group(1)).toString()) + "\""));
                m.appendTail(rb);
                sb.append(rb);
            } else {
                sb.append(proxied(new URL(b, t).toString()));
            }
        }
        return sb.toString();
    }

    private static String proxied(String abs) {
        return "proxy.php?u=" + Base64.encodeToString(abs.getBytes(StandardCharsets.UTF_8), B64);
    }

    private static String mimeOf(String type) {
        int i = type.indexOf(';');
        return (i < 0 ? type : type.substring(0, i)).trim();
    }

    private static String charsetOf(String type) {
        Matcher m = Pattern.compile("(?i)charset=([^;\\s]+)").matcher(type);
        return m.find() ? m.group(1).replace("\"", "") : null;
    }

    private static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        in.close();
        return bo.toByteArray();
    }

    private static WebResourceResponse text(int status, String reason, String mime, String body) {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        h.put("Access-Control-Allow-Origin", "*");
        return new WebResourceResponse(mime, "utf-8", status, reason, h, new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
    }
}
