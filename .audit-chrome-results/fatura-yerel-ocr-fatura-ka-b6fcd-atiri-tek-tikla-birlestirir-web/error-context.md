# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: fatura-yerel-ocr.spec.js >> fatura kalem tablosu: Enter ile alt satira gecer ve iki satiri tek tikla birlestirir
- Location: e2e\fatura-yerel-ocr.spec.js:418:1

# Error details

```
Test timeout of 45000ms exceeded.
```

```
Error: keyboard.press: Test timeout of 45000ms exceeded.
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
        - heading "Alış Faturaları (taranan + e-Fatura)" [level=1] [ref=e326]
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
      - main "Alış Faturaları (taranan + e-Fatura)" [ref=e353]:
        - generic [ref=e354]:
          - button "← Faturalar" [ref=e355] [cursor=pointer]
          - heading "Birleştirme Deposu · BR-1 Okundu" [level=3] [ref=e356]:
            - text: Birleştirme Deposu · BR-1
            - generic [ref=e357]: Okundu
          - generic [ref=e358]: ✍️ Elle
          - button "Stoğa al" [ref=e359] [cursor=pointer]
          - link "⬇ Excel" [ref=e360] [cursor=pointer]:
            - /url: /api/faturalar/1/excel
          - button "Sil" [ref=e361] [cursor=pointer]
        - generic [ref=e362]:
          - text: Onaydan önce kontrol listesi
          - generic [ref=e363]: 1 madde gözden geçirilecek
          - list [ref=e364]:
            - listitem [ref=e365]:
              - generic [ref=e366]:
                - checkbox "✅ Satır toplamları fatura toplamını tutuyor" [checked] [disabled] [ref=e367]
                - generic [ref=e368]: ✅ Satır toplamları fatura toplamını tutuyor
            - listitem [ref=e369]:
              - generic [ref=e370]:
                - checkbox "✅ KDV oranları ve tutarları mantıklı" [checked] [disabled] [ref=e371]
                - generic [ref=e372]: ✅ KDV oranları ve tutarları mantıklı
            - listitem [ref=e373]:
              - generic [ref=e374]:
                - checkbox "✅ Bu fatura daha önce girilmemiş" [checked] [disabled] [ref=e375]
                - generic [ref=e376]: ✅ Bu fatura daha önce girilmemiş
            - listitem [ref=e377]:
              - generic [ref=e378]:
                - checkbox "✅ Bütün ürünler katalogdaki bir ürüne bağlı" [checked] [disabled] [ref=e379]
                - generic [ref=e380]: ✅ Bütün ürünler katalogdaki bir ürüne bağlı
            - listitem [ref=e381]:
              - generic [ref=e382]:
                - checkbox "⚠️ Alış fiyatı değişen ürün var — kontrol ettiyseniz işaretleyin" [ref=e383]
                - generic [ref=e384]: ⚠️ Alış fiyatı değişen ürün var — kontrol ettiyseniz işaretleyin
              - list [ref=e385]:
                - listitem [ref=e386]: "PAROL 500 MG: alış 15.50 → 14.10 (%-9.03)"
                - listitem [ref=e387]: "PAROL 500 MG: alış 15.50 → 11.08 (%-28.53)"
          - text: Sorunlu maddeleri faturayla karşılaştırıp işaretleyin; işaretlenmeden fatura onaylanamaz.
        - generic [ref=e388]:
          - text: 💹 2 ürünün alış fiyatı değişmiş
          - list [ref=e389]:
            - listitem [ref=e390]: "PAROL 500 MG: 15,50 TL → 14,10 TL (%-9,03) · satış 24,90 TL"
            - listitem [ref=e391]: "PAROL 500 MG: 15,50 TL → 11,08 TL (%-28,53) · satış 24,90 TL"
          - text: Stoğa alırken satış fiyatı için öneri sunulur.
        - generic [ref=e393]:
          - generic [ref=e394]:
            - generic [ref=e395]:
              - generic [ref=e396]: Tedarikçi
              - combobox [ref=e397]: Birleştirme Deposu
            - generic [ref=e398]:
              - generic [ref=e399]: VKN / TCKN
              - textbox [ref=e400]
            - generic [ref=e401]:
              - generic [ref=e402]: Fatura no
              - textbox [ref=e403]: BR-1
            - generic [ref=e404]:
              - generic [ref=e405]: Tarih
              - textbox [ref=e406]: 2026-12-10
            - generic [ref=e407]:
              - generic [ref=e408]: Vade tarihi
              - textbox "Faturada yazan son ödeme günü; stoğa alınınca tedarikçi cari hesabına bu vadeyle işlenir" [ref=e409]
            - generic [ref=e410]:
              - generic [ref=e411]: Belge tipi
              - combobox "Belge tipi" [ref=e412]:
                - option "Alış faturası" [selected]
                - option "İade faturası"
                - option "Fiyat farkı faturası"
            - generic [ref=e413]:
              - generic [ref=e414]: ETTN
              - textbox [ref=e415]
            - generic [ref=e416]:
              - generic [ref=e417]: Para birimi
              - textbox [ref=e418]: TRY
            - generic [ref=e419]:
              - generic [ref=e420]: KDV hariç
              - spinbutton [ref=e421]: "211.5"
            - generic [ref=e422]:
              - generic [ref=e423]: İskonto
              - spinbutton [ref=e424]
            - generic [ref=e425]:
              - generic [ref=e426]: KDV
              - spinbutton [ref=e427]: "21.15"
            - generic [ref=e428]:
              - generic [ref=e429]: Ödenecek toplam
              - spinbutton [ref=e430]: "232.65"
            - generic [ref=e431]:
              - generic [ref=e432]: Not
              - textbox [ref=e433]
          - generic [ref=e434]:
            - heading "Kalemler (2)" [level=4] [ref=e435]
            - button "⚠️ Yalnız şüpheliler (2)" [ref=e436] [cursor=pointer]
            - button "↑ Şüphelileri üste al" [ref=e437] [cursor=pointer]
          - table [ref=e439]:
            - rowgroup [ref=e440]:
              - row [ref=e441]:
                - columnheader "Ürün" [ref=e442]
                - columnheader "Barkod" [ref=e443]
                - columnheader "Miktar" [ref=e444]
                - columnheader "MF" [ref=e445]
                - columnheader "Birim" [ref=e446]
                - columnheader "Birim fiyat" [ref=e447]
                - columnheader "İsk. %" [ref=e448]
                - columnheader "KDV %" [ref=e449]
                - columnheader "KDV" [ref=e450]
                - columnheader "Tutar" [ref=e451]
                - columnheader [ref=e452]
            - rowgroup [ref=e453]:
              - row [ref=e454]:
                - cell "PAROL 500 MG Katalog Barkod hatalı" [ref=e455]:
                  - combobox [ref=e456]: PAROL 500 MG
                  - generic [ref=e457]:
                    - generic "Katalogdaki ürüne bağlı (barkodla ya da elle)" [ref=e458]: Katalog
                    - generic "Barkod kontrol hanesi geçersiz; OCR okumasını kontrol edin" [ref=e459]: Barkod hatalı
                - cell [ref=e460]:
                  - 'textbox "Barkodu okutun ya da yazın: katalogdaki ürün ve son alış bilgisi dolar" [ref=e461]': "8699504010012"
                - cell [ref=e462]:
                  - spinbutton [ref=e463]: "10"
                - cell [ref=e464]:
                  - spinbutton [ref=e465]: "1"
                - cell [ref=e466]:
                  - textbox [ref=e467]
                - cell [ref=e468]:
                  - spinbutton [ref=e469]: "14.1"
                - cell [ref=e470]:
                  - spinbutton [ref=e471]
                - cell [ref=e472]:
                  - spinbutton [ref=e473]: "10"
                - cell [ref=e474]:
                  - spinbutton "otomatik" [ref=e475]: "14.1"
                - cell [ref=e476]:
                  - spinbutton "otomatik" [ref=e477]: "141"
                - cell "▼ %9,03 ✕ ÷ ↑⊕" [ref=e478]:
                  - generic "Katalogdaki alış 15,50 TL → bu faturada 14,10 TL (MF dahil)" [ref=e479]: ▼ %9,03
                  - button "✕" [ref=e480] [cursor=pointer]
                  - button "÷" [ref=e481] [cursor=pointer]
                  - button "↑⊕" [ref=e482] [cursor=pointer]
              - row [ref=e483]:
                - cell "PAROL 500 MG Katalog Barkod hatalı Fiyat farkı" [ref=e484]:
                  - combobox [ref=e485]: PAROL 500 MG
                  - generic [ref=e486]:
                    - generic "Katalogdaki ürüne bağlı (barkodla ya da elle)" [ref=e487]: Katalog
                    - generic "Barkod kontrol hanesi geçersiz; OCR okumasını kontrol edin" [ref=e488]: Barkod hatalı
                    - generic "Alış fiyatı katalogdakinden %28.53 farklı" [ref=e489]: Fiyat farkı
                - cell [ref=e490]:
                  - 'textbox "Barkodu okutun ya da yazın: katalogdaki ürün ve son alış bilgisi dolar" [ref=e491]': "8699504010012"
                - cell [ref=e492]:
                  - spinbutton [active] [ref=e493]: "5"
                - cell [ref=e494]:
                  - spinbutton [ref=e495]: "2"
                - cell [ref=e496]:
                  - textbox [ref=e497]
                - cell [ref=e498]:
                  - spinbutton [ref=e499]: "14.1"
                - cell [ref=e500]:
                  - spinbutton [ref=e501]
                - cell [ref=e502]:
                  - spinbutton [ref=e503]: "10"
                - cell [ref=e504]:
                  - spinbutton "otomatik" [ref=e505]: "7.05"
                - cell [ref=e506]:
                  - spinbutton "otomatik" [ref=e507]: "70.5"
                - cell "▼ %28,53 ✕ ÷ ↑⊕" [ref=e508]:
                  - generic "Katalogdaki alış 15,50 TL → bu faturada 11,08 TL (MF dahil)" [ref=e509]: ▼ %28,53
                  - button "✕" [ref=e510] [cursor=pointer]
                  - button "÷" [ref=e511] [cursor=pointer]
                  - button "↑⊕" [ref=e512] [cursor=pointer]
            - rowgroup [ref=e513]:
              - row [ref=e514]:
                - cell [ref=e515]:
                  - text: "Satırlar: KDV hariç 211,50 TL · KDV 21,15 TL · Toplam 232,65 TL"
                  - button "Toplamları satırlardan doldur" [ref=e516] [cursor=pointer]
          - generic [ref=e517]:
            - button "+ Satır ekle" [ref=e518] [cursor=pointer]
            - text: "Kısayollar: Ctrl+S kaydet · Ctrl+Enter kaydet ve onayla · Alt+N satır ekle · Esc listeye dön (bir alana yazmıyorken)"
            - generic [ref=e519]:
              - button "Kaydet" [ref=e520] [cursor=pointer]
              - button "Kaydet ve onayla" [disabled] [ref=e521]
  - button "Yapay zekâ asistanı" [ref=e522] [cursor=pointer]
  - button "Hızlı satış penceresini aç (F9)" [ref=e525] [cursor=pointer]:
    - generic [ref=e531]: Hızlı satış
```

# Test source

```ts
  352 |     if (oncekiAnahtar === undefined) delete process.env.ANTHROPIC_API_KEY;
  353 |     else process.env.ANTHROPIC_API_KEY = oncekiAnahtar;
  354 |   }
  355 | });
  356 | 
  357 | test('aktif faturada yerel OCR hatası sonrası yeniden deneme çalışır', async ({ page, eczam }) => {
  358 |   const hatalar = [];
  359 |   page.on('pageerror', (e) => hatalar.push(e.message));
  360 | 
  361 |   const oncekiAnahtar = process.env.ANTHROPIC_API_KEY;
  362 |   delete process.env.ANTHROPIC_API_KEY;
  363 | 
  364 |   try {
  365 |     await girisYap(page.request, eczam);
  366 |     const sayfalar = await ornekFaturaGorseli(page);
  367 | 
  368 |     const ekle = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar } });
  369 |     expect(ekle.status()).toBe(201);
  370 |     const fatura = await ekle.json();
  371 | 
  372 |     await page.setViewportSize({ width: 1366, height: 900 });
  373 |     await page.goto(eczam.base + '/#faturalar');
  374 |     await gecikmeliSentetikOcrKur(page);
  375 | 
  376 |     await page.locator(`#fa-liste-kart tbody tr[data-id="${fatura.id}"]`).click();
  377 |     await page.locator('#fa-yerel-oku').click();
  378 |     await page.waitForFunction(() => window.__ocrIsler.length === 1);
  379 | 
  380 |     await page.evaluate(() => {
  381 |       window.__ocrIsler[0].ilerleme('Sentetik okuma %50');
  382 |     });
  383 |     await expect(page.locator('#fa-ocr-durum')).toBeVisible();
  384 |     await expect(page.locator('#fa-ocr-durum')).toHaveText('Sentetik okuma %50');
  385 |     await expect(page.locator('#fa-yerel-oku')).toBeDisabled();
  386 | 
  387 |     await page.evaluate(() => {
  388 |       window.__ocrIsler[0].reject(new Error('Sentetik OCR hatası'));
  389 |     });
  390 |     await expect(page.getByText('Sentetik OCR hatası')).toBeVisible();
  391 |     await expect(page.locator('#fa-ocr-durum')).toBeHidden();
  392 |     await expect(page.locator('#fa-yerel-oku')).toBeEnabled();
  393 | 
  394 |     // Yeniden deneme
  395 |     await page.locator('#fa-yerel-oku').click();
  396 |     await page.waitForFunction(() => window.__ocrIsler.length === 2);
  397 | 
  398 |     const yanitBekle = page.waitForResponse(
  399 |       (res) => res.url().includes(`/api/faturalar/${fatura.id}/yerel-oku`) && res.status() === 200
  400 |     );
  401 |     await page.evaluate((metin) => {
  402 |       window.__ocrIsler[1].resolve(metin);
  403 |     }, sentetikOcrMetni('YRL2026000000401'));
  404 |     await yanitBekle;
  405 | 
  406 |     await expect
  407 |       .poll(() => eczam.veritabani.prepare('SELECT okuyan FROM faturalar WHERE id = ?').get(fatura.id).okuyan)
  408 |       .toBe('yerel-ocr');
  409 |     await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(1);
  410 |     await expect(page.locator('.form-ipucu', { hasText: 'okuyan: yerel-ocr' })).toBeVisible();
  411 |     expect(hatalar).toEqual([]);
  412 |   } finally {
  413 |     if (oncekiAnahtar === undefined) delete process.env.ANTHROPIC_API_KEY;
  414 |     else process.env.ANTHROPIC_API_KEY = oncekiAnahtar;
  415 |   }
  416 | });
  417 | 
  418 | test('fatura kalem tablosu: Enter ile alt satira gecer ve iki satiri tek tikla birlestirir', async ({ page, eczam }) => {
  419 |   const hatalar = [];
  420 |   page.on('pageerror', (e) => hatalar.push(e.message));
  421 |   await girisYap(page.request, eczam);
  422 |   const parol = eczam.veritabani.prepare("SELECT barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  423 |   const olustur = await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} });
  424 |   expect(olustur.status()).toBe(201);
  425 |   const { id } = await olustur.json();
  426 |   await page.request.put(`${eczam.base}/api/faturalar/${id}`, {
  427 |     data: {
  428 |       tedarikci_ad: 'Birleştirme Deposu',
  429 |       fatura_no: 'BR-1',
  430 |       tarih: '2026-12-10',
  431 |       kdv_haric: 211.5,
  432 |       kdv: 21.15,
  433 |       toplam: 232.65,
  434 |       kalemler: [
  435 |         { urun_adi: 'PAROL 500 MG', barkod: parol.barkod, miktar: 10, mf: 1, birim_fiyat: 14.1, kdv_orani: 10, kdv_tutari: 14.1, tutar: 141 },
  436 |         { urun_adi: 'PAROL 500 MG', barkod: parol.barkod, miktar: 5, mf: 2, birim_fiyat: 14.1, kdv_orani: 10, kdv_tutari: 7.05, tutar: 70.5 }
  437 |       ]
  438 |     }
  439 |   });
  440 | 
  441 |   await page.setViewportSize({ width: 1366, height: 900 });
  442 |   await page.goto(eczam.base + '/#faturalar');
  443 |   await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();
  444 |   await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(2);
  445 | 
  446 |   // Enter: formu gondermeden ayni sutunun alt satirina odaklar
  447 |   await page.locator('#fa-kalemler tbody tr').first().locator('[data-a=miktar]').focus();
  448 |   await page.keyboard.press('Enter');
  449 |   await expect(page.locator('#fa-kalemler tbody tr').nth(1).locator('[data-a=miktar]')).toBeFocused();
  450 | 
  451 |   // Son satirda Enter: yeni bos satir acar
> 452 |   await page.keyboard.press('Enter');
      |                       ^ Error: keyboard.press: Test timeout of 45000ms exceeded.
  453 |   await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(3);
  454 |   await page.locator('#fa-kalemler tbody tr').nth(2).locator('[data-sil]').click();
  455 |   await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(2);
  456 | 
  457 |   // Tek tikla satir birlestirme: miktar (10+5=15), MF (1+2=3), tutar (141+70.5=211.5), KDV (14.1+7.05=21.15)
  458 |   await page.locator('#fa-kalemler tbody tr').nth(1).locator('[data-birlestir]').click();
  459 |   await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(1);
  460 |   const tek = page.locator('#fa-kalemler tbody tr').first();
  461 |   await expect(tek.locator('[data-a=miktar]')).toHaveValue('15');
  462 |   await expect(tek.locator('[data-a=mf]')).toHaveValue('3');
  463 |   await expect(tek.locator('[data-a=tutar]')).toHaveValue('211.5');
  464 |   await expect(tek.locator('[data-a=kdv_tutari]')).toHaveValue('21.15');
  465 | 
  466 |   // Tek tikla satir bolme: 15 adet (3 MF, 211.50 tutar, 21.15 KDV) -> 8+7 adet, 2+1 MF, toplam kurusu kurusuna korunur
  467 |   await tek.locator('[data-bol]').click();
  468 |   await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(2);
  469 |   const ust = page.locator('#fa-kalemler tbody tr').first();
  470 |   const alt = page.locator('#fa-kalemler tbody tr').nth(1);
  471 |   await expect(ust.locator('[data-a=miktar]')).toHaveValue('8');
  472 |   await expect(alt.locator('[data-a=miktar]')).toHaveValue('7');
  473 |   await expect(ust.locator('[data-a=mf]')).toHaveValue('2');
  474 |   await expect(alt.locator('[data-a=mf]')).toHaveValue('1');
  475 |   await expect(alt.locator('[data-a=miktar]')).toBeFocused();
  476 |   const ustTutar = Number(await ust.locator('[data-a=tutar]').inputValue());
  477 |   const altTutar = Number(await alt.locator('[data-a=tutar]').inputValue());
  478 |   const ustKdv = Number(await ust.locator('[data-a=kdv_tutari]').inputValue());
  479 |   const altKdv = Number(await alt.locator('[data-a=kdv_tutari]').inputValue());
  480 |   expect(Math.round((ustTutar + altTutar) * 100) / 100).toBe(211.5);
  481 |   expect(Math.round((ustKdv + altKdv) * 100) / 100).toBe(21.15);
  482 | 
  483 |   // 390 px mobilde tasma yok
  484 |   await page.setViewportSize({ width: 390, height: 844 });
  485 |   const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  486 |   expect(tasma).toBeLessThanOrEqual(4);
  487 |   expect(hatalar).toEqual([]);
  488 | });
  489 | 
```