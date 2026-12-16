// Veresiye odeme plani: borc taksitlere bolunur, tahsilat ilk taksiti kapatir.
const { test, expect, girisYap } = require('./yardimcilar');

test('Veresiye: borc taksitlendirilir ve tahsilat ilk taksite duser', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const m = await page.request.post(eczam.base + '/api/musteriler', { data: { ad_soyad: 'E2E Taksitli Musteri' } });
  expect(m.status()).toBe(201);
  const musteriId = (await m.json()).id;
  const s = await page.request.post(eczam.base + '/api/satislar', {
    data: { musteri_id: musteriId, odeme_tipi: 'veresiye', kalemler: [{ ilac_id: 1, adet: 3 }] }
  });
  expect(s.status()).toBe(201);

  await page.goto(eczam.base + '/#veresiye');
  const satir = page.locator('#veresiye-tbody tr', { hasText: 'E2E Taksitli Musteri' });
  await expect(satir).toBeVisible();
  await satir.locator('button[data-musteri]').click();
  const form = page.locator('#plan-form');
  await expect(form).toBeVisible();
  await form.locator('input[name="taksit_sayisi"]').fill('3');
  await form.locator('button[type="submit"]').click();

  const plan = page.locator('#plan-bolumu');
  await expect(plan).toContainText('3 taksit');
  await expect(plan.locator('tbody tr')).toHaveCount(3);
  await expect(plan.locator('tbody tr').first()).toContainText('Bekliyor');

  // Ilk taksit kadar tahsilat
  const ilkTaksit = await page.request.get(eczam.base + `/api/veresiye/${musteriId}`).then((r) => r.json()).then((d) => d.plan.taksitler[0].tutar);
  await page.locator('#tahsilat-form input[name="tutar"]').fill(String(ilkTaksit));
  await page.locator('#tahsilat-form button[type="submit"]').click();
  await expect(page.locator('#plan-bolumu tbody tr').first()).toContainText('Ödendi');
  await page.locator('[data-action="kapat"]').click();
  await expect(satir.locator('td').nth(5)).not.toHaveText('-');
  expect(hatalar).toEqual([]);
});
