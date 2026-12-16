# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: kor-kapanis.spec.js >> kor kasa kapanisi: yonetici acar, kasiyer beklenen tutari gormeden kapatir
- Location: e2e\kor-kapanis.spec.js:14:1

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: locator('#zr-kor')
Expected: visible
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" locator('#zr-kor') with timeout 5000ms
  - waiting for locator('#zr-kor')

```

```yaml
- link "Ana içeriğe geç":
  - /url: "#content"
- complementary:
  - heading "Eczam Programı" [level=2]
  - group "Sistem durumu": "Soğuk zincir: ölçüm yok"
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
    - link "Kasa Kapanışı":
      - /url: "#kasa-kapanisi"
    - link "Hediye Çekleri":
      - /url: "#hediye-cekleri"
    - link "Kampanyalar":
      - /url: "#kampanyalar"
    - link "Veresiye Defteri":
      - /url: "#veresiye"
    - text: Stok
    - link "İlaçlar":
      - /url: "#ilaclar"
    - link "Stok Hareketleri":
      - /url: "#stok"
    - link "Tedarikçiler":
      - /url: "#tedarikciler"
    - link "Raf Etiketleri":
      - /url: "#etiketler"
    - link "Kalite & Soğuk Zincir":
      - /url: "#kalite"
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
    - link "İlaç Tespit":
      - /url: "#ilac-tespit"
    - link "Hesaplamalar":
      - /url: "#hesaplamalar"
    - link "Hasta Takibi":
      - /url: "#hasta-takip"
    - link "SUT / ICD-10":
      - /url: "#sut"
    - link "İlaç Etkileşimleri":
      - /url: "#etkilesimler"
    - link "Bildirimler / SMS":
      - /url: "#bildirimler"
    - text: Rapor
    - link "Satış Analizi & Hedef":
      - /url: "#analiz"
    - text: Ekip
    - link "Görevler":
      - /url: "#gorevler"
    - link "Vardiya Çizelgesi":
      - /url: "#vardiya"
    - link "Nöbetçi Takvimi":
      - /url: "#nobetler"
    - text: Yönetim
    - link "Destek / Hata Bildir":
      - /url: "#destek"
  - button "Menüyü daralt" [expanded]: Daralt
- heading "Kasa Kapanışı" [level=1]
- 'button "Ara: ilaç, barkod, müşteri, sayfa… Ctrl+K"'
- link "+ Yeni Satış F2":
  - /url: "#satis"
- button "Gündüz / Gece Teması"
- button "Bildirim merkezi · 1": "1"
- button "Kasiyer Kullanıcı kasiyer KK"
- main "Kasa Kapanışı"
- button "Yapay zekâ asistanı"
- button "Hızlı satış penceresini aç (F9)": Hızlı satış
```

# Test source

```ts
  1  | // Kor kasa kapanisi: yonetici Kullanicilar > Yetki Ayarlari'ndan acar; kasiyer Kasa Kapanisi ekraninda
  2  | // beklenen tutari ve X raporu dugmesini gormez, sayip kapatir; gecmiste fark yerine "—" gorur.
  3  | const { test, expect } = require('./yardimcilar');
  4  | const { hashPassword } = require('../server/db');
  5  | 
  6  | async function rolIleGir(page, eczam, rol) {
  7  |   const sifre = 'KorKapanis-' + rol + '-7x!';
  8  |   const { hash, salt } = hashPassword(sifre);
  9  |   eczam.veritabani.prepare('UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0 WHERE kullanici_adi = ?').run(hash, salt, rol);
  10 |   const yanit = await page.request.post(eczam.base + '/api/auth/login', { data: { kullanici_adi: rol, sifre } });
  11 |   expect(yanit.status()).toBe(200);
  12 | }
  13 | 
  14 | test('kor kasa kapanisi: yonetici acar, kasiyer beklenen tutari gormeden kapatir', async ({ page, eczam }) => {
  15 |   const hatalar = [];
  16 |   page.on('pageerror', (e) => hatalar.push(e.message));
  17 |   await page.setViewportSize({ width: 1366, height: 860 });
  18 |   await rolIleGir(page, eczam, 'admin');
  19 |   await page.goto(eczam.base + '/#kullanicilar');
  20 |   const kutu = page.locator('#ayar-form [name=kor_kapanis]');
  21 |   await expect(kutu).not.toBeChecked();
  22 |   await kutu.check();
  23 |   await page.locator('#ayar-form button[type=submit]').click();
  24 |   await expect(page.locator('.toast', { hasText: 'Ayarlar kaydedildi' })).toBeVisible();
  25 | 
  26 |   await page.request.post(eczam.base + '/api/auth/logout');
  27 |   await rolIleGir(page, eczam, 'kasiyer');
  28 |   await page.request.post(eczam.base + '/api/satislar', { data: { kalemler: [{ ilac_id: 1, adet: 1 }] } });
  29 |   await page.goto(eczam.base + '/#kasa-kapanisi');
> 30 |   await expect(page.locator('#zr-kor')).toBeVisible();
     |                                         ^ Error: expect(locator).toBeVisible() failed
  31 |   await expect(page.locator('#zr-ozet')).not.toContainText('Nakit (Sistem)');
  32 |   await expect(page.locator('#x-raporu-btn')).toBeHidden();
  33 |   await page.locator('#zr-form [name=nakit_sayilan]').fill('5');
  34 |   await page.locator('#zr-form button[type=submit]').click();
  35 |   await expect(page.locator('.toast', { hasText: 'Sayım eczacıya iletildi' })).toBeVisible();
  36 |   await expect(page.locator('#zr-gecmis tr').first()).toContainText('—');
  37 |   expect(hatalar).toEqual([]);
  38 | });
  39 | 
```