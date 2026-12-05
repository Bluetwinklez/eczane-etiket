package com.bluetwinklez.eczam;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class AndroidShellTest {
    @Test
    public void rootLoadsAndRegistersNativeIntegrations() throws Exception {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("com.bluetwinklez.eczam", app.getPackageName());
        PackageInfo info = app.getPackageManager().getPackageInfo(app.getPackageName(), PackageManager.GET_PERMISSIONS);
        assertTrue(Arrays.asList(info.requestedPermissions).contains(Manifest.permission.CAMERA));

        String script = "location.origin === 'https://localhost' && "
            + "Boolean(document.querySelector('#adres') && window.Capacitor?.getPlatform() === 'android' && "
            + "window.Capacitor.Plugins.CapacitorBarcodeScanner?.scanBarcode && "
            + "window.Capacitor.Plugins.Share?.share && window.Capacitor.Plugins.Browser?.open)";
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            for (int attempt = 0; attempt < 30; attempt++) {
                CountDownLatch callback = new CountDownLatch(1);
                AtomicReference<String> result = new AtomicReference<>();
                scenario.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(script, value -> {
                    result.set(value);
                    callback.countDown();
                }));
                if (callback.await(2, TimeUnit.SECONDS) && "true".equals(result.get())) {
                    return;
                }
                Thread.sleep(250);
            }
        }
        throw new AssertionError("Eczam bağlantı ekranı veya yerel Android eklentileri yüklenmedi");
    }
}
