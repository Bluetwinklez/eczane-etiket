// Miktar, fiyat ya da iskonto değişince satır tutarı ve KDV ekranda yeniden hesaplanır; elle yazılan tutardaki fark satırda görünür.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test, expect, girisYap, kutuDegeri } = require('./yardimcilar');

async function faturaHazirla(page, eczam) {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const xml = readFileSync(join(__dirname, '..', 'tests', 'ornekler', 'e-fatura-ornek.xml'), 'utf8');
  const y = await page.request.post(eczam.base + '/api/faturalar/xml', { data: xml, headers: { 'Content-Type': 'application/xml' } });
  expect(y.status()).toBe(201);
  const { id } = await y.json();
  return { id, db, kalem: () => db.prepare('SELECT miktar, tutar, kdv_tutari FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira LIMIT 1').get(id) };
}

test('masaüstünde miktar 10 → 20 olunca tutar ve KDV hemen iki katına çıkar ve öyle kaydedilir', async ({ page, eczam }) => {
  const { id, kalem } = await faturaHazirla(page, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  const satir = page.locator('#fa-kalemler tbody tr').first();
  const alan = (a) => satir.locator(`[data-a="${a}"]`);
  await kutuDegeri(alan('tutar'), '150');
  await alan('miktar').fill('20');
  await expect.poll(async () => Number(await alan('tutar').evaluate((el) => el.value))).toBeCloseTo(300, 0);
  await expect.poll(async () => Number(await alan('kdv_tutari').evaluate((el) => el.value))).toBeCloseTo(30, 0);
  await expect(page.locator('#fa-sabit-toplam [data-t="fark"]')).toContainText('Fark');
  await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
  await expect(page.getByText('Fatura kaydedildi')).toBeVisible();
  expect(kalem().miktar).toBe(20);
  expect(kalem().tutar).toBeCloseTo(300, 0);
});

test('masaüstünde tutar elle yazılırsa korunur ve fark satırda ve özette hemen görünür', async ({ page, eczam }) => {
  const { id } = await faturaHazirla(page, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  const satir = page.locator('#fa-kalemler tbody tr').first();
  await satir.locator('[data-a="tutar"]').fill('150');
  await satir.locator('[data-a="tutar"]').fill('151');
  await satir.locator('[data-a="tutar"]').fill('150');
  await satir.locator('[data-a="miktar"]').fill('20');
  await expect(satir.locator('.fa-tutar-fark')).toHaveText('miktar × fiyat: 300,00 TL');
  await kutuDegeri(satir.locator('[data-a="tutar"]'), '150');
  await expect(page.locator('#fa-sabit-toplam [data-t="fark"]')).toHaveText('1 satırda tutar, miktar × fiyatla uyuşmuyor');
  // Belge toplamı da tutmuyorsa ikisi birlikte görünür
  await satir.locator('[data-a="tutar"]').fill('100');
  await expect(page.locator('#fa-sabit-toplam [data-t="fark"]')).toContainText('Fark:');
  await expect(page.locator('#fa-sabit-toplam')).toContainText('1 satırda tutar, miktar × fiyatla uyuşmuyor');
});

test('telefonda miktar değişince tutar yeniden hesaplanır; elle yazılan tutarın farkı formda görünür', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { id, kalem } = await faturaHazirla(page, eczam);
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator(`[data-ft-kalem="${id}"]`).click();
  const pencere = page.getByRole('dialog', { name: /fatura kalemleri/ });
  await pencere.locator('[data-duzenle]').first().click();
  const form = pencere.locator('.ft-kalem-form');
  await form.getByRole('textbox', { name: 'Tutar', exact: true }).fill('140');
  await form.getByLabel('Miktar').fill('20');
  await expect(form.locator('[data-kalem-fark]')).toContainText('Tutar uyuşmuyor. Miktar × fiyat: 300,00 TL');
  await form.getByRole('textbox', { name: 'Tutar', exact: true }).fill('');
  await form.getByLabel('Miktar').fill('2');
  await form.getByLabel('Miktar').fill('20');
  await expect(form.locator('[data-kalem-fark]')).toBeHidden();
  expect(await form.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await form.getByRole('button', { name: 'Kaydet' }).click();
  await expect.poll(() => kalem().miktar).toBe(20);
  expect(kalem().tutar).toBeCloseTo(300, 0);
  expect(kalem().kdv_tutari).toBeCloseTo(30, 0);
});

test('masaüstünde silinen tutar yazarken kendiliğinden dolmaz; boş bırakılırsa kutudan çıkınca dolar', async ({ page, eczam }) => {
  const { id } = await faturaHazirla(page, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  const tutar = page.locator('#fa-kalemler tbody tr').first().locator('[data-a="tutar"]');
  await kutuDegeri(tutar, '150');
  await tutar.click();
  await tutar.press('Control+a');
  await tutar.press('Backspace');
  await expect(tutar).toHaveValue('');
  await tutar.pressSequentially('1250,50');
  await tutar.blur();
  await expect.poll(async () => Number(await tutar.evaluate((el) => el.value))).toBe(1250.5);
  await tutar.click();
  await tutar.press('Control+a');
  await tutar.press('Backspace');
  await tutar.blur();
  await expect.poll(async () => Number(await tutar.evaluate((el) => el.value))).toBeCloseTo(150, 0);
});

// Uydurma belge: liste 200,00, iskonto %10; kâğıtta net fiyat 180,00 yazar
const netFatura = (db) => {
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, iskonto, kdv_haric, kdv, toplam)
    VALUES (1, 'foto', 'kontrol', 'Net Deneme Deposu', 'NET' || printf('%013d', abs(random()) % 1000000), '2026-12-02', 20, 180, 18, 198)`).run().lastInsertRowid);
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim_fiyat, iskonto_orani, kdv_orani, kdv_tutari, tutar)
    VALUES (?, 1, 'NET DENEME', 1, 180, 10, 10, 18, 180)`).run(id);
  return id;
};
test('fiyatın içindeki iskonto ikinci kez düşülmez: masaüstünde miktar ve toplamı doldurma, telefonda miktar', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const id = netFatura(eczam.veritabani);
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  const alan = (a) => page.locator(`#fa-kalemler tbody tr [data-a="${a}"]`).first();
  await kutuDegeri(alan('tutar'), '180');
  await page.locator('[name="kdv_haric"]').evaluate((el) => { el.value = ''; });
  await page.locator('#fa-toplam-doldur').evaluate((el) => el.click());
  await expect.poll(() => page.locator('[name="kdv_haric"]').evaluate((el) => Number(el.value))).toBe(180);
  await alan('miktar').fill('3');
  await kutuDegeri(alan('tutar'), '540');
  await kutuDegeri(alan('kdv_tutari'), '54');

  const ikinci = netFatura(eczam.veritabani);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator(`[data-ft-kalem="${ikinci}"]`).click();
  const pencere = page.getByRole('dialog', { name: /fatura kalemleri/ });
  await pencere.locator('[data-duzenle]').first().click();
  await pencere.locator('.ft-kalem-form').getByLabel('Miktar').fill('3');
  await expect(pencere.locator('.ft-kalem-form').getByRole('textbox', { name: 'Tutar', exact: true })).toHaveValue(/^540(,00)?$/);
});
