# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: fatura-yerel-ocr.spec.js >> bir kuruşluk fatura toplamı farkı ayrıntıda görünür
- Location: e2e\fatura-yerel-ocr.spec.js:58:1

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByText(/KDV hariç toplamı .*Fark: 0,01 TL/)
Expected: visible
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByText(/KDV hariç toplamı .*Fark: 0,01 TL/) with timeout 5000ms
  - waiting for getByText(/KDV hariç toplamı .*Fark: 0,01 TL/)

```

```yaml
- link "Ana içeriğe geç":
  - /url: "#content"
- complementary:
  - heading "Eczam Programı" [level=2]
  - group "Sistem durumu": "Medula: kapalı · İTS: kapalı Soğuk zincir: ölçüm yok"
  - navigation "Ana menü":
    - link "Ana Sayfa":
      - /url: "#anasayfa"
    - text: Satış
    - link "Satış (POS)":
      - /url: "#satis"
    - link "Reçete Oku":
      - /url: "#recete-oku"
    - link "Reçete Kontrol":
      - /url: "#recete-kontrol"
    - link "Satış İadeleri":
      - /url: "#iadeler"
    - link "Kasa Kapanışı":
      - /url: "#kasa-kapanisi"
    - link "Hediye Çekleri":
      - /url: "#hediye-cekleri"
    - link "Özel Sigorta":
      - /url: "#ozel-sigorta"
    - link "Kampanyalar":
      - /url: "#kampanyalar"
    - link "Veresiye Defteri":
      - /url: "#veresiye"
    - text: Stok
    - link "İlaçlar":
      - /url: "#ilaclar"
    - link "Stok Hareketleri":
      - /url: "#stok"
    - link "Stok Analizi":
      - /url: "#stok-analizi"
    - link "Mal Kabul":
      - /url: "#mal-kabul"
    - link "Alış Faturaları":
      - /url: "#faturalar"
    - link "Siparişler":
      - /url: "#siparisler"
    - link "Tedarikçiler":
      - /url: "#tedarikciler"
    - link "Stok Sayımı":
      - /url: "#sayim"
    - link "Şube Transferleri":
      - /url: "#transferler"
    - link "Raf Etiketleri":
      - /url: "#etiketler"
    - link "Kalite & Soğuk Zincir":
      - /url: "#kalite"
    - link "Depoya İade":
      - /url: "#depo-iade"
    - link "İlaç Kartı":
      - /url: "#ilac-karti"
    - link "Kategori Gezgini":
      - /url: "#gezgin"
    - link "Müstahzar Karşılaştırma":
      - /url: "#karsilastir"
    - text: Müşteri & Eczacılık
    - link "Müşteriler":
      - /url: "#musteriler"
    - link "İlaç Hatırlatmaları":
      - /url: "#hatirlatmalar"
    - link "İstek / Eksik Defteri":
      - /url: "#istekler"
    - link "Emanet Defteri":
      - /url: "#emanetler"
    - link "İlaç Tespit":
      - /url: "#ilac-tespit"
    - link "Hesaplamalar":
      - /url: "#hesaplamalar"
    - link "Hasta Takibi":
      - /url: "#hasta-takip"
    - link "SUT / ICD-10":
      - /url: "#sut"
    - link "İTS Defteri":
      - /url: "#its"
    - link "ÜTS Defteri":
      - /url: "#uts"
    - link "Medula & İTS Bağlantısı":
      - /url: "#kamu-baglanti"
    - link "İlaç Etkileşimleri":
      - /url: "#etkilesimler"
    - link "Bildirimler / SMS":
      - /url: "#bildirimler"
    - text: Rapor
    - link "SGK Dönem Kapanışı":
      - /url: "#sgk-donem"
    - link "Raporlar":
      - /url: "#raporlar"
    - link "Satış Analizi & Hedef":
      - /url: "#analiz"
    - link "SGK Mali Kalemler":
      - /url: "#sgk-mali"
    - link "Muhasebe":
      - /url: "#muhasebe"
    - link "e-Arşiv Faturalar":
      - /url: "#e-arsiv"
    - link "Giderler":
      - /url: "#giderler"
    - link "Çek / Senet":
      - /url: "#cek-senet"
    - link "Banka Mutabakatı":
      - /url: "#banka-mutabakati"
    - text: Ekip
    - link "Görevler":
      - /url: "#gorevler"
    - link "Vardiya Çizelgesi":
      - /url: "#vardiya"
    - link "Nöbetçi Takvimi":
      - /url: "#nobetler"
    - text: Yönetim
    - link "Kullanıcılar":
      - /url: "#kullanicilar"
    - link "Şubeler":
      - /url: "#subeler"
    - link "Yedekleme":
      - /url: "#yedekleme"
    - link "Veri Taşıma":
      - /url: "#veri-tasima"
    - link "İşlem Kaydı":
      - /url: "#islem-kaydi"
    - link "Sistem Durumu":
      - /url: "#sistem"
    - link "Destek / Hata Bildir":
      - /url: "#destek"
  - button "Menüyü daralt" [expanded]: Daralt
- heading "Alış Faturaları (taranan + e-Fatura)" [level=1]
- 'button "Ara: ilaç, barkod, müşteri, sayfa… Ctrl+K"'
- link "+ Yeni Satış F2":
  - /url: "#satis"
- button "Gündüz / Gece Teması"
- button "Bildirim merkezi · 3": "3"
- button "Sistem Yöneticisi admin SY"
- main "Alış Faturaları (taranan + e-Fatura)":
  - button "🧾 Faturalar"
  - button "🏭 Depo karşılaştırma"
  - button "📑 Ekstre karşılaştır"
  - text: Başlangıç
  - textbox "Başlangıç": 2026-12-01
  - text: Bitiş
  - textbox "Bitiş": 2026-12-16
  - text: Durum
  - combobox "Durum":
    - option "Tüm durumlar" [selected]
    - option "Onay bekleyen (hepsi)"
    - option "Kontrol edilecek"
    - option "Okunuyor"
    - option "Okunamadı"
    - option "Okundu"
    - option "Onaylandı (stoğa alınmadı)"
    - option "Stoğa alındı"
  - text: Belge tipi
  - combobox "Belge tipi":
    - option "Tümü" [selected]
    - option "Alış faturası"
    - option "İade faturası"
    - option "Fiyat farkı faturası"
  - text: Tedarikçi
  - combobox "Tedarikçi":
    - option "Tümü" [selected]
    - option "DENEME ECZA DEPOSU (1)"
  - text: Ara
  - textbox "Ara":
    - /placeholder: Tedarikçi, fatura no, VKN, ürün ya da barkod
  - link "⬇ Excel'e aktar":
    - /url: /api/faturalar/excel?bas=2026-12-01&bit=2026-12-16&sirala=tarih&yon=azalan
  - link "CSV":
    - /url: /api/faturalar/csv?bas=2026-12-01&bit=2026-12-16&sirala=tarih&yon=azalan
  - text: Fotoğraf / PDF yükle
  - button "✍️ Elle fatura gir"
  - button "Depodan fatura al"
  - text: e-Fatura XML Fatura
  - heading "1" [level=2]
  - text: Toplam (KDV dahil)
  - heading "110,01 TL" [level=2]
  - text: KDV
  - heading "10,00 TL" [level=2]
  - text: Onay bekleyen
  - heading "1" [level=2]
  - text: Okunamayan
  - heading "0" [level=2]
  - text: Stoğa alınan
  - heading "0" [level=2]
  - paragraph: Telefonda Fatura Tara ile çektiğiniz ya da buraya sürükleyip bıraktığınız fatura fotoğrafları yapay zekayla okunup tabloya dökülür. Küçük resme tıklayınca fatura büyük açılır; satıra tıklayınca kalemler açılır. Excel ve CSV, ekranda süzdüğünüz faturaları aynı sırayla aktarır.
  - table:
    - rowgroup:
      - row "Görüntü Tarih ▼ Tedarikçi Fatura no Kalem KDV hariç KDV Toplam Durum":
        - columnheader "Görüntü"
        - columnheader "Tarih ▼":
          - button "Tarih ▼"
        - columnheader "Tedarikçi":
          - button "Tedarikçi"
        - columnheader "Fatura no":
          - button "Fatura no"
        - columnheader "Kalem":
          - button "Kalem"
        - columnheader "KDV hariç":
          - button "KDV hariç"
        - columnheader "KDV":
          - button "KDV"
        - columnheader "Toplam":
          - button "Toplam"
        - columnheader "Durum":
          - button "Durum"
    - rowgroup:
      - row "DENEME ECZA DEPOSU KRS2026000000001 küçük resim 08.12.2026 📷 Fotoğraf DENEME ECZA DEPOSU KRS2026000000001 1 100,01 TL 10,00 TL 110,01 TL Kontrol et":
        - cell "DENEME ECZA DEPOSU KRS2026000000001 küçük resim":
          - button "DENEME ECZA DEPOSU KRS2026000000001 küçük resim":
            - img "DENEME ECZA DEPOSU KRS2026000000001 küçük resim"
        - cell "08.12.2026 📷 Fotoğraf"
        - cell "DENEME ECZA DEPOSU"
        - cell "KRS2026000000001"
        - cell "1"
        - cell "100,01 TL"
        - cell "10,00 TL"
        - cell "110,01 TL"
        - cell "Kontrol et"
  - group: 📅 Tedarikçi bazında aylık toplam
- button "Yapay zekâ asistanı"
- button "Hızlı satış penceresini aç (F9)": Hızlı satış
```

# Test source

```ts
  1   | /* global document, window -- page.evaluate ve addInitScript icindeki kod tarayicida calisir */
  2   | // Alis faturalari: yapay zeka kapaliyken tarayicida yerel OCR ile okuma, satir guven bayraklari,
  3   | // supheli satirlari suzme/uste alma ve masaustu + 390 px mobil gorunum kontrolu.
  4   | const PDFDocument = require('pdfkit');
  5   | const { test, expect, girisYap } = require('./yardimcilar');
  6   | 
  7   | function parolaliPdfUret() {
  8   |   return new Promise((resolve, reject) => {
  9   |     const doc = new PDFDocument({
  10  |       userPassword: 'gizli',
  11  |       ownerPassword: 'sahip'
  12  |     });
  13  |     const parcalar = [];
  14  |     doc.on('data', (parca) => parcalar.push(parca));
  15  |     doc.on('end', () => resolve(Buffer.concat(parcalar)));
  16  |     doc.on('error', reject);
  17  |     doc.text('DENEME PAROLALI FATURA');
  18  |     doc.end();
  19  |   });
  20  | }
  21  | 
  22  | async function ornekFaturaGorseli(page, etiket = '') {
  23  |   return page.evaluate((ek) => {
  24  |     const c = document.createElement('canvas');
  25  |     c.width = 600;
  26  |     c.height = 840;
  27  |     const g = c.getContext('2d');
  28  |     g.fillStyle = '#ffffff';
  29  |     g.fillRect(0, 0, 600, 840);
  30  |     g.fillStyle = '#111111';
  31  |     g.font = '24px sans-serif';
  32  |     g.fillText('ANADOLU ECZA DEPOSU' + (ek ? ` ${ek}` : ''), 40, 80);
  33  |     g.fillText('1 PAROL 500 MG 8699546090115 10 KUTU 14,10 %10 14,10 141,00', 40, 160);
  34  |     return [c.toDataURL('image/jpeg', 0.85)];
  35  |   }, etiket);
  36  | }
  37  | 
  38  | test('gerçek yerel OCR tarayıcıda sentetik faturanın numarasını okur', async ({ page, eczam }) => {
  39  |   await girisYap(page.request, eczam);
  40  |   await page.goto(eczam.base + '/mobil/#/fatura-tara');
  41  |   const metin = await page.evaluate(async () => {
  42  |     const tuval = document.createElement('canvas');
  43  |     tuval.width = 1200;
  44  |     tuval.height = 350;
  45  |     const c = tuval.getContext('2d');
  46  |     c.fillStyle = '#fff';
  47  |     c.fillRect(0, 0, tuval.width, tuval.height);
  48  |     c.fillStyle = '#000';
  49  |     await document.fonts.load('700 76px Manrope');
  50  |     c.font = '700 76px Manrope';
  51  |     c.fillText('DENEME FATURA', 90, 100);
  52  |     c.fillText('Fatura No: 567891', 90, 210);
  53  |     return window.FaturaOCR.oku([tuval.toDataURL('image/png')]);
  54  |   });
  55  |   expect(metin).toMatch(/Fatura\s+No\s*:\s*567891\b/i);
  56  | });
  57  | 
  58  | test('bir kuruşluk fatura toplamı farkı ayrıntıda görünür', async ({ page, eczam }) => {
  59  |   await girisYap(page.request, eczam);
  60  |   const sayfalar = await ornekFaturaGorseli(page);
  61  |   const fiyatMetni = [
  62  |     'DENEME ECZA DEPOSU',
  63  |     'Fatura No: KRS2026000000001',
  64  |     'Fatura Tarihi: 08.12.2026',
  65  |     '1 DENEME URUN 8699999999991 5 KUTU 20,00 %0 %10 10,00 100,00',
  66  |     'Mal Hizmet Toplam Tutarı: 100,01 TL',
  67  |     'Hesaplanan KDV: 10,00 TL',
  68  |     'Ödenecek Tutar: 110,01 TL'
  69  |   ].join('\n');
  70  |   const yanit = await page.request.post(eczam.base + '/api/faturalar', {
  71  |     data: { sayfalar, okuma: 'yerel', ocr_metin: fiyatMetni }
  72  |   });
  73  |   expect(yanit.status()).toBe(201);
  74  |   const fatura = await yanit.json();
  75  |   expect(fatura.durum).toBe('kontrol');
  76  |   await page.goto(eczam.base + '/#faturalar');
  77  |   await page.locator(`#fa-liste-kart tbody tr[data-id="${fatura.id}"]`).click();
> 78  |   await expect(page.getByText(/KDV hariç toplamı .*Fark: 0,01 TL/)).toBeVisible();
      |                                                                     ^ Error: expect(locator).toBeVisible() failed
  79  |   await expect(page.getByText(/ödenecek tutardan .*Fark: 0,01 TL/)).toBeVisible();
  80  | });
  81  | 
  82  | test('fatura yerel OCR: AI kapaliyken okur, guven bayraklarini gosterir ve tasmaz', async ({ page, eczam }) => {
  83  |   const hatalar = [];
  84  |   page.on('pageerror', (e) => hatalar.push(e.message));
  85  | 
  86  |   const oncekiAnahtar = process.env.ANTHROPIC_API_KEY;
  87  |   delete process.env.ANTHROPIC_API_KEY;
  88  | 
  89  |   try {
  90  |     await girisYap(page.request, eczam);
  91  |     const parol = eczam.veritabani.prepare("SELECT id FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  92  |     const gecerliBarkod = '1234567890128';
  93  |     eczam.veritabani.prepare('UPDATE ilaclar SET barkod = ? WHERE id = ?').run(gecerliBarkod, parol.id);
  94  |     const sayfalar = await ornekFaturaGorseli(page);
  95  | 
  96  |     const ekle = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar } });
  97  |     expect(ekle.status()).toBe(201);
  98  |     const eklendi = await ekle.json();
  99  |     const { id } = eklendi;
  100 |     expect(eklendi.durum).toBe('bekliyor');
  101 | 
  102 |     const sahteMetin = [
  103 |       'ANADOLU ECZA DEPOSU A.S.',
  104 |       'VKN: 1234567890',
  105 |       'Fatura No: YRL2026000000101',
  106 |       'Fatura Tarihi: 08.12.2026',
  107 |       `1 PAROL 500 MG 20 TABLET ${gecerliBarkod} 10 KUTU 14,10 %0 %10 14,10 141,00`,
  108 |       '2 ŞÜPHELİ ÜRÜN 1234567890129 5 KUTU 20,00 %0 %18 9,00 50,00',
  109 |       'Mal Hizmet Toplam Tutarı: 191,00 TL',
  110 |       'Hesaplanan KDV: 23,10 TL',
  111 |       'Ödenecek Tutar: 214,10 TL'
  112 |     ].join('\n');
  113 | 
  114 |     await page.addInitScript((metin) => {
  115 |       window.Tesseract = {
  116 |         createWorker: async () => ({
  117 |           recognize: async () => ({ data: { text: metin } }),
  118 |           terminate: async () => {}
  119 |         })
  120 |       };
  121 |     }, sahteMetin);
  122 | 
  123 |     await page.setViewportSize({ width: 1366, height: 900 });
  124 |     await page.goto(eczam.base + '/#faturalar');
  125 |     await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();
  126 | 
  127 |     const yerelBtn = page.locator('#fa-yerel-oku');
  128 |     await expect(yerelBtn).toBeVisible();
  129 |     await yerelBtn.click();
  130 | 
  131 |     await expect.poll(() => eczam.veritabani.prepare('SELECT okuyan FROM faturalar WHERE id = ?').get(id).okuyan).toBe('yerel-ocr');
  132 |     await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(2);
  133 |     await expect(page.locator('.form-ipucu', { hasText: 'okuyan: yerel-ocr' })).toBeVisible();
  134 | 
  135 |     const temizSatir = page.locator('#fa-kalemler tbody tr').nth(0);
  136 |     const supheliSatir = page.locator('#fa-kalemler tbody tr').nth(1);
  137 |     await expect(temizSatir).toHaveAttribute('data-guven', 'yuksek');
  138 |     await expect(supheliSatir).toHaveAttribute('data-guven', 'dusuk');
  139 |     await expect(supheliSatir).toHaveClass(/fa-satir-dusuk/);
  140 |     await expect(supheliSatir.locator('.fa-bayrak').first()).toBeVisible();
  141 |     await expect(supheliSatir.getByText('Barkod hatalı', { exact: true })).toBeVisible();
  142 | 
  143 |     // Suphelileri uste al: dusuk guvenli satir ilk siraya gelir
  144 |     await page.locator('#fa-supheli-uste').click();
  145 |     await expect(page.locator('#fa-kalemler tbody tr').first()).toHaveAttribute('data-guven', 'dusuk');
  146 | 
  147 |     // Yalniz supheliler suzgeci: yuksek guvenli satir gizlenir, tekrar tiklaninca geri gelir
  148 |     await page.locator('#fa-supheli-suz').click();
  149 |     await expect(page.locator('#fa-kalemler tbody tr[data-guven="yuksek"]')).toBeHidden();
  150 |     await expect(page.locator('#fa-kalemler tbody tr[data-guven="dusuk"]')).toBeVisible();
  151 |     await page.locator('#fa-supheli-suz').click();
  152 |     await expect(page.locator('#fa-kalemler tbody tr[data-guven="yuksek"]')).toBeVisible();
  153 | 
  154 |     // 390 px telefonda yatay tasma olmamali
  155 |     await page.setViewportSize({ width: 390, height: 844 });
  156 |     const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  157 |     expect(tasma).toBeLessThanOrEqual(4);
  158 |     expect(hatalar).toEqual([]);
  159 |   } finally {
  160 |     if (oncekiAnahtar === undefined) delete process.env.ANTHROPIC_API_KEY;
  161 |     else process.env.ANTHROPIC_API_KEY = oncekiAnahtar;
  162 |   }
  163 | });
  164 | 
  165 | test('parola korumalı PDF seçildiğinde uyarı gösterir ve fatura kaydı eklemez', async ({ page, eczam }) => {
  166 |   await girisYap(page.request, eczam);
  167 |   const oncekiSayi = eczam.veritabani.prepare('SELECT COUNT(*) AS sayi FROM faturalar').get().sayi;
  168 | 
  169 |   await page.setViewportSize({ width: 1366, height: 900 });
  170 |   await page.goto(eczam.base + '/#faturalar');
  171 | 
  172 |   const pdfBuffer = await parolaliPdfUret();
  173 |   await page.locator('#fa-foto').setInputFiles({
  174 |     name: 'parolali-fatura.pdf',
  175 |     mimeType: 'application/pdf',
  176 |     buffer: pdfBuffer
  177 |   });
  178 | 
```