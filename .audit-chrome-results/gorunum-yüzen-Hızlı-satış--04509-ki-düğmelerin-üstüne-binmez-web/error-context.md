# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: gorunum.spec.js >> yüzen "Hızlı satış" düğmesi sayfanın sonunda alt şeridin ve sağ paneldeki düğmelerin üstüne binmez
- Location: e2e\gorunum.spec.js:79:1

# Error details

```
Error: .v15-srow .v15-sbtn >> nth=-1

expect(received).toBe(expected) // Object.is equality

Expected: false
Received: true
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
        - heading "Ana Sayfa" [level=1] [ref=e326]
        - 'button "Ara: ilaç, barkod, müşteri, sayfa… Ctrl+K" [ref=e327] [cursor=pointer]':
          - generic [ref=e328]: "Ara: ilaç, barkod, müşteri, sayfa…"
          - generic [ref=e333]: Ctrl+K
        - generic [ref=e334]:
          - link "+ Yeni Satış F2" [ref=e335] [cursor=pointer]:
            - /url: "#satis"
            - text: + Yeni Satış
            - generic [ref=e336]: F2
          - button "Gündüz / Gece Teması" [ref=e337] [cursor=pointer]
          - button "Bildirim merkezi · 2" [ref=e341] [cursor=pointer]:
            - generic [ref=e346]: "2"
          - button "Sistem Yöneticisi admin SY" [ref=e348] [cursor=pointer]:
            - generic [ref=e349]:
              - generic [ref=e350]: Sistem Yöneticisi
              - generic [ref=e351]: admin
            - generic [ref=e352]: SY
      - main "Ana Sayfa" [ref=e353]:
        - generic [ref=e356]:
          - heading "Kurulumu tamamlayın 3/8" [level=3] [ref=e357]
          - button "Adımları göster" [ref=e358] [cursor=pointer]
          - button "Gizle" [ref=e359] [cursor=pointer]
        - generic [ref=e362]:
          - navigation "Hızlı modüller" [ref=e363]:
            - link "Banko tahtası" [ref=e364] [cursor=pointer]:
              - /url: "#anasayfa"
            - link "Satış F2" [ref=e366] [cursor=pointer]:
              - /url: "#satis"
            - link "Reçete Kontrol F3" [ref=e368] [cursor=pointer]:
              - /url: "#recete-kontrol"
            - link "Faturalar F4" [ref=e370] [cursor=pointer]:
              - /url: "#faturalar"
            - link "Emanet" [ref=e372] [cursor=pointer]:
              - /url: "#emanetler"
            - link "Veresiye F6" [ref=e374] [cursor=pointer]:
              - /url: "#veresiye"
            - link "Mal Kabul" [ref=e376] [cursor=pointer]:
              - /url: "#mal-kabul"
            - link "İTS Defteri" [ref=e378] [cursor=pointer]:
              - /url: "#its"
            - link "İlaç & Stok" [ref=e380] [cursor=pointer]:
              - /url: "#ilaclar"
          - group [ref=e382]:
            - generic "Günün özeti" [ref=e383] [cursor=pointer]
            - generic [ref=e384]:
              - generic [ref=e385]:
                - generic [ref=e386]:
                  - generic [ref=e387]: Bugünkü ciro
                  - generic [ref=e388]: 0,00 TL
                  - generic [ref=e389]: dün satış yok
                - generic [ref=e390]:
                  - generic [ref=e391]: Satış
                  - generic [ref=e392]: 0 adet
                  - generic [ref=e393]: dün satış yok
                - generic [ref=e394]:
                  - generic [ref=e395]: Aylık hedef
                  - generic [ref=e396]: Hedef yok
                  - link "Hedef belirle" [ref=e398] [cursor=pointer]:
                    - /url: "#analiz"
                - generic [ref=e399]:
                  - generic [ref=e400]: Stok uyarıları
                  - generic [ref=e401]: "1"
                  - generic [ref=e402]:
                    - link "1 kritik stok" [ref=e403] [cursor=pointer]:
                      - /url: "#ilaclar"
                    - text: ·
                    - link "0 SKT yakın" [ref=e404] [cursor=pointer]:
                      - /url: "#depo-iade"
              - generic [ref=e405]:
                - generic [ref=e406]:
                  - heading "Yapılacaklar" [level=3] [ref=e407]
                  - link "tümü" [ref=e408] [cursor=pointer]:
                    - /url: "#gorevler"
                - list [ref=e409]:
                  - listitem [ref=e410]:
                    - generic [aria-hidden] [ref=e411]: 📦
                    - generic [ref=e412]:
                      - generic [ref=e413]: Stok durumu · son 30 gün
                      - 'link "Bitecek / tükenen: 0" [ref=e415] [cursor=pointer]':
                        - /url: "#stok-analizi"
                      - generic [ref=e416]: 2 ürün SKT riskli (3.080,00 TL) · 16 ürün satmıyor
          - generic [ref=e417]:
            - region "Banko tahtası" [ref=e418]:
              - generic [ref=e419]:
                - generic [ref=e420]:
                  - heading "Banko tahtası" [level=2] [ref=e421]
                  - generic [ref=e422]:
                    - generic [ref=e423]: "Kasa: 0,00 TL"
                    - generic [ref=e424]: "Bugün: 0 satış"
                    - generic [ref=e425]: "Kontrol: 0 reçete"
                - generic [ref=e426]:
                  - generic [ref=e427]:
                    - searchbox "Tahtada ara" [ref=e428]
                    - generic: /
                  - generic [ref=e429]:
                    - button "Tümü (0)" [pressed] [ref=e430] [cursor=pointer]
                    - button "Acil & SKT" [ref=e431] [cursor=pointer]
                    - button "Emanet & fatura" [ref=e432] [cursor=pointer]
              - search "Satışa ürün ekle" [ref=e433]:
                - 'searchbox "Satışa eklenecek ürün: barkod ya da ürün adı" [ref=e434]'
              - generic [ref=e435]:
                - generic [ref=e436]:
                  - generic [ref=e437]:
                    - generic [ref=e438]: Son satışlar
                    - generic [ref=e439]: "0"
                  - link "Henüz satış yok. + Yeni satış (F2)" [ref=e440] [cursor=pointer]:
                    - /url: "#satis"
                    - generic [ref=e441]: Henüz satış yok.
                    - generic [ref=e442]: + Yeni satış (F2)
                - generic [ref=e444]:
                  - generic [ref=e445]:
                    - generic [ref=e446]: Kontrol & görevler
                    - generic [ref=e447]: "0"
                  - link "Bekleyen görev yok. + Görev ekle" [ref=e448] [cursor=pointer]:
                    - /url: "#gorevler"
                    - generic [ref=e449]: Bekleyen görev yok.
                    - generic [ref=e450]: + Görev ekle
                - generic [ref=e452]:
                  - generic [ref=e453]:
                    - generic [ref=e454]: Emanet, fatura & SKT
                    - generic [ref=e455]: "0"
                  - generic [ref=e456]:
                    - generic [ref=e457]: Açık emanetler
                    - generic [ref=e458]: "0"
                  - link "Açık emanet kaydı yok. Emanetler →" [ref=e459] [cursor=pointer]:
                    - /url: "#emanetler"
                    - generic [ref=e460]: Açık emanet kaydı yok.
                    - generic [ref=e461]: Emanetler →
                  - generic [ref=e463]:
                    - generic [ref=e464]: Fatura & SKT
                    - generic [ref=e465]: "0"
                  - link "Onay bekleyen fatura veya yaklaşan SKT yok. Faturalar →" [ref=e466] [cursor=pointer]:
                    - /url: "#faturalar?durum=onay_bekleyen"
                    - generic [ref=e467]: Onay bekleyen fatura veya yaklaşan SKT yok.
                    - generic [ref=e468]: Faturalar →
            - complementary "Seçili kart" [ref=e470]:
              - generic [ref=e471]:
                - generic [ref=e472]: Bugünkü kasa
                - generic [ref=e474]: Ayrıntı için tahtadan bir kart seçin.
              - generic [ref=e475]:
                - generic [ref=e476]:
                  - generic [ref=e477]: Satış adedi
                  - generic [ref=e478]: 0 fiş
                - generic [ref=e479]:
                  - generic [ref=e480]: Ciro
                  - strong [ref=e481]: 0,00 TL
              - generic [ref=e482]:
                - link "Satışa git F2" [ref=e483] [cursor=pointer]:
                  - /url: "#satis"
                  - text: Satışa git
                  - generic [ref=e484]: F2
                - generic [ref=e485]:
                  - link "Emanet" [ref=e486] [cursor=pointer]:
                    - /url: "#emanetler"
                  - link "Veresiye" [ref=e487] [cursor=pointer]:
                    - /url: "#veresiye"
                  - link "Görevler" [ref=e488] [cursor=pointer]:
                    - /url: "#gorevler"
          - group "SGK reçete grupları" [ref=e490]:
            - generic [ref=e491]:
              - generic [ref=e492]: SGK reçete grupları
              - generic [ref=e493]: "Bugün:"
              - generic [ref=e494]: A 0 · 0,00 TL
              - generic [ref=e495]: B 0 · 0,00 TL
              - generic [ref=e496]: C —
            - generic [ref=e497]:
              - generic [ref=e498]: "Bu ay:"
              - generic [ref=e499]: A 0 · 0,00 TL
              - generic [ref=e500]: B 0 · 0,00 TL
              - generic [ref=e501]: C —
              - generic [ref=e502]: kayıtlara göre (Medula değil)
          - generic "Durum şeridi" [ref=e503]:
            - generic [ref=e504]:
              - generic [ref=e505]: "Medula: kapalı · İTS: kapalı"
              - generic [ref=e509]: "Bu ay reçete: 0"
              - generic [ref=e510]: "Kritik stok: 1"
            - generic [ref=e511]:
              - generic [ref=e512]: "Günlük kasa: 0,00 TL"
              - generic [ref=e513]: "Açık emanet: 0"
              - generic [ref=e514]: "SKT (<30 gün): 0"
              - generic [ref=e515]: "Soğuk zincir: ölçüm yok"
              - generic [ref=e518]: "Nöbet: planlı yok"
        - group "Ana sayfa görünümü" [ref=e519]:
          - generic [ref=e520]: Görünüm
          - button "Gösterge" [pressed] [ref=e521] [cursor=pointer]
          - button "▦ Klasik" [ref=e522] [cursor=pointer]
  - button "Yapay zekâ asistanı" [ref=e523] [cursor=pointer]
  - button "Hızlı satış penceresini aç (F9)" [ref=e526] [cursor=pointer]:
    - generic [ref=e532]: Hızlı satış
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
  11  |   const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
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
> 91  |     expect(ust(fab, k), secici).toBe(false);
      |                                 ^ Error: .v15-srow .v15-sbtn >> nth=-1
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
  112 | 
  113 | test('oturum kilitliyken biterse yeniden girişte şifre ikinci kez sorulmaz; giriş sayfasını açmak kilidi atlatmaz', async ({ page, eczam }) => {
  114 |   await girisYap(page.request, eczam);
  115 |   await page.goto(eczam.base + '/#anasayfa');
  116 |   await page.evaluate(() => sessionStorage.setItem('eczanem-kilitli', '1'));
  117 |   // Oturum kilitliyken biter; giris sayfasini yalnizca acmak bayragi silmez. Acik ana sayfa oturumun
  118 |   // bittigini gorup kendisi de giris sayfasina yonlenir; yarismasin diye once sayfadan cikilir
  119 |   // (sessionStorage ayni sekmede kalir).
  120 |   await page.goto('about:blank');
  121 |   await page.request.post(eczam.base + '/api/auth/logout');
  122 |   await page.goto(eczam.base + '/login.html');
  123 |   await expect(page.locator('#kullanici_adi')).toBeVisible();
  124 |   expect(await page.evaluate(() => sessionStorage.getItem('eczanem-kilitli'))).toBe('1');
  125 |   await page.fill('#kullanici_adi', 'admin');
  126 |   await page.fill('#sifre', eczam.sifre);
  127 |   await page.locator('#login-form button[type="submit"]').click();
  128 |   await page.waitForURL(/index\.html|\/$|#/);
  129 |   await expect(page.locator('.v15-board')).toBeVisible();
  130 |   await expect(page.locator('#ekran-kilidi')).toHaveCount(0);
  131 | });
  132 | 
  133 | test('yüzen "Hızlı satış" düğmesi hiçbir sayfada sayfanın son satırını örtmez', async ({ page, eczam }) => {
  134 |   await girisYap(page.request, eczam);
  135 |   await page.setViewportSize({ width: 1366, height: 700 });
  136 |   for (const ekran of ['kasa-kapanisi', 'ilaclar', 'veresiye']) {
  137 |     await page.goto(eczam.base + '/#' + ekran);
  138 |     await expect(page.locator('#hs-fab')).toBeVisible();
  139 |     await page.waitForLoadState('networkidle');
  140 |     // Sayfanin en altina inilir; son ogenin alt kenari dugmenin ust kenarindan yukarida kalmali
  141 |     const sonuc = await page.evaluate(() => {
  142 |       const icerik = document.getElementById('content');
  143 |       window.scrollTo(0, document.body.scrollHeight);
  144 |       icerik.scrollTop = icerik.scrollHeight;
  145 |       const ogeler = [...icerik.querySelectorAll('*')].filter((el) => el.offsetParent && el.getBoundingClientRect().height > 0);
  146 |       const enAlt = Math.max(...ogeler.map((el) => el.getBoundingClientRect().bottom));
  147 |       return { enAlt, fabUst: document.getElementById('hs-fab').getBoundingClientRect().top };
  148 |     });
  149 |     expect(sonuc.enAlt, ekran).toBeLessThanOrEqual(sonuc.fabUst);
  150 |   }
  151 | });
  152 | 
```