/* global document -- page.evaluate icindeki kod tarayicida calisir */
// Urun adi hafizasi ekranda: ayni tedarikcinin onceki faturasinda elle baglanan satir yeni faturada
// "🧠 Önceki faturadan" rozetiyle bagli gelir; "Unut" bağlantıyı kaldırır. Masaustu ve telefon genisliginde goruntu.
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { test, expect, girisYap } = require('./yardimcilar');

const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';
async function goruntu(page, ad) {
  if (!GORUNTU) return;
  mkdirSync(GORUNTU, { recursive: true });
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(GORUNTU, ad), fullPage: true });
}

test('ürün adı hafızası: önceki faturadan bağlanan satır rozetle gelir, Unut ile kaldırılır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const api = async (yontem, yol, data) => {
    const r = await page.request[yontem](eczam.base + yol, data === undefined ? {} : { data });
    expect(r.status(), await r.text()).toBeLessThan(300);
    return r.json();
  };
  const parol = (await api('get', '/api/ilaclar')).find((i) => i.ad.startsWith('Parol'));
  const fatura = async (no) => {
    const { id } = await api('post', '/api/faturalar/elle', {});
    await api('put', `/api/faturalar/${id}`, {
      tedarikci_ad: 'Hafıza Deposu', tedarikci_vkn: '1234567890', fatura_no: no, tarih: '2026-12-01',
      kalemler: [{ urun_adi: 'PAROL 500 MG 20 TB DEPO-77', miktar: 2, birim_fiyat: 10, kdv_orani: 10, kdv_tutari: 2, tutar: 20 }]
    });
    return id;
  };
  const ilk = await fatura('HF-1');
  await api('put', `/api/faturalar/${ilk}/kalem/1/ilac`, { ilac_id: parol.id });
  await fatura('HF-2');

  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#faturalar');
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
  await page.locator('#fa-liste-kart tbody tr', { hasText: 'HF-2' }).click();
  await page.locator('#fa-onizleme-ac').click();
  const rozet = page.locator('#fa-kalemler .fa-hafiza');
  await expect(rozet).toBeVisible();
  await expect(rozet).toHaveText('🧠 Önceki faturadan');
  // Rozet urun adinin altinda: tablo yana kaydirilmadan gorunur (1366 px)
  const kutu = await rozet.boundingBox();
  const kap = await page.locator('#fa-kalemler').locator('xpath=ancestor::div[contains(@class,"tablo-kaydir")]').boundingBox();
  expect(kutu.x + kutu.width).toBeLessThanOrEqual(kap.x + kap.width);
  await goruntu(page, 'fatura-hafiza-1366.png');

  // Kaydet: baglanti kalir
  await page.locator('#fa-form button[type=submit]').first().click();
  await expect(page.locator('#fa-kalemler .fa-hafiza')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await goruntu(page, 'fatura-hafiza-390.png');
  await page.setViewportSize({ width: 1366, height: 900 });

  // Unut: rozet kalkar, satir baglantisiz kalir
  await page.locator('#fa-kalemler [data-unut]').click();
  await expect(page.locator('#fa-kalemler .fa-hafiza')).toHaveCount(0);
  await expect(page.locator('#fa-kalemler tbody tr').first()).toHaveAttribute('data-ilac', '');
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS c FROM fatura_urun_hafizasi').get().c).toBe(0);
  const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(tasma).toBeLessThanOrEqual(1);
  expect(hatalar).toEqual([]);
});
