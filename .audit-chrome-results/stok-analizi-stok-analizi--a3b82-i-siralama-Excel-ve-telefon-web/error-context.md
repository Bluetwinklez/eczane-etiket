# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: stok-analizi.spec.js >> stok analizi ekrani: suzgec kartlari, SKT takibi, siralama, Excel ve telefon
- Location: e2e\stok-analizi.spec.js:18:1

# Error details

```
Error: expect(locator).toContainText(expected) failed

Locator: locator('#sa-kartlar')
Expected substring: "Satmayan"
Received string:    ""
Timeout: 5000ms

Call log:
  - Expect "toContainText" locator('#sa-kartlar') with timeout 5000ms
  - waiting for locator('#sa-kartlar')
    10 × locator resolved to <div id="sa-kartlar" class="kpi-satir"></div>
       - unexpected value ""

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
- heading "Stok Analizi (çok satan, satmayan, SKT)" [level=1]
- 'button "Ara: ilaç, barkod, müşteri, sayfa… Ctrl+K"'
- link "+ Yeni Satış F2":
  - /url: "#satis"
- button "Gündüz / Gece Teması"
- button "Bildirim merkezi · 3": "3"
- button "Sistem Yöneticisi admin SY"
- main "Stok Analizi (çok satan, satmayan, SKT)":
  - text: Dönem
  - combobox "Dönem":
    - option "Son 30 gün" [selected]
    - option "Son 60 gün"
    - option "Son 90 gün"
    - option "Son 180 gün"
    - option "Son 365 gün"
  - button "Ürünler"
  - button "SKT takibi"
  - button "Kategori / Tedarikçi"
  - link "⬇ Excel'e aktar":
    - /url: /api/stok-analizi/excel?gun=30
  - paragraph: Satış hızı seçilen dönemin net satışından (stoğa alınan iadeler düşülür) hesaplanır. "Kaç gün yeter" ve SKT tahminleri geçmiş hıza dayanır; kesin değildir.
  - searchbox "Listede ara"
  - text: Hesaplanıyor…
  - status
  - button "Daha fazla göster" [disabled]
- button "Yapay zekâ asistanı"
- button "Hızlı satış penceresini aç (F9)": Hızlı satış
```

# Test source

```ts
  1   | /* global document, getComputedStyle -- page.evaluate icindeki kod tarayicida calisir */
  2   | // Stok Analizi ekrani: kartlar suzgec olarak calisir, SKT sekmesi partileri gosterir, siralama ve arama,
  3   | // Excel baglantisi donemi izler; telefon genisliginde yatay tasma olmaz.
  4   | const { join } = require('node:path');
  5   | const { mkdirSync } = require('node:fs');
  6   | const { test, expect, girisYap } = require('./yardimcilar');
  7   | // SKT gunu eczanenin yerel gunune gore kurulur: gece 00:00-03:00 arasi UTC gunu bir gun geride kalir
  8   | const { yerelGun } = require('../server/zaman');
  9   | 
  10  | const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';
  11  | async function goruntu(page, ad) {
  12  |   if (!GORUNTU) return;
  13  |   mkdirSync(GORUNTU, { recursive: true });
  14  |   await page.waitForTimeout(700);
  15  |   await page.screenshot({ path: join(GORUNTU, ad), fullPage: true });
  16  | }
  17  | 
  18  | test('stok analizi ekrani: suzgec kartlari, SKT takibi, siralama, Excel ve telefon', async ({ page, eczam }) => {
  19  |   const hatalar = [];
  20  |   page.on('pageerror', (e) => hatalar.push(e.message));
  21  |   const vt = eczam.veritabani;
  22  |   const urun = (ad, stok, alis) => {
  23  |     const id = Number(vt.prepare('INSERT INTO ilaclar (ad, alis_fiyati, satis_fiyati) VALUES (?, ?, ?)').run(ad, alis, alis * 2).lastInsertRowid);
  24  |     vt.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?)').run(id, stok);
  25  |     return id;
  26  |   };
  27  |   const hizli = urun('E2E HIZLI GIDEN', 4, 10);
  28  |   urun('E2E RAFTA BEKLEYEN', 40, 2500);
  29  |   const skt = urun('E2E MIADI YAKIN', 30, 3);
  30  |   for (const [id, adet] of [[hizli, 60], [skt, 30]]) {
  31  |     const sid = Number(vt.prepare("INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, tarih) VALUES (1, ?, ?, datetime('now', '-2 days'))").run(adet * 10, adet * 10).lastInsertRowid);
  32  |     vt.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, ?, ?, 10, 5, ?)').run(sid, id, 'x', adet, adet * 10);
  33  |   }
  34  |   vt.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, 1, 'P-YAKIN', ?, 20, 20)").run(skt, yerelGun(10));
  35  | 
  36  |   await girisYap(page.request, eczam);
  37  |   await page.setViewportSize({ width: 1366, height: 860 });
  38  |   await page.goto(eczam.base + '/#stok-analizi');
> 39  |   await expect(page.locator('#sa-kartlar')).toContainText('Satmayan');
      |                                             ^ Error: expect(locator).toContainText(expected) failed
  40  |   await expect(page.locator('#sa-icerik')).toContainText('E2E HIZLI GIDEN');
  41  |   await goruntu(page, 'stok-analizi.png');
  42  | 
  43  |   // Kart = suzgec
  44  |   await page.locator('#sa-kartlar [data-suz="satmayan"]').click();
  45  |   await expect(page.locator('#sa-icerik')).toContainText('E2E RAFTA BEKLEYEN');
  46  |   await expect(page.locator('#sa-icerik')).not.toContainText('E2E HIZLI GIDEN');
  47  |   await page.locator('#sa-kartlar [data-suz="bitecek"]').click();
  48  |   await expect(page.locator('#sa-icerik tbody')).toContainText('E2E HIZLI GIDEN');
  49  |   await expect(page.locator('#sa-icerik tbody')).not.toContainText('E2E RAFTA BEKLEYEN');
  50  | 
  51  |   // Arama ve siralama
  52  |   await page.locator('#sa-icerik [data-suz=""]').click();
  53  |   await page.locator('#sa-ara').fill('rafta');
  54  |   const satirlar = page.locator('#sa-icerik tbody tr');
  55  |   await expect(satirlar).toHaveText([/E2E RAFTA BEKLEYEN/]);
  56  |   await page.locator('#sa-ara').fill('');
  57  |   await expect(satirlar.filter({ hasText: 'E2E MIADI YAKIN' })).toBeVisible();
  58  |   await page.locator('[data-sira="stok_degeri"]').click();
  59  |   await expect(satirlar.first()).toContainText('E2E RAFTA BEKLEYEN');
  60  | 
  61  |   // SKT takibi. Aramaya yazip hemen sekme degistirilince gecikmeli arama urun listesini SKT tablosunun ustune cizmez
  62  |   await page.locator('#sa-ara').fill('e2e');
  63  |   await page.locator('[data-sekme="skt"]').click();
  64  |   const satir = page.locator('#sa-icerik tr', { hasText: 'P-YAKIN' });
  65  |   await expect(satir).toContainText('E2E MIADI YAKIN');
  66  |   await expect(satir).toContainText('10 gün');
  67  |   await expect(satir).toContainText('depoya iade');
  68  |   await goruntu(page, 'stok-analizi-skt.png');
  69  | 
  70  |   // Donem degisince Excel baglantisi izler
  71  |   await page.locator('#sa-gun').selectOption('90');
  72  |   await expect(page.locator('#sa-excel')).toHaveAttribute('href', /gun=90/);
  73  |   const indir = page.waitForEvent('download');
  74  |   await page.locator('#sa-excel').click();
  75  |   expect((await indir).suggestedFilename()).toMatch(/^stok-analizi-90-gun-.*\.xlsx$/);
  76  | 
  77  |   // Urun adina tiklayinca ilac karti acilir
  78  |   await page.locator('[data-sekme="urun"]').click();
  79  |   await page.locator('#sa-icerik [data-kart]', { hasText: 'E2E HIZLI GIDEN' }).click();
  80  |   await expect(page).toHaveURL(/#ilac-karti/);
  81  | 
  82  |   // Telefon genisligi
  83  |   await page.goto(eczam.base + '/#stok-analizi');
  84  |   await page.setViewportSize({ width: 390, height: 844 });
  85  |   await expect(page.locator('#sa-icerik')).toContainText('E2E HIZLI GIDEN');
  86  |   await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  87  |   await goruntu(page, 'stok-analizi-telefon.png');
  88  |   expect(hatalar).toEqual([]);
  89  | });
  90  | 
  91  | test('stok analizi: siralanabilen sutun basliklari diger basliklarla ayni yazi bicimindedir', async ({ page, eczam }) => {
  92  |   await girisYap(page.request, eczam);
  93  |   await page.setViewportSize({ width: 1366, height: 820 });
  94  |   await page.goto(eczam.base + '/#stok-analizi');
  95  |   const dugme = page.locator('th .fa-sirala').first();
  96  |   await expect(dugme).toBeVisible();
  97  |   // Tarayici dugmeye text-transform: none verir; baslik buyuk harfliyse dugme de oyle gorunmeli
  98  |   const [th, btn] = await dugme.evaluate((b) => [getComputedStyle(b.closest('th')).textTransform, getComputedStyle(b).textTransform]);
  99  |   expect(btn).toBe(th);
  100 | });
  101 | 
  102 | test('stok analizi: bitecek urunlerden siparis onerisi Siparisler penceresinde acilir, taslak olusur', async ({ page, eczam }) => {
  103 |   const hatalar = [];
  104 |   page.on('pageerror', (e) => hatalar.push(e.message));
  105 |   await girisYap(page.request, eczam);
  106 |   const db = eczam.veritabani;
  107 |   const id = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('SİPARİŞ DENEME 20 TB', '8690000777001', 10, 15)").run().lastInsertRowid);
  108 |   db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 2)').run(id);
  109 |   const sid = Number(db.prepare("INSERT INTO satislar (sube_id, ara_toplam, indirim_tutari, toplam_tutar, tarih) VALUES (1, 300, 0, 300, datetime('now', '-3 days'))").run().lastInsertRowid);
  110 |   db.prepare("INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, 'SİPARİŞ DENEME 20 TB', 30, 10, 10, 300)").run(sid, id);
  111 |   const tedarikci = db.prepare('SELECT id, firma_adi FROM tedarikciler ORDER BY id LIMIT 1').get();
  112 | 
  113 |   await page.setViewportSize({ width: 1366, height: 900 });
  114 |   await page.goto(eczam.base + '/#stok-analizi');
  115 |   await page.locator('#sa-icerik [data-suz="bitecek"]').click();
  116 |   await expect(page.locator('#sa-icerik')).toContainText('SİPARİŞ DENEME 20 TB');
  117 |   await page.locator('#sa-siparis').click();
  118 |   const pencere = page.locator('.modal');
  119 |   await expect(pencere).toContainText("Stok Analizi'nden");
  120 |   // 30 gunde 30 satis, stok 2 → 30 gun icin 28
  121 |   const satir = pencere.locator('tr', { hasText: 'SİPARİŞ DENEME 20 TB' });
  122 |   await expect(satir.locator('.os-adet')).toHaveValue('28');
  123 |   const grup = pencere.locator('[data-grup]', { hasText: 'SİPARİŞ DENEME 20 TB' });
  124 |   await grup.locator('.os-ted').selectOption(String(tedarikci.id));
  125 |   await grup.locator('.os-grup').check();
  126 |   await pencere.locator('#os-olustur').click();
  127 |   await expect.poll(() => db.prepare('SELECT k.istenen_adet FROM siparis_kalemleri k WHERE k.ilac_id = ?').get(id)?.istenen_adet).toBe(28);
  128 |   expect(hatalar).toEqual([]);
  129 | });
  130 | 
  131 | test('ana sayfa: yonetici "Yapilacaklar"da stok durumu satirini gorur ve Stok Analizi\'ne gider', async ({ page, eczam }) => {
  132 |   await girisYap(page.request, eczam);
  133 |   const db = eczam.veritabani;
  134 |   const id = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('ANA SAYFA BİTECEK', '8690000777002', 10, 15)").run().lastInsertRowid);
  135 |   db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 1)').run(id);
  136 |   const sid = Number(db.prepare("INSERT INTO satislar (sube_id, ara_toplam, indirim_tutari, toplam_tutar, tarih) VALUES (1, 100, 0, 100, datetime('now', '-2 days'))").run().lastInsertRowid);
  137 |   db.prepare("INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, 'ANA SAYFA BİTECEK', 10, 10, 10, 100)").run(sid, id);
  138 |   await page.setViewportSize({ width: 1366, height: 900 });
  139 |   await page.goto(eczam.base + '/#anasayfa');
```