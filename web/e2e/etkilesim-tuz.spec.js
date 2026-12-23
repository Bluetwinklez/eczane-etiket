const { test, expect, girisYap } = require('./yardimcilar');

test('satış ekranı: tuzuyla kayıtlı ürünlerde etkileşim ve mükerrer uyarısı görünür', async ({ page, eczam }) => {
  const ekle = (ad, etken) => {
    const id = Number(eczam.veritabani.prepare('INSERT INTO ilaclar (ad, etken_madde, alis_fiyati, satis_fiyati) VALUES (?, ?, 5, 10)').run(ad, etken).lastInsertRowid);
    eczam.veritabani.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 10)').run(id);
  };
  ekle('TUZDENEME BIR', 'varfarin sodyum');
  ekle('TUZDENEME IKI', 'ibuprofen 400 mg');
  ekle('TUZDENEME UC', 'IBUPROFEN LYSINE');
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  const sec = async (ad) => {
    await page.locator('#pos-arama').fill(ad);
    await page.locator('.pos-urun-sec').filter({ hasText: ad }).first().click();
    await expect(page.locator('#sepet-liste')).toContainText(ad);
  };
  const panel = page.locator('#pos-etkilesim');
  await sec('TUZDENEME BIR');
  await sec('TUZDENEME IKI');
  await expect(panel.locator('.etkilesim.ciddi')).toContainText('TUZDENEME BIR + TUZDENEME IKI');
  await sec('TUZDENEME UC');
  await expect(panel.locator('.etkilesim', { hasText: 'Mükerrer etken madde' })).toContainText('ibuprofen 400 mg');
});
