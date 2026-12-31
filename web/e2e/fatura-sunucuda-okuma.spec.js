// Bilgisayarda okunamayan fotoğraf: fatura listesinde ve faturada neden yazar, yeniden okutma düğmeleri durur.
const { test, expect, bilgisayarOkusun, girisYap, bolumunuAc } = require('./yardimcilar');
const { AxeBuilder } = require('@axe-core/playwright');
const app = require('../server/app');
const { griPngYaz } = require('../server/faturaKisiselMaske');

const png = griPngYaz({ genislik: 60, yukseklik: 40, gri: new Uint8Array(60 * 40).fill(255) });

test('okunamayan fatura listede ve faturada nedenini gösterir; okunurken yerel okuma olduğu yazar', async ({ page, eczam }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let ac;
  const kapi = new Promise((r) => { ac = r; });
  app.locals.faturaSayfaOcr = async () => { await kapi; return { png, satirlar: [] }; };
  await girisYap(page.request, eczam);
  await bilgisayarOkusun(page.request, eczam);
  const yanit = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar: ['data:image/png;base64,' + png.toString('base64')] } });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await expect(page.getByText(/bilgisayarında yerel OCR ile okunuyor/)).toBeVisible();
  await expect(page.getByText(/Yapay zekâ faturayı okuyor/)).toHaveCount(0);
  ac();
  await expect(page.getByText(/okunabilir yazı bulunamadı/).first()).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#fa-yerel-oku')).toBeVisible();
  await expect(page.locator('#fa-oku')).toBeVisible();
  await expect(page.locator('#fa-elle-gir')).toBeVisible();
  await page.locator('#fa-geri').click();
  const satir = page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`);
  await expect(satir).toContainText('Elle girilecek');
  await expect(satir.locator('.fa-okuma-notu')).toContainText('okunabilir yazı bulunamadı');
  const sonuc = await new AxeBuilder({ page }).include('.fa-okuma-notu').withRules(['color-contrast']).analyze();
  expect(sonuc.violations).toEqual([]);
});

test('yan önizleme: önce durum, neden ve okutma düğmeleri; okuma bitince kendini yeniler', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let ac;
  const kapi = new Promise((r) => { ac = r; });
  app.locals.faturaSayfaOcr = async () => { await kapi; return { png, satirlar: [] }; };
  await girisYap(page.request, eczam);
  await bilgisayarOkusun(page.request, eczam);
  await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar: ['data:image/png;base64,' + png.toString('base64')] } });
  await page.goto(`${eczam.base}/#faturalar`);
  await page.locator('#fa-liste-kart .fa-fatura-sec').click();
  const kart = page.locator('#fa-onizleme-okuma');
  await expect(kart).toContainText('bu eczanenin bilgisayarında okunuyor');
  await expect(kart.locator('[data-onizleme-oku]')).toHaveCount(0);
  ac();
  await expect(kart).toContainText('Bu fatura okunmadı.', { timeout: 20000 });
  await expect(kart).toContainText('okunabilir yazı bulunamadı');
  const detay = page.locator('#fa-secili-detay');
  await expect(detay).not.toContainText('Yapay zekâ kullanımı');
  await expect(detay).not.toContainText('Fatura tarihi');
  for (const ad of ['Yerel OCR ile oku', 'Yapay zekâ ile oku', 'Faturayı aç']) {
    const d = kart.getByRole('button', { name: ad });
    await d.scrollIntoViewIfNeeded();
    await expect(d).toBeVisible();
  }
  const ust = await detay.evaluate((el) => el.querySelector('#fa-onizleme-ac').getBoundingClientRect().bottom - el.getBoundingClientRect().top);
  expect(ust).toBeLessThan(400);
  const sonuc = await new AxeBuilder({ page }).include('#fa-onizleme-okuma').analyze();
  expect(sonuc.violations).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('onizleme.png') });

  // Yapay zekâ düğmesi var olan onay sorusunu açar; vazgeçilince hiçbir şey gönderilmez
  let gonderim = 0;
  page.on('request', (r) => { if (r.url().includes('/yeniden-oku')) gonderim++; });
  await kart.getByRole('button', { name: 'Yapay zekâ ile oku' }).click();
  await expect(page.getByText('yapay zekâ hizmetine gönderilecek')).toBeVisible();
  await page.getByRole('button', { name: 'Vazgeç' }).click();
  expect(gonderim).toBe(0);

  // Yerel düğme tarayıcıdaki okumayı başlatır
  await page.evaluate(() => { globalThis.FaturaOCR = { oku: async () => 'DENEME ECZA DEPOSU\nVKN: 1234567890\nFatura No: DNM2026000000901\nFatura Tarihi: 05.12.2026\nÖdenecek Tutar: 550,00 TL' }; });
  await page.locator('#fa-geri').click();
  const okundu = page.waitForResponse((r) => r.url().includes('/yerel-oku') && r.request().method() === 'POST');
  await kart.getByRole('button', { name: 'Yerel OCR ile oku' }).click();
  expect((await okundu).status()).toBe(200);
  await expect(page.getByText('DNM2026000000901').first()).toBeVisible();
});

test('yapay zekâ kullanım kartı: kullanım yoksa hiç görünmez, varsa önizlemede ve faturada en sonda durur', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const ekle = (no) => {
    const id = Number(vt.prepare("INSERT INTO faturalar (sube_id, kaynak, fatura_no, tarih, durum) VALUES (1, 'foto', ?, '2026-12-05', 'kontrol')").run(no).lastInsertRowid);
    vt.prepare("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim_fiyat, tutar) VALUES (?, 1, 'DENEME TABLET', 1, 10, 10)").run(id);
    return id;
  };
  const kullanimsiz = ekle('SENTETIK-YOK');
  const kullanimli = ekle('SENTETIK-VAR');
  vt.prepare("INSERT INTO fatura_yz_kullanimi (sube_id, fatura_id, model, saglayici, giris, cikis, basarili) VALUES (1, ?, 'sentetik-model', 'anthropic', 100, 50, 1)").run(kullanimli);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar`);
  const detay = page.locator('#fa-secili-detay');
  const kart = page.getByRole('region', { name: 'Faturanın yapay zekâ kullanımı' });
  const kartSonda = (tablo) => kart.evaluate((el, t) => Boolean(globalThis.document.querySelector(t).compareDocumentPosition(el) & 4) && !el.nextElementSibling, tablo);
  for (const [id, no, var_] of [[kullanimsiz, 'SENTETIK-YOK', false], [kullanimli, 'SENTETIK-VAR', true]]) {
    await page.locator(`#fa-liste-kart tr[data-id="${id}"] .fa-fatura-sec`).click();
    await expect(detay.locator('#fa-detay-baslik')).toContainText(no);
    await expect(kart).toHaveCount(var_ ? 1 : 0);
    if (var_) expect(await kartSonda('#fa-secili-detay .fa-detay-kalemler')).toBe(true);
    await page.locator('#fa-onizleme-ac').click();
    await expect(page.locator('#fa-kalemler')).toBeVisible();
    await bolumunuAc(page.locator('#fa-kisayollar'));
    await expect(kart).toHaveCount(var_ ? 1 : 0);
    if (var_) expect(await kartSonda('#fa-kalemler')).toBe(true);
    await page.locator('#fa-geri').click();
    await expect(detay.locator('#fa-detay-baslik')).toBeVisible();
  }
});
