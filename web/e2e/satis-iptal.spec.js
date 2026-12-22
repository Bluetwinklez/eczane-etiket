// Satis iptali, iade fisi, veresiye ekstresi ve cari mutabakat yazisi: ekranda klavye, 390 px ve iki temada.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const SHOT = process.env.ECZAM_EKRAN_KLASORU;
async function denetle(page, secici, ad) {
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => globalThis.document.documentElement.setAttribute('data-theme', t), tema);
    const { violations } = await new AxeBuilder({ page }).include(secici).withRules(['color-contrast', 'label', 'button-name']).analyze();
    expect(violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })), `${ad} ${tema}`).toEqual([]);
    if (SHOT) await page.screenshot({ path: `${SHOT}/${ad}-${tema}.png` });
  }
  await page.evaluate(() => globalThis.document.documentElement.setAttribute('data-theme', 'light'));
  // 390 px'te pencere yana tasmaz
  await page.setViewportSize({ width: 390, height: 844 });
  if (SHOT) await page.screenshot({ path: `${SHOT}/${ad}-390.png` });
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth), `${ad} 390`).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 800 });
}

test('satış iptal edilir, fişi açılır, listede İptal kalır; iadeli satışta neden gösterilir', async ({ page, eczam }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 800 });
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const sat = async (adet) => (await page.request.post(eczam.base + '/api/satislar', { data: { kalemler: [{ ilac_id: 1, adet }] } })).json();
  const satis = await sat(2);
  const iadeli = await sat(2);
  expect((await page.request.post(eczam.base + '/api/iadeler', { data: { satis_id: iadeli.id, kalemler: [{ satis_kalem_id: iadeli.kalemler[0].id, adet: 1 }] } })).status()).toBe(201);

  await page.goto(eczam.base + '/#iadeler');
  await page.locator(`[data-iptal-satis="${satis.id}"]`).click();
  const neden = page.locator('#iptal-neden');
  await expect(neden).toBeFocused();
  await expect(page.locator('#iptal-uyari')).toContainText('mali fişi');
  await denetle(page, '.modal', 'iptal');
  await neden.fill('Yanlış ürün <b>');
  const yanit = page.waitForResponse((r) => r.url().includes('/api/iadeler/iptal/') && r.request().method() === 'POST');
  await neden.press('Enter');
  expect((await yanit).status()).toBe(201);

  const fis = page.locator('#iade-fisi');
  await expect(fis).toContainText('SATIŞ İPTAL FİŞİ');
  await expect(fis).toContainText('Mali belge değildir');
  await expect(fis).toContainText('Yanlış ürün <b>');
  await denetle(page, '.modal', 'fis');
  await page.locator('.modal [data-action="kapat"]').click();
  await expect(page.locator('#son-satislar tr', { hasText: `#${satis.id}` })).toContainText('İptal');
  await expect(page.locator(`[data-iptal-satis="${satis.id}"]`)).toHaveCount(0);

  await page.locator(`[data-iptal-satis="${iadeli.id}"]`).click();
  await expect(page.locator('.modal [role="alert"]')).toContainText('iade alınmış');
  await page.locator('.modal [data-action="iadeye"]').click();
  await expect(page.locator('.iade-adet')).toHaveCount(1);
  await page.locator('.iade-adet').fill('1');
  await page.locator('.modal [data-action="iade"]').click();
  await expect(fis).toContainText('İADE FİŞİ');
  expect(hatalar).toEqual([]);
});

test('veresiye ekstresi ve cari mutabakat yazısı açılır', async ({ page, context, eczam }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 800 });
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const m = await (await page.request.post(eczam.base + '/api/musteriler', { data: { ad_soyad: 'E2E Ekstre' } })).json();
  const satis = await (await page.request.post(eczam.base + '/api/satislar', { data: { musteri_id: m.id, odeme_tipi: 'veresiye', kalemler: [{ ilac_id: 1, adet: 3 }] } })).json();
  const tl = satis.toplam_tutar.toLocaleString('tr-TR', { minimumFractionDigits: 2 }) + ' TL';

  await page.goto(eczam.base + '/#veresiye');
  await page.locator('#veresiye-tbody tr', { hasText: 'E2E Ekstre' }).locator('button[data-musteri]').click();
  await expect(page.locator('#ekstre-ozet')).toContainText(`Kapanış ${tl}`);
  await denetle(page, '#ekstre-form', 'ekstre');
  const acilan = context.waitForEvent('page');
  await page.locator('#ekstre-form [data-bicim="yazdir"]').click();
  const yazdirma = await acilan;
  await expect(yazdirma.locator('body')).toContainText('Kapanış bakiyesi');
  await expect(yazdirma.locator('body')).toContainText(tl);
  if (SHOT) await yazdirma.screenshot({ path: `${SHOT}/ekstre-yazdir.png` });
  await yazdirma.close();

  const t = await (await page.request.post(eczam.base + '/api/tedarikciler', { data: { firma_adi: 'E2E Depo' } })).json();
  expect((await page.request.post(eczam.base + `/api/tedarikciler/${t.id}/hareketler`, { data: { tip: 'fatura', tutar: 1234.56, belge_no: 'DNM-1' } })).ok()).toBe(true);
  await page.goto(eczam.base + '/#tedarikciler');
  await page.locator(`[data-action="cari"][data-id="${t.id}"]`).click();
  await page.locator('[data-action="mutabakat"]').click();
  await expect(page.locator('#mutabakat-bakiye')).toContainText('1.234,56 TL');
  await expect(page.locator('#mutabakat-bakiye')).toContainText('Eczanemiz borçlu');
  await denetle(page, '.modal', 'mutabakat');
  // Yazi tek A4 sayfaya sigar; pencere ikinci sayfada yinelenmez
  const pdf = await page.pdf({ format: 'A4', margin: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' }, ...(SHOT ? { path: `${SHOT}/mutabakat.pdf` } : {}) });
  expect((pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length).toBe(1);
  expect(hatalar).toEqual([]);
});
