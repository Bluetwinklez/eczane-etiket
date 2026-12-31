// Satışı bitiren düğme neyi onayladığını söyler: ödeme türü ve tutar. Alçak pencerede de görünür. Veriler sentetik.
const { test, expect, girisYap } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce', viewport: { width: 1366, height: 768 } });

function urunler({ veritabani: db }) {
  for (let i = 1; i <= 6; i++) {
    const id = Number(db.prepare('INSERT INTO ilaclar (ad, alis_fiyati, satis_fiyati) VALUES (?, 5, 50)').run(`ODEME DENEME ${i}`).lastInsertRowid);
    db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 20)').run(id);
  }
}
const sonSatis = ({ veritabani: db }) => ({ ...db.prepare('SELECT odeme_tipi, toplam_tutar FROM satislar ORDER BY id DESC LIMIT 1').get() });

test('F9: düğmede ödeme türü ve tutar yazar; dolu sepette 1024x600 ve telefonda da görünür; yazan tür kaydedilir', async ({ page, eczam }) => {
  urunler(eczam);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await expect(async () => {
    if (!(await page.locator('#hs-ara').isVisible())) await page.keyboard.press('F9');
    await expect(page.locator('#hs-ara')).toBeVisible({ timeout: 1000 });
  }).toPass();
  const dugme = page.locator('#hs-tamamla');
  await expect(dugme).toHaveText('Satışı tamamla');
  for (let i = 1; i <= 6; i++) {
    await page.locator('#hs-ara').fill(`ODEME DENEME ${i}`);
    await page.locator('#hs-sonuc .hs-oneri').first().click();
  }
  await expect(dugme).toHaveText('Tamamla · Nakit · 300,00 TL');
  await expect(page.locator('[data-odeme="nakit"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-odeme="veresiye"]').click();
  await expect(dugme).toHaveText('Tamamla · Veresiye · 300,00 TL');
  await page.locator('[data-odeme="kredi_karti"]').click();
  await expect(page.locator('[data-odeme="nakit"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(dugme).toHaveText('Tamamla · Kart · 300,00 TL');
  for (const [width, height] of [[1120, 680], [1024, 600], [890, 540], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await expect(dugme, `${width}x${height}`).toBeInViewport({ ratio: 1 });
    if (width > 760) await expect(page.locator('[data-odeme="kredi_karti"]'), `${width}x${height}`).toBeInViewport({ ratio: 1 });
  }
  await dugme.click();
  await expect(page.locator('.hs-bitti')).toBeVisible();
  await expect(dugme).toHaveText('Satışı tamamla');
  expect(sonSatis(eczam)).toEqual({ odeme_tipi: 'kredi_karti', toplam_tutar: 300 });
});

test('kasa: düğmede ödeme türü ve tutar yazar; 1120x680 ve 1024x600’de ödeme yöntemleri kaydırmadan görünür', async ({ page, eczam }) => {
  urunler(eczam);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  const dugme = page.locator('#pos-tamamla');
  await expect(dugme).toHaveText('Satışı Tamamla');
  await page.locator('#pos-arama').fill('ODEME DENEME 1');
  await page.locator('.pos-urun-sec').first().click();
  await expect(dugme).toHaveText('Tamamla · Nakit · 50,00 TL');
  for (const [width, height] of [[1120, 680], [1024, 600]]) {
    await page.setViewportSize({ width, height });
    for (const tur of ['nakit', 'kredi_karti', 'karma', 'veresiye', 'sgk']) await expect(page.locator(`[data-odeme-sec="${tur}"]`), `${tur} ${width}x${height}`).toBeInViewport({ ratio: 1 });
    await expect(dugme).toBeInViewport({ ratio: 1 });
  }
  await page.keyboard.press('F12');
  await expect(dugme).toHaveText('Tamamla · Kredi Kartı · 50,00 TL');
  await page.setViewportSize({ width: 890, height: 540 });
  await expect(dugme).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('#fis-icerik')).toBeVisible();
  expect(sonSatis(eczam)).toEqual({ odeme_tipi: 'kredi_karti', toplam_tutar: 50 });
});
