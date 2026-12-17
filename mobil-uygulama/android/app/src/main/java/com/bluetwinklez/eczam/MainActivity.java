package com.bluetwinklez.eczam;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import android.webkit.WebSettings;
import android.util.AtomicFile;
import android.util.Base64;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.math.BigInteger;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private WebMessagePort depoPortu;
    private final ExecutorService depoIsleri = Executors.newSingleThreadExecutor();
    private final ExecutorService dnsIsleri = Executors.newCachedThreadPool();
    private String yetkiliAdres;
    private String kurulumKimligi;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        WebSettings settings = bridge.getWebView().getSettings();
        settings.setUserAgentString(settings.getUserAgentString() + " EczamDepo/1");
        bridge.getWebView().getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                if (depoPortu != null) {
                    depoPortu.close();
                    depoPortu = null;
                }
                // Yalnizca yerel baglanti ekraninin HTTP kesfi icin HTTPS/HTTP karisik istege izin ver.
                view.getSettings().setMixedContentMode(isShell(Uri.parse(url)) ?
                    WebSettings.MIXED_CONTENT_ALWAYS_ALLOW : WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url.equals(view.getUrl())) depoBagla(view, Uri.parse(url));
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

    @Override
    protected void onDestroy() {
        if (depoPortu != null) depoPortu.close();
        depoIsleri.shutdown();
        dnsIsleri.shutdownNow();
        super.onDestroy();
    }

    private void depoBagla(WebView view, Uri url) {
        String yol = url.getPath();
        if (!isShell(url) && (!isWeb(url) || !("/mobil/".equals(yol) || "/mobil".equals(yol) || "/mobil/index.html".equals(yol)))) return;
        if (depoPortu != null) return;
        Uri kaynak = new Uri.Builder().scheme(url.getScheme()).encodedAuthority(url.getEncodedAuthority()).build();
        WebMessagePort[] portlar = view.createWebMessageChannel();
        depoPortu = portlar[0];
        depoPortu.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override
            public void onMessage(WebMessagePort port, WebMessage mesaj) {
                JSONObject veri;
                try { veri = new JSONObject(mesaj.getData()); }
                catch (Exception e) { return; }
                ExecutorService isler = isShell(kaynak) && "coz".equals(veri.optString("islem")) ? dnsIsleri : depoIsleri;
                isler.execute(() -> {
                    JSONObject yanit = new JSONObject();
                    try {
                        yanit.put("no", veri.getInt("no"));
                        try {
                            yanit.put("sonuc", depoIstegi(kaynak, veri));
                        } catch (Exception e) {
                            yanit.put("hata", "Cihaz deposu işlemi tamamlanamadı.");
                        }
                    } catch (Exception e) {
                        return;
                    }
                    runOnUiThread(() -> {
                        if (port == depoPortu) port.postMessage(new WebMessage(yanit.toString()));
                    });
                });
            }
        });
        view.postWebMessage(new WebMessage("eczam-depo", new WebMessagePort[]{portlar[1]}), kaynak);
    }

    private Object depoIstegi(Uri kaynak, JSONObject veri) throws Exception {
        String islem = veri.getString("islem");
        if (isShell(kaynak)) {
            if ("ayir".equals(islem)) {
                yetkiliAdres = null;
                kurulumKimligi = null;
                return true;
            }
            if ("dogrula".equals(islem)) return imzayiDogrula(veri);
            if ("aglar".equals(islem)) {
                JSONArray aglar = new JSONArray();
                for (NetworkInterface arayuz : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                    if (!arayuz.isUp() || arayuz.isLoopback()) continue;
                    for (InetAddress adres : Collections.list(arayuz.getInetAddresses())) {
                        if (adres instanceof Inet4Address && adres.isSiteLocalAddress()) aglar.put(adres.getHostAddress());
                    }
                }
                return aglar;
            }
            if ("coz".equals(islem)) {
                JSONArray adresler = new JSONArray();
                String ad = veri.getString("ad");
                if (!ad.matches("[a-zA-Z0-9-]{1,63}(\\.[a-zA-Z0-9-]{1,63})*")) return adresler;
                for (InetAddress adres : InetAddress.getAllByName(ad)) {
                    if (adres instanceof Inet4Address && adres.isSiteLocalAddress()) adresler.put(adres.getHostAddress());
                }
                return adresler;
            }
            if ("bagla".equals(islem)) {
                Uri hedef = Uri.parse(veri.getString("adres"));
                if (!isWeb(hedef) || blockedCleartext(hedef) || hedef.getUserInfo() != null
                    || !veri.getString("kimlik").matches("[A-Za-z0-9_-]{87}") || !imzayiDogrula(veri)) return false;
                yetkiliAdres = hedef.toString();
                kurulumKimligi = veri.getString("kimlik");
                return true;
            }
        }
        boolean yetkili = kaynak.toString().equals(yetkiliAdres);
        if ("durum".equals(islem)) return yetkili;
        if ("kimlik".equals(islem)) return yetkili ? kurulumKimligi : JSONObject.NULL;
        if (!yetkili) return JSONObject.NULL;
        if ("dogrula".equals(islem)) return kurulumKimligi.equals(veri.getString("kimlik")) && imzayiDogrula(veri);
        String alan = veri.getString("alan");
        if (!alan.matches("kuyruk|raf|fatura|cihaz")) throw new IllegalArgumentException();
        File dizin = new File(getNoBackupFilesDir(), "eczam-depo/" + kurulumKimligi + "/" + alan);
        if ("liste".equals(islem)) {
            LinkedHashSet<String> kayitlar = new LinkedHashSet<>();
            if (!dizin.exists()) return new JSONArray();
            String[] dosyalar = dizin.list();
            if (dosyalar == null) throw new java.io.IOException();
            for (String dosya : dosyalar) {
                String ad = dosya.endsWith(".bak") ? dosya.substring(0, dosya.length() - 4) : dosya;
                if (ad.matches("[a-zA-Z0-9_-]{1,200}")) kayitlar.add(ad);
            }
            return new JSONArray(kayitlar);
        }
        String anahtar = veri.getString("anahtar");
        if (!anahtar.matches("[a-zA-Z0-9_-]{1,200}")) throw new IllegalArgumentException();
        File anaDosya = new File(dizin, anahtar);
        File yedekDosya = new File(dizin, anahtar + ".bak");
        AtomicFile dosya = new AtomicFile(anaDosya);
        if ("oku".equals(islem)) {
            try {
                return new String(dosya.readFully(), StandardCharsets.UTF_8);
            } catch (FileNotFoundException e) {
                if (anaDosya.exists() || yedekDosya.exists()) throw e;
                return JSONObject.NULL;
            }
        }
        if ("sil".equals(islem)) {
            dosya.delete();
            if (anaDosya.exists() || yedekDosya.exists()) throw new java.io.IOException();
            return true;
        }
        if (!"yaz".equals(islem)) throw new IllegalArgumentException();
        if (!dizin.isDirectory() && !dizin.mkdirs()) throw new java.io.IOException();
        FileOutputStream akis = dosya.startWrite();
        try {
            akis.write(veri.getString("deger").getBytes(StandardCharsets.UTF_8));
            dosya.finishWrite(akis);
        } catch (Exception e) {
            dosya.failWrite(akis);
            throw e;
        }
        return true;
    }

    private static boolean imzayiDogrula(JSONObject veri) throws Exception {
        String kod = veri.getString("kod");
        byte[] ham = Base64.decode(veri.getString("kimlik"), Base64.URL_SAFE);
        if (!kod.matches("[a-f0-9]{32}") || ham.length != 65 || ham[0] != 4) return false;
        AlgorithmParameters parametreler = AlgorithmParameters.getInstance("EC");
        parametreler.init(new ECGenParameterSpec("secp256r1"));
        ECPoint nokta = new ECPoint(new BigInteger(1, Arrays.copyOfRange(ham, 1, 33)),
            new BigInteger(1, Arrays.copyOfRange(ham, 33, 65)));
        ECPublicKeySpec acik = new ECPublicKeySpec(nokta, parametreler.getParameterSpec(ECParameterSpec.class));
        Signature imza = Signature.getInstance("SHA256withECDSA");
        imza.initVerify(KeyFactory.getInstance("EC").generatePublic(acik));
        imza.update(("eczam-telefon:" + kod).getBytes(StandardCharsets.UTF_8));
        return imza.verify(Base64.decode(veri.getString("imza"), Base64.URL_SAFE));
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
        if (host != null && host.matches("(?i)\\[?f[cd][0-9a-f]{2}:[0-9a-f:]+\\]?")) return false;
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
