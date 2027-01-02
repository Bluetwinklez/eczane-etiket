/* global document, window, location, DataTransfer, ClipboardEvent -- page.evaluate ve addInitScript icindeki kod tarayicida calisir */
// Alis faturalari: yapay zeka kapaliyken tarayicida yerel OCR ile okuma, satir guven bayraklari,
// supheli satirlari suzme/uste alma ve masaustu + 390 px mobil gorunum kontrolu.
const PDFDocument = require('pdfkit');
const { test, expect, girisYap, faturaGorunumu, menudenTikla, menudenSec, kutuDegeri, bolumunuAc } = require('./yardimcilar');
// Erişilebilirlik denetimi yerleşmiş ekranda yapılır; soluktan belirme sırasında ölçülen kontrast gerçek değildir.
test.use({ reducedMotion: 'reduce' });
const app = require('../server/app');
const { griPngYaz } = require('../server/faturaKisiselMaske');

// Gönderilen fotoğrafı sunucu kendi yerel OCR'ıyla da okur; test bu okumanın sonucunu belirler ve bitmesini bekler
const SAYFA_PNG = griPngYaz({ genislik: 60, yukseklik: 40, gri: new Uint8Array(60 * 40).fill(255) });
const sunucuOcrKur = (metinler) => {
  app.locals.faturaSayfaOcr = async () => ({
    png: SAYFA_PNG, satirlar: metinler.map((metin, i) => ({ metin, x: 2, y: 2 + i * 10, genislik: 50, yukseklik: 6, kelimeler: [] }))
  });
};
const sunucuOkumasiBitsin = (eczam, id, durum) => expect
  .poll(() => eczam.veritabani.prepare('SELECT durum FROM faturalar WHERE id = ?').get(id).durum, { timeout: 15000 }).toMatch(durum);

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

async function ornekFaturaGorseli(page, etiket = '') {
  return page.evaluate((ek) => {
    const c = document.createElement('canvas');
    c.width = 600;
    c.height = 840;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 600, 840);
    g.fillStyle = '#111111';
    g.font = '24px sans-serif';
    g.fillText('ANADOLU ECZA DEPOSU' + (ek ? ` ${ek}` : ''), 40, 80);
    g.fillText('1 PAROL 500 MG 8699546090115 10 KUTU 14,10 %10 14,10 141,00', 40, 160);
    return [c.toDataURL('image/jpeg', 0.85)];
  }, etiket);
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

test('gerçek yerel OCR: EXIF yönü uygulanır (telefon fotoğrafı yan çekilmiş JPEG)', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const okuma = await page.evaluate(async () => {
    // Görüntü 90° sola döndürülmüş saklanır; EXIF yönü 6 (90° sağa çevir) ile dik görünür
    const tuval = document.createElement('canvas');
    tuval.width = 350;
    tuval.height = 1200;
    const c = tuval.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, tuval.width, tuval.height);
    c.translate(0, tuval.height);
    c.rotate(-Math.PI / 2);
    c.fillStyle = '#000';
    await document.fonts.load('700 76px Manrope');
    c.font = '700 76px Manrope';
    c.fillText('DENEME FATURA', 90, 100);
    c.fillText('Fatura No: 567892', 90, 210);
    const jpeg = Uint8Array.from(atob(tuval.toDataURL('image/jpeg', 0.92).split(',')[1]), (k) => k.charCodeAt(0));
    const exif = [0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
    const yeni = new Uint8Array(jpeg.length + exif.length);
    yeni.set(jpeg.subarray(0, 2), 0);
    yeni.set(exif, 2);
    yeni.set(jpeg.subarray(2), 2 + exif.length);
    let ikili = '';
    for (const b of yeni) ikili += String.fromCharCode(b);
    return window.FaturaOCR.okuAyrintili(['data:image/jpeg;base64,' + btoa(ikili)]);
  });
  expect(okuma.motor).toBe('pp-ocrv5-mobile-latin');
  expect(okuma.metin).toMatch(/Fatura\s+No\s*:\s*567892\b/i);
  // Konumlar dik görüntünün düzleminde: yatay sayfa
  expect(okuma.konumlar[0].genislik).toBeGreaterThan(okuma.konumlar[0].yukseklik);
});

test('PP-OCRv5 modeli yüklenemezse yerel OCR Tesseract ile okur', async ({ page, context, eczam }) => {
  await girisYap(page.request, eczam);
  await context.route('**/ocr/paddle/det.onnx', (r) => r.abort());
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const okuma = await page.evaluate(async () => {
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
    return window.FaturaOCR.okuAyrintili([tuval.toDataURL('image/png')]);
  });
  expect(okuma.motor).toBe('tesseract.js-tur');
  // Yedek motorun rakam doğruluğu ölçülmez; okumanın tamamlandığı denetlenir
  expect(okuma.metin).toMatch(/Fatura\s+No/i);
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
  await page.locator('#fa-onizleme-ac').click();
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

    // Sunucu fotoğrafta yazı bulamaz: fatura boş ve "bekliyor" kalır, kullanıcı tarayıcıda okutur
    sunucuOcrKur([]);
    const ekle = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar } });
    expect(ekle.status()).toBe(201);
    const eklendi = await ekle.json();
    const { id } = eklendi;
    expect(eklendi.durum).toBe('okunuyor');
    await sunucuOkumasiBitsin(eczam, id, /^bekliyor$/);
    expect(eczam.veritabani.prepare('SELECT okuyan, fatura_no FROM faturalar WHERE id = ?').get(id)).toEqual({ okuyan: null, fatura_no: null });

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

    // PP-OCRv5 işçisi yüklenemezse yedek motor (Tesseract) kullanılır; burada sahte Tesseract'a düşülür
    await page.route('**/js/fatura-ocr-isci.js', (r) => r.abort());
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
    await page.locator('#fa-onizleme-ac').click();

    const yerelBtn = page.locator('#fa-yerel-oku');
    await expect(await bolumunuAc(yerelBtn)).toBeVisible();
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
    await page.locator('#fa-satir-araclari > summary').click();
    await page.locator('#fa-supheli-uste').click();
    await expect(page.locator('#fa-kalemler tbody tr').first()).toHaveAttribute('data-guven', 'dusuk');

    // Yalniz supheliler suzgeci: yuksek guvenli satir gizlenir, tekrar tiklaninca geri gelir
    await page.locator('#fa-satir-araclari > summary').click();
    await page.locator('#fa-supheli-suz').click();
    await expect(page.locator('#fa-kalemler tbody tr[data-guven="yuksek"]')).toBeHidden();
    await expect(page.locator('#fa-kalemler tbody tr[data-guven="dusuk"]')).toBeVisible();
    await page.locator('#fa-satir-araclari > summary').click();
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

async function gecikmeliSentetikOcrKur(page) {
  await page.evaluate(() => {
    window.__ocrIsler = [];
    window.FaturaOCR = {
      oku: (sayfalar, ilerleme) =>
        new Promise((resolve, reject) => {
          window.__ocrIsler.push({ sayfalar, ilerleme, resolve, reject });
        })
    };
  });
}

function sentetikOcrMetni(faturaNo) {
  return [
    'ANADOLU ECZA DEPOSU A.S.',
    'VKN: 1234567890',
    `Fatura No: ${faturaNo}`,
    'Fatura Tarihi: 08.12.2026',
    '1 DENEME URUN A 8699999999991 5 KUTU 20,00 %0 %10 10,00 100,00',
    'Mal Hizmet Toplam Tutarı: 100,00 TL',
    'Hesaplanan KDV: 10,00 TL',
    'Ödenecek Tutar: 110,00 TL'
  ].join('\n');
}

test('gecikmeli yerel OCR sırasında başka faturaya geçilince eski iş yeni faturayı çizmez', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));

  const oncekiAnahtar = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;

  try {
    await girisYap(page.request, eczam);
    const sayfalarA = await ornekFaturaGorseli(page, 'A');
    const sayfalarB = await ornekFaturaGorseli(page, 'B');

    // Sunucu iki faturayı ayrı ayrı okur: her birinin kendi numarası olur, tarayıcıdaki eski işin numarası üçüncü bir numaradır
    const ekleVeOkut = async (sayfalar, no) => {
      sunucuOcrKur(['DENEME ECZA DEPOSU', `FATURA NO ${no}`]);
      const ekle = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar } });
      expect(ekle.status()).toBe(201);
      const fatura = await ekle.json();
      await sunucuOkumasiBitsin(eczam, fatura.id, /^(okundu|kontrol)$/);
      return fatura;
    };
    const faturaA = await ekleVeOkut(sayfalarA, 'DNM2026000000011');
    const faturaB = await ekleVeOkut(sayfalarB, 'DNM2026000000012');
    const kayitB = () => ({
      fatura: eczam.veritabani.prepare('SELECT * FROM faturalar WHERE id = ?').get(faturaB.id),
      kalemler: eczam.veritabani.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY id').all(faturaB.id)
    });
    const oncekiB = kayitB();
    expect(oncekiB.fatura.fatura_no).toBe('DNM2026000000012');

    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(eczam.base + '/#faturalar');
    await gecikmeliSentetikOcrKur(page);

    await page.locator(`#fa-liste-kart tbody tr[data-id="${faturaA.id}"]`).click();
    await page.locator('#fa-onizleme-ac').click();
    await menudenTikla(page.locator('#fa-yerel-oku'));
    await page.waitForFunction(() => window.__ocrIsler.length === 1);
    await expect(page.locator('#fa-ocr-durum')).toBeVisible();
    await expect(page.locator('#fa-yerel-oku')).toBeDisabled();

    await page.locator('#fa-geri').click();
    await page.locator(`#fa-liste-kart tbody tr[data-id="${faturaB.id}"]`).click();
    await page.locator('#fa-onizleme-ac').click();

    const notAlani = page.locator('#fa-form input[name="notlar"]');
    await notAlani.fill('IKINCI FATURA TASLAK');
    await expect(page.locator('#fa-ocr-durum')).toBeHidden();
    await expect(page.locator('#fa-yerel-oku')).toBeEnabled();

    const yanitBekle = page.waitForResponse(
      (res) => res.url().includes(`/api/faturalar/${faturaA.id}/yerel-oku`) && res.status() === 200
    );
    await page.evaluate((metin) => {
      const is = window.__ocrIsler[0];
      is.ilerleme('Eski iş ilerleme mesajı');
      is.resolve(metin);
    }, sentetikOcrMetni('YRL2026000000201'));
    await yanitBekle;
    await page.evaluate(() => new Promise((r) => window.requestAnimationFrame(() => window.requestAnimationFrame(r))));

    await expect
      .poll(() => eczam.veritabani.prepare('SELECT okuyan, fatura_no FROM faturalar WHERE id = ?').get(faturaA.id))
      .toEqual({ okuyan: 'yerel-ocr', fatura_no: 'YRL2026000000201' });

    await expect(notAlani).toHaveValue('IKINCI FATURA TASLAK');
    await expect(page.locator('#fa-form input[name="fatura_no"]')).toHaveValue('DNM2026000000012');
    await expect(page.locator('#fa-ocr-durum')).toBeHidden();
    await expect(page.locator('#fa-yerel-oku')).toBeEnabled();
    // Eski iş ikinci faturanın hiçbir alanına ve satırına dokunmadı
    expect(kayitB()).toEqual(oncekiB);
    expect(hatalar).toEqual([]);
  } finally {
    if (oncekiAnahtar === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = oncekiAnahtar;
  }
});

test('gecikmeli yerel OCR sırasında başka bölüme geçilince eski iş yeni ekranı bozmaz', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));

  const oncekiAnahtar = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;

  try {
    await girisYap(page.request, eczam);
    const sayfalarA = await ornekFaturaGorseli(page, 'A');
    const sayfalarB = await ornekFaturaGorseli(page, 'B');

    const ekleA = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar: sayfalarA } });
    const ekleB = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar: sayfalarB } });
    expect(ekleA.status()).toBe(201);
    expect(ekleB.status()).toBe(201);
    const faturaA = await ekleA.json();
    const faturaB = await ekleB.json();

    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(eczam.base + '/#faturalar');
    await gecikmeliSentetikOcrKur(page);

    // 1) Fatura ayrintisindan liste -> Depo karsilastirma sekmesine gecis
    await page.locator(`#fa-liste-kart tbody tr[data-id="${faturaA.id}"]`).click();
    await page.locator('#fa-onizleme-ac').click();
    await menudenTikla(page.locator('#fa-yerel-oku'));
    await page.waitForFunction(() => window.__ocrIsler.length === 1);

    await page.locator('#fa-geri').click();
    await page.locator('[data-fa-ana="urunler"]').click();
    await faturaGorunumu(page, 'depo');
    await expect(page.locator('#dk-bas')).toBeVisible();

    const yanitA = page.waitForResponse(
      (res) => res.url().includes(`/api/faturalar/${faturaA.id}/yerel-oku`) && res.status() === 200
    );
    await page.evaluate((metin) => {
      const is = window.__ocrIsler[0];
      is.ilerleme('Sekme değişimi sonrası ilerleme');
      is.resolve(metin);
    }, sentetikOcrMetni('YRL2026000000301'));
    await yanitA;
    await page.evaluate(() => new Promise((r) => window.requestAnimationFrame(() => window.requestAnimationFrame(r))));

    await expect
      .poll(() => eczam.veritabani.prepare('SELECT okuyan FROM faturalar WHERE id = ?').get(faturaA.id).okuyan)
      .toBe('yerel-ocr');
    await expect(page.locator('#dk-bas')).toBeVisible();
    await expect(page.locator('#content #fa-form')).toHaveCount(0);
    await expect(page.locator('#content #fa-ocr-durum')).toHaveCount(0);

    // 2) Fatura ayrintisindan baska ana bolume (#ilaclar) gecis
    await page.locator('[data-fa-ana="faturalar"]').click();
    await faturaGorunumu(page, 'liste');
    await page.locator(`#fa-liste-kart tbody tr[data-id="${faturaB.id}"]`).click();
    await page.locator('#fa-onizleme-ac').click();
    await menudenTikla(page.locator('#fa-yerel-oku'));
    await page.waitForFunction(() => window.__ocrIsler.length === 2);

    await menudenSec(page, 'ilaclar');
    await expect(page.locator('#page-title')).toHaveText('Stok ve Miat Listesi');

    const yanitB = page.waitForResponse(
      (res) => res.url().includes(`/api/faturalar/${faturaB.id}/yerel-oku`) && res.status() === 200
    );
    await page.evaluate((metin) => {
      const is = window.__ocrIsler[1];
      is.ilerleme('Bölüm değişimi sonrası ilerleme');
      is.resolve(metin);
    }, sentetikOcrMetni('YRL2026000000302'));
    await yanitB;
    await page.evaluate(() => new Promise((r) => window.requestAnimationFrame(() => window.requestAnimationFrame(r))));

    await expect
      .poll(() => eczam.veritabani.prepare('SELECT okuyan FROM faturalar WHERE id = ?').get(faturaB.id).okuyan)
      .toBe('yerel-ocr');
    await expect(page.locator('#page-title')).toHaveText('Stok ve Miat Listesi');
    await expect(page.locator('#content #fa-form')).toHaveCount(0);
    await expect(page.locator('#content #fa-ocr-durum')).toHaveCount(0);
    expect(hatalar).toEqual([]);
  } finally {
    if (oncekiAnahtar === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = oncekiAnahtar;
  }
});

test('aktif faturada yerel OCR hatası sonrası yeniden deneme çalışır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));

  const oncekiAnahtar = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;

  try {
    await girisYap(page.request, eczam);
    const sayfalar = await ornekFaturaGorseli(page);

    const ekle = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar } });
    expect(ekle.status()).toBe(201);
    const fatura = await ekle.json();

    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(eczam.base + '/#faturalar');
    await gecikmeliSentetikOcrKur(page);

    await page.locator(`#fa-liste-kart tbody tr[data-id="${fatura.id}"]`).click();
    await page.locator('#fa-onizleme-ac').click();
    await menudenTikla(page.locator('#fa-yerel-oku'));
    await page.waitForFunction(() => window.__ocrIsler.length === 1);

    await page.evaluate(() => {
      window.__ocrIsler[0].ilerleme('Sentetik okuma %50');
    });
    await expect(page.locator('#fa-ocr-durum')).toBeVisible();
    await expect(page.locator('#fa-ocr-durum')).toHaveText('Sentetik okuma %50');
    await expect(page.locator('#fa-yerel-oku')).toBeDisabled();

    await page.evaluate(() => {
      window.__ocrIsler[0].reject(new Error('Sentetik OCR hatası'));
    });
    await expect(page.getByText('Sentetik OCR hatası')).toBeVisible();
    await expect(page.locator('#fa-ocr-durum')).toBeHidden();
    await expect(page.locator('#fa-yerel-oku')).toBeEnabled();

    // Yeniden deneme
    await menudenTikla(page.locator('#fa-yerel-oku'));
    await page.waitForFunction(() => window.__ocrIsler.length === 2);

    const yanitBekle = page.waitForResponse(
      (res) => res.url().includes(`/api/faturalar/${fatura.id}/yerel-oku`) && res.status() === 200
    );
    await page.evaluate((metin) => {
      window.__ocrIsler[1].resolve(metin);
    }, sentetikOcrMetni('YRL2026000000401'));
    await yanitBekle;

    await expect
      .poll(() => eczam.veritabani.prepare('SELECT okuyan FROM faturalar WHERE id = ?').get(fatura.id).okuyan)
      .toBe('yerel-ocr');
    await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(1);
    await expect(page.locator('.form-ipucu', { hasText: 'okuyan: yerel-ocr' })).toBeVisible();
    expect(hatalar).toEqual([]);
  } finally {
    if (oncekiAnahtar === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = oncekiAnahtar;
  }
});

test('fatura kalem tablosu: Enter ile alt satira gecer ve iki satiri tek tikla birlestirir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const parol = eczam.veritabani.prepare("SELECT barkod FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  const olustur = await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} });
  expect(olustur.status()).toBe(201);
  const { id } = await olustur.json();
  await page.request.put(`${eczam.base}/api/faturalar/${id}`, {
    data: {
      tedarikci_ad: 'Birleştirme Deposu',
      fatura_no: 'BR-1',
      tarih: '2026-12-10',
      kdv_haric: 211.5,
      kdv: 21.15,
      toplam: 232.65,
      kalemler: [
        { urun_adi: 'PAROL 500 MG', barkod: parol.barkod, miktar: 10, mf: 1, birim_fiyat: 14.1, kdv_orani: 10, kdv_tutari: 14.1, tutar: 141 },
        { urun_adi: 'PAROL 500 MG', barkod: parol.barkod, miktar: 5, mf: 2, birim_fiyat: 14.1, kdv_orani: 10, kdv_tutari: 7.05, tutar: 70.5 }
      ]
    }
  });

  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#faturalar');
  await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();
  await page.locator('#fa-onizleme-ac').click();
  await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(2);

  // Enter: formu gondermeden ayni sutunun alt satirina odaklar
  await page.locator('#fa-kalemler tbody tr').first().locator('[data-a=miktar]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#fa-kalemler tbody tr').nth(1).locator('[data-a=miktar]')).toBeFocused();

  // Son satirda Enter: yeni bos satir acar
  await page.keyboard.press('Enter');
  await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(3);
  await menudenTikla(page.locator('#fa-kalemler tbody tr').nth(2).locator('[data-sil]'));
  await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(2);

  // Tek tikla satir birlestirme: miktar (10+5=15), MF (1+2=3), tutar (141+70.5=211.5), KDV (14.1+7.05=21.15)
  await menudenTikla(page.locator('#fa-kalemler tbody tr').nth(1).locator('[data-birlestir]'));
  await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(1);
  const tek = page.locator('#fa-kalemler tbody tr').first();
  await expect(tek.locator('[data-a=miktar]')).toHaveValue('15');
  await expect(tek.locator('[data-a=mf]')).toHaveValue('3');
  await kutuDegeri(tek.locator('[data-a=tutar]'), '211.5');
  await kutuDegeri(tek.locator('[data-a=kdv_tutari]'), '21.15');

  // Tek tikla satir bolme: 15 adet (3 MF, 211.50 tutar, 21.15 KDV) -> 8+7 adet, 2+1 MF, toplam kurusu kurusuna korunur
  await menudenTikla(tek.locator('[data-bol]'));
  await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(2);
  const ust = page.locator('#fa-kalemler tbody tr').first();
  const alt = page.locator('#fa-kalemler tbody tr').nth(1);
  await expect(ust.locator('[data-a=miktar]')).toHaveValue('8');
  await expect(alt.locator('[data-a=miktar]')).toHaveValue('7');
  await expect(ust.locator('[data-a=mf]')).toHaveValue('2');
  await expect(alt.locator('[data-a=mf]')).toHaveValue('1');
  await expect(alt.locator('[data-a=miktar]')).toBeFocused();
  const ustTutar = Number(await ust.locator('[data-a=tutar]').evaluate((el) => el.value));
  const altTutar = Number(await alt.locator('[data-a=tutar]').evaluate((el) => el.value));
  const ustKdv = Number(await ust.locator('[data-a=kdv_tutari]').evaluate((el) => el.value));
  const altKdv = Number(await alt.locator('[data-a=kdv_tutari]').evaluate((el) => el.value));
  expect(Math.round((ustTutar + altTutar) * 100) / 100).toBe(211.5);
  expect(Math.round((ustKdv + altKdv) * 100) / 100).toBe(21.15);

  // 390 px mobilde tasma yok
  await page.setViewportSize({ width: 390, height: 844 });
  const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(tasma).toBeLessThanOrEqual(4);
  expect(hatalar).toEqual([]);
});

// ---- Paket 18: gerçek yerel OCR motoru, belge varyantları ve alan bazında hata ölçümü ----
// Sentetik belgeler tarayıcıda çizilir; temiz, eğik, bulanık ve düşük ışıklı fotoğraf ile taranmış PDF (görüntü
// gömülü, metin katmanı yok) varyantları gerçek yerel OCR (PP-OCRv5 mobile, Latin) ile okunur. Okunan metin sunucuda ayrıştırılır ve
// her alan beklenen değerle karşılaştırılır; doğru ve hatalı alanlar ayrı sayılır.
function gtin(govde12) {
  const t = [...govde12].reduce((top, h, i) => top + Number(h) * (i % 2 ? 3 : 1), 0);
  return govde12 + ((10 - (t % 10)) % 10);
}
const OCR_B1 = gtin('869900000001');
const OCR_B2 = gtin('869900000002');
const sentetikSayfalar = (no, cokSayfa) => {
  const bas = ['DENEME ECZA DEPOSU A.S.', 'SATICI VKN: 1234567801', `Fatura No: ${no}`, 'Fatura Tarihi: 05.12.2026'];
  const k1 = `1 DENEME URUN BIR ${OCR_B1} 10 KUTU 50,00 %0 %10 50,00 500,00`;
  const k2 = `2 DENEME URUN IKI ${OCR_B2} 2 ADET 100,00 %0 %20 40,00 200,00`;
  const son = ['Ara Toplam: 700,00', 'Hesaplanan KDV: 90,00', 'Ödenecek Tutar: 790,00 TL'];
  return cokSayfa ? [[...bas, k1, 'Nakli Yekün: 500,00'], ['Devreden: 500,00', k2, ...son]] : [[...bas, k1, k2, ...son]];
};
const BEKLENEN = (no) => ({
  fatura_no: no, tarih: '2026-12-05', tedarikci_vkn: '1234567801', toplam: 790, kdv: 90, kalem_sayisi: 2,
  k1_barkod: OCR_B1, k1_tutar: 500, k1_miktar: 10, k2_barkod: OCR_B2, k2_tutar: 200, k2_kdv_orani: 20
});

// Tarayıcıda sayfa görseli: varyant { aci (derece), bulanik (px), karanlik (0-1) }
async function sayfaGorselleri(page, sayfalar, varyant = {}) {
  return page.evaluate(async ({ sayfalar: liste, v }) => {
    await document.fonts.load('600 34px Manrope');
    return liste.map((satirlar) => {
      const c = document.createElement('canvas');
      c.width = 1500;
      c.height = 1100;
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.save();
      if (v.aci) {
        g.translate(c.width / 2, c.height / 2);
        g.rotate((v.aci * Math.PI) / 180);
        g.translate(-c.width / 2, -c.height / 2);
      }
      if (v.bulanik) g.filter = `blur(${v.bulanik}px)`;
      g.fillStyle = '#111';
      g.font = '600 34px Manrope';
      satirlar.forEach((s, i) => g.fillText(s, 50, 90 + i * 80));
      g.restore();
      if (v.karanlik) {
        g.fillStyle = `rgba(20, 20, 30, ${v.karanlik})`;
        g.fillRect(0, 0, c.width, c.height);
      }
      return c.toDataURL('image/jpeg', 0.9);
    });
  }, { sayfalar, v: varyant });
}

// Taranmış PDF: sayfa görselleri metin katmanı olmadan PDF'e gömülür, tarayıcıda PDF.js ile yeniden çizilir
function taranmisPdf(gorseller) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [750, 550], margin: 0, autoFirstPage: false });
    const parcalar = [];
    doc.on('data', (p) => parcalar.push(p));
    doc.on('end', () => resolve(Buffer.concat(parcalar)));
    doc.on('error', reject);
    for (const g of gorseller) {
      doc.addPage({ size: [750, 550], margin: 0 });
      doc.image(Buffer.from(g.split(',')[1], 'base64'), 0, 0, { width: 750, height: 550 });
    }
    doc.end();
  });
}
async function pdfSayfalariniCiz(page, pdf) {
  return page.evaluate(async (b64) => {
    const lib = await import(new URL('/pdf/pdf.min.mjs', location.href).href);
    lib.GlobalWorkerOptions.workerSrc = new URL('/pdf/pdf.worker.min.mjs', location.href).href;
    const veri = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const belge = await lib.getDocument({ data: veri, isEvalSupported: false }).promise;
    const cikti = [];
    for (let n = 1; n <= belge.numPages; n++) {
      const sayfa = await belge.getPage(n);
      const viewport = sayfa.getViewport({ scale: 2 });
      const c = document.createElement('canvas');
      c.width = Math.round(viewport.width);
      c.height = Math.round(viewport.height);
      const g = c.getContext('2d');
      await sayfa.render({ canvasContext: g, viewport }).promise;
      cikti.push(c.toDataURL('image/jpeg', 0.9));
    }
    return cikti;
  }, pdf.toString('base64'));
}

// Okunan faturanın alanlarını beklenenle karşılaştırır: { dogru: [...], hatali: [{ alan, beklenen, okunan }] }
function alanHatasi(f, beklenen) {
  const [k1, k2] = f.kalemler;
  const okunan = {
    fatura_no: f.fatura_no, tarih: f.tarih, tedarikci_vkn: f.tedarikci_vkn, toplam: f.toplam, kdv: f.kdv, kalem_sayisi: f.kalemler.length,
    k1_barkod: k1?.barkod ?? null, k1_tutar: k1?.tutar ?? null, k1_miktar: k1?.miktar ?? null,
    k2_barkod: k2?.barkod ?? null, k2_tutar: k2?.tutar ?? null, k2_kdv_orani: k2?.kdv_orani ?? null
  };
  const dogru = [];
  const hatali = [];
  for (const [alan, deger] of Object.entries(beklenen)) {
    if (okunan[alan] === deger) dogru.push(alan);
    else hatali.push({ alan, beklenen: deger, okunan: okunan[alan] });
  }
  return { dogru, hatali };
}

test('gerçek yerel OCR: temiz, çok sayfalı, eğik, bulanık, düşük ışıklı fotoğraf ve taranmış PDF; alan bazında hata ölçülür', async ({ page, eczam }, testInfo) => {
  test.setTimeout(300000);
  const oncekiAnahtar = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/mobil/#/fatura-tara');
    await expect.poll(() => page.evaluate(() => typeof window.FaturaOCR?.okuAyrintili)).toBe('function');

    const varyantlar = [
      { ad: 'temiz', no: 'DNM2026000000701', cok: false, v: {}, esik: 1 },
      { ad: 'cok_sayfa', no: 'DNM2026000000702', cok: true, v: {}, esik: 1 },
      { ad: 'egik', no: 'DNM2026000000703', cok: false, v: { aci: 1.5 }, esik: 0.75 },
      { ad: 'bulanik', no: 'DNM2026000000704', cok: false, v: { bulanik: 1.2 }, esik: 0.75 },
      { ad: 'dusuk_isik', no: 'DNM2026000000705', cok: false, v: { karanlik: 0.45 }, esik: 0.75 },
      { ad: 'taranmis_pdf', no: 'DNM2026000000706', cok: true, v: {}, pdf: true, esik: 1 },
      { ad: 'egik_taranmis_pdf', no: 'DNM2026000000707', cok: false, v: { aci: 1.5 }, pdf: true, esik: 0.75 }
    ];
    const olcum = [];
    for (const vr of varyantlar) {
      let gorseller = await sayfaGorselleri(page, sentetikSayfalar(vr.no, vr.cok), vr.v);
      if (vr.pdf) gorseller = await pdfSayfalariniCiz(page, await taranmisPdf(gorseller));
      const okuma = await page.evaluate((s) => window.FaturaOCR.okuAyrintili(s), gorseller);
      expect(okuma.motor).toBe('pp-ocrv5-mobile-latin');
      expect(okuma.konumlar.length, vr.ad).toBe(gorseller.length);
      const r = await page.request.post(eczam.base + '/api/faturalar', {
        data: { sayfalar: gorseller, ocr_metin: okuma.metin, okuma: 'yerel', ocr_konumlar: okuma.konumlar, ocr_motor: okuma.motor }
      });
      expect(r.status(), `${vr.ad}: ${await r.text()}`).toBe(201);
      const { id } = await r.json();
      const f = await (await page.request.get(`${eczam.base}/api/faturalar/${id}`)).json();
      const { dogru, hatali } = alanHatasi(f, BEKLENEN(vr.no));
      const oran = dogru.length / (dogru.length + hatali.length);
      olcum.push({
        varyant: vr.ad, esik: vr.esik, dogru: dogru.length, hatali: hatali.length, oran: Math.round(oran * 100) / 100, hatali_alanlar: hatali,
        ...(hatali.length ? { kalem_satirlari: okuma.metin.split(/\r?\n/).filter((x) => /DENEME|URUN|TOPLAM|Fatura/i.test(x)) } : {})
      });
      // Okunan numaranın kaynağı sayfa ve satır kutusuyla bağlanır; güven motorun ölçümüdür
      const kaynak = (await (await page.request.get(`${eczam.base}/api/faturalar/${id}/kaynaklar`)).json()).guncel;
      if (f.fatura_no === vr.no) {
        expect(kaynak.baslik.fatura_no.sayfa, vr.ad).toBe(1);
        expect(kaynak.baslik.fatura_no.konum, vr.ad).not.toBeNull();
        expect(kaynak.baslik.fatura_no.guven, vr.ad).toBeGreaterThan(0);
      }
      // Okunamayan alan uydurulmaz: boş alan sıfır değildir ve kaynağında kontrol gerekli görünür
      for (const h of hatali) {
        if (h.okunan === null && ['toplam', 'fatura_no', 'tarih'].includes(h.alan)) expect(kaynak.baslik[h.alan]?.kontrol, `${vr.ad} ${h.alan}`).toBe(true);
      }
    }
    testInfo.annotations.push({ type: 'alan_hatasi', description: JSON.stringify(olcum) });
    console.log('Yerel OCR alan ölçümü:', JSON.stringify(olcum));
    for (const o of olcum) expect(o.oran, JSON.stringify(o)).toBeGreaterThanOrEqual(o.esik);
  } finally {
    if (oncekiAnahtar === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = oncekiAnahtar;
  }
});

// ---- Paket 21: alan vurgusu, klavye ve odak, hatalı alan gezintisi, geri/ileri, yapıştırma ve toplu düzenleme ----
const { AxeBuilder } = require('@axe-core/playwright');

async function yapistir(konum, metin) {
  await konum.evaluate((el, m) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', m);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, metin);
}

test('fatura tablosu: alana tıklayınca belgede satır kutusu, F8 ile hatalı alan, Ctrl+Z/Ctrl+Y, yapıştırma ve toplu düzenleme', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#faturalar');
  const no = 'VRG2026000000001';
  const satirlar = sentetikSayfalar(no, false)[0];
  const gorseller = await sayfaGorselleri(page, [satirlar]);
  // Yerel OCR satır kutuları: sayfaGorselleri her satırı y = 90 + i * 80 taban çizgisine yazar (1500 x 1100 px)
  const konumlar = [{ sayfa: 1, genislik: 1500, yukseklik: 1100, satirlar: satirlar.map((metin, i) => ({ metin, x: 50, y: 56 + i * 80, genislik: 1200, yukseklik: 44, guven: 96 })) }];
  const r = await page.request.post(eczam.base + '/api/faturalar', { data: { sayfalar: gorseller, okuma: 'yerel', ocr_metin: satirlar.join('\n'), ocr_konumlar: konumlar, ocr_motor: 'tesseract.js-tur' } });
  expect(r.status(), await r.text()).toBe(201);
  const { id } = await r.json();

  await page.setViewportSize({ width: 1366, height: 900 });
  await page.reload();
  await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();
  await page.locator('#fa-onizleme-ac').click();
  const satir = (i) => page.locator('#fa-kalemler tbody tr').nth(i);
  await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(2);
  const kart = page.locator('.fa-onizleme-kart');
  const kutuUst = () => page.locator('.fa-vurgu-kutu').evaluate((el) => parseFloat(el.style.top));

  // Başlık alanı: fatura numarasının satırı (3. satır) belgede çizilir
  await page.locator('#fa-form input[name=fatura_no]').click();
  await expect(page.locator('#fa-kaynak-bilgi')).toContainText('Yerel OCR');
  await expect(page.locator('#fa-kaynak-bilgi')).toContainText('sayfa 1');
  await expect(kart).toHaveAttribute('data-vurgu', '1');
  await expect(page.locator('.fa-vurgu-katman')).toBeVisible();
  expect(Math.abs((await kutuUst()) - ((56 + 2 * 80) / 1100) * 100)).toBeLessThan(0.5);
  // Kalem hücresi: aynı satırın kutusu (5. satır ikinci kalem)
  await satir(1).locator('[data-a=tutar]').click();
  await expect(page.locator('#fa-kaynak-bilgi')).toHaveAttribute('data-alan', 'tutar');
  await expect.poll(kutuUst).toBeCloseTo(((56 + 5 * 80) / 1100) * 100, 0);

  // Hatalı alan: tutar miktar × fiyatla uyuşmaz; F8 o hücreye götürür, sabit toplam farkı gösterir
  const tutar = satir(0).locator('[data-a=tutar]');
  const kdvTutari = satir(0).locator('[data-a=kdv_tutari]');
  // Belgeden okunan KDV yeni tutara göre yenilenir; elle yazılan KDV kalır ve oranla uyuşmazsa hata olarak gezilir
  await tutar.fill('555');
  await tutar.press('Tab');
  await kutuDegeri(kdvTutari, '55.5');
  await page.keyboard.press('Control+z');
  await kutuDegeri(tutar, '500');
  await kdvTutari.fill('51');
  await kdvTutari.press('Tab');
  await tutar.fill('555');
  await tutar.press('Tab');
  await kutuDegeri(kdvTutari, '51');
  await expect(tutar).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#fa-sabit-toplam')).toContainText('Fark');
  await satir(0).locator('[data-a=urun_adi]').focus();
  // Sütun sırasıyla: önce orana göre tutmayan KDV, sonra satır tutarı; Shift+F8 geri döner
  await page.keyboard.press('F8');
  await expect(satir(0).locator('[data-a=kdv_tutari]')).toBeFocused();
  await expect(page.locator('#fa-hata-bilgi')).toContainText('KDV tutarı');
  await page.keyboard.press('F8');
  await expect(tutar).toBeFocused();
  await expect(page.locator('#fa-hata-bilgi')).toContainText('Satır tutarı');
  await page.keyboard.press('Shift+F8');
  await expect(satir(0).locator('[data-a=kdv_tutari]')).toBeFocused();
  await tutar.focus();

  // Geri / ileri al (Ctrl+Z / Ctrl+Y) ve düğmeleri
  await page.keyboard.press('Control+z');
  await kutuDegeri(tutar, '500');
  await expect(page.locator('#fa-tablo-ileri')).toBeEnabled();
  await page.keyboard.press('Control+y');
  await kutuDegeri(satir(0).locator('[data-a=tutar]'), '555');
  await page.locator('#fa-satir-araclari > summary').click();
  await page.locator('#fa-tablo-geri').click();
  await kutuDegeri(satir(0).locator('[data-a=tutar]'), '500');
  await expect(satir(0).locator('[data-a=tutar]')).not.toHaveAttribute('aria-invalid', 'true');

  // Enter davranışı korunur: alt satırın aynı sütunu
  await satir(0).locator('[data-a=miktar]').focus();
  await page.keyboard.press('Enter');
  await expect(satir(1).locator('[data-a=miktar]')).toBeFocused();

  // Tablolama programından çoklu yapıştırma: Türkçe sayı, sona taşan bölge yeni satır açar
  await yapistir(satir(1).locator('[data-a=birim]'), 'ADET\t120,00');
  await kutuDegeri(satir(1).locator('[data-a=birim_fiyat]'), '120');
  await yapistir(satir(1).locator('[data-a=urun_adi]'), 'DENEME URUN IKI\t\t2\nDENEME URUN UC\t\t3\t\tKUTU\t10');
  await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(3);
  await kutuDegeri(satir(2).locator('[data-a=tutar]'), '30');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(2);
  await page.keyboard.press('Control+y');
  await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(3);

  // Toplu düzenleme: seçili satırlara KDV oranı; Enter formu göndermez
  await satir(0).locator('[data-sec]').check();
  await satir(2).locator('[data-sec]').check();
  await page.locator('#fa-toplu-alan').selectOption('kdv_orani');
  await page.locator('#fa-toplu-deger').fill('10');
  await page.locator('#fa-toplu-deger').press('Enter');
  await kutuDegeri(satir(2).locator('[data-a=kdv_tutari]'), '3');
  await expect(satir(2).locator('[data-sec]')).toBeChecked();
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM fatura_kalemleri WHERE fatura_id = ?').get(id).n).toBe(2);

  // Kontrol kuralları listesi ve 390 px telefonda taşma yok
  await expect(page.locator('#fa-kurallar')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(tasma).toBeLessThanOrEqual(4);
  expect(hatalar).toEqual([]);
});

async function belgeGorselleri(page, adet, onEk) {
  const veriler = await page.evaluate(({ n, ek }) => Array.from({ length: n }, (_, i) => {
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 560;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 400, 560);
    g.fillStyle = '#111';
    g.font = '22px sans-serif';
    g.fillText(`${ek} SAYFA ${i + 1}`, 30, 60 + i * 20);
    return c.toDataURL('image/jpeg', 0.9);
  }), { n: adet, ek: onEk });
  return veriler.map((v, i) => ({ name: `deneme-${onEk}-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(v.split(',')[1], 'base64') }));
}

test('çoklu belge: yedi sayfalık uzun fatura kuyrukla tek taslak olur, hiçbir sayfa kaybolmaz', async ({ page, eczam }) => {
  test.setTimeout(90000);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('#fa-ekle > summary').click();
  await page.locator('#fa-coklu').click();
  await expect(page.locator('#fa-kuyruk')).toBeVisible();
  await page.getByLabel('Dosyalar aynı faturanın sayfaları').check();
  const dosyalar = await belgeGorselleri(page, 7, 'UZUN');
  await page.locator('#fa-kuyruk-dosya').setInputFiles(dosyalar);
  await expect(page.locator('#fa-kuyruk-ilerleme')).toContainText('7 belge seçildi');
  const taslak = page.locator('#fa-kuyruk-taslaklar [data-taslak]');
  await expect(taslak).toHaveCount(1, { timeout: 30000 });
  await expect(taslak).toContainText('7 sayfa');
  await expect(taslak).toHaveText(/^1\. fatura.*kayıt no \d+$/);
  await expect(page.locator('#fa-kuyruk-ilerleme [data-sayac="taslak"]')).toContainText('1 taslak');
  const faturaId = Number(await taslak.getAttribute('data-taslak'));
  expect(eczam.veritabani.prepare('SELECT sayfa_sayisi FROM faturalar WHERE id = ?').get(faturaId).sayfa_sayisi).toBe(7);
  await taslak.click();
  await expect(page.locator('.fa-onizleme-kucukler [data-sayfa]')).toHaveCount(7);
  expect(hatalar).toEqual([]);
});

test('çoklu belge: belirsiz belgeler önizlemede sürükleyerek ve klavyeyle gruplanır, erişilebilir ve telefonda taşmaz', async ({ page, eczam }) => {
  test.setTimeout(90000);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#faturalar');
  await faturaGorunumu(page, 'kuyruk');
  await page.getByLabel('Otomatik grupla (belirsizlerde önizleme)').check();
  await page.locator('#fa-kuyruk-dosya').setInputFiles(await belgeGorselleri(page, 4, 'KARISIK'));
  // Fotoğrafta fatura numarası okunmadığından her belge kontrol bekleyen ayrı grup olarak önerilir
  const gruplar = page.locator('#fa-kuyruk-duzen .fa-kuyruk-grup');
  await expect(gruplar).toHaveCount(4, { timeout: 30000 });
  await expect(page.locator('#fa-kuyruk-oneri')).toBeDisabled();
  await expect(page.locator('#fa-kuyruk-ilerleme [data-sayac="kontrol_bekliyor"]')).toContainText('4 belge kontrol bekliyor');
  const axe = await new AxeBuilder({ page }).include('#fa-kuyruk').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(axe.violations.map((v) => ({ id: v.id, hedef: v.nodes.map((n) => n.target) }))).toEqual([]);

  // Sürükle-bırak: 2. faturanın sayfası 1. faturaya
  await gruplar.nth(1).locator('.fa-kuyruk-sayfa').dragTo(gruplar.nth(0).locator('.fa-kuyruk-sayfalar'));
  await expect(gruplar).toHaveCount(3);
  await expect(gruplar.nth(0).locator('.fa-kuyruk-sayfa')).toHaveCount(2);
  // Klavye: birleştir, sırala ve dışarıda bırak
  await gruplar.nth(0).getByRole('button', { name: 'Fatura 2 ile birleştir' }).click();
  await expect(gruplar).toHaveCount(2);
  const ilk = gruplar.nth(0).locator('.fa-kuyruk-sayfa');
  await expect(ilk).toHaveCount(3);
  const ucuncuId = await ilk.nth(2).getAttribute('data-belge');
  await ilk.nth(2).getByRole('button', { name: /yukarı/ }).click();
  await expect(ilk.nth(1)).toHaveAttribute('data-belge', ucuncuId);
  await expect(page.locator(`[data-odak="yukari-${ucuncuId}"]`)).toBeFocused();
  await gruplar.nth(1).locator('select').selectOption('disarida');
  await expect(gruplar).toHaveCount(1);
  await expect(page.locator('.fa-kuyruk-disarida .fa-kuyruk-sayfa')).toHaveCount(1);

  await page.setViewportSize({ width: 390, height: 844 });
  const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(tasma).toBeLessThanOrEqual(4);
  await page.setViewportSize({ width: 1366, height: 900 });

  await page.locator('#fa-kuyruk-onayla').click();
  const taslak = page.locator('#fa-kuyruk-taslaklar [data-taslak]');
  await expect(taslak).toHaveCount(1, { timeout: 30000 });
  await expect(taslak).toContainText('3 sayfa');
  await expect(page.locator('#fa-kuyruk-ilerleme [data-sayac="cikarildi"]')).toContainText('1 belge dışarıda');
  expect(hatalar).toEqual([]);
});

test('TEST 12: faturalar ve yerel OCR ayrıntı ekranı 390, 768, 1366, 1440, 1920 ve açık/koyu temada taşmadan, klavyeyle çalışır', async ({ page, eczam }) => {
  test.setTimeout(90000);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const sayfalar = await ornekFaturaGorseli(page, 'MATRIS');
  const metin = [
    'DENEME ECZA DEPOSU A.S.',
    'VKN: 1000003012',
    'Fatura No: MTR2026000000012',
    'Fatura Tarihi: 08.12.2026',
    '1 DENEME URUN BIR 8699999000312 5 KUTU 20,00 %0 %10 10,00 100,00',
    '2 DENEME URUN IKI 8699999000313 4 KUTU 25,00 %0 %10 10,00 100,00',
    'Mal Hizmet Toplam Tutarı: 200,00 TL',
    'Hesaplanan KDV: 20,00 TL',
    'Ödenecek Tutar: 220,00 TL'
  ].join('\n');
  const ekle = await page.request.post(eczam.base + '/api/faturalar', {
    data: { sayfalar, okuma: 'yerel', ocr_metin: metin }
  });
  expect(ekle.status()).toBe(201);
  const { id } = await ekle.json();

  const boyutlar = [[390, 844], [768, 1024], [1366, 768], [1440, 900], [1920, 1080]];
  for (const tema of ['light', 'dark']) {
    await page.goto(eczam.base + '/#faturalar');
    await page.evaluate((t) => {
      window.localStorage.setItem('eczanem-tema', t);
    }, tema);
    await page.reload();
    const temaDegeri = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    if (tema === 'dark') expect(temaDegeri).toBe('dark');
    else expect(temaDegeri).not.toBe('dark');

    for (const [width, height] of boyutlar) {
      await page.setViewportSize({ width, height });
      await expect(page.locator('#fa-liste-kart')).toBeVisible();
      const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(tasma, `liste ${tema} ${width}px taşma`).toBeLessThanOrEqual(4);
    }

    await page.setViewportSize({ width: 1366, height: 768 });
    await page.locator(`#fa-liste-kart tbody tr[data-id="${id}"]`).click();
    await page.locator('#fa-onizleme-ac').click();
    await expect(page.locator('#fa-kalemler tbody tr')).toHaveCount(2);
    // Klavyeyle satırlar arası geçiş ve geri dönüş
    const ilkMiktar = page.locator('#fa-kalemler tbody tr').nth(0).locator('[data-a=miktar]');
    const ikinciMiktar = page.locator('#fa-kalemler tbody tr').nth(1).locator('[data-a=miktar]');
    await ilkMiktar.focus();
    await page.keyboard.press('Enter');
    await expect(ikinciMiktar).toBeFocused();

    for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(tasma, `ayrinti ${tema} ${width}px taşma`).toBeLessThanOrEqual(4);
    }
    await page.locator('#fa-geri').click();
    await expect(page.locator('#fa-liste-kart')).toBeVisible();
  }
  expect(hatalar).toEqual([]);
});
