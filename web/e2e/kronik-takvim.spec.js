/* global window, document, innerWidth */
const { test, expect, girisYap } = require('./yardimcilar');
const AxeBuilder = require('@axe-core/playwright').default;
const { yerelGun } = require('../server/zaman');

// Kontrast, tema geçişinin ara renginde değil son renginde ölçülür.
test.use({ reducedMotion: 'reduce' });

test('tek alış varsayılan takvimden ayrılır, kapsam değişince liste ve özet birlikte yenilenir', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const musteri = vt.prepare("INSERT INTO musteriler(ad_soyad) VALUES ('Sentetik Tek Alış')").run().lastInsertRowid;
  const ilac = vt.prepare("INSERT INTO ilaclar(ad,kutu_gun) VALUES ('Sentetik Tek Kutu',30)").run().lastInsertRowid;
  const satis = vt.prepare('INSERT INTO satislar(musteri_id,sube_id,tarih) VALUES (?,1,?)').run(musteri, yerelGun(-29) + ' 10:00:00').lastInsertRowid;
  vt.prepare("INSERT INTO satis_kalemleri(satis_id,ilac_id,ilac_adi,adet,birim_fiyat,ara_toplam) VALUES (?,?,'Sentetik Tek Kutu',1,0,0)").run(satis, ilac);
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#hatirlatmalar');
  await expect(page.locator('#hat-kapsam-bilgi')).toContainText('Düzenli hastalar');
  await expect(page.locator('#hat-tbody')).not.toContainText('Sentetik Tek Kutu');
  const hastaKpi = page.locator('#hat-ozet .stat-tile').first().locator('.value');
  await expect(hastaKpi).toHaveText('0');
  await page.locator('#hat-kapsam').selectOption('tumu');
  await expect(page.locator('#hat-tbody')).toContainText('Sentetik Tek Kutu');
  await expect(hastaKpi).toHaveText('1');
  await expect(page.locator('#hat-kapsam-bilgi')).toContainText('Bütün tahminler');
  await page.locator('#hat-kapsam').selectOption('duzenli');
  await expect(page.locator('#hat-tbody')).not.toContainText('Sentetik Tek Kutu');
  await expect(hastaKpi).toHaveText('0');
});

test('Kronik takvim: 390 px, klavye, iki tema, izin, doz, sipariş, erteleme ve bırakma', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const sube = vt.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  const hastaAdi = 'Sentetik <img src=x onerror="window.takvimAcigi=1">';
  const musteri = vt.prepare('INSERT INTO musteriler (ad_soyad, telefon, ileti_izni) VALUES (?, ?, 0)').run(hastaAdi, '05550000000').lastInsertRowid;
  const ilac = vt.prepare('INSERT INTO ilaclar (ad) VALUES (?)').run('Sentetik Takvim Kutusu').lastInsertRowid;
  for (const gun of [-87, -57, -27]) {
    const satis = vt.prepare('INSERT INTO satislar (musteri_id, sube_id, tarih) VALUES (?, ?, ?)').run(musteri, sube, yerelGun(gun) + ' 10:00:00').lastInsertRowid;
    vt.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, ?, 1, 0, 0)').run(satis, ilac, 'Sentetik Takvim Kutusu');
  }
  vt.prepare('INSERT INTO hasta_raporlari (musteri_id, sube_id, ilac, bitis) VALUES (?, ?, ?, ?)').run(musteri, sube, 'Sentetik Takvim Kutusu', yerelGun(50));
  vt.prepare('INSERT INTO tedarikciler (firma_adi) VALUES (?)').run('Sentetik Takvim Tedarikçisi');
  const hatalar = [];
  const gunluk = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  page.on('console', (m) => gunluk.push(m.text()));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#hatirlatmalar');
  const satir = page.locator('#hat-tbody tr', { hasText: 'Sentetik Takvim Kutusu' });
  await expect(satir).toContainText(hastaAdi);
  await expect(satir).toContainText('alış aralığından tahmin');
  await expect(satir).toContainText('Stokta yok');
  expect(await satir.locator('td').nth(5).textContent()).not.toBe('Kayıt yok');
  await expect(satir.locator('img')).toHaveCount(0);
  expect(await page.evaluate(() => window.takvimAcigi)).toBeUndefined();
  await expect(satir.getByRole('button', { name: 'SMS', exact: true })).toBeDisabled();
  await expect(satir.getByRole('button', { name: 'WhatsApp', exact: true })).toBeDisabled();
  await expect(satir).toContainText('İleti izni yok');
  expect(vt.prepare('SELECT COUNT(*) AS n FROM ilac_hatirlatmalari WHERE musteri_id = ?').get(musteri).n).toBe(0);
  await expect(page.locator('#hat-hafta button')).toHaveCount(7);
  await expect(page.locator('#hat-kapsam')).toHaveValue('duzenli');
  await expect(page.locator('#hat-kapsam-bilgi')).toContainText('Düzenli hastalar');
  await expect(page.locator('#hat-hafta button').first()).toHaveText(/^(Pzt|Sal|Çar|Per|Cum|Cmt|Paz) \d{1,2} ·/);
  const gunDugmesi = page.locator('#hat-hafta button').nth(3);
  await expect(gunDugmesi).toContainText('Stokta yok: 1');
  await gunDugmesi.focus();
  await page.keyboard.press('Enter');
  await expect(gunDugmesi).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#hat-tumu').focus();
  await page.keyboard.press('Enter');
  await expect(satir).toBeVisible();

  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), tema);
    const sonuc = await new AxeBuilder({ page }).include('#hat-ozet').include('#hat-hafta').include('#hat-tbody').withRules(['color-contrast']).analyze();
    expect(sonuc.violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }

  await satir.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(satir.getByRole('button', { name: 'Doz bilgisi', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(satir.locator('summary')).toBeFocused();
  await page.keyboard.press('Enter');
  await satir.getByRole('button', { name: 'Doz bilgisi', exact: true }).focus();
  await page.keyboard.press('Enter');
  const modal = page.getByRole('dialog');
  await expect(modal).toBeVisible();
  await modal.getByLabel('Bir kutudaki birim sayısı').fill('60');
  await modal.getByLabel('Günlük kullanılan birim sayısı').fill('2');
  await modal.getByRole('button', { name: 'Onayla', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(satir).toContainText('doz');
  await expect(page.locator('#hat-yenile')).toBeFocused();

  // İzin kartta değişince gönderimden önce yeniden okunur. SMS ayarı yok: yalnız simülasyon.
  vt.prepare('UPDATE musteriler SET ileti_izni = 1 WHERE id = ?').run(musteri);
  await page.locator('#hat-yenile').click();
  await expect(satir.getByRole('button', { name: 'SMS', exact: true })).toBeEnabled();
  await satir.getByRole('button', { name: 'SMS', exact: true }).click();
  await expect(modal).toContainText(hastaAdi);
  expect(vt.prepare('SELECT COUNT(*) AS n FROM ilac_hatirlatmalari WHERE musteri_id = ?').get(musteri).n).toBe(0);
  await modal.getByRole('button', { name: 'Onayla', exact: true }).click();
  await expect(modal).toHaveCount(0);
  // Hiçbir şey gitmediği için dönem hatırlatıldı sayılmaz; SMS ayarlanınca yeniden gönderilebilir
  await expect(page.locator('#toast-wrap')).toContainText('Hatırlatma deneme olarak kaydedildi; gönderilmedi.');
  await expect(satir).not.toContainText('Hatırlatıldı');
  await expect(satir.getByRole('button', { name: 'SMS', exact: true })).toBeEnabled();
  expect(vt.prepare('SELECT COUNT(*) AS n FROM ilac_hatirlatmalari WHERE musteri_id = ?').get(musteri).n).toBe(0);
  expect(vt.prepare('SELECT durum FROM bildirimler WHERE musteri_id = ? ORDER BY id DESC LIMIT 1').get(musteri).durum).toBe('simule');
  await expect(page.locator('#hat-ozet')).toContainText('Bugün hatırlatılan hasta');

  await satir.getByRole('button', { name: 'Siparişe ekle', exact: true }).click();
  await expect(page).toHaveURL(/#siparisler$/);
  await expect(modal).toContainText('Yeni Sipariş Oluştur');
  await expect(modal).toContainText('Sentetik Takvim Kutusu');
  await expect(modal).not.toContainText(hastaAdi);
  await expect(modal.locator(`.sp-sec[data-id="${ilac}"]`)).toBeChecked();
  await modal.getByRole('button', { name: 'Siparişi Oluştur', exact: true }).click();
  await expect(modal).toHaveCount(0);
  expect(vt.prepare('SELECT COUNT(*) AS n FROM siparis_kalemleri k JOIN siparisler s ON s.id = k.siparis_id WHERE s.sube_id = ? AND k.ilac_id = ?').get(sube, ilac).n).toBe(1);
  await page.goto(eczam.base + '/#hatirlatmalar');
  await satir.locator('summary').click();
  await satir.getByRole('button', { name: 'Ertele', exact: true }).click();
  await modal.getByLabel('Kaç gün ertelensin?').fill('2');
  await modal.getByRole('button', { name: 'Onayla', exact: true }).click();
  await expect(satir).toHaveCount(0);
  vt.prepare('UPDATE ilac_takipleri SET erteleme_tarihi = ? WHERE sube_id = ? AND musteri_id = ? AND ilac_id = ?').run(yerelGun(), sube, musteri, ilac);
  await page.reload();
  await satir.locator('summary').click();
  await satir.getByRole('button', { name: 'Takibi bırak', exact: true }).click();
  await modal.getByRole('button', { name: 'Onayla', exact: true }).click();
  await expect(satir).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#hat-sonuc')).toContainText('hasta ve ilaç kaydı');
  await expect(satir).toHaveCount(0);
  const kayitlar = vt.prepare("SELECT detay FROM islem_kayitlari WHERE yol LIKE '/api/hatirlatmalar%'").all();
  expect(kayitlar.length).toBeGreaterThan(0);
  expect(kayitlar.every((k) => k.detay === null)).toBe(true);
  expect(gunluk.join('\n')).not.toContain(hastaAdi);
  expect(hatalar).toEqual([]);
});
