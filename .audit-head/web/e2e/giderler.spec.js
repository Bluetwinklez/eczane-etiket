/* global document -- page.evaluate icindeki kod tarayicida calisir */
// Giderler sayfasi tarih suzgeci: etiketli iki kutu yan yana (sayfa genisliginde alt alta degil), bu ayla acilir,
// tarih degisince liste kendiliginden yenilenir. Telefon genisliginde yatay tasma yok.
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { test, expect, girisYap } = require('./yardimcilar');
const { yerelGun } = require('../server/zaman');

const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';

test('giderler: tarih süzgeci etiketli, bu ayla açılır, değişince yenilenir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  // Biri bu ay, biri gecen yil: varsayilan suzgec yalniz bu ayinkini gosterir
  const bugun = yerelGun();
  for (const [tarih, aciklama] of [[bugun, 'Bu ayın kirası'], ['2025-01-15', 'Eski fatura']]) {
    const r = await page.request.post(eczam.base + '/api/giderler', { data: { tarih, kategori: 'diger', aciklama, tutar: 100 } });
    expect(r.status(), await r.text()).toBe(201);
  }
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#giderler');
  const bas = page.getByLabel('Başlangıç');
  const bit = page.getByLabel('Bitiş');
  await expect(bas).toBeVisible();
  await expect(bit).toBeVisible();
  await expect(bas).toHaveValue(/^\d{4}-\d{2}-01$/);
  await expect(bit).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  // Iki kutu ayni satirda ve dar (eskiden ikisi de sayfa genisliginde alt altaydi)
  const kb = await bas.boundingBox();
  const kt = await bit.boundingBox();
  expect(Math.abs(kb.y - kt.y)).toBeLessThan(4);
  expect(kb.width).toBeLessThan(400);
  await expect(page.locator('#gider-tbody')).toContainText('Bu ayın kirası');
  await expect(page.locator('#gider-tbody')).not.toContainText('Eski fatura');
  // Baslangic degisince Filtrele'ye basmadan yenilenir
  await bas.fill('2025-01-01');
  await bas.dispatchEvent('change');
  await expect(page.locator('#gider-tbody')).toContainText('Eski fatura');
  if (GORUNTU) {
    mkdirSync(GORUNTU, { recursive: true });
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(GORUNTU, 'giderler-1366.png') });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(tasma).toBeLessThanOrEqual(1);
  if (GORUNTU) {
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(GORUNTU, 'giderler-390.png') });
  }
  expect(hatalar).toEqual([]);
});
