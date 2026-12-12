/* global document, window -- page.evaluate ve addInitScript icindeki kod tarayicida calisir */
// Alis faturalari: yapay zeka kapaliyken tarayicida yerel OCR ile okuma, satir guven bayraklari,
// supheli satirlari suzme/uste alma ve masaustu + 390 px mobil gorunum kontrolu.
const PDFDocument = require('pdfkit');
const { test, expect, girisYap } = require('./yardimcilar');

function parolaliPdfUret() {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      userPassword: 'gizli',
      ownerPassword: 'sahip'
    });
    const parcalar = [];
    doc.on('data', (parca) => parcalar.push(parca));
    doc.on('end', () => resolve(Buffer.concat(parcalar)));
    doc.on('error', reject);
    doc.text('DENEME PAROLALI FATURA');
    doc.end();
  });
}

async function ornekFaturaGorseli(page) {
  return page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 600;
    c.height = 840;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 600, 840);
    g.fillStyle = '#111111';
    g.font = '24px sans-serif';
    g.fillText('ANADOLU ECZA DEPOSU', 40, 80);
    g.fillText('1 PAROL 500 MG 8699546090115 10 KUTU 14,10 %10 14,10 141,00', 40, 160);
    return [c.toDataURL('image/jpeg', 0.85)];
  });
}

test('gerçek yerel OCR tarayıcıda sentetik faturanın numarasını okur', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const metin = await page.evaluate(async () => {
    const tuval = document.createElement('canvas');
    tuval.width = 1200;
    tuval.height = 350;
    const c = tuval.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, tuval.width, tuval.height);
    c.fillStyle = '#000';
    await document.fonts.load('700 76px Manrope');
    c.font = '700 76px Manrope';
    c.fillText('DENEME FATURA', 90, 100);
    c.fillText('Fatura No: 567891', 90, 210);
    return window.FaturaOCR.oku([tuval.toDataURL('image/png')]);
  });
  expect(metin).toMatch(/Fatura\s+No\s*:\s*567891\b/i);
});

test('bir kuruşluk fatura toplamı farkı ayrıntıda görünür', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const sayfalar = await ornekFaturaGorseli(page);
  const fiyatMetni = [
    'DENEME ECZA DEPOSU',
    'Fatura No: KRS2026000000001',
    'Fatura Tarihi: 08.12.2026',
    '1 DENEME URUN 8699999999991 5 KUTU 20,00 %0 %10 10,00 100,00',
    'Mal Hizmet Toplam Tutarı: 100,01 TL',
    'Hesaplanan KDV: 10,00 TL',
    'Ödenecek Tutar: 110,01 TL'
  ].join('\n');
  const yanit = await page.request.post(eczam.base + '/api/faturalar', {
    data: { sayfalar, okuma: 'yerel', ocr_metin: fiyatMetni }
  });
  expect(yanit.status()).toBe(201);
  const fatura = await yanit.json();
  expect(fatura.durum).toBe('kontrol');
  await page.goto(eczam.base + '/#faturalar');
  await page.locator(`#fa-liste-kart tbody tr[data-id="${fatura.id}"]`).click();
  await expect(page.getByText(/KDV hariç toplamı .*Fark: 0,01 TL/)).toBeVisible();
  await expect(page.getByText(/ödenecek tutardan .*Fark: 0,01 TL/)).toBeVisible();
});

test('fatura yerel OCR: AI kapaliyken okur, guven bayraklarini gosterir ve tasmaz', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));

  const oncekiAnahtar = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;

  try {
    await girisYap(page.request, eczam);
    const parol = eczam.veritabani.prepare("SELECT id FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
    const gecerliBarkod = '1234567890128';
    eczam.veritabani.prepare('UPDATE ilaclar SET barkod = ? WHERE id = ?').run(gecerliBarkod, parol.id);
    const sayfalar = await ornekFaturaGorseli(page);

    const ekle = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar } });
    expect(ekle.status()).toBe(201);
    const eklendi = await ekle.json();
    const { id } = eklendi;
    expect(eklendi.durum).toBe('bekliyor');

    const sahteMetin = [
      'ANADOLU ECZA DEPOSU A.S.',
      'VKN: 1234567890',
      'Fatura No: YRL2026000000101',
      'Fatura Tarihi: 08.12.2026',
      `1 PAROL 500 MG 20 TABLET ${gecerliBarkod} 10 KUTU 14,10 %0 %10 14,10 141,00`,
      '2 ŞÜPHELİ ÜRÜN 1234567890129 5 KUTU 20,00 %0 %18 9,00 50,00',
      'Mal Hizmet Toplam Tutarı: 191,00 TL',
      'Hesaplanan KDV: 23,10 TL',
      'Ödenecek Tutar: 214,10 TL'
    ].join('\n');

    await page.addInitScript((metin) => {
      window.Tesseract = {
        createWorker: async () => ({
          recognize: async () => ({ data: { text: metin } }),
          terminate: async () => {}
        })
      };
    }, sahteMetin);

    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(eczam.base + '/#faturalar');
    await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();

    const yerelBtn = page.locator('#fa-yerel-oku');
    await expect(yerelBtn).toBeVisible();
    await yerelBtn.click();

    await expect.poll(() => eczam.veritabani.prepare('SELECT okuyan FROM faturalar WHERE id = ?').get(id).okuyan).toBe('yerel-ocr');
    await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(2);
    await expect(page.locator('.form-ipucu', { hasText: 'okuyan: yerel-ocr' })).toBeVisible();

    const temizSatir = page.locator('#fa-kalemler tbody tr').nth(0);
    const supheliSatir = page.locator('#fa-kalemler tbody tr').nth(1);
    await expect(temizSatir).toHaveAttribute('data-guven', 'yuksek');
    await expect(supheliSatir).toHaveAttribute('data-guven', 'dusuk');
    await expect(supheliSatir).toHaveClass(/fa-satir-dusuk/);
    await expect(supheliSatir.locator('.fa-bayrak').first()).toBeVisible();
    await expect(supheliSatir.getByText('Barkod hatalı', { exact: true })).toBeVisible();

    // Suphelileri uste al: dusuk guvenli satir ilk siraya gelir
    await page.locator('#fa-supheli-uste').click();
    await expect(page.locator('#fa-kalemler tbody tr').first()).toHaveAttribute('data-guven', 'dusuk');

    // Yalniz supheliler suzgeci: yuksek guvenli satir gizlenir, tekrar tiklaninca geri gelir
    await page.locator('#fa-supheli-suz').click();
    await expect(page.locator('#fa-kalemler tbody tr[data-guven="yuksek"]')).toBeHidden();
    await expect(page.locator('#fa-kalemler tbody tr[data-guven="dusuk"]')).toBeVisible();
    await page.locator('#fa-supheli-suz').click();
    await expect(page.locator('#fa-kalemler tbody tr[data-guven="yuksek"]')).toBeVisible();

    // 390 px telefonda yatay tasma olmamali
    await page.setViewportSize({ width: 390, height: 844 });
    const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(tasma).toBeLessThanOrEqual(4);
    expect(hatalar).toEqual([]);
  } finally {
    if (oncekiAnahtar === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = oncekiAnahtar;
  }
});

test('parola korumalı PDF seçildiğinde uyarı gösterir ve fatura kaydı eklemez', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const oncekiSayi = eczam.veritabani.prepare('SELECT COUNT(*) AS sayi FROM faturalar').get().sayi;

  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#faturalar');

  const pdfBuffer = await parolaliPdfUret();
  await page.locator('#fa-foto').setInputFiles({
    name: 'parolali-fatura.pdf',
    mimeType: 'application/pdf',
    buffer: pdfBuffer
  });

  await expect(page.getByText('PDF parola korumalı. Parolasız bir kopya seçin.')).toBeVisible();

  const sonrakiSayi = eczam.veritabani.prepare('SELECT COUNT(*) AS sayi FROM faturalar').get().sayi;
  expect(sonrakiSayi).toBe(oncekiSayi);
});
