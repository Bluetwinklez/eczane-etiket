# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: fatura-kontrol.spec.js >> fatura kontrol listesi: telefon genisliginde tasma yok; stoga alinan faturada form kilitli
- Location: e2e\fatura-kontrol.spec.js:69:1

# Error details

```
Error: expect(received).toBe(expected) // Object.is equality

Expected: 201
Received: 409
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
      - button "Hızlı ara Ctrl+K" [ref=e16] [cursor=pointer]:
        - generic [ref=e21]: Hızlı ara
        - generic [ref=e22]: Ctrl+K
      - navigation "Ana menü" [ref=e23]:
        - link "Ana Sayfa" [ref=e24] [cursor=pointer]:
          - /url: "#anasayfa"
        - generic [ref=e30]: Satış
        - link "Satış (POS)" [ref=e31] [cursor=pointer]:
          - /url: "#satis"
        - link "Reçete Oku" [ref=e37] [cursor=pointer]:
          - /url: "#recete-oku"
        - link "Reçete Kontrol" [ref=e42] [cursor=pointer]:
          - /url: "#recete-kontrol"
        - link "Satış İadeleri" [ref=e47] [cursor=pointer]:
          - /url: "#iadeler"
        - link "Kasa Kapanışı" [ref=e52] [cursor=pointer]:
          - /url: "#kasa-kapanisi"
        - link "Hediye Çekleri" [ref=e56] [cursor=pointer]:
          - /url: "#hediye-cekleri"
        - link "Özel Sigorta" [ref=e61] [cursor=pointer]:
          - /url: "#ozel-sigorta"
        - link "Kampanyalar" [ref=e65] [cursor=pointer]:
          - /url: "#kampanyalar"
        - link "Veresiye Defteri" [ref=e70] [cursor=pointer]:
          - /url: "#veresiye"
        - generic [ref=e75]: Stok
        - link "İlaçlar" [ref=e76] [cursor=pointer]:
          - /url: "#ilaclar"
        - link "Stok Hareketleri" [ref=e81] [cursor=pointer]:
          - /url: "#stok"
        - link "Stok Analizi" [ref=e86] [cursor=pointer]:
          - /url: "#stok-analizi"
        - link "Mal Kabul" [ref=e90] [cursor=pointer]:
          - /url: "#mal-kabul"
        - link "Alış Faturaları" [ref=e95] [cursor=pointer]:
          - /url: "#faturalar"
        - link "Siparişler" [ref=e100] [cursor=pointer]:
          - /url: "#siparisler"
        - link "Tedarikçiler" [ref=e106] [cursor=pointer]:
          - /url: "#tedarikciler"
        - link "Stok Sayımı" [ref=e113] [cursor=pointer]:
          - /url: "#sayim"
        - link "Şube Transferleri" [ref=e118] [cursor=pointer]:
          - /url: "#transferler"
        - link "Raf Etiketleri" [ref=e125] [cursor=pointer]:
          - /url: "#etiketler"
        - link "Kalite & Soğuk Zincir" [ref=e131] [cursor=pointer]:
          - /url: "#kalite"
        - link "Depoya İade" [ref=e136] [cursor=pointer]:
          - /url: "#depo-iade"
        - link "İlaç Kartı" [ref=e141] [cursor=pointer]:
          - /url: "#ilac-karti"
        - link "Kategori Gezgini" [ref=e146] [cursor=pointer]:
          - /url: "#gezgin"
        - link "Müstahzar Karşılaştırma" [ref=e150] [cursor=pointer]:
          - /url: "#karsilastir"
        - generic [ref=e154]: Müşteri & Eczacılık
        - link "Müşteriler" [ref=e155] [cursor=pointer]:
          - /url: "#musteriler"
        - link "İlaç Hatırlatmaları" [ref=e162] [cursor=pointer]:
          - /url: "#hatirlatmalar"
        - link "İstek / Eksik Defteri" [ref=e168] [cursor=pointer]:
          - /url: "#istekler"
        - link "Emanet Defteri" [ref=e172] [cursor=pointer]:
          - /url: "#emanetler"
        - link "İlaç Tespit" [ref=e177] [cursor=pointer]:
          - /url: "#ilac-tespit"
        - link "Hesaplamalar" [ref=e182] [cursor=pointer]:
          - /url: "#hesaplamalar"
        - link "Hasta Takibi" [ref=e187] [cursor=pointer]:
          - /url: "#hasta-takip"
        - link "SUT / ICD-10" [ref=e191] [cursor=pointer]:
          - /url: "#sut"
        - link "İTS Defteri" [ref=e197] [cursor=pointer]:
          - /url: "#its"
        - link "ÜTS Defteri" [ref=e202] [cursor=pointer]:
          - /url: "#uts"
        - link "Medula & İTS Bağlantısı" [ref=e206] [cursor=pointer]:
          - /url: "#kamu-baglanti"
        - link "İlaç Etkileşimleri" [ref=e212] [cursor=pointer]:
          - /url: "#etkilesimler"
        - link "Bildirimler / SMS" [ref=e217] [cursor=pointer]:
          - /url: "#bildirimler"
        - generic [ref=e221]: Rapor
        - link "SGK Dönem Kapanışı" [ref=e222] [cursor=pointer]:
          - /url: "#sgk-donem"
        - link "Raporlar" [ref=e227] [cursor=pointer]:
          - /url: "#raporlar"
        - link "Satış Analizi & Hedef" [ref=e232] [cursor=pointer]:
          - /url: "#analiz"
        - link "SGK Mali Kalemler" [ref=e238] [cursor=pointer]:
          - /url: "#sgk-mali"
        - link "Muhasebe" [ref=e244] [cursor=pointer]:
          - /url: "#muhasebe"
        - link "e-Arşiv Faturalar" [ref=e249] [cursor=pointer]:
          - /url: "#e-arsiv"
        - link "Giderler" [ref=e255] [cursor=pointer]:
          - /url: "#giderler"
        - link "Çek / Senet" [ref=e260] [cursor=pointer]:
          - /url: "#cek-senet"
        - link "Banka Mutabakatı" [ref=e266] [cursor=pointer]:
          - /url: "#banka-mutabakati"
        - generic [ref=e270]: Ekip
        - link "Görevler" [ref=e271] [cursor=pointer]:
          - /url: "#gorevler"
        - link "Vardiya Çizelgesi" [ref=e276] [cursor=pointer]:
          - /url: "#vardiya"
        - link "Nöbetçi Takvimi" [ref=e282] [cursor=pointer]:
          - /url: "#nobetler"
        - generic [ref=e288]: Yönetim
        - link "Kullanıcılar" [ref=e289] [cursor=pointer]:
          - /url: "#kullanicilar"
        - link "Şubeler" [ref=e295] [cursor=pointer]:
          - /url: "#subeler"
        - link "Yedekleme" [ref=e301] [cursor=pointer]:
          - /url: "#yedekleme"
        - link "Veri Taşıma" [ref=e305] [cursor=pointer]:
          - /url: "#veri-tasima"
        - link "İşlem Kaydı" [ref=e310] [cursor=pointer]:
          - /url: "#islem-kaydi"
        - link "Sistem Durumu" [ref=e316] [cursor=pointer]:
          - /url: "#sistem"
        - link "Destek / Hata Bildir" [ref=e322] [cursor=pointer]:
          - /url: "#destek"
    - generic [ref=e327]:
      - generic [ref=e328]:
        - button "Menüyü aç" [ref=e329] [cursor=pointer]
        - heading "Alış Faturaları (taranan + e-Fatura)" [level=1] [ref=e332]
        - generic [ref=e333]:
          - button "Bildirim merkezi · 3" [ref=e335] [cursor=pointer]:
            - generic [ref=e340]: "3"
          - button "SY" [ref=e342] [cursor=pointer]
      - main "Alış Faturaları (taranan + e-Fatura)" [active] [ref=e344]:
        - generic [ref=e345]:
          - button "← Faturalar" [ref=e346] [cursor=pointer]
          - heading "Kontrol Deposu · KD-1 Kontrol et" [level=3] [ref=e347]:
            - text: Kontrol Deposu · KD-1
            - generic [ref=e348]: Kontrol et
          - generic [ref=e349]: ✍️ Elle
          - button "Stoğa al" [ref=e350] [cursor=pointer]
          - link "⬇ Excel" [ref=e351] [cursor=pointer]:
            - /url: /api/faturalar/1/excel
          - button "Sil" [ref=e352] [cursor=pointer]
        - generic [ref=e353]:
          - text: Onaydan önce kontrol listesi
          - generic [ref=e354]: 3 madde gözden geçirilecek
          - list [ref=e355]:
            - listitem [ref=e356]:
              - generic [ref=e357]:
                - checkbox "⚠️ Satır toplamları fatura toplamını tutmuyor — kontrol ettiyseniz işaretleyin" [ref=e358]
                - generic [ref=e359]: ⚠️ Satır toplamları fatura toplamını tutmuyor — kontrol ettiyseniz işaretleyin
              - list [ref=e360]:
                - listitem [ref=e361]: "KDV hariç: satırların toplamı 241.00, faturada 300.00 (fark -59.00)"
                - listitem [ref=e362]: "KDV: satırların toplamı 32.10, faturada 30.00 (fark 2.10)"
                - listitem [ref=e363]: "Genel toplam: satırların toplamı 273.10, faturada 330.00 (fark -56.90)"
            - listitem [ref=e364]:
              - generic [ref=e365]:
                - checkbox "⚠️ Olağan dışı KDV oranı ya da tutarı var — kontrol ettiyseniz işaretleyin" [ref=e366]
                - generic [ref=e367]: ⚠️ Olağan dışı KDV oranı ya da tutarı var — kontrol ettiyseniz işaretleyin
              - list [ref=e368]:
                - listitem [ref=e369]: "2. satır (Supradyn Enerji 30 Tb): KDV %18 olağan değil (%0, %1, %10 ya da %20 beklenir)"
            - listitem [ref=e370]:
              - generic [ref=e371]:
                - checkbox "✅ Bu fatura daha önce girilmemiş" [checked] [disabled] [ref=e372]
                - generic [ref=e373]: ✅ Bu fatura daha önce girilmemiş
            - listitem [ref=e374]:
              - generic [ref=e375]:
                - checkbox "⚠️ Katalogdaki bir ürüne bağlı olmayan satır var — kontrol ettiyseniz işaretleyin" [ref=e376]
                - generic [ref=e377]: ⚠️ Katalogdaki bir ürüne bağlı olmayan satır var — kontrol ettiyseniz işaretleyin
              - list [ref=e378]:
                - listitem [ref=e379]:
                  - text: "2. Supradyn Enerji 30 Tb (8699999999990):"
                  - button "🔗 SUPRADYN ENERJİ 30 TABLET" [ref=e380] [cursor=pointer]
                  - button "🔗 Supradyn Energy 30 Tablet" [ref=e381] [cursor=pointer]
            - listitem [ref=e382]:
              - generic [ref=e383]:
                - checkbox "✅ Alış fiyatı değişen ürün yok" [checked] [disabled] [ref=e384]
                - generic [ref=e385]: ✅ Alış fiyatı değişen ürün yok
          - text: Sorunlu maddeleri faturayla karşılaştırıp işaretleyin; işaretlenmeden fatura onaylanamaz.
        - generic [ref=e386]:
          - text: Kontrol edin
          - list [ref=e387]:
            - listitem [ref=e388]: "Satırların KDV hariç toplamı (241,00 TL) fatura toplamından (300,00 TL) farklı. Fark: 59,00 TL."
            - listitem [ref=e389]: "Satırların KDV dahil toplamı (273,10 TL) ödenecek tutardan (330,00 TL) farklı. Fark: 56,90 TL."
        - generic [ref=e391]:
          - generic [ref=e392]:
            - generic [ref=e393]:
              - generic [ref=e394]: Tedarikçi
              - combobox [ref=e395]: Kontrol Deposu
            - generic [ref=e396]:
              - generic [ref=e397]: VKN / TCKN
              - textbox [ref=e398]
            - generic [ref=e399]:
              - generic [ref=e400]: Fatura no
              - textbox [ref=e401]: KD-1
            - generic [ref=e402]:
              - generic [ref=e403]: Tarih
              - textbox [ref=e404]: 2026-12-08
            - generic [ref=e405]:
              - generic [ref=e406]: Vade tarihi
              - textbox "Faturada yazan son ödeme günü; stoğa alınınca tedarikçi cari hesabına bu vadeyle işlenir" [ref=e407]
            - generic [ref=e408]:
              - generic [ref=e409]: Belge tipi
              - combobox "Belge tipi" [ref=e410]:
                - option "Alış faturası" [selected]
                - option "İade faturası"
                - option "Fiyat farkı faturası"
            - generic [ref=e411]:
              - generic [ref=e412]: ETTN
              - textbox [ref=e413]
            - generic [ref=e414]:
              - generic [ref=e415]: Para birimi
              - textbox [ref=e416]: TRY
            - generic [ref=e417]:
              - generic [ref=e418]: KDV hariç
              - spinbutton [ref=e419]: "300"
            - generic [ref=e420]:
              - generic [ref=e421]: İskonto
              - spinbutton [ref=e422]
            - generic [ref=e423]:
              - generic [ref=e424]: KDV
              - spinbutton [ref=e425]: "30"
            - generic [ref=e426]:
              - generic [ref=e427]: Ödenecek toplam
              - spinbutton [ref=e428]: "330"
            - generic [ref=e429]:
              - generic [ref=e430]: Not
              - textbox [ref=e431]
          - generic [ref=e432]:
            - heading "Kalemler (2)" [level=4] [ref=e433]
            - button "⚠️ Yalnız şüpheliler (2)" [ref=e434] [cursor=pointer]
            - button "↑ Şüphelileri üste al" [ref=e435] [cursor=pointer]
          - table [ref=e437]:
            - rowgroup [ref=e438]:
              - row [ref=e439]:
                - columnheader "Ürün" [ref=e440]
                - columnheader "Barkod" [ref=e441]
                - columnheader "Miktar" [ref=e442]
                - columnheader "MF" [ref=e443]
                - columnheader "Birim" [ref=e444]
                - columnheader "Birim fiyat" [ref=e445]
                - columnheader "İsk. %" [ref=e446]
                - columnheader "KDV %" [ref=e447]
                - columnheader "KDV" [ref=e448]
                - columnheader "Tutar" [ref=e449]
                - columnheader [ref=e450]
            - rowgroup [ref=e451]:
              - row [ref=e452]:
                - cell "PAROL 500 MG Katalog Barkod hatalı" [ref=e453]:
                  - combobox [ref=e454]: PAROL 500 MG
                  - generic [ref=e455]:
                    - generic "Katalogdaki ürüne bağlı (barkodla ya da elle)" [ref=e456]: Katalog
                    - generic "Barkod kontrol hanesi geçersiz; OCR okumasını kontrol edin" [ref=e457]: Barkod hatalı
                - cell [ref=e458]:
                  - 'textbox "Barkodu okutun ya da yazın: katalogdaki ürün ve son alış bilgisi dolar" [ref=e459]': "8699504010012"
                - cell [ref=e460]:
                  - spinbutton [ref=e461]: "10"
                - cell [ref=e462]:
                  - spinbutton [ref=e463]
                - cell [ref=e464]:
                  - textbox [ref=e465]
                - cell [ref=e466]:
                  - spinbutton [ref=e467]: "14.1"
                - cell [ref=e468]:
                  - spinbutton [ref=e469]
                - cell [ref=e470]:
                  - spinbutton [ref=e471]: "10"
                - cell [ref=e472]:
                  - spinbutton "otomatik" [ref=e473]: "14.1"
                - cell [ref=e474]:
                  - spinbutton "otomatik" [ref=e475]: "141"
                - cell [ref=e476]:
                  - button "✕" [ref=e477] [cursor=pointer]
                  - button "÷" [ref=e478] [cursor=pointer]
                  - button "↑⊕" [ref=e479] [cursor=pointer]
              - row [ref=e480]:
                - cell "Supradyn Enerji 30 Tb KDV? Barkod hatalı Katalog?" [ref=e481]:
                  - combobox [ref=e482]: Supradyn Enerji 30 Tb
                  - generic [ref=e483]:
                    - generic "KDV oranı (%18) olağan değil" [ref=e484]: KDV?
                    - generic "Barkod kontrol hanesi geçersiz; OCR okumasını kontrol edin" [ref=e485]: Barkod hatalı
                    - generic "Katalogdaki bir ürünle eşleşmedi" [ref=e486]: Katalog?
                - cell [ref=e487]:
                  - 'textbox "Barkodu okutun ya da yazın: katalogdaki ürün ve son alış bilgisi dolar" [ref=e488]': "8699999999990"
                - cell [ref=e489]:
                  - spinbutton [ref=e490]: "1"
                - cell [ref=e491]:
                  - spinbutton [ref=e492]
                - cell [ref=e493]:
                  - textbox [ref=e494]
                - cell [ref=e495]:
                  - spinbutton [ref=e496]: "100"
                - cell [ref=e497]:
                  - spinbutton [ref=e498]
                - cell [ref=e499]:
                  - spinbutton [ref=e500]: "18"
                - cell [ref=e501]:
                  - spinbutton "otomatik" [ref=e502]: "18"
                - cell [ref=e503]:
                  - spinbutton "otomatik" [ref=e504]: "100"
                - cell [ref=e505]:
                  - button "✕" [ref=e506] [cursor=pointer]
                  - button "÷" [ref=e507] [cursor=pointer]
                  - button "↑⊕" [ref=e508] [cursor=pointer]
            - rowgroup [ref=e509]:
              - row [ref=e510]:
                - cell [ref=e511]:
                  - text: "Satırlar: KDV hariç 241,00 TL · KDV 32,10 TL · Toplam 273,10 TL"
                  - button "Toplamları satırlardan doldur" [ref=e512] [cursor=pointer]
          - generic [ref=e513]:
            - button "+ Satır ekle" [ref=e514] [cursor=pointer]
            - text: "Kısayollar: Ctrl+S kaydet · Ctrl+Enter kaydet ve onayla · Alt+N satır ekle · Esc listeye dön (bir alana yazmıyorken)"
            - generic [ref=e515]:
              - button "Kaydet" [ref=e516] [cursor=pointer]
              - button "Kaydet ve onayla" [disabled] [ref=e517]
  - navigation "Hızlı gezinme" [ref=e518]:
    - link "Ana Sayfa" [ref=e519] [cursor=pointer]:
      - /url: "#anasayfa"
    - link "Satış (POS)" [ref=e524] [cursor=pointer]:
      - /url: "#satis"
    - link "İlaçlar" [ref=e529] [cursor=pointer]:
      - /url: "#ilaclar"
    - link "Müşteriler" [ref=e533] [cursor=pointer]:
      - /url: "#musteriler"
    - button "Tüm menü" [ref=e539] [cursor=pointer]
  - button "Yapay zekâ asistanı" [ref=e542] [cursor=pointer]
  - button "Hızlı satış penceresini aç (F9)" [ref=e545] [cursor=pointer]
```

# Test source

```ts
  1   | // Alis faturasi: onaydan once kontrol listesi. Sorunlu maddeler isaretlenmeden "Kaydet ve onayla" kapali;
  2   | // kataloga baglanmayan satir ada gore onerilen urune tek tikla baglanir; stoga alinan faturada "Stoğa al" pasif gorunur.
  3   | const { join } = require('node:path');
  4   | const { mkdirSync } = require('node:fs');
  5   | const { test, expect, girisYap } = require('./yardimcilar');
  6   | 
  7   | const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';
  8   | 
  9   | async function faturaHazirla(page, eczam) {
  10  |   await girisYap(page.request, eczam);
  11  |   const db = eczam.veritabani;
  12  |   const parol = db.prepare("SELECT id, barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  13  |   const urun = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('SUPRADYN ENERJİ 30 TABLET', '8690000000099', 200, 300)").run().lastInsertRowid);
  14  |   const r = await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} });
  15  |   const id = (await r.json()).id;
  16  |   await page.request.put(`${eczam.base}/api/faturalar/${id}`, {
  17  |     data: {
  18  |       tedarikci_ad: 'Kontrol Deposu', fatura_no: 'KD-1', tarih: '2026-12-08', kdv_haric: 300, kdv: 30, toplam: 330,
  19  |       kalemler: [
  20  |         { urun_adi: 'PAROL 500 MG', barkod: parol.barkod, miktar: 10, birim_fiyat: 14.1, kdv_orani: 10, kdv_tutari: 14.1, tutar: 141 },
  21  |         { urun_adi: 'Supradyn Enerji 30 Tb', barkod: '8699999999990', miktar: 1, birim_fiyat: 100, kdv_orani: 18, kdv_tutari: 18, tutar: 100 }
  22  |       ]
  23  |     }
  24  |   });
  25  |   return { id, urun, parol };
  26  | }
  27  | 
  28  | test('fatura kontrol listesi: isaretlenmeden onaylanmaz, satir kataloga baglanir', async ({ page, eczam }) => {
  29  |   const hatalar = [];
  30  |   page.on('pageerror', (e) => hatalar.push(e.message));
  31  |   const { id, urun } = await faturaHazirla(page, eczam);
  32  |   await page.setViewportSize({ width: 1366, height: 900 });
  33  |   await page.goto(eczam.base + '/#faturalar');
  34  |   await page.locator('#fa-liste-kart tbody tr', { hasText: 'KD-1' }).first().click();
  35  |   const kart = page.locator('#fa-kontrol');
  36  |   await expect(kart).toContainText('Onaydan önce kontrol listesi');
  37  |   await expect(kart).toContainText('KDV %18 olağan değil');
  38  |   await expect(kart).toContainText('faturada 300.00');
  39  |   const onay = page.locator('#fa-onayla');
  40  |   await expect(onay).toBeDisabled();
  41  | 
  42  |   // Ada gore oneri: tek tikla bagla
  43  |   await kart.getByRole('button', { name: /SUPRADYN ENERJİ 30 TABLET/ }).click();
  44  |   await expect.poll(() => eczam.veritabani.prepare('SELECT ilac_id FROM fatura_kalemleri WHERE fatura_id = ? AND sira = 2').get(id).ilac_id).toBe(urun);
  45  |   await expect(page.locator('#fa-kontrol')).toContainText('Bütün ürünler katalogdaki bir ürüne bağlı');
  46  |   await expect(page.locator('#fa-kontrol [data-kontrol=katalog]')).toBeChecked();
  47  |   await expect(page.locator('#fa-kalemler tbody tr').nth(1).locator('.badge', { hasText: 'Katalog' })).toBeVisible();
  48  | 
  49  |   if (GORUNTU) {
  50  |     mkdirSync(GORUNTU, { recursive: true });
  51  |     await page.waitForTimeout(700);
  52  |     await page.screenshot({ path: join(GORUNTU, 'fatura-kontrol-1366.png'), fullPage: true });
  53  |   }
  54  | 
  55  |   // Sorunlu maddeler tek tek isaretlenince onay acilir
  56  |   for (const kod of ['toplam', 'kdv', 'fiyat']) {
  57  |     const kutu = page.locator(`#fa-kontrol [data-kontrol=${kod}]`);
  58  |     if (!(await kutu.isChecked())) await kutu.check();
  59  |   }
  60  |   await expect(onay).toBeEnabled();
  61  |   await onay.click();
  62  |   await expect.poll(() => eczam.veritabani.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum).toBe('onaylandi');
  63  |   // Bagli satir kaydederken baglantisini kaybetmez
  64  |   expect(eczam.veritabani.prepare('SELECT ilac_id FROM fatura_kalemleri WHERE fatura_id = ? AND sira = 2').get(id).ilac_id).toBe(urun);
  65  |   await expect(page.locator('#fa-form')).toContainText('Onaylayan:');
  66  |   expect(hatalar).toEqual([]);
  67  | });
  68  | 
  69  | test('fatura kontrol listesi: telefon genisliginde tasma yok; stoga alinan faturada form kilitli', async ({ page, eczam }) => {
  70  |   const { id, parol } = await faturaHazirla(page, eczam);
  71  |   await page.setViewportSize({ width: 390, height: 844 });
  72  |   await page.goto(eczam.base + '/#faturalar');
  73  |   await page.locator('#fa-liste-kart tbody tr', { hasText: 'KD-1' }).first().click();
  74  |   await expect(page.locator('#fa-kontrol')).toContainText('Onaydan önce kontrol listesi');
  75  |   const tasma = await page.locator('#fa-kontrol').evaluate((el) => el.scrollWidth - el.clientWidth);
  76  |   expect(tasma).toBeLessThanOrEqual(1);
  77  |   if (GORUNTU) {
  78  |     mkdirSync(GORUNTU, { recursive: true });
  79  |     await page.waitForTimeout(700);
  80  |     await page.locator('#fa-kontrol').screenshot({ path: join(GORUNTU, 'fatura-kontrol-390.png') });
  81  |   }
  82  | 
  83  |   const mk = await page.request.post(eczam.base + '/api/mal-kabul', { data: { fatura_no: 'KD-1', fatura_tarihi: '2026-12-08', fatura_id: id, kalemler: [{ ilac_id: parol.id, adet: 10, alis_fiyati: 15.51 }] } });
> 84  |   expect(mk.status()).toBe(201);
      |                       ^ Error: expect(received).toBe(expected) // Object.is equality
  85  |   await page.reload();
  86  |   await page.locator('#fa-liste-kart tbody tr', { hasText: 'KD-1' }).first().click();
  87  |   await expect(page.locator('#fa-stok-alindi')).toBeDisabled();
  88  |   await expect(page.locator('#fa-stok-alindi')).toContainText('Stoğa alındı');
  89  |   await expect(page.locator('#fa-stok')).toHaveCount(0);
  90  |   await expect(page.locator('#fa-onayla')).toBeDisabled();
  91  |   await expect(page.locator('#fa-form [data-a=miktar]').first()).toBeDisabled();
  92  | });
  93  | 
  94  | test('faturalar: tedarikci bazinda aylik toplam karti; yil degisir, telefonda kart tasmaz', async ({ page, eczam }) => {
  95  |   const hatalar = [];
  96  |   page.on('pageerror', (e) => hatalar.push(e.message));
  97  |   await girisYap(page.request, eczam);
  98  |   const yil = new Date().getFullYear();
  99  |   for (const [ad, tarih, toplam] of [['Aylık Deposu', `${yil}-02-10`, 120], ['Aylık Deposu', `${yil}-02-20`, 30], ['Diğer Depo', `${yil - 1}-05-05`, 77]]) {
  100 |     const r = await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} });
  101 |     const id = (await r.json()).id;
  102 |     await page.request.put(`${eczam.base}/api/faturalar/${id}`, { data: { tedarikci_ad: ad, fatura_no: ad + tarih, tarih, toplam } });
  103 |   }
  104 |   await page.setViewportSize({ width: 1366, height: 900 });
  105 |   await page.goto(eczam.base + '/#faturalar');
  106 |   const kart = page.locator('#fa-aylik-kart');
  107 |   await kart.locator('summary').click();
  108 |   const satir = kart.locator('tbody tr', { hasText: 'Aylık Deposu' });
  109 |   await expect(satir).toContainText('150,00');
  110 |   await expect(satir).toContainText('2 fatura');
  111 |   await kart.locator('#fa-aylik-yil').selectOption(String(yil - 1));
  112 |   await expect(kart.locator('tbody tr', { hasText: 'Diğer Depo' })).toContainText('77,00');
  113 |   await expect(kart.locator('tbody tr', { hasText: 'Aylık Deposu' })).toHaveCount(0);
  114 |   if (GORUNTU) {
  115 |     mkdirSync(GORUNTU, { recursive: true });
  116 |     await kart.screenshot({ path: join(GORUNTU, 'fatura-aylik-1366.png') });
  117 |   }
  118 |   await page.setViewportSize({ width: 390, height: 844 });
  119 |   await page.reload();
  120 |   await page.locator('#fa-aylik-kart summary').click();
  121 |   await expect(page.locator('#fa-aylik table')).toBeVisible();
  122 |   const tasma = await page.locator('#fa-aylik-kart').evaluate((el) => el.scrollWidth - el.clientWidth);
  123 |   expect(tasma).toBeLessThanOrEqual(1);
  124 |   expect(hatalar).toEqual([]);
  125 | });
  126 | 
  127 | test('fatura ayrintisi klavye kisayollari: Alt+N satir ekler, Ctrl+S kaydeder, Esc listeye doner', async ({ page, eczam }) => {
  128 |   await girisYap(page.request, eczam);
  129 |   const r = await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} });
  130 |   const id = (await r.json()).id;
  131 |   await page.request.put(`${eczam.base}/api/faturalar/${id}`, { data: { tedarikci_ad: 'Kısayol Deposu', fatura_no: 'KS-1', tarih: '2026-12-08', kalemler: [{ urun_adi: 'İLK SATIR', miktar: 1, tutar: 10 }] } });
  132 |   await page.setViewportSize({ width: 1366, height: 900 });
  133 |   await page.goto(eczam.base + '/#faturalar');
  134 |   await page.locator('#fa-liste-kart tbody tr', { hasText: 'KS-1' }).first().click();
  135 |   const form = page.locator('#fa-form');
  136 |   await expect(form).toBeVisible();
  137 |   await expect(page.locator('#fa-kisayollar')).toContainText('Ctrl+S');
  138 |   await form.locator('[name=notlar]').click();
  139 |   await page.keyboard.press('Alt+n');
  140 |   await expect(form.locator('#fa-kalemler tbody tr')).toHaveCount(2);
  141 |   await form.locator('#fa-kalemler tbody tr').nth(1).locator('[data-a=urun_adi]').fill('KISAYOL SATIRI');
  142 |   await page.keyboard.press('Control+s');
  143 |   await expect.poll(() => eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM fatura_kalemleri WHERE fatura_id = ?').get(id).n).toBe(2);
  144 |   // Alana yazarken Esc listeye dondurmez
  145 |   await page.locator('#fa-form [name=notlar]').click();
  146 |   await page.keyboard.press('Escape');
  147 |   await expect(page.locator('#fa-form')).toBeVisible();
  148 |   await page.locator('#fa-form h4').click();
  149 |   await page.keyboard.press('Escape');
  150 |   await expect(page.locator('#fa-liste-kart')).toBeVisible();
  151 | });
  152 | 
```