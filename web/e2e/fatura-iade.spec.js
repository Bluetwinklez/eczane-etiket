/* global document -- page.evaluate icindeki kod tarayicida calisir */
// Iade faturasi ekranda: e-Fatura'da IADE yazan fatura listede rozetle gorunur, "Belge tipi" suzgeciyle bulunur,
// ozet kartlarinda ayrica sayilir ve net toplamdan duser; ayrintida "Stoğa al" yerine pasif bir dugme cikar.
// Tip elle "Alış faturası" yapilinca stoga alma geri gelir. Masaustu ve telefon genisliginde ekran goruntusu alinir.
const { readFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { test, expect, girisYap, bolumunuAc } = require('./yardimcilar');

const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';
async function goruntu(page, ad) {
  if (!GORUNTU) return;
  mkdirSync(GORUNTU, { recursive: true });
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(GORUNTU, ad), fullPage: true });
}

test('iade faturası: rozet, süzgeç, net toplam, stoğa alınmaz; tip düzeltilince stoğa alınabilir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const xml = readFileSync(join(__dirname, '..', 'tests', 'ornekler', 'e-fatura-ornek.xml'), 'utf8')
    .replace('<cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode>', '<cbc:InvoiceTypeCode>IADE</cbc:InvoiceTypeCode>')
    .replace('DEP2026000012345', 'IAD2026000000777')
    .replace('3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f5a6b', '3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f7777');

  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#faturalar');
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
  await page.locator('#fa-xml').setInputFiles({ name: 'iade.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) });

  // Ayrinti: rozet, pasif dugme, belge tipi secili; "Stoğa al" yok
  await expect(page.locator('#fa-form input[name=fatura_no]')).toHaveValue('IAD2026000000777');
  await expect(page.locator('h3 .fa-iade')).toBeVisible();
  await expect(page.locator('#fa-stok')).toHaveCount(0);
  await expect(page.locator('#fa-stok-iade')).toBeDisabled();
  await expect(page.locator('#fa-belge-tipi')).toHaveValue('iade');
  await goruntu(page, 'fatura-iade-ayrinti-1366.png');

  // Liste: tarih suzgeci kaldirilir (ornek fatura Ekim 2026), "İade faturası" suzgeci yalniz iadeyi gosterir
  await page.locator('#fa-geri').click();
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
  if (await page.locator('#fa-tarihsiz').count()) await page.locator('#fa-tarihsiz').click();
  await page.locator('#fa-suzgec-ac').click();
  await page.locator('#fa-bas').fill('');
  await page.locator('#fa-bas').dispatchEvent('change');
  await page.locator('#fa-tip').selectOption('iade');
  await expect(page.locator('#fa-liste-kart tbody tr', { hasText: 'IAD2026000000777' })).toBeVisible();
  await expect(page.locator('#fa-liste-kart tbody tr', { hasText: 'IAD2026000000777' }).locator('.fa-iade')).toBeVisible();
  // Suzgec yalniz iade faturalarini birakir: listedeki her fatura satirinda iade rozeti var
  const rozetsiz = await page.locator('#fa-liste-kart tbody tr:has(td .badge):not(:has(.fa-iade))').count();
  expect(rozetsiz).toBe(0);
  await expect(page.locator('.fa-liste-toplam')).toContainText('Net toplam (iade düşüldü)');
  await expect(page.locator('.fa-liste-toplam')).toContainText('İade faturası (1)');
  await goruntu(page, 'fatura-iade-liste-1366.png');

  // Telefon genisligi: suzgecler ve rozet tasmaz
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#fa-tip')).toBeVisible();
  const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(tasma).toBeLessThanOrEqual(1);
  await goruntu(page, 'fatura-iade-liste-390.png');
  await page.setViewportSize({ width: 1366, height: 900 });

  // Tip elle "Alış faturası" yapilir: "Stoğa al" geri gelir, rozet kalkar
  await page.locator('#fa-liste-kart tbody tr', { hasText: 'IAD2026000000777' }).click();
  await page.locator('#fa-onizleme-ac').click();
  await (await bolumunuAc(page.locator('#fa-belge-tipi'))).selectOption('alis');
  await page.locator('#fa-form button[type=submit]').first().click();
  await expect(page.locator('#fa-stok')).toBeVisible();
  await expect(page.locator('h3 .fa-iade')).toHaveCount(0);
  expect(eczam.veritabani.prepare("SELECT belge_tipi FROM faturalar WHERE fatura_no = 'IAD2026000000777'").get().belge_tipi).toBe('alis');
  expect(hatalar).toEqual([]);
});
