/* global document -- canvas is used in page.evaluate */
const fs = require('node:fs');
const path = require('node:path');
const { test, expect, girisYap } = require('./yardimcilar');

test('two Turkish invoice images from mobile to real, local browser OCR', async ({ page, eczam }) => {
  test.setTimeout(65000);
  delete process.env.ANTHROPIC_API_KEY;
  delete require('../server/app').locals.faturaOkuyucu;
  const snapshot = () => ['ilac_stok', 'stok_hareketleri', 'tedarikci_hareketleri'].map(
    (table) => JSON.stringify(eczam.veritabani.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all())
  );
  const stock = snapshot();
  const assets = new Map(), blocked = [], warnings = [];
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === eczam.base || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    blocked.push(url.origin);
    return route.abort();
  });
  page.context().on('response', (resp) => {
    const url = new URL(resp.url());
    if (url.pathname.startsWith('/ocr/')) assets.set(url.pathname, resp.status());
  });
  page.on('console', (msg) => { if (msg.type() === 'error') warnings.push(msg.text()); });
  try {
    await girisYap(page.request, eczam);
    const xml = fs.readFileSync(path.join(__dirname, '../tests/ornekler/e-fatura-ornek.xml'));
    const sendXml = () => page.request.post(eczam.base + '/api/faturalar/xml', {
      headers: { 'Content-Type': 'application/xml' }, data: xml
    });
    const xmlResponse = await sendXml();
    expect(xmlResponse.status()).toBe(201);
    const xmlId = (await xmlResponse.json()).id;
    const parsedXml = await (await page.request.get(eczam.base + '/api/faturalar/' + xmlId)).json();
    expect(parsedXml).toMatchObject({ kaynak: 'xml', fatura_no: 'DEP2026000012345', toplam: 521.4, kdv: 47.4 });
    expect((await sendXml()).status()).toBe(409);
    expect(snapshot()).toEqual(stock);

    await page.goto(eczam.base + '/mobil/#/fatura-tara');
    const barcode = eczam.veritabani.prepare("SELECT barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get().barkod;
    const inputs = await page.evaluate((barcode) => {
      const make = (lines, sideways) => {
        const c = document.createElement('canvas');
        c.width = 1500;
        c.height = 650;
        const ctx = c.getContext('2d');
        ctx.fillStyle = sideways ? '#e6e6e6' : '#ffffff';
        ctx.fillRect(0, 0, 1500, 650);
        ctx.fillStyle = sideways ? '#676767' : '#101010';
        ctx.font = '32px sans-serif';
        lines.forEach((line, i) => ctx.fillText(line, 48, 68 + i * 55));
        if (!sideways) return c.toDataURL('image/png').split(',')[1];
        const r = document.createElement('canvas');
        r.width = c.height;
        r.height = c.width;
        const rotated = r.getContext('2d');
        rotated.translate(0, r.height);
        rotated.rotate(-Math.PI / 2);
        rotated.drawImage(c, 0, 0);
        return r.toDataURL('image/png').split(',')[1];
      };
      return [
        make(['SAYFA İKİ', '2 ŞÜPHELİ ÜRÜN 8699999999991 5 KUTU 20,00 %0 %18 9,00 50,00',
          'Mal Hizmet Toplam Tutarı: 191,00 TL', 'Hesaplanan KDV: 23,10 TL', 'Ödenecek Tutar: 214,10 TL'], true),
        make(['IŞIK ECZA DEPOSU A.Ş.', 'VKN: 1234567890', 'Fatura No: YRL2026000000101',
          'Fatura Tarihi: 08.12.2026', `1 PAROL 500 MG 20 TABLET ${barcode} 10 KUTU 15,00 %6 %10 14,10 141,00`], false)
      ];
    }, barcode);
    await page.locator('#ft-galeri').setInputFiles(inputs.map((data, i) => ({
      name: `sentetik-${i}.png`, mimeType: 'image/png', buffer: Buffer.from(data, 'base64')
    })));
    await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(2);
    await page.getByRole('button', { name: 'Sayfa 1 döndür' }).click();
    const first = page.locator('#ft-sayfalar .ft-sayfa img').first();
    await expect.poll(() => first.evaluate((im) => [im.naturalWidth, im.naturalHeight])).toEqual([1500, 650]);
    await page.getByRole('button', { name: 'Sonraya taşı' }).click();
    const upload = page.waitForResponse((r) => r.url().endsWith('/api/faturalar') && r.request().method() === 'POST');
    await page.locator('#ft-gonder').click();
    const uploaded = await upload;
    expect(uploaded.status()).toBe(201);
    const { id, durum } = await uploaded.json();
    expect(durum).toBe('bekliyor');
    expect(snapshot()).toEqual(stock);
    const go = Date.now();
    await page.goto(eczam.base + '/#faturalar');
    const csp = (await page.request.get(eczam.base + '/')).headers()['content-security-policy'];
    expect(csp).toMatch(/(?:^|; )script-src 'self';/);
    expect(csp).not.toMatch(/(?:^|; )worker-src[^;]*blob:/);
    await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();
    const written = page.waitForResponse((r) => r.url().endsWith('/yerel-oku'), { timeout: 25000 });
    await page.locator('#fa-yerel-oku').click();
    const ocr = await written;
    const raw = ocr.request().postDataJSON().metin;
    const parsed = await (await page.request.get(eczam.base + '/api/faturalar/' + id)).json();
    await test.info().attach('synthetic-ocr-evidence', {
      body: JSON.stringify({ ms: Date.now() - go, code: ocr.status(), raw, parsed, assets: [...assets], warnings, blocked }),
      contentType: 'application/json'
    });
    expect(ocr.status()).toBe(200);
    expect(raw.split('--- SAYFA 2 ---')[0]).toContain('PAROL');
    expect(raw.split('--- SAYFA 2 ---')[1]).toContain('ŞÜPHELİ');
    expect(parsed).toMatchObject({ okuyan: 'yerel-ocr', sayfa_sayisi: 2, fatura_no: 'YRL2026000000101', kdv_haric: 191, kdv: 23.1 });
    expect(parsed.durum).toBe('kontrol'); // The second line has a deliberately inconsistent value.
    expect(parsed.kalemler).toHaveLength(2);
    expect(parsed.kalemler[0]).toMatchObject({ barkod: barcode, miktar: 10, tutar: 141 });
    await expect(page.locator('#fa-kalemler tbody tr').nth(1)).toHaveAttribute('data-guven', 'dusuk');
    for (const resource of ['/ocr/tesseract.min.js', '/ocr/worker.min.js', '/ocr/dil/tur.traineddata.gz']) {
      expect(assets.get(resource), resource).toBe(200);
    }
    expect([...assets].some(([x, s]) => /wasm\.js$/.test(x) && s === 200)).toBeTruthy();
    expect(blocked).toEqual([]);
    expect(warnings.filter((text) => text.includes('Content Security Policy'))).toEqual([]);
    expect(snapshot()).toEqual(stock);
  } finally {
    console.log(JSON.stringify({ assets: [...assets], warnings, blocked }));
  }
});
