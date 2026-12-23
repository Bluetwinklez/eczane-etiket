package com.bluetwinklez.eczam;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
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
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.lifecycle.Lifecycle;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.JSObject;
import com.getcapacitor.MessageHandler;
import com.getcapacitor.PluginCall;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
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
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private WebMessagePort depoPortu;
    private final ExecutorService depoIsleri = Executors.newSingleThreadExecutor();
    private final ExecutorService dnsIsleri = Executors.newCachedThreadPool();
    private volatile String yetkiliAdres;
    private volatile String kurulumKimligi;
    private ActivityResultLauncher<String> izinIsteyici;
    private volatile CountDownLatch izinBekleyen;
    private ActivityResultLauncher<String> kameraIsteyici;
    private CompletableFuture<JSONObject> kameraBekleyen;
    private int taramaNo;
    // Dokunulan bildirimin turu ve kayit numarasi; sayfa bir kez alir.
    private final AtomicReference<JSONObject> bildirimHedefi = new AtomicReference<>();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        kopruyuKabugaBagla();
        EdgeToEdge.enable(this);
        // Ekran yeniden kurulurken eski dokunus yinelenmez.
        if (savedInstanceState == null) bildirimHedefiniAl(getIntent());
        izinIsteyici = registerForActivityResult(new ActivityResultContracts.RequestPermission(), verildi -> {
            CountDownLatch bekleyen = izinBekleyen;
            if (bekleyen != null) bekleyen.countDown();
        });
        kameraIsteyici = registerForActivityResult(new ActivityResultContracts.RequestPermission(), verildi -> {
            CompletableFuture<JSONObject> bekleyen = kameraBekleyen;
            kameraBekleyen = null;
            if (bekleyen == null) return;
            if (verildi) taramayiAc(bekleyen);
            else bekleyen.complete(durum("izin"));
        });
        // Kanal olusturmak izin penceresi acmaz; izin yalniz kullanici bildirimi actiginda istenir.
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(
            "eczam_genel", getString(R.string.bildirim_kanali), NotificationManager.IMPORTANCE_DEFAULT));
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

    // Capacitor eklentileri yalniz uygulamanin kendi sayfasina yanit verir. allowNavigation "*" kuralini WebView
    // reddettigi icin Capacitor kopruyu butun sayfa ve cercevelere acan eski yola (addJavascriptInterface) duser.
    // Ilk sayfa acilmadan iki yol da kaldirilir; yerine kaynagi ve ana cerceveyi her iletide WebView'in bildirdigi
    // dinleyici konur. Bu dinleyiciyi tanimayan eski WebView'de kopru kapali kalir.
    private void kopruyuKabugaBagla() {
        String kopru = "androidBridge";
        WebView view = bridge.getWebView();
        view.removeJavascriptInterface(kopru);
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        WebViewCompat.removeWebMessageListener(view, kopru);
        WebViewCompat.addWebMessageListener(view, kopru, Collections.singleton("https://localhost"),
            (sayfa, mesaj, kaynak, anaCerceve, yanit) -> {
                if (!anaCerceve || !isShell(kaynak) || mesaj.getData() == null) return;
                try {
                    JSObject veri = new JSObject(mesaj.getData());
                    MessageHandler.Interceptor isleyen = bridge.getCallInterceptor(veri.getString("type", "message"));
                    if (isleyen != null) isleyen.intercept(veri);
                } catch (org.json.JSONException e) {
                    // Bozuk ileti yanitsiz kalir.
                }
            });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (bildirimHedefiniAl(intent)) {
            bridge.getWebView().evaluateJavascript("window.dispatchEvent(new Event('eczam-bildirim'))", null);
        }
    }

    // FCM veri alanlari dokunulan bildirimde baslatma ekine gelir. Yalniz tur ve kayit numarasi okunur;
    // adres ya da rota alinmaz. Son uygulamalar listesinden acilis dokunus sayilmaz.
    private boolean bildirimHedefiniAl(Intent intent) {
        if (intent == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false;
        String tur = intent.getStringExtra("tur");
        if (tur == null || !tur.matches("[a-z_]{1,32}")) return false;
        String kayit = intent.getStringExtra("kayit");
        try {
            JSONObject hedef = new JSONObject().put("tur", tur);
            if (kayit != null && kayit.matches("[1-9][0-9]{0,14}")) hedef.put("kayit", kayit);
            bildirimHedefi.set(hedef);
        } catch (org.json.JSONException e) {
            return false;
        }
        return true;
    }

    @Override
    public void onDestroy() {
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
                // Izin penceresi beklerken cevrimdisi depo islemleri durmasin diye bildirim isleri de ayri havuzda.
                ExecutorService isler = isShell(kaynak) && "coz".equals(veri.optString("islem"))
                    || veri.optString("islem").matches("bildirim-.*|cihaz-durum|tara|paylas") ? dnsIsleri : depoIsleri;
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
        if (islem.startsWith("bildirim-")) return bildirimIstegi(islem);
        if (islem.matches("cihaz-durum|tara|paylas")) return cihazIstegi(kaynak, islem, veri);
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

    // Barkod okuma ve paylasma. Capacitor koprusu http sayfasinda kapali kalir; yalniz bu iki is, eslesmis
    // bilgisayarin acik sayfasina verilir. Adres, dosya yolu ya da tarama secenegi kabul edilmez.
    private JSONObject cihazIstegi(Uri kaynak, String islem, JSONObject veri) throws Exception {
        for (Iterator<String> alanlar = veri.keys(); alanlar.hasNext();) {
            String alan = alanlar.next();
            if (!alan.matches("paylas".equals(islem) ? "no|islem|baslik|metin" : "no|islem")) throw new IllegalArgumentException();
        }
        if ("cihaz-durum".equals(islem)) return new JSONObject().put("tara", true).put("paylas", true);
        CompletableFuture<JSONObject> sonuc = new CompletableFuture<>();
        if ("paylas".equals(islem)) {
            Object metin = veri.get("metin");
            Object baslik = veri.has("baslik") ? veri.get("baslik") : "";
            if (!(metin instanceof String) || ((String) metin).isEmpty() || ((String) metin).length() > 20000
                || !(baslik instanceof String) || ((String) baslik).length() > 200) throw new IllegalArgumentException();
            runOnUiThread(() -> {
                if (!sayfaOnde(kaynak)) {
                    sonuc.complete(durum("mesgul"));
                    return;
                }
                Intent gonder = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, (String) metin);
                if (!((String) baslik).isEmpty()) gonder.putExtra(Intent.EXTRA_SUBJECT, (String) baslik);
                try {
                    startActivity(Intent.createChooser(gonder, null));
                    sonuc.complete(durum("tamam"));
                } catch (RuntimeException e) {
                    sonuc.complete(durum("hata"));
                }
            });
        } else {
            runOnUiThread(() -> {
                if (!sayfaOnde(kaynak) || kameraBekleyen != null) sonuc.complete(durum("mesgul"));
                else if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) sonuc.complete(durum("kamera-yok"));
                else if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) taramayiAc(sonuc);
                else {
                    kameraBekleyen = sonuc;
                    kameraIsteyici.launch(Manifest.permission.CAMERA);
                }
            });
        }
        try {
            return sonuc.get("tara".equals(islem) ? 170 : 8, TimeUnit.SECONDS);
        } catch (TimeoutException e) {
            return durum("hata");
        }
    }

    // Istek yola ciktiktan sonra sayfa degismis ya da uygulama arkaya gecmis olabilir.
    private boolean sayfaOnde(Uri kaynak) {
        String acik = bridge.getWebView().getUrl();
        return depoPortu != null && acik != null && kaynak.toString().equals(yetkiliAdres)
            && sameOrigin(kaynak, Uri.parse(acik)) && getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED);
    }

    private void taramayiAc(CompletableFuture<JSONObject> sonuc) {
        JSObject secenek = new JSObject();
        secenek.put("hint", 17);
        secenek.put("cameraDirection", 1);
        secenek.put("scanOrientation", 1);
        secenek.put("scanInstructions", " ");
        JSObject android = new JSObject();
        android.put("scanningLibrary", "zxing");
        secenek.put("android", android);
        String eklenti = "CapacitorBarcodeScanner";
        bridge.callPluginMethod(eklenti, "scanBarcode",
            new PluginCall(null, eklenti, "eczam-tara-" + ++taramaNo, "scanBarcode", secenek) {
                @Override
                public void resolve(JSObject veri) {
                    String metin = veri.getString("ScanResult", "");
                    try {
                        sonuc.complete(metin.isEmpty() || metin.length() > 4096 ? durum("hata") : durum("tamam").put("metin", metin));
                    } catch (org.json.JSONException e) {
                        sonuc.complete(durum("hata"));
                    }
                }

                @Override
                public void reject(String mesaj, String kod, Exception hata, JSObject veri) {
                    sonuc.complete(durum((kod + mesaj).matches("(?is).*(0006|cancel).*") ? "iptal" : "hata"));
                }

                @Override
                public void errorCallback(String mesaj) {
                    sonuc.complete(durum("hata"));
                }
            });
    }

    private static JSONObject durum(String durum) {
        try {
            return new JSONObject().put("durum", durum);
        } catch (org.json.JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    // Telefon bildirimi: yalniz eslesmis bilgisayarin sayfasina acik. google-services.json olmadan derlenen
    // uygulamada Firebase baslamaz; bu durumda Firebase'e hic dokunulmaz.
    private Object bildirimIstegi(String islem) throws Exception {
        if ("bildirim-hedef".equals(islem)) {
            JSONObject hedef = bildirimHedefi.getAndSet(null);
            return hedef == null ? JSONObject.NULL : hedef;
        }
        boolean kullanilabilir = !FirebaseApp.getApps(this).isEmpty();
        if ("bildirim-durum".equals(islem)) {
            return new JSONObject().put("kullanilabilir", kullanilabilir).put("izin", bildirimIzni());
        }
        if (!kullanilabilir) throw new IllegalStateException();
        if ("bildirim-izin".equals(islem)) {
            if (!"prompt".equals(bildirimIzni())) return bildirimIzni();
            CountDownLatch bekleyen = new CountDownLatch(1);
            izinBekleyen = bekleyen;
            runOnUiThread(() -> izinIsteyici.launch(Manifest.permission.POST_NOTIFICATIONS));
            bekleyen.await(80, TimeUnit.SECONDS);
            return "granted".equals(bildirimIzni()) ? "granted" : "denied";
        }
        FirebaseMessaging mesaj = FirebaseMessaging.getInstance();
        if ("bildirim-kaydet".equals(islem)) {
            if (!"granted".equals(bildirimIzni())) throw new IllegalStateException();
            mesaj.setAutoInitEnabled(true);
            return Tasks.await(mesaj.getToken(), 10, TimeUnit.SECONDS);
        }
        if ("bildirim-kapat".equals(islem)) {
            mesaj.setAutoInitEnabled(false);
            Tasks.await(mesaj.deleteToken(), 10, TimeUnit.SECONDS);
            return true;
        }
        throw new IllegalArgumentException();
    }

    private String bildirimIzni() {
        if (getSystemService(NotificationManager.class).areNotificationsEnabled()) return "granted";
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ? "prompt" : "denied";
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
