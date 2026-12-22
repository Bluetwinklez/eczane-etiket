const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './e2e',
  forbidOnly: Boolean(process.env.CI),
  workers: 2,
  timeout: 45000,
  use: {
    locale: 'tr-TR',
    timezoneId: 'Europe/Istanbul',
    trace: 'off',
    launchOptions: process.env.ECZAM_CHROMIUM_PATH ? { executablePath: process.env.ECZAM_CHROMIUM_PATH } : {}
  },
  projects: [
    { name: 'web', testMatch: ['siparis-teslim.spec.js', 'sgk-alacak.spec.js', 'ingilizce-sayi.spec.js', 'tablo-kaydirma.spec.js', 'medula-guclu.spec.js', 'web.spec.js', 'sql-yedek-sunucu.spec.js', 'eposta-fatura.spec.js', 'android-bildirim.spec.js', 'sql-yedek.spec.js', 'satis-iptal.spec.js', 'alis-kokpiti.spec.js', 'its-sabah.spec.js', 'kronik-takvim.spec.js', 'zam-gunu.spec.js', 'yeni-satis.spec.js', 'liste-sayfalama.spec.js', 'erisilebilirlik.spec.js', 'gorunum.spec.js', 'ana-sayfa.spec.js', 'hiz-butcesi.spec.js', 'tam-tarama.spec.js', 'telefon-tasma.spec.js', 'telefon-bagla.spec.js', 'fatura-goruntuleyici.spec.js', 'fatura-yerel-ocr.spec.js', 'recete-kontrol.spec.js', 'fatura-pdf-elle.spec.js', 'stok-analizi.spec.js', 'fatura-kontrol.spec.js', 'fatura-elle-giris.spec.js', 'kor-kapanis.spec.js', 'skt-etiketi.spec.js', 'donem-kilidi.spec.js', 'hediye-ceki.spec.js', 'doviz-ozel-sigorta.spec.js', 'banka-mutabakati.spec.js', 'uts-defteri.spec.js', 'odeme-plani.spec.js', 'fatura-vade.spec.js', 'fatura-iade.spec.js', 'giderler.spec.js', 'fatura-hafiza.spec.js', 'sgk-gorunum.spec.js', 'fatura-ana-sayfa.spec.js', 'fatura-fiyat-farki.spec.js', 'psf-uyari.spec.js', 'mal-kabul-ekleri.spec.js', 'depo-ekstre.spec.js', 'tedarikci-telefon.spec.js', 'sayfa-saklama.spec.js', 'bellek.spec.js', 'sekme-gecis.spec.js', 'komut-paleti.spec.js', 'asistan-pencere.spec.js', 'uyari-penceresi.spec.js', 'asistan-onay.spec.js', 'iki-sekme.spec.js', 'surum-notlari.spec.js', 'raf-sayim-web.spec.js', 'fatura-kamera.spec.js', 'denetim-pos-kasa.spec.js', 'ortak-arayuz-denetimi.spec.js', 'denetim-fatura-alis-cari.spec.js', 'denetim-asistan-sistem-ayar.spec.js', 'fatura-ogrenme-maliyet.spec.js', 'bos-kurulum.spec.js', 'gunluk-kullanim.spec.js'], use: { ...devices['Desktop Chrome'] } },
    { name: 'iPhone 13', testMatch: ['mobil.spec.js', 'mobil-ios.spec.js', 'raf-sayim-mobil.spec.js', 'fatura-kamera.spec.js', 'fatura-cevrimdisi.spec.js'], use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
    ...(process.env.ECZAM_WEBKIT === '1' ? [{ name: 'iPhone WebKit', testMatch: ['mobil-ios.spec.js'], use: { ...devices['iPhone 13'], browserName: 'webkit', launchOptions: {} } }] : [])
  ]
});
