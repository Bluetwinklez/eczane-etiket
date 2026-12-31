// Fatura taslağı telefona yazılamasa da fatura gönderilir ve iki kez oluşmaz (iPhone 13).
const { test, expect, girisYap } = require('./yardimcilar');
const app = require('../server/app');

// Bilgisayardaki okuma denetim bitene kadar sürer; gönderim yazısı okuma sonucuyla değişmez
function okumayiTut() {
  let birak;
  const okuma = new Promise((c) => { birak = c; });
  const okuyucu = app.locals.faturaSayfaOcr;
  app.locals.faturaSayfaOcr = async (...a) => { await okuma; return okuyucu(...a); };
  return birak;
}

test('taslak saklanamazsa fatura bellekten gönderilir; kaybolan yanıttan sonra ikinci fatura oluşmaz', async ({ page, eczam }) => {
  const birak = okumayiTut();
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
  await expect(page.locator('#ft-gonderim-durum')).toContainText('bilgisayara gönderildi');
  await expect(page.locator('#ft-taslak-durum')).toBeHidden();
  expect(anahtarlar).toHaveLength(2);
  expect(anahtarlar[1]).toBe(anahtarlar[0]);
  expect(sayi()).toBe(once + 1);
  birak();
});

// Android seçilen dosyayı yalnız bir kez okutur; ikinci okuma NotReadableError verir
test('seçilen fotoğraf ve PDF bir kez okunur: taslak saklanır, geri gelir ve aynı baytlarla gönderilir', async ({ page, eczam }) => {
  const birak = okumayiTut();
  await girisYap(page.request, eczam);
  await page.addInitScript(() => {
    const g = globalThis;
    const okunan = new WeakSet();
    const secilenler = new WeakSet();
    g.document.addEventListener('change', (e) => { for (const f of e.target.files || []) secilenler.add(f); }, true);
    const birKez = (f) => {
      if (!secilenler.has(f)) return;
      if (okunan.has(f)) throw new g.DOMException('The requested file could not be read', 'NotReadableError');
      okunan.add(f);
    };
    for (const ad of ['arrayBuffer', 'text', 'slice', 'stream']) {
      const asil = g.Blob.prototype[ad];
      g.Blob.prototype[ad] = ad === 'arrayBuffer' || ad === 'text'
        ? async function oku(...a) { birKez(this); return asil.apply(this, a); }
        : function oku(...a) { birKez(this); return asil.apply(this, a); };
    }
    const bmp = g.createImageBitmap;
    g.createImageBitmap = async (f, ...a) => { birKez(f); return bmp(f, ...a); };
    const oku = g.FileReader.prototype.readAsDataURL;
    g.FileReader.prototype.readAsDataURL = function readAsDataURL(f) { birKez(f); return oku.call(this, f); };
  });
  const govdeler = [];
  await page.route('**/api/faturalar', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    govdeler.push(route.request().postDataJSON());
    return govdeler.length === 1 ? route.abort() : route.continue();
  });
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const resim = await page.evaluate(() => {
    const c = globalThis.document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    c.getContext('2d').fillRect(10, 10, 60, 30);
    return c.toDataURL('image/png').split(',')[1];
  });
  const pdf = Buffer.from(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
trailer<</Root 1 0 R/Size 4>>
%%EOF`).toString('base64');
  await page.locator('#ft-galeri').setInputFiles({ name: 'galeri.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
  await expect(page.locator('#ft-gonder')).toBeEnabled();
  await page.locator('#ft-pdf').setInputFiles({ name: 'fatura.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf, 'base64') });
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(2);
  // Döndürülen sayfanın özgün dosyası da ayrıca gönderilir
  await page.locator('[data-dondur="0"]').click();
  await expect(page.locator('.ft-sayfa').first()).toContainText('✎');
  await expect(page.locator('#ft-gonder')).toBeEnabled();
  await expect(page.locator('#ft-taslak-durum')).not.toContainText('kaydedilemedi');
  await page.reload();
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(2);
  await page.locator('#ft-gonder').click();
  await expect(page.locator('#ft-gonderim-hata')).toContainText('Gönderilemedi');
  await page.locator('#ft-gonder').click();
  await expect(page.locator('#ft-gonderim-durum')).toContainText('bilgisayara gönderildi');
  expect(govdeler).toHaveLength(2);
  expect(govdeler[1]).toEqual(govdeler[0]);
  expect(govdeler[1].ozgun_belgeler).toEqual([{ ad: 'fatura.pdf', veri: pdf }, { ad: 'galeri.png', veri: resim }]);
  birak();
});
