# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: tam-tarama.spec.js >> tam tarama: eczaci butun sayfalari hatasiz acar
- Location: e2e\tam-tarama.spec.js:23:3

# Error details

```
Error: stok-analizi: sayfa içeriği yüklenmeli

stok-analizi: sayfa içeriği yüklenmeli

expect(received).toBeGreaterThanOrEqual(expected)

Expected: >= 80
Received:    0

Call Log:
- Timeout 5000ms exceeded while waiting on the predicate
```

# Page snapshot

```yaml
- generic [active] [ref=e1]:
  - link "Ana içeriğe geç" [ref=e2] [cursor=pointer]:
    - /url: "#content"
  - generic [ref=e3]:
    - complementary [ref=e4]:
      - heading "Eczam Programı" [level=2] [ref=e7]:
        - text: Eczam
        - generic [ref=e8]: Programı
      - group "Sistem durumu" [ref=e9]:
        - generic [ref=e10]: "Medula: kapalı · İTS: kapalı"
        - generic [ref=e13]: "Soğuk zincir: ölçüm yok"
      - navigation "Ana menü" [ref=e16]:
        - link "Ana Sayfa" [ref=e17] [cursor=pointer]:
          - /url: "#anasayfa"
        - generic [ref=e23]: Satış
        - link "Satış (POS)" [ref=e24] [cursor=pointer]:
          - /url: "#satis"
        - link "Reçete Oku" [ref=e30] [cursor=pointer]:
          - /url: "#recete-oku"
        - link "Reçete Kontrol" [ref=e35] [cursor=pointer]:
          - /url: "#recete-kontrol"
        - link "Satış İadeleri" [ref=e40] [cursor=pointer]:
          - /url: "#iadeler"
        - link "Kasa Kapanışı" [ref=e45] [cursor=pointer]:
          - /url: "#kasa-kapanisi"
        - link "Hediye Çekleri" [ref=e49] [cursor=pointer]:
          - /url: "#hediye-cekleri"
        - link "Özel Sigorta" [ref=e54] [cursor=pointer]:
          - /url: "#ozel-sigorta"
        - link "Kampanyalar" [ref=e58] [cursor=pointer]:
          - /url: "#kampanyalar"
        - link "Veresiye Defteri" [ref=e63] [cursor=pointer]:
          - /url: "#veresiye"
        - generic [ref=e68]: Stok
        - link "İlaçlar" [ref=e69] [cursor=pointer]:
          - /url: "#ilaclar"
        - link "Stok Hareketleri" [ref=e74] [cursor=pointer]:
          - /url: "#stok"
        - link "Stok Analizi" [ref=e79] [cursor=pointer]:
          - /url: "#stok-analizi"
        - link "Mal Kabul" [ref=e83] [cursor=pointer]:
          - /url: "#mal-kabul"
        - link "Alış Faturaları" [ref=e88] [cursor=pointer]:
          - /url: "#faturalar"
        - link "Siparişler" [ref=e93] [cursor=pointer]:
          - /url: "#siparisler"
        - link "Tedarikçiler" [ref=e99] [cursor=pointer]:
          - /url: "#tedarikciler"
        - link "Stok Sayımı" [ref=e106] [cursor=pointer]:
          - /url: "#sayim"
        - link "Şube Transferleri" [ref=e111] [cursor=pointer]:
          - /url: "#transferler"
        - link "Raf Etiketleri" [ref=e118] [cursor=pointer]:
          - /url: "#etiketler"
        - link "Kalite & Soğuk Zincir" [ref=e124] [cursor=pointer]:
          - /url: "#kalite"
        - link "Depoya İade" [ref=e129] [cursor=pointer]:
          - /url: "#depo-iade"
        - link "İlaç Kartı" [ref=e134] [cursor=pointer]:
          - /url: "#ilac-karti"
        - link "Kategori Gezgini" [ref=e139] [cursor=pointer]:
          - /url: "#gezgin"
        - link "Müstahzar Karşılaştırma" [ref=e143] [cursor=pointer]:
          - /url: "#karsilastir"
        - generic [ref=e147]: Müşteri & Eczacılık
        - link "Müşteriler" [ref=e148] [cursor=pointer]:
          - /url: "#musteriler"
        - link "İlaç Hatırlatmaları" [ref=e155] [cursor=pointer]:
          - /url: "#hatirlatmalar"
        - link "İstek / Eksik Defteri" [ref=e161] [cursor=pointer]:
          - /url: "#istekler"
        - link "Emanet Defteri" [ref=e165] [cursor=pointer]:
          - /url: "#emanetler"
        - link "İlaç Tespit" [ref=e170] [cursor=pointer]:
          - /url: "#ilac-tespit"
        - link "Hesaplamalar" [ref=e175] [cursor=pointer]:
          - /url: "#hesaplamalar"
        - link "Hasta Takibi" [ref=e180] [cursor=pointer]:
          - /url: "#hasta-takip"
        - link "SUT / ICD-10" [ref=e184] [cursor=pointer]:
          - /url: "#sut"
        - link "İTS Defteri" [ref=e190] [cursor=pointer]:
          - /url: "#its"
        - link "ÜTS Defteri" [ref=e195] [cursor=pointer]:
          - /url: "#uts"
        - link "Medula & İTS Bağlantısı" [ref=e199] [cursor=pointer]:
          - /url: "#kamu-baglanti"
        - link "İlaç Etkileşimleri" [ref=e205] [cursor=pointer]:
          - /url: "#etkilesimler"
        - link "Bildirimler / SMS" [ref=e210] [cursor=pointer]:
          - /url: "#bildirimler"
        - generic [ref=e214]: Rapor
        - link "SGK Dönem Kapanışı" [ref=e215] [cursor=pointer]:
          - /url: "#sgk-donem"
        - link "Raporlar" [ref=e220] [cursor=pointer]:
          - /url: "#raporlar"
        - link "Satış Analizi & Hedef" [ref=e225] [cursor=pointer]:
          - /url: "#analiz"
        - link "SGK Mali Kalemler" [ref=e231] [cursor=pointer]:
          - /url: "#sgk-mali"
        - link "Muhasebe" [ref=e237] [cursor=pointer]:
          - /url: "#muhasebe"
        - link "e-Arşiv Faturalar" [ref=e242] [cursor=pointer]:
          - /url: "#e-arsiv"
        - link "Giderler" [ref=e248] [cursor=pointer]:
          - /url: "#giderler"
        - link "Çek / Senet" [ref=e253] [cursor=pointer]:
          - /url: "#cek-senet"
        - link "Banka Mutabakatı" [ref=e259] [cursor=pointer]:
          - /url: "#banka-mutabakati"
        - generic [ref=e263]: Ekip
        - link "Görevler" [ref=e264] [cursor=pointer]:
          - /url: "#gorevler"
        - link "Vardiya Çizelgesi" [ref=e269] [cursor=pointer]:
          - /url: "#vardiya"
        - link "Nöbetçi Takvimi" [ref=e275] [cursor=pointer]:
          - /url: "#nobetler"
        - generic [ref=e281]: Yönetim
        - link "Destek / Hata Bildir" [ref=e282] [cursor=pointer]:
          - /url: "#destek"
      - button "Menüyü daralt" [expanded] [ref=e287] [cursor=pointer]:
        - generic [ref=e290]: Daralt
    - generic [ref=e291]:
      - generic [ref=e292]:
        - heading "Stok Analizi (çok satan, satmayan, SKT)" [level=1] [ref=e293]
        - 'button "Ara: ilaç, barkod, müşteri, sayfa… Ctrl+K" [ref=e294] [cursor=pointer]':
          - generic [ref=e295]: "Ara: ilaç, barkod, müşteri, sayfa…"
          - generic [ref=e300]: Ctrl+K
        - generic [ref=e301]:
          - link "+ Yeni Satış F2" [ref=e302] [cursor=pointer]:
            - /url: "#satis"
            - text: + Yeni Satış
            - generic [ref=e303]: F2
          - button "Gündüz / Gece Teması" [ref=e304] [cursor=pointer]
          - button "Bildirim merkezi · 2" [ref=e308] [cursor=pointer]:
            - generic [ref=e313]: "2"
          - button "Eczacı Kullanıcı eczaci EK" [ref=e315] [cursor=pointer]:
            - generic [ref=e316]:
              - generic [ref=e317]: Eczacı Kullanıcı
              - generic [ref=e318]: eczaci
            - generic [ref=e319]: EK
      - main "Stok Analizi (çok satan, satmayan, SKT)" [ref=e320]:
        - generic [ref=e321]:
          - generic [ref=e322]:
            - generic [ref=e323]: Dönem
            - combobox "Dönem" [ref=e324]:
              - option "Son 30 gün" [selected]
              - option "Son 60 gün"
              - option "Son 90 gün"
              - option "Son 180 gün"
              - option "Son 365 gün"
            - button "Ürünler" [ref=e325] [cursor=pointer]
            - button "SKT takibi" [ref=e326] [cursor=pointer]
            - button "Kategori / Tedarikçi" [ref=e327] [cursor=pointer]
            - link "⬇ Excel'e aktar" [ref=e328] [cursor=pointer]:
              - /url: /api/stok-analizi/excel?gun=30
          - paragraph [ref=e329]: Satış hızı seçilen dönemin net satışından (stoğa alınan iadeler düşülür) hesaplanır. "Kaç gün yeter" ve SKT tahminleri geçmiş hıza dayanır; kesin değildir.
        - searchbox "Listede ara" [ref=e331]
        - generic [ref=e332]: Hesaplanıyor…
        - generic [ref=e334]:
          - status
          - button "Daha fazla göster" [disabled] [ref=e335]
  - button "Yapay zekâ asistanı" [ref=e336] [cursor=pointer]
  - button "Hızlı satış penceresini aç (F9)" [ref=e339] [cursor=pointer]:
    - generic [ref=e345]: Hızlı satış
```

# Test source

```ts
  1   | /* global NAV, TITLES, menuIcinRolUygunMu, location, document, window -- page.evaluate icindeki kod tarayicida calisir */
  2   | // Butun sayfalar uc rolle tek tek acilir: sunucu hatasi, tarayici hatasi, "undefined" / "NaN" gibi
  3   | // bozuk yazi ve yatay tasma aranir. ECZAM_TARAMA_KLASORU verilirse her sayfanin goruntusu kaydedilir.
  4   | const { join } = require('node:path');
  5   | const { mkdirSync } = require('node:fs');
  6   | const { test, expect } = require('./yardimcilar');
  7   | const { hashPassword } = require('../server/db');
  8   | 
  9   | const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';
  10  | const BOZUK_YAZI = /\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date/;
  11  | 
  12  | async function rolIleGir(page, eczam, rol) {
  13  |   const sifre = 'Tarama-' + rol + '-9x!';
  14  |   const { hash, salt } = hashPassword(sifre);
  15  |   const sonuc = eczam.veritabani.prepare(`UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0
  16  |     WHERE kullanici_adi = ?`).run(hash, salt, rol);
  17  |   expect(sonuc.changes, rol + ' kullanicisi hazir veride olmali').toBe(1);
  18  |   const yanit = await page.request.post(eczam.base + '/api/auth/login', { data: { kullanici_adi: rol, sifre } });
  19  |   expect(yanit.status()).toBe(200);
  20  | }
  21  | 
  22  | for (const rol of ['admin', 'eczaci', 'kasiyer']) {
  23  |   test(`tam tarama: ${rol} butun sayfalari hatasiz acar`, async ({ page, eczam }) => {
  24  |     test.setTimeout(240000);
  25  |     await page.setViewportSize({ width: 1366, height: 768 });
  26  |     const sorunlar = [];
  27  |     let sayfa = 'giris';
  28  |     page.on('pageerror', (hata) => sorunlar.push(`${sayfa}: tarayici hatasi: ${hata.message}`));
  29  |     page.on('console', (ileti) => {
  30  |       if (ileti.type() !== 'error') return;
  31  |       const metin = ileti.text();
  32  |       // Yetkisiz istek tarayicida zaten "Failed to load resource" olarak gorunur; yanitlar asagida ayrica denetlenir
  33  |       if (/Failed to load resource/.test(metin)) return;
  34  |       sorunlar.push(`${sayfa}: konsol hatasi: ${metin.slice(0, 200)}`);
  35  |     });
  36  |     page.on('response', (yanit) => {
  37  |       const adres = new URL(yanit.url());
  38  |       if (!adres.pathname.startsWith('/api/')) {
  39  |         if (yanit.status() >= 400) sorunlar.push(`${sayfa}: ${yanit.status()} ${adres.pathname}`);
  40  |         return;
  41  |       }
  42  |       // Sayfanin kendi actigi istek 4xx/5xx donmemeli: rol icin yasak istek atiliyorsa menu ile yetki uyusmuyor demektir
  43  |       if (yanit.status() >= 400) sorunlar.push(`${sayfa}: ${yanit.request().method()} ${adres.pathname}${adres.search} -> ${yanit.status()}`);
  44  |     });
  45  | 
  46  |     await rolIleGir(page, eczam, rol);
  47  |     await page.goto(eczam.base);
  48  |     await expect(page.locator('#page-title')).toHaveText('Ana Sayfa');
  49  |     const menu = await page.evaluate(() => NAV.filter((n) => menuIcinRolUygunMu(n)).map((n) => n.key));
  50  |     expect(menu.length).toBeGreaterThan(20);
  51  |     if (GORUNTU) mkdirSync(join(GORUNTU, rol), { recursive: true });
  52  | 
  53  |     for (const anahtar of menu) {
  54  |       sayfa = anahtar;
  55  |       await page.evaluate((k) => { location.hash = '#' + k; }, anahtar);
  56  |       await expect(page.locator('#page-title')).toHaveText(await page.evaluate((k) => TITLES[k] || '', anahtar));
  57  |       await page.waitForLoadState('networkidle');
  58  |       await expect.poll(() => page.locator('#content').evaluate((icerik) => icerik.innerHTML.length),
> 59  |         { message: `${anahtar}: sayfa içeriği yüklenmeli` }).toBeGreaterThanOrEqual(80);
      |                                                              ^ Error: stok-analizi: sayfa içeriği yüklenmeli
  60  |       const durum = await page.evaluate(() => {
  61  |         const icerik = document.getElementById('content');
  62  |         return {
  63  |           hata: icerik.querySelector('.empty-state.hata')?.innerText || '',
  64  |           metin: icerik.innerText,
  65  |           uzunluk: icerik.innerHTML.length,
  66  |           tasma: document.documentElement.scrollWidth - window.innerWidth
  67  |         };
  68  |       });
  69  |       if (durum.hata) sorunlar.push(`${anahtar}: sayfa hata gosteriyor: ${durum.hata.slice(0, 160)}`);
  70  |       if (durum.uzunluk < 80) sorunlar.push(`${anahtar}: sayfa bos (${durum.uzunluk} karakter)`);
  71  |       const bozuk = durum.metin.match(BOZUK_YAZI);
  72  |       if (bozuk) {
  73  |         const yer = durum.metin.indexOf(bozuk[0]);
  74  |         sorunlar.push(`${anahtar}: bozuk yazi "${durum.metin.slice(Math.max(0, yer - 50), yer + 40).replace(/\s+/g, ' ')}"`);
  75  |       }
  76  |       if (durum.tasma > 4) sorunlar.push(`${anahtar}: sayfa ${durum.tasma}px yana tasiyor (1366 genislikte)`);
  77  |       if (GORUNTU) {
  78  |         // Sayfa yumusak belirerek acilir: goruntu animasyon bitince alinir (yarim soluk goruntu hata gibi gorunur)
  79  |         await page.waitForTimeout(700);
  80  |         await page.screenshot({ path: join(GORUNTU, rol, anahtar + '.png') });
  81  |       }
  82  |     }
  83  |     expect(sorunlar, sorunlar.join('\n')).toEqual([]);
  84  |   });
  85  | }
  86  | 
  87  | test('kasiyer toplu mesaj formunu kullanamaz (sunucu da 403 verir), eczaci kullanabilir', async ({ page, eczam }) => {
  88  |   await page.setViewportSize({ width: 1366, height: 768 });
  89  |   await rolIleGir(page, eczam, 'kasiyer');
  90  |   await page.goto(eczam.base + '/#bildirimler');
  91  |   await expect(page.locator('#toplu-form textarea[name=mesaj]')).toBeDisabled();
  92  |   await expect(page.locator('#toplu-onizle')).toBeDisabled();
  93  |   await expect(page.locator('#toplu-sonuc')).toContainText('yalnızca eczacı ya da yönetici');
  94  |   const yanit = await page.request.post(eczam.base + '/api/bildirimler/toplu', { data: { segment: 'tum', kanal: 'sms', mesaj: 'x', onizleme: true } });
  95  |   expect(yanit.status()).toBe(403);
  96  |   await page.request.post(eczam.base + '/api/auth/logout');
  97  |   await rolIleGir(page, eczam, 'eczaci');
  98  |   await page.goto(eczam.base + '/#bildirimler');
  99  |   await page.reload();
  100 |   await expect(page.locator('#toplu-form textarea[name=mesaj]')).toBeEnabled();
  101 | });
  102 | 
```