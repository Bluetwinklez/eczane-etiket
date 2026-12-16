# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: gorunum.spec.js >> klasik görünüm: bütün sayfalarda yazı zemine göre okunur
- Location: e2e\gorunum.spec.js:19:3

# Error details

```
Test timeout of 240000ms exceeded.
```

```
Error: page.evaluate: Test timeout of 240000ms exceeded.
 Please check out https://github.com/dequelabs/axe-core-npm/blob/develop/packages/playwright/error-handling.md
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
    - generic [ref=e320]:
      - generic [ref=e321]:
        - heading "Satış (POS)" [level=1] [ref=e322]
        - 'button "Ara: ilaç, barkod, müşteri, sayfa… Ctrl+K" [ref=e323] [cursor=pointer]':
          - generic [ref=e324]: "Ara: ilaç, barkod, müşteri, sayfa…"
          - generic [ref=e329]: Ctrl+K
        - generic [ref=e330]:
          - link "+ Yeni Satış F2" [ref=e331] [cursor=pointer]:
            - /url: "#satis"
            - text: + Yeni Satış
            - generic [ref=e332]: F2
          - button "Gündüz / Gece Teması" [ref=e333] [cursor=pointer]
          - button "Bildirim merkezi · 2" [ref=e337] [cursor=pointer]:
            - generic [ref=e342]: "2"
          - button "Sistem Yöneticisi admin SY" [ref=e344] [cursor=pointer]:
            - generic [ref=e345]:
              - generic [ref=e346]: Sistem Yöneticisi
              - generic [ref=e347]: admin
            - generic [ref=e348]: SY
      - main "Satış (POS)" [ref=e349]:
        - generic [ref=e350]:
          - generic [ref=e352]:
            - group "Hızlı ürünler" [ref=e353]:
              - button "Aspirin 100mg 30 Tablet 35,50 TL" [ref=e354] [cursor=pointer]:
                - generic [ref=e355]: Aspirin 100mg 30 Tablet
                - generic [ref=e356]: 35,50 TL
              - button "Cerrahi Maske 50'li 79,00 TL" [ref=e357] [cursor=pointer]:
                - generic [ref=e358]: Cerrahi Maske 50'li
                - generic [ref=e359]: 79,00 TL
              - button "Nurofen 400mg 24 Tablet 42,00 TL" [ref=e360] [cursor=pointer]:
                - generic [ref=e361]: Nurofen 400mg 24 Tablet
                - generic [ref=e362]: 42,00 TL
              - button "Parol 500mg 20 Tablet 24,90 TL" [ref=e363] [cursor=pointer]:
                - generic [ref=e364]: Parol 500mg 20 Tablet
                - generic [ref=e365]: 24,90 TL
              - button "Supradyn Energy 30 Tablet 219,00 TL" [ref=e366] [cursor=pointer]:
                - generic [ref=e367]: Supradyn Energy 30 Tablet
                - generic [ref=e368]: 219,00 TL
              - button "Talcid 500mg 20 Tablet 31,00 TL" [ref=e369] [cursor=pointer]:
                - generic [ref=e370]: Talcid 500mg 20 Tablet
                - generic [ref=e371]: 31,00 TL
            - generic [ref=e372]:
              - textbox "Ürün ara" [active] [ref=e373]:
                - /placeholder: İlaç adı, barkod veya karekod okutun...
              - link [ref=e374] [cursor=pointer]:
                - /url: "#recete-oku"
                - button "Reçete oku" [ref=e375]
            - table [ref=e376]:
              - rowgroup [ref=e377]:
                - row [ref=e378]:
                  - columnheader "Ad" [ref=e379]
                  - columnheader "Barkod" [ref=e380]
                  - columnheader "Stok" [ref=e381]
                  - columnheader "Fiyat" [ref=e382]
              - rowgroup [ref=e383]:
                - row [ref=e384] [cursor=pointer]:
                  - cell "Aramak için ilaç adı veya barkod yazın" [ref=e385]
          - generic [ref=e387]:
            - generic [ref=e388]:
              - heading "Sepet" [level=3] [ref=e389]
              - button "Beklet" [ref=e390] [cursor=pointer]
              - button "Bekleyenler 0" [ref=e391] [cursor=pointer]:
                - text: Bekleyenler
                - generic [ref=e392]: "0"
              - button "Müşteri ekranı" [ref=e393] [cursor=pointer]
            - generic [ref=e394]: Sepet boş
            - generic [ref=e396]:
              - generic [ref=e397]:
                - generic [ref=e398]: Müşteri (opsiyonel)
                - generic [ref=e399]:
                  - generic [ref=e400]:
                    - combobox "Müşteri ara" [ref=e401]
                    - status
                  - button "Yeni müşteri ekle" [ref=e402] [cursor=pointer]: +
              - generic [ref=e403]:
                - generic [ref=e404]: Ödeme Tipi
                - combobox "Ödeme Tipi" [ref=e405]:
                  - option "Nakit" [selected]
                  - option "Kredi Kartı"
                  - option "SGK"
                  - option "Veresiye (Cari Hesap)"
                  - option "Nakit + Kart (bölünmüş)"
                - group [ref=e406]:
                  - generic "Hediye çeki" [ref=e407]
              - generic [ref=e408]:
                - generic [ref=e409]: İndirim (%)
                - spinbutton "İndirim (%)" [ref=e410]: "0"
            - generic [ref=e411]:
              - generic [ref=e412]: Ara Toplam
              - generic [ref=e413]: 0,00 TL
            - generic [ref=e414]:
              - generic [ref=e415]: İndirim
              - generic [ref=e416]: 0,00 TL
            - generic [ref=e417]:
              - generic [ref=e418]: Toplam
              - generic [ref=e419]: 0,00 TL
            - generic [ref=e420]:
              - checkbox "Reçeteli / SGK işlemi" [ref=e421]
              - text: Reçeteli / SGK işlemi
            - button "Satışı Tamamla" [ref=e422] [cursor=pointer]
            - paragraph [ref=e423]: "Kısayollar: F2 aramaya odaklan · arama kutusunda Enter ilk sonucu sepete ekler · Ctrl+Enter satışı tamamlar · F8 sepeti beklet"
  - button "Yapay zekâ asistanı" [ref=e424] [cursor=pointer]
  - alert [ref=e427]: Sunucuya ulaşılamıyor. Yaptığınız işlemler kaydedilmeyebilir; bağlantı yeniden deneniyor…
```

# Test source

```ts
  1   | /* global NAV, menuIcinRolUygunMu, location, document, window */
  2   | // Gorunum: gece modunda ve klasik gorunumde butun sayfalarda okunmayan yazi yok; renk secenegi kaldirildi;
  3   | // 1440 pikselden dar ekranda sag panel cekmece; yuzen dugme alt seridi ortmez; telefonda baslik kesilmez;
  4   | // indirim yokken "-0,00 TL" yazmaz; oturum kilitliyken biterse yeniden giriste sifre ikinci kez sorulmaz.
  5   | const { AxeBuilder } = require('@axe-core/playwright');
  6   | const { test, expect, girisYap } = require('./yardimcilar');
  7   | 
  8   | test.use({ reducedMotion: 'reduce' });
  9   | 
  10  | async function kontrastIhlalleri(page) {
> 11  |   const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
      |                          ^ Error: page.evaluate: Test timeout of 240000ms exceeded.
  12  |   return violations.flatMap((v) => v.nodes.map((n) => {
  13  |     const d = n.any.map((x) => x.data).find((x) => x && x.contrastRatio);
  14  |     return `${n.target.join(' ')} ${d ? `${d.fgColor}/${d.bgColor}=${d.contrastRatio}` : ''}`;
  15  |   }));
  16  | }
  17  | 
  18  | for (const [ad, ayar] of [['gece modu', { 'eczanem-tema': 'dark' }], ['klasik görünüm', { 'eczanem-tasarim': 'klasik' }]]) {
  19  |   test(`${ad}: bütün sayfalarda yazı zemine göre okunur`, async ({ page, eczam }) => {
  20  |     test.setTimeout(240000);
  21  |     await page.addInitScript((a) => { for (const [k, v] of Object.entries(a)) localStorage.setItem(k, v); }, ayar);
  22  |     await girisYap(page.request, eczam);
  23  |     await page.setViewportSize({ width: 1366, height: 768 });
  24  |     await page.goto(eczam.base + '/#anasayfa');
  25  |     await page.waitForLoadState('networkidle');
  26  |     const sayfalar = await page.evaluate(() => NAV.filter((n) => menuIcinRolUygunMu(n)).map((n) => n.key));
  27  |     const sorunlar = [];
  28  |     for (const key of sayfalar) {
  29  |       await page.evaluate((k) => { location.hash = '#' + k; }, key);
  30  |       await page.waitForTimeout(400);
  31  |       await page.waitForLoadState('networkidle');
  32  |       for (const s of await kontrastIhlalleri(page)) sorunlar.push(`${key}: ${s}`);
  33  |     }
  34  |     expect(sorunlar).toEqual([]);
  35  |   });
  36  | }
  37  | 
  38  | test('renk seçeneği kaldırıldı: eski "turuncu" kaydı mavi paletle açılır, ayarlarda renk seçimi yok', async ({ page, eczam }) => {
  39  |   await page.addInitScript(() => localStorage.setItem('eczanem-renk', 'turuncu'));
  40  |   await girisYap(page.request, eczam);
  41  |   await page.goto(eczam.base + '/#anasayfa');
  42  |   await expect(page.locator('html')).toHaveAttribute('data-renk', 'mavi');
  43  |   expect(await kontrastIhlalleri(page)).toEqual([]);
  44  | });
  45  | 
  46  | test('1366 piksel: sağ panel karta tıklayınca sağdan açılır, Esc ile kapanır; 1440 pikselde tahtanın yanında durur', async ({ page, eczam }) => {
  47  |   const vt = eczam.veritabani;
  48  |   const sid = Number(vt.prepare("INSERT INTO satislar (sube_id, kullanici_id, ara_toplam, toplam_tutar, odeme_tipi) VALUES (1, 1, 12.5, 12.5, 'nakit')").run().lastInsertRowid);
  49  |   vt.prepare("INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, 1, 'X', 1, 12.5, 1, 12.5)").run(sid);
  50  |   await girisYap(page.request, eczam);
  51  |   await page.setViewportSize({ width: 1366, height: 768 });
  52  |   await page.goto(eczam.base + '/#anasayfa');
  53  |   const panel = page.locator('#v15-ins');
  54  |   await expect(panel).toBeHidden();
  55  |   const kart = page.locator(`.v15-card[data-kid="satis-${sid}"]`);
  56  |   await kart.click();
  57  |   await expect(panel).toBeVisible();
  58  |   await expect(panel).toContainText('12,50');
  59  |   const kutu = await panel.boundingBox();
  60  |   expect(kutu.x + kutu.width).toBeLessThanOrEqual(1366 + 1);
  61  |   expect(kutu.width).toBeLessThanOrEqual(400);
  62  |   await expect(panel.locator('.v15-ins-kapat')).toBeFocused();
  63  |   await page.keyboard.press('Escape');
  64  |   await expect(panel).toBeHidden();
  65  |   await expect(kart).toBeFocused();
  66  |   // Kapat dugmesi de kapatir
  67  |   await kart.click();
  68  |   await panel.locator('.v15-ins-kapat').click();
  69  |   await expect(panel).toBeHidden();
  70  | 
  71  |   await page.setViewportSize({ width: 1600, height: 900 });
  72  |   await expect(panel).toBeVisible();
  73  |   await expect(panel.locator('.v15-ins-kapat')).toBeHidden();
  74  |   const tahta = await page.locator('.v15-board').boundingBox();
  75  |   const yan = await panel.boundingBox();
  76  |   expect(yan.x).toBeGreaterThan(tahta.x + tahta.width - 1);
  77  | });
  78  | 
  79  | test('yüzen "Hızlı satış" düğmesi sayfanın sonunda alt şeridin ve sağ paneldeki düğmelerin üstüne binmez', async ({ page, eczam }) => {
  80  |   await girisYap(page.request, eczam);
  81  |   await page.setViewportSize({ width: 1600, height: 760 });
  82  |   await page.goto(eczam.base + '/#anasayfa');
  83  |   await expect(page.locator('#hs-fab')).toBeVisible();
  84  |   await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  85  |   await page.locator('#content').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  86  |   await page.waitForTimeout(200);
  87  |   const ust = (a, b) => !(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
  88  |   const fab = await page.locator('#hs-fab').boundingBox();
  89  |   for (const secici of ['.v15-footer', '.v15-srow .v15-sbtn >> nth=-1', '.v15-f12']) {
  90  |     const k = await page.locator(secici).boundingBox();
  91  |     expect(ust(fab, k), secici).toBe(false);
  92  |   }
  93  | });
  94  | 
  95  | test('telefonda sayfa başlığı kesilmez', async ({ page, eczam }) => {
  96  |   await girisYap(page.request, eczam);
  97  |   await page.setViewportSize({ width: 390, height: 844 });
  98  |   for (const ekran of ['anasayfa', 'ilaclar', 'musteriler']) {
  99  |     await page.goto(eczam.base + '/#' + ekran);
  100 |     const baslik = page.locator('#page-title');
  101 |     await expect(baslik).not.toHaveText(/Yükleniyor/);
  102 |     const kesik = await baslik.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  103 |     expect(kesik, ekran).toBe(false);
  104 |   }
  105 | });
  106 | 
  107 | test('kasada indirim yokken "-0,00 TL" yazmaz', async ({ page, eczam }) => {
  108 |   await girisYap(page.request, eczam);
  109 |   await page.goto(eczam.base + '/#satis');
  110 |   await expect(page.locator('#pos-indirim-tutari')).toHaveText('0,00 TL');
  111 | });
```