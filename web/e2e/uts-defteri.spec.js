// ÜTS defteri: medikal urun satisi bekleyen listesine duser, lot ile bildirildi isaretlenir.
const { test, expect, girisYap } = require('./yardimcilar');

test('UTS defteri: medikal satis bildirildi olarak isaretlenir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const urun = eczam.veritabani.prepare("SELECT i.id, i.ad FROM ilaclar i JOIN ilac_stok st ON st.ilac_id = i.id WHERE st.stok >= 2 AND i.receteli = 0 AND i.recete_turu IS NULL AND i.id != 1 LIMIT 1").get();
  eczam.veritabani.prepare("UPDATE ilaclar SET urun_tipi = 'medikal' WHERE id = ?").run(urun.id);
  const r = await page.request.post(eczam.base + '/api/satislar', { data: { kalemler: [{ ilac_id: urun.id, adet: 1 }], odeme_tipi: 'nakit' } });
  expect(r.status()).toBe(201);
  await page.goto(eczam.base + '/#uts');
  await expect(page.locator('#uts-liste')).toContainText(urun.ad);
  await page.locator('#uts-liste [data-isaret]').first().click();
  await page.locator('#uts-lot').fill('E2ELOT');
  await page.locator('#uts-form button[type=submit]').click();
  await expect(page.locator('#uts-liste')).not.toContainText(urun.ad);
  await page.locator('#uts-sekmeler [data-durum="bildirildi"]').click();
  await expect(page.locator('#uts-liste')).toContainText('E2ELOT');
  expect(hatalar).toEqual([]);
});
