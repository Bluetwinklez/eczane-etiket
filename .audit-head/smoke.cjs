const assert = require('node:assert/strict');
const { chromium, expect } = require('@playwright/test');
const { sunucuBaslat, girisliIstemci } = require('../web/tests/helpers');
const { db } = require('../web/server/db');

(async () => {
  const app = await sunucuBaslat();
  let browser;
  try {
    const e = await girisliIstemci(app.base, 'admin');
    browser = await chromium.launch({ executablePath: process.env.ECZAM_CHROMIUM_PATH });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const [name, ...value] = e.cerez().split('=');
    await page.context().addCookies([{ name, value: value.join('='), url: app.base }]);
    const id = Number(db.prepare("INSERT INTO faturalar(sube_id, kaynak, durum, fatura_no) VALUES (1, 'elle', 'okundu', 'D-07-UI')").run().lastInsertRowid);
    db.prepare(`INSERT INTO fatura_kalemleri(fatura_id, sira, urun_adi, miktar, mf, birim_fiyat, kdv_orani, ilac_id)
      VALUES (?, 1, 'Deneme Urun 1', 10, 1, 20, 0, 1)`).run(id);
    await page.goto(app.base);
    const onizle = async () => {
      await page.evaluate((id) => sessionStorage.setItem('eczam:fatura-stok', String(id)), id);
      await page.goto(app.base + '/#mal-kabul');
      await page.reload();
      await expect(page.locator('#ef-aktar')).toBeVisible();
    };
    await onizle();
    await expect(page.locator('#ef-aktar')).toBeDisabled();
    db.prepare("UPDATE faturalar SET durum = 'onaylandi' WHERE id = ?").run(id);
    await onizle();
    await page.locator('#ef-aktar').click();
    await page.locator('#mk-tedarikci').selectOption('1');
    await page.locator('#mk-satirlar [data-alan="mf"]').fill('0');
    await expect(page.locator('#mk-uclu-satirlar')).toContainText('Eksik · 0 + 1 MF');
    await page.locator('#mk-kaydet').click();
    const kabuller = () => db.prepare('SELECT COUNT(*) AS n FROM mal_kabulleri WHERE fatura_id = ?').get(id).n;
    await expect.poll(kabuller).toBe(1);
    await expect(page.locator('#mk-satirlar')).toContainText('Karekod okutun');
    await onizle();
    await page.locator('#ef-aktar').click();
    await expect(page.locator('#mk-satirlar [data-alan="adet"]')).toHaveValue('0');
    await expect(page.locator('#mk-satirlar [data-alan="mf"]')).toHaveValue('1');
    await page.locator('#mk-kaydet').click();
    await expect.poll(kabuller).toBe(2);
    assert.ok(db.prepare('SELECT mal_kabul_id FROM faturalar WHERE id = ?').get(id).mal_kabul_id);
    assert.deepEqual(errors, []);
    process.stdout.write('Chrome: onay zorunluluğu ve iki aşamalı 10+1 teslim geçti.\n');
  } finally {
    await browser?.close();
    await app.kapat();
  }
})().catch((error) => {
  process.stderr.write(error.stack + '\n');
  process.exitCode = 1;
});
