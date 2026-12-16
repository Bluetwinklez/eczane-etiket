package com.bluetwinklez.eczam;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebSettings;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        bridge.getWebView().getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                // Yalnizca yerel baglanti ekraninin HTTP kesfi icin HTTPS/HTTP karisik istege izin ver.
                view.getSettings().setMixedContentMode(isShell(Uri.parse(url)) ?
                    WebSettings.MIXED_CONTENT_ALWAYS_ALLOW : WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (blockedCleartext(request.getUrl())) {
                    return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri target = request.getUrl();
                if (blockedCleartext(target)) return true;
                Uri current = Uri.parse(view.getUrl() == null ? "" : view.getUrl());
                if (request.isForMainFrame() && isWeb(target) && isWeb(current) &&
                    !isShell(current) && !isShell(target) && !sameOrigin(current, target)) {
                    if ("https".equals(target.getScheme())) {
                        try {
                            startActivity(new Intent(Intent.ACTION_VIEW, target));
                        } catch (ActivityNotFoundException ignored) {
                            // Dis tarayici bulunmuyorsa Eczam gorunumu acik kalir.
                        }
                    }
                    return true;
                }
                return super.shouldOverrideUrlLoading(view, request);
            }
        });
    }

    private static boolean isWeb(Uri url) {
        return "http".equals(url.getScheme()) || "https".equals(url.getScheme());
    }

    private static boolean isShell(Uri url) {
        return "https".equals(url.getScheme()) && "localhost".equals(url.getHost()) && url.getPort() == -1;
    }

    private static boolean sameOrigin(Uri first, Uri second) {
        return java.util.Objects.equals(first.getScheme(), second.getScheme()) &&
            java.util.Objects.equals(first.getHost(), second.getHost()) && first.getPort() == second.getPort();
    }

    static boolean blockedCleartext(Uri uri) {
        if (!"http".equalsIgnoreCase(uri.getScheme())) return false;
        String host = uri.getHost();
        if ("localhost".equals(host)) return false;
        if (host == null || !host.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")) return true;
        String[] parts = host.split("\\.");
        int[] address = new int[4];
        for (int i = 0; i < address.length; i++) {
            address[i] = Integer.parseInt(parts[i]);
            if (address[i] > 255) return true;
        }
        return !(address[0] == 127 || address[0] == 10 ||
            (address[0] == 192 && address[1] == 168) ||
            (address[0] == 172 && address[1] >= 16 && address[1] <= 31));
    }
}
