/* global document -- page.evaluate icindeki kod tarayicida calisir */
// "Fotoğraf / PDF yükle" ile seçilen bulanık ya da küçük fotoğraf gönderilmeden önce sorulur. Yalnız sentetik dosya.
const PDFDocument = require('pdfkit');
const { test, expect, girisYap } = require('./yardimcilar');

async function foto(page, ad, { en = 1000, boy = 1400, bulanik = 0 } = {}) {
  const veri = await page.evaluate(([w, h, r]) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, h);
    g.filter = r ? `blur(${r}px)` : 'none';
    g.fillStyle = '#111';
    g.font = '22px sans-serif';
    for (let y = 40; y < h - 20; y += 34) g.fillText('SENTETİK DENEME 12 KUTU 45,60 %10 547,20 — 1234567890 ABCDEFG', 30, y);
    return c.toDataURL('image/jpeg', 0.92).split(',')[1];
  }, [en, boy, bulanik]);
  return { name: ad, mimeType: 'image/jpeg', buffer: Buffer.from(veri, 'base64') };
}

function pdf() {
  return new Promise((coz) => {
    const d = new PDFDocument({ size: 'A5' });
    const parca = [];
    d.on('data', (p) => parca.push(p));
    d.on('end', () => coz({ name: 'deneme.pdf', mimeType: 'application/pdf', buffer: Buffer.concat(parca) }));
    d.text('DENEME PDF SAYFASI');
    d.end();
  });
}

// Gönderim sunucuya gitmeden yakalanır: burada yalnız ne zaman ve kaç sayfayla gönderildiği ölçülür
async function hazirla(page, eczam, genislik) {
  const gonderilen = [];
  await page.route((url) => url.pathname === '/api/faturalar', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    gonderilen.push(route.request().postDataJSON().sayfalar.length);
    await route.fulfill({ status: 500, json: { error: 'Deneme yanıtı' } });
  });
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: genislik, height: 844 });
  await page.goto(eczam.base + '/#faturalar');
  await expect(page.locator('#fa-foto')).toBeEnabled();
  return gonderilen;
}

const gonderimYaniti = (page) => page.waitForResponse((r) => new URL(r.url()).pathname === '/api/faturalar' && r.request().method() === 'POST');

for (const genislik of [390, 1024]) {
  test(`${genislik} px: bulanık ve küçük fotoğraf tek pencerede sorulur; "Yeniden seç" göndermez, "Yine de oku" gönderir`, async ({ page, eczam }) => {
    const gonderilen = await hazirla(page, eczam, genislik);
    const dosyalar = [
      await foto(page, 'net.jpg'),
      await foto(page, 'kucuk.jpg', { en: 500, boy: 700 }),
      await foto(page, 'bulanik.jpg', { bulanik: 3 }),
      await pdf()
    ];
    // Playwright dosya seçiciyi ilk dinleyiciyle yakalamaya başlar; Enter ile yarışmasın diye önceden kurulur
    page.on('filechooser', () => {});
    await page.locator('#fa-foto').setInputFiles(dosyalar);
    const pencere = page.getByRole('alertdialog', { name: 'Fotoğraf net görünmüyor' });
    await expect(pencere).toContainText('kucuk.jpg: Fotoğraf küçük (çözünürlük düşük)');
    await expect(pencere).toContainText('bulanik.jpg: Görüntü bulanık');
    await expect(pencere).not.toContainText('net.jpg');
    await expect(pencere).not.toContainText('deneme.pdf');
    await expect(pencere.getByRole('button', { name: 'Yeniden seç' })).toBeFocused();
    expect(gonderilen).toEqual([]);
    expect(await pencere.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= document.documentElement.clientWidth)).toBe(true);

    // Klavyeyle: odak "Yeniden seç" düğmesindeyken Enter dosya seçiciyi açar, hiçbir şey gönderilmez
    const secici = page.waitForEvent('filechooser');
    await page.keyboard.press('Enter');
    const yeniden = await secici;
    await expect(pencere).toHaveCount(0);
    expect(gonderilen).toEqual([]);

    await yeniden.setFiles(dosyalar);
    const yanit = gonderimYaniti(page);
    await pencere.getByRole('button', { name: 'Yine de oku' }).click();
    await yanit;
    expect(gonderilen).toEqual([4]);
  });

  test(`${genislik} px: net fotoğraf ve PDF soru çıkarmadan gider`, async ({ page, eczam }) => {
    const gonderilen = await hazirla(page, eczam, genislik);
    for (const [dosya, sayi] of [[await foto(page, 'net.jpg'), 1], [await pdf(), 2]]) {
      await expect(page.locator('#fa-foto')).toBeEnabled();
      const yanit = gonderimYaniti(page);
      await page.locator('#fa-foto').setInputFiles(dosya);
      await yanit;
      expect(gonderilen).toHaveLength(sayi);
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
    }
  });
}

test('ölçüm modülü yüklenemezse küçük fotoğraf sorulmadan gönderilir', async ({ page, eczam }) => {
  await page.route('**/mobil/fatura-gorsel-kalitesi.js', (route) => route.abort());
  const gonderilen = await hazirla(page, eczam, 1024);
  const yanit = gonderimYaniti(page);
  await page.locator('#fa-foto').setInputFiles(await foto(page, 'kucuk.jpg', { en: 500, boy: 700 }));
  await yanit;
  expect(gonderilen).toEqual([1]);
});
