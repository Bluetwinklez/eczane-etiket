# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hiz-butcesi.spec.js >> POS bütçesi: 20 farklı barkod ve 20 son arama sonucu
- Location: e2e\hiz-butcesi.spec.js:16:1

# Error details

```
Test timeout of 90000ms exceeded.
```

```
Error: expect(locator).toHaveCount(expected) failed

Locator: locator('#sepet-liste .cart-item')
Expected: 5
Error: Test timeout of 90000ms exceeded.

Call log:
  - Expect "toHaveCount" locator('#sepet-liste .cart-item') with timeout 5000ms
  - waiting for locator('#sepet-liste .cart-item')
  - Test timeout of 90000ms exceeded.

```

# Page snapshot

```yaml
- generic [ref=e1]:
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
        - link "Kullanıcılar" [ref=e282] [cursor=pointer]:
          - /url: "#kullanicilar"
        - link "Şubeler" [ref=e288] [cursor=pointer]:
          - /url: "#subeler"
        - link "Yedekleme" [ref=e294] [cursor=pointer]:
          - /url: "#yedekleme"
        - link "Veri Taşıma" [ref=e298] [cursor=pointer]:
          - /url: "#veri-tasima"
        - link "İşlem Kaydı" [ref=e303] [cursor=pointer]:
          - /url: "#islem-kaydi"
        - link "Sistem Durumu" [ref=e309] [cursor=pointer]:
          - /url: "#sistem"
        - link "Destek / Hata Bildir" [ref=e315] [cursor=pointer]:
          - /url: "#destek"
      - button "Menüyü daralt" [expanded] [ref=e320] [cursor=pointer]:
        - generic [ref=e323]: Daralt
    - generic [ref=e324]:
      - generic [ref=e325]:
        - heading "Satış (POS)" [level=1] [ref=e326]
        - 'button "Ara: ilaç, barkod, müşteri, sayfa… Ctrl+K" [ref=e327] [cursor=pointer]':
          - generic [ref=e328]: "Ara: ilaç, barkod, müşteri, sayfa…"
          - generic [ref=e333]: Ctrl+K
        - generic [ref=e334]:
          - link "+ Yeni Satış F2" [ref=e335] [cursor=pointer]:
            - /url: "#satis"
            - text: + Yeni Satış
            - generic [ref=e336]: F2
          - button "Gündüz / Gece Teması" [ref=e337] [cursor=pointer]
          - button "Bildirim merkezi · 3" [ref=e341] [cursor=pointer]:
            - generic [ref=e346]: "3"
          - button "Sistem Yöneticisi admin SY" [ref=e348] [cursor=pointer]:
            - generic [ref=e349]:
              - generic [ref=e350]: Sistem Yöneticisi
              - generic [ref=e351]: admin
            - generic [ref=e352]: SY
      - main "Satış (POS)" [ref=e353]:
        - generic [ref=e354]:
          - generic [ref=e356]:
            - group "Hızlı ürünler" [ref=e357]:
              - button "Aspirin 100mg 30 Tablet 35,50 TL" [ref=e358] [cursor=pointer]:
                - generic [ref=e359]: Aspirin 100mg 30 Tablet
                - generic [ref=e360]: 35,50 TL
              - button "Cerrahi Maske 50'li 79,00 TL" [ref=e361] [cursor=pointer]:
                - generic [ref=e362]: Cerrahi Maske 50'li
                - generic [ref=e363]: 79,00 TL
              - button "Nurofen 400mg 24 Tablet 42,00 TL" [ref=e364] [cursor=pointer]:
                - generic [ref=e365]: Nurofen 400mg 24 Tablet
                - generic [ref=e366]: 42,00 TL
              - button "Parol 500mg 20 Tablet 24,90 TL" [ref=e367] [cursor=pointer]:
                - generic [ref=e368]: Parol 500mg 20 Tablet
                - generic [ref=e369]: 24,90 TL
              - button "Supradyn Energy 30 Tablet 219,00 TL" [ref=e370] [cursor=pointer]:
                - generic [ref=e371]: Supradyn Energy 30 Tablet
                - generic [ref=e372]: 219,00 TL
              - button "Talcid 500mg 20 Tablet 31,00 TL" [ref=e373] [cursor=pointer]:
                - generic [ref=e374]: Talcid 500mg 20 Tablet
                - generic [ref=e375]: 31,00 TL
            - generic [ref=e376]:
              - textbox "Ürün ara" [active] [ref=e377]:
                - /placeholder: İlaç adı, barkod veya karekod okutun...
                - text: "8699900000485"
              - link [ref=e378] [cursor=pointer]:
                - /url: "#recete-oku"
                - button "Reçete oku" [ref=e379]
            - table [ref=e380]:
              - rowgroup [ref=e381]:
                - row [ref=e382]:
                  - columnheader "Ad" [ref=e383]
                  - columnheader "Barkod" [ref=e384]
                  - columnheader "Stok" [ref=e385]
                  - columnheader "Fiyat" [ref=e386]
              - rowgroup [ref=e387]:
                - row [ref=e388] [cursor=pointer]:
                  - cell [ref=e389]:
                    - button "Deneme Urun 485" [ref=e390]
                  - cell "8699900000485" [ref=e391]
                  - cell "39" [ref=e392]
                  - cell "59,40 TL" [ref=e393]
          - generic [ref=e395]:
            - generic [ref=e396]:
              - heading "Sepet" [level=3] [ref=e397]
              - button "Beklet" [ref=e398] [cursor=pointer]
              - button "Bekleyenler 0" [ref=e399] [cursor=pointer]:
                - text: Bekleyenler
                - generic [ref=e400]: "0"
              - button "Müşteri ekranı" [ref=e401] [cursor=pointer]
            - generic [ref=e402]:
              - generic [ref=e403]:
                - generic [ref=e404]:
                  - text: Deneme Urun 48154,00 TL / adet
                  - textbox "Kullanım (örn. Günde 2x1 tok)" [ref=e405]
                - spinbutton "Adet · Deneme Urun 481" [ref=e406]: "1"
                - button "Sil" [ref=e407] [cursor=pointer]
              - generic [ref=e408]:
                - generic [ref=e409]:
                  - text: Deneme Urun 48255,35 TL / adet
                  - textbox "Kullanım (örn. Günde 2x1 tok)" [ref=e410]
                - spinbutton "Adet · Deneme Urun 482" [ref=e411]: "1"
                - button "Sil" [ref=e412] [cursor=pointer]
              - generic [ref=e413]:
                - generic [ref=e414]:
                  - text: Deneme Urun 48356,70 TL / adet
                  - textbox "Kullanım (örn. Günde 2x1 tok)" [ref=e415]
                - spinbutton "Adet · Deneme Urun 483" [ref=e416]: "1"
                - button "Sil" [ref=e417] [cursor=pointer]
              - generic [ref=e418]:
                - generic [ref=e419]:
                  - text: Deneme Urun 48458,05 TL / adet
                  - textbox "Kullanım (örn. Günde 2x1 tok)" [ref=e420]
                - spinbutton "Adet · Deneme Urun 484" [ref=e421]: "1"
                - button "Sil" [ref=e422] [cursor=pointer]
              - generic [ref=e423]:
                - generic [ref=e424]:
                  - text: Deneme Urun 48559,40 TL / adet
                  - textbox "Kullanım (örn. Günde 2x1 tok)" [ref=e425]
                - spinbutton "Adet · Deneme Urun 485" [ref=e426]: "1"
                - button "Sil" [ref=e427] [cursor=pointer]
            - generic [ref=e428]:
              - generic [ref=e429]:
                - generic [ref=e430]: Müşteri (opsiyonel)
                - generic [ref=e431]:
                  - generic [ref=e432]:
                    - combobox "Müşteri ara" [ref=e433]
                    - status
                  - button "Yeni müşteri ekle" [ref=e434] [cursor=pointer]: +
              - generic [ref=e435]:
                - generic [ref=e436]: Ödeme Tipi
                - combobox "Ödeme Tipi" [ref=e437]:
                  - option "Nakit" [selected]
                  - option "Kredi Kartı"
                  - option "SGK"
                  - option "Veresiye (Cari Hesap)"
                  - option "Nakit + Kart (bölünmüş)"
                - generic [ref=e438]:
                  - generic [ref=e439]: Nakit Alınan
                  - spinbutton "Nakit Alınan" [ref=e440]
                  - paragraph
                - group [ref=e441]:
                  - generic "Hediye çeki" [ref=e442]
              - generic [ref=e443]:
                - generic [ref=e444]: İndirim (%)
                - spinbutton "İndirim (%)" [ref=e445]: "0"
            - generic [ref=e446]:
              - generic [ref=e447]: Ara Toplam
              - generic [ref=e448]: 283,50 TL
            - generic [ref=e449]:
              - generic [ref=e450]: İndirim
              - generic [ref=e451]: 0,00 TL
            - generic [ref=e452]:
              - generic [ref=e453]: Toplam
              - generic [ref=e454]: 283,50 TL
            - generic [ref=e455]:
              - checkbox "Reçeteli / SGK işlemi" [ref=e456]
              - text: Reçeteli / SGK işlemi
            - generic [ref=e457]:
              - generic [ref=e458]: Reçete bilgisi isteğe bağlıdır; reçete raporuna yansır.
              - generic [ref=e459]:
                - generic [ref=e460]:
                  - generic [ref=e461]: Reçete No
                  - textbox "Reçete No" [ref=e462]
                - generic [ref=e463]:
                  - generic [ref=e464]: Reçete Türü
                  - combobox "Reçete Türü" [ref=e465]:
                    - option "Beyaz" [selected]
                    - option "Kırmızı"
                    - option "Yeşil"
                    - option "Mor"
                    - option "Turuncu"
                - generic [ref=e466]:
                  - generic [ref=e467]: Doktor
                  - textbox "Doktor" [ref=e468]
                - generic [ref=e469]:
                  - generic [ref=e470]: Reçete Tarihi
                  - textbox "Reçete Tarihi" [ref=e471]
                - generic [ref=e472]:
                  - generic [ref=e473]: Hasta TC
                  - textbox "Hasta TC" [ref=e474]:
                    - /placeholder: Müşteri seçiliyse kaydındaki TC
            - button "Satışı Tamamla" [ref=e475] [cursor=pointer]
            - paragraph [ref=e476]: "Kısayollar: F2 aramaya odaklan · arama kutusunda Enter ilk sonucu sepete ekler · Ctrl+Enter satışı tamamlar · F8 sepeti beklet"
  - button "Yapay zekâ asistanı" [ref=e477] [cursor=pointer]
  - alert [ref=e480]: Sunucuya ulaşılamıyor. Yaptığınız işlemler kaydedilmeyebilir; bağlantı yeniden deneniyor…
```

# Test source

```ts
  1   | /* global requestAnimationFrame, document, window, MutationObserver, getComputedStyle */
  2   | // Hiz butcesi (Paket 07): Ana sayfada ilk KPI yalnizca satis/ilac ozetleriyle cizilir;
  3   | // geciken destek kartlari ilk KPI'yi bekletmez, yerlesim kaymasi yapmaz ve rota degisince eski yanit yoksayilir.
  4   | const { test, expect, girisYap } = require('./yardimcilar');
  5   | const { hashPassword } = require('../server/db');
  6   | const { istatistik, sentetikVeriDoldur } = require('../tests/hiz-fiksturu');
  7   | 
  8   | const DESTEK_DESEN = /\/api\/(emanetler|recete-kontrol\/ozet|satislar\?limit=|gorevler|nobetler|faturalar|hedefler\/aktif|stok-analizi\/ozet|satislar\/sgk-gruplari)/;
  9   | 
  10  | function kapiOlustur() {
  11  |   let ac;
  12  |   const soz = new Promise((resolve) => { ac = resolve; });
  13  |   return { soz, ac };
  14  | }
  15  | 
  16  | test('POS bütçesi: 20 farklı barkod ve 20 son arama sonucu', async ({ page, eczam }) => {
  17  |   const buyukOlcum = Boolean(process.env.ECZAM_POS_OLCUM);
  18  |   test.setTimeout(buyukOlcum ? 240000 : 90000);
  19  |   const urunSayisi = buyukOlcum ? 20000 : 500;
  20  |   sentetikVeriDoldur(eczam.veritabani, {
  21  |     urun: urunSayisi, musteri: 0, satis: 0, satisKalemi: 0, fatura: 0, faturaKalemi: 0
  22  |   });
  23  |   if (buyukOlcum) {
  24  |     const cdp = await page.context().newCDPSession(page);
  25  |     await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  26  |   }
  27  |   await page.setViewportSize({ width: 1366, height: 768 });
  28  |   await girisYap(page.request, eczam);
  29  |   await page.goto(eczam.base + '/#satis');
  30  |   await page.waitForLoadState('networkidle');
  31  |   const arama = page.locator('#pos-arama');
  32  |   const barkodSureleri = [];
  33  |   const aramaSureleri = [];
  34  |   const enterOlcumleri = [];
  35  | 
  36  |   async function gozle(olay, secici, ad) {
  37  |     await arama.evaluate((input, { olay, secici, ad }) => {
  38  |       window.posOlcum = new Promise((resolve) => {
  39  |         let baslangic;
  40  |         let zamanAsimi;
  41  |         const gozlem = new MutationObserver(() => {
  42  |           if (baslangic === undefined || !Array.from(document.querySelectorAll(secici)).some((el) =>
  43  |             el.firstChild?.textContent === ad)) return;
  44  |           clearTimeout(zamanAsimi);
  45  |           gozlem.disconnect();
  46  |           resolve(performance.now() - baslangic);
  47  |         });
  48  |         gozlem.observe(document.querySelector(olay === 'input' ? '#arama-tbody' : '#sepet-liste'), { childList: true, subtree: true });
  49  |         input.addEventListener(olay, (e) => {
  50  |           baslangic = e.timeStamp;
  51  |           zamanAsimi = setTimeout(() => {
  52  |             gozlem.disconnect();
  53  |             resolve(null);
  54  |           }, 15000);
  55  |         }, { capture: true, once: true });
  56  |       });
  57  |     }, { olay, secici, ad });
  58  |   }
  59  | 
  60  |   for (let i = urunSayisi - 19; i <= urunSayisi; i++) {
  61  |     const ad = `Deneme Urun ${i}`;
  62  |     const barkod = `86999${String(i).padStart(8, '0')}`;
  63  |     await arama.fill(barkod);
  64  |     await gozle('keydown', '#sepet-liste .cart-item .name', ad);
  65  |     await arama.press('Enter');
  66  |     const sure = await page.evaluate(() => window.posOlcum);
  67  |     expect(sure, `Barkod sepete eklenmeli: ${ad}`).not.toBeNull();
  68  |     barkodSureleri.push(sure);
> 69  |     await expect(page.locator('#sepet-liste .cart-item')).toHaveCount(i - urunSayisi + 20);
      |                                                           ^ Error: expect(locator).toHaveCount(expected) failed
  70  |     await expect(page.getByRole('spinbutton', { name: `Adet · ${ad}`, exact: true })).toHaveValue('1');
  71  |     await expect(arama).toBeFocused();
  72  |     const isaretler = await page.evaluate(() => [
  73  |       performance.getEntriesByName('pos-enter', 'mark').length,
  74  |       performance.getEntriesByName('pos-sepet-mutasyonu', 'mark').length,
  75  |       performance.getEntriesByName('pos-enter-sepet', 'measure').length
  76  |     ]);
  77  |     enterOlcumleri.push(isaretler);
  78  |   }
  79  | 
  80  |   for (let i = urunSayisi - 19; i <= urunSayisi; i++) {
  81  |     const ad = `Deneme Urun ${i}`;
  82  |     await gozle('input', '#arama-tbody .pos-urun-sec', ad);
  83  |     await arama.fill(ad);
  84  |     const sure = await page.evaluate(() => window.posOlcum);
  85  |     expect(sure, `Arama sonucu gelmeli: ${ad}`).not.toBeNull();
  86  |     aramaSureleri.push(sure);
  87  |   }
  88  | 
  89  |   const barkod = istatistik(barkodSureleri);
  90  |   const aramaSonucu = istatistik(aramaSureleri);
  91  |   console.log('POS ölçümü (ms)', { barkod, arama: aramaSonucu });
  92  |   expect.soft(enterOlcumleri).toEqual(Array.from({ length: 20 }, () => [1, 1, 1]));
  93  |   if (!buyukOlcum) {
  94  |     expect(barkod.p95, 'Barkod Enter → gerçek sepet satırı (ms)').toBeLessThanOrEqual(100);
  95  |     expect(aramaSonucu.p95, 'Son input → doğru sonuç (ms)').toBeLessThanOrEqual(300);
  96  |   }
  97  | });
  98  | 
  99  | test('ölçüm: cam girişinde ve hafif kipte en uzun görev', async ({ browser, eczam }) => {
  100 |   test.skip(!process.env.ECZAM_POS_OLCUM, '20 temiz bağlamlı yerel ölçüm');
  101 |   test.setTimeout(480000);
  102 |   for (const hafif of [false, true]) {
  103 |     const sureler = [];
  104 |     for (let i = 0; i < 20; i++) {
  105 |       const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'tr-TR', timezoneId: 'Europe/Istanbul' });
  106 |       try {
  107 |         const page = await context.newPage();
  108 |         await page.addInitScript((hafif) => {
  109 |           if (hafif) localStorage.setItem('eczam_hafif', '1');
  110 |           window.uzunGorevler = [];
  111 |           const gozlem = new PerformanceObserver((liste) => window.uzunGorevler.push(...liste.getEntries().map((gorev) => gorev.duration)));
  112 |           gozlem.observe({ type: 'longtask', buffered: true });
  113 |           window.enUzunGorev = () => {
  114 |             window.uzunGorevler.push(...gozlem.takeRecords().map((gorev) => gorev.duration));
  115 |             return Math.max(0, ...window.uzunGorevler);
  116 |           };
  117 |           if (window.location.pathname === '/login.html') {
  118 |             window.addEventListener('pagehide', () => sessionStorage.setItem('posGirisEnUzun', window.enUzunGorev()), { once: true });
  119 |           }
  120 |         }, hafif);
  121 |         const cdp = await context.newCDPSession(page);
  122 |         await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  123 |         await page.goto(eczam.base + '/login.html');
  124 |         await page.fill('#kullanici_adi', 'admin');
  125 |         await page.fill('#sifre', eczam.sifre);
  126 |         await page.locator('#login-form button[type="submit"]').click();
  127 |         await expect(page.locator('.v15-kpi-deger').first()).toBeVisible({ timeout: 20000 });
  128 |         sureler.push(await page.evaluate(async () => {
  129 |           await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  130 |           return Math.max(Number(sessionStorage.getItem('posGirisEnUzun')), window.enUzunGorev());
  131 |         }));
  132 |         if (hafif && i === 19) {
  133 |           await page.evaluate(() => localStorage.setItem('eczam:anasayfa-gorunum', 'klasik'));
  134 |           await page.reload();
  135 |           expect.soft(await page.locator('.gorunum-cubugu button').first().evaluate((el) => getComputedStyle(el).transitionProperty)).toBe('none');
  136 |         }
  137 |       } finally {
  138 |         await context.close();
  139 |       }
  140 |     }
  141 |     console.log('Girişte en uzun görev (ms)', { hafif, ...istatistik(sureler) });
  142 |   }
  143 | });
  144 | 
  145 | test('geciken aynı sorgu geri döndüğünde son sonuç kalır ve Enter bekleyen isteği paylaşır', async ({ page, eczam }) => {
  146 |   await girisYap(page.request, eczam);
  147 |   await page.goto(eczam.base + '/#satis');
  148 |   const ilkIstek = kapiOlustur();
  149 |   const sonIstek = kapiOlustur();
  150 |   const ilkYanit = kapiOlustur();
  151 |   const sonYanit = kapiOlustur();
  152 |   let istekSayisi = 0;
  153 |   await page.route((url) => /^\/api\/ilaclar(?:\/ara)?$/.test(url.pathname) && url.searchParams.get('q') === 'Deneme Urun', async (route) => {
  154 |     const ilk = ++istekSayisi === 1;
  155 |     (ilk ? ilkIstek : sonIstek).ac();
  156 |     await (ilk ? ilkYanit : sonYanit).soz;
  157 |     const satirlar = [{ id: ilk ? 1001 : 1002, ad: ilk ? 'Deneme Urun 1' : 'Deneme Urun 2', satis_fiyati: 10, stok: 10 }];
  158 |     await route.fulfill({ json: new URL(route.request().url()).pathname.endsWith('/ara') ? { satirlar } : satirlar });
  159 |   });
  160 |   const arama = page.locator('#pos-arama');
  161 |   await arama.fill('Deneme Urun');
  162 |   await ilkIstek.soz;
  163 |   await arama.fill('Başka sorgu');
  164 |   await arama.fill('Deneme Urun');
  165 |   await sonIstek.soz;
  166 |   await arama.press('Enter');
  167 |   sonYanit.ac();
  168 |   await expect(page.locator('#sepet-liste')).toContainText('Deneme Urun 2');
  169 |   const eskisi = page.waitForResponse((r) => r.url().includes('q=Deneme+Urun'));
```