const { Buffer } = require('node:buffer');
const { test, expect, girisYap } = require('./yardimcilar');

test('iPhone görünümünde hızlı satış yapılabilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/hizli-satis');
  await page.locator('#ua-ara').fill('Parol 500');
  await page.locator('#hs-ara button[data-id]').filter({ hasText: /Parol 500mg/ }).click();
  await expect(page.locator('#hs-sepet')).toContainText('Parol 500mg');
  await page.locator('#hs-tamamla').click();
  await expect(page.getByText('Satış tamamlandı', { exact: false })).toBeVisible();
});

test('iPhone görünümünde fatura fotoğrafı sunucuya gönderilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const resim = await page.evaluate(() => {
    const resim = globalThis.document.createElement('canvas');
    resim.width = 160;
    resim.height = 90;
    const ctx = resim.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 160, 90);
    ctx.fillStyle = '#000';
    ctx.fillText('Test Faturasi', 10, 36);
    return resim.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#ft-galeri').setInputFiles({ name: 'deneme.png', mimeType: 'image/png', buffer: Buffer.from(resim, 'base64') });
  await expect(page.locator('#ft-gonder')).toBeEnabled();
  await page.locator('#ft-gonder').click();
  await expect(page.locator('#ft-son')).toContainText('E2E-DEMO');
  expect(eczam.veritabani.prepare("SELECT kaynak FROM faturalar WHERE fatura_no = 'E2E-DEMO'").get().kaynak).toBe('foto');
});

test('iPhone görünümünde PDF fatura eklenir; listede küçük resim, dokununca görüntüleyici açılır', async ({ page, eczam }) => {
  const PDFDocument = require('pdfkit');
  const pdf = await new Promise((coz) => {
    const d = new PDFDocument({ size: 'A4' });
    const parca = [];
    d.on('data', (p) => parca.push(p));
    d.on('end', () => coz(Buffer.concat(parca)));
    d.fontSize(24).text('TELEFON PDF SAYFA 1', 60, 80);
    d.addPage();
    d.fontSize(24).text('TELEFON PDF SAYFA 2', 60, 80);
    d.end();
  });
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await page.locator('#ft-pdf').setInputFiles({ name: 'fatura.pdf', mimeType: 'application/pdf', buffer: pdf });
  await expect(page.locator('#ft-sayfalar .ft-sayfa')).toHaveCount(2, { timeout: 20000 });
  await expect(page.locator('#ft-gonder')).toContainText('2 sayfa');
  await page.locator('#ft-gonder').click();
  const satir = page.locator('#ft-son [data-fatura]').first();
  await expect(satir).toContainText('E2E-DEMO');
  await expect.poll(() => satir.locator('img.ft-kucuk').evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  await satir.click();
  const gorucu = page.locator('.ft-gorucu');
  await expect(gorucu).toContainText('Sayfa 1 / 2');
  await gorucu.getByRole('button', { name: 'Sonraki sayfa' }).click();
  await expect(gorucu).toContainText('Sayfa 2 / 2');
  await expect(gorucu.getByRole('button', { name: 'Sonraki sayfa' })).toBeDisabled();
  await gorucu.getByRole('button', { name: 'Büyüt' }).click();
  await expect(gorucu.locator('img')).toHaveClass(/buyuk/);
  await gorucu.getByRole('button', { name: 'Kapat' }).click();
  await expect(page.locator('.ft-gorucu')).toHaveCount(0);
  // Bozuk PDF: anlasilir uyari, sayfa eklenmez
  await page.locator('#ft-pdf').setInputFiles({ name: 'bozuk.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 bozuk') });
  await expect(page.getByText('PDF açılamadı')).toBeVisible();
  expect(hatalar).toEqual([]);
});

test('telefon şifresiz bağlanır: kod gösterir, bilgisayarda "İzin ver" denince açılır; demo hesabı yok', async ({ page, browser, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.goto(eczam.base + '/mobil/');
  const kod = page.locator('.eslesme-kod');
  await expect(kod).toHaveText(/^\d{3} \d{3}$/);
  await expect(page.locator('#giris-form')).toBeHidden();
  await expect(page.locator('#demo-gir')).toHaveCount(0);
  const telefondaki = (await kod.textContent()).trim();

  const pc = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'tr-TR' });
  const pcSayfa = await pc.newPage();
  await girisYap(pcSayfa.request, eczam);
  await pcSayfa.goto(eczam.base + '/#anasayfa');
  const pencere = pcSayfa.locator('.modal', { hasText: 'Telefon bağlanmak istiyor' });
  await expect(pencere).toBeVisible({ timeout: 10000 });
  await expect(pencere.locator('.eslesme-pc-kod')).toHaveText(telefondaki);
  await pencere.getByRole('button', { name: 'İzin ver' }).click();

  // Telefon sifre sormadan ozet ekranina gecer
  await expect(page.locator('#giris-form')).toHaveCount(0, { timeout: 10000 });
  await expect(page).toHaveURL(/#\/ozet/);
  // Oturum kapansa da (cerez silinir) telefon anahtariyla yeniden kendisi girer
  await page.context().clearCookies();
  await page.goto(eczam.base + '/mobil/#/ozet');
  await expect(page).toHaveURL(/#\/ozet/, { timeout: 10000 });
  await expect(page.locator('.eslesme-kod')).toHaveCount(0);

  // Bagli telefon "Acik oturumlarim"da gorunur ve kaldirilabilir
  await pcSayfa.evaluate(() => globalThis.document.getElementById('oturumlar-btn').click());
  const oturumlar = pcSayfa.locator('.modal', { hasText: 'Bağlı telefonlar' });
  await expect(oturumlar).toContainText('iPhone');
  await oturumlar.getByRole('button', { name: 'Kaldır' }).click();
  await pcSayfa.getByRole('alertdialog').getByRole('button', { name: 'Sil' }).click();
  await expect(oturumlar.getByRole('button', { name: 'Kaldır' })).toHaveCount(0);
  expect(eczam.veritabani.prepare("SELECT COUNT(*) AS c FROM mobil_cihazlar WHERE durum = 'onaylandi'").get().c).toBe(0);
  await pc.close();
  expect(hatalar).toEqual([]);
});

test('iPhone Fatura Tara listesinde iade ve önceki faturadan bağlanan ürün rozeti görünür', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const id = Number(vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam, belge_tipi) VALUES (1, 'xml', 'okundu', 'Rozet Deposu', 'IADE-77', '2026-12-01', 50, 'iade')").run().lastInsertRowid);
  vt.prepare("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, ilac_kaynak) VALUES (?, 1, 'Hafiza urunu', 1, 'hafiza')").run(id);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const satir = page.locator('#ft-son .satir', { hasText: 'IADE-77' });
  await expect(satir.locator('.ft-iade')).toHaveText('İade');
  await expect(satir.locator('.ft-hafiza')).toContainText('1 ürün önceki faturadan');
  await expect(satir).toContainText('−');
});
