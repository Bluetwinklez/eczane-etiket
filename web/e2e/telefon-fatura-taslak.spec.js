// Fatura taslağı telefona yazılamasa da fatura gönderilir ve iki kez oluşmaz (iPhone 13).
const { test, expect, girisYap } = require('./yardimcilar');

test('taslak saklanamazsa fatura bellekten gönderilir; kaybolan yanıttan sonra ikinci fatura oluşmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.addInitScript(() => {
    const g = globalThis;
    g.IDBObjectStore.prototype.put = () => { throw new g.DOMException('Failed to write blobs.', 'DataError'); };
    // Seçilen dosyanın kendisi değil, baytlarının kopyası taslağa girmeli
    g.document.addEventListener('change', (e) => { if (e.target.files?.length) g.secilen = e.target.files[0]; }, true);
    const kopyala = g.structuredClone;
    g.structuredClone = (x, ...r) => {
      const k = x?.kaynaklar && [...x.kaynaklar.values()][0];
      if (k) g.taslaktaki = k.ozgun;
      return kopyala(x, ...r);
    };
  });
  const anahtarlar = [];
  await page.route('**/api/faturalar', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    anahtarlar.push(route.request().headers()['idempotency-key']);
    const cevap = await route.fetch();
    return anahtarlar.length === 1 ? route.abort() : route.fulfill({ response: cevap });
  });
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const resim = await page.evaluate(() => {
    const c = globalThis.document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'galeri.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  const gonder = page.locator('#ft-gonder');
  await expect(gonder).toBeEnabled();
  await expect(page.locator('#ft-taslak-durum')).toContainText('Yine de gönderebilirsiniz');
  expect(await page.evaluate(async () => {
    const { secilen, taslaktaki } = globalThis;
    return [secilen !== taslaktaki, taslaktaki.name, taslaktaki.size === secilen.size];
  })).toEqual([true, 'galeri.png', true]);

  const sayi = () => eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n;
  const once = sayi();
  await gonder.click();
  await expect(page.locator('#ft-gonderim-hata')).toContainText('Gönderilemedi: bağlantıyı kontrol edip tekrar deneyin.');
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  await expect(gonder).toBeEnabled();
  await gonder.click();
  await expect(page.locator('#ft-gonderim-durum')).toContainText('web panele gönderildi');
  await expect(page.locator('#ft-taslak-durum')).toBeHidden();
  expect(anahtarlar).toHaveLength(2);
  expect(anahtarlar[1]).toBe(anahtarlar[0]);
  expect(sayi()).toBe(once + 1);
});
