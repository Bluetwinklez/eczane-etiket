// Telefonda veresiye borcu olanlar listesi: ad ve numarayla arama (iPhone 13). Veriler sentetiktir.
const { test, expect, girisYap } = require('./yardimcilar');

const SUBE = "(SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin')";

test('borçlu, numarası nasıl yazılırsa yazılsın ve son dört haneyle bulunur; bulunmazsa açıkça söylenir', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  for (const [ad, telefon, borc] of [['Şükran Sentetik', '0532 000 41 07', 75], ['Bekir Sentetik', '+90 (533) 000 90 45', 40], ['Numarasız Sentetik', null, 10]]) {
    const id = Number(db.prepare('INSERT INTO musteriler (ad_soyad, telefon) VALUES (?, ?)').run(ad, telefon).lastInsertRowid);
    db.prepare(`INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, ${SUBE}, 'borc', ?, 'Deneme borcu')`).run(id, borc);
  }
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/musteriler');
  await page.locator('[data-sekme="borclu"]').click();
  const satirlar = page.locator('#m-liste [data-id]');
  await expect(satirlar.filter({ hasText: 'Sentetik' })).toHaveCount(3);
  const ara = async (q) => {
    await page.locator('#m-ara').fill('eşleşmeyen yazı');
    await expect(page.locator('#m-liste')).toContainText('Bu aramaya uyan borçlu yok');
    await page.locator('#m-ara').fill(q);
  };
  for (const q of ['0532 000 41 07', '05320004107', '+905320004107', '+90 (0532) 000 41 07', '0090 532 000 41 07', '532000', '4107', 'sukran', 'sukran 0532000', 'sentetik 4107']) {
    await ara(q);
    await expect(satirlar, q).toHaveCount(1);
    await expect(satirlar, q).toContainText('Şükran Sentetik');
    await expect(page.locator('#m-liste .tutar'), q).toHaveText('75,00 TL');
  }
  for (const q of ['9045', '0533 000 90 45', '5330009045']) {
    await ara(q);
    await expect(satirlar, q).toHaveCount(1);
    await expect(satirlar, q).toContainText('Bekir Sentetik');
  }
  for (const q of ['4108', 'bekir 4107']) {
    await ara(q);
    await expect(satirlar, q).toHaveCount(0);
  }
});
