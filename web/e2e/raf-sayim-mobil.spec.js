// Karekodla raf sayımı (telefon): kamera sahte görüntü kaynağıyla beslenir. Görüntüdeki GS1 DataMatrix kodları
// sayfada zxing yazıcısıyla çizilir ve gerçek okuyucu (zxing, aday bölgeler) tarafından çözülür; BarcodeDetector
// yolu ise karedeki kodları döndüren sahte bir dedektörle sınanır. Gerçek telefon kamerası kullanılmaz.
const { test, expect, girisYap } = require('./yardimcilar');

const GS = '\x1d';
const kod = (gtin, seri, skt = '291231', parti = 'P1') => `${GS}01${gtin.padStart(14, '0')}21${seri}${GS}17${skt}${GS}10${parti}`;

// Sahte kamera: canvas.captureStream; window.__sahne içindeki metinler DataMatrix olarak 2 sütunlu ızgaraya çizilir
function sahteKamera() {
  return ({ dedektor: d, izinYok: iy }) => {
    const g = globalThis;
    g.__sahne = [];
    g.__getUserMediaCagri = 0;
    if (!d) delete g.BarcodeDetector;
    else {
      g.BarcodeDetector = class {
        static async getSupportedFormats() { return ['data_matrix', 'ean_13', 'qr_code']; }
        async detect() {
          return g.__sahne.map((rawValue, i) => ({ rawValue, cornerPoints: [{ x: 40 + i * 120, y: 40 }, { x: 140 + i * 120, y: 40 }, { x: 140 + i * 120, y: 140 }, { x: 40 + i * 120, y: 140 }] }));
        }
      };
    }
    const md = g.navigator.mediaDevices || {};
    Object.defineProperty(g.navigator, 'mediaDevices', { configurable: true, value: md });
    md.getUserMedia = async () => {
      g.__getUserMediaCagri++;
      if (iy) throw new g.DOMException('Kamera izni yok', 'NotAllowedError');
      // Tuval belgede durur ve her çizimden sonra kare elle istenir: arka planda kalan tuvalde akış donmasın
      const tuval = g.document.createElement('canvas');
      tuval.width = 960;
      tuval.height = 720;
      tuval.style.cssText = 'position:fixed;left:-2000px;top:0;pointer-events:none';
      g.document.body.appendChild(tuval);
      const c = tuval.getContext('2d');
      let Z = null;
      let onceki = '';
      let iz = null;
      const ciz = () => {
        const anahtar = JSON.stringify(g.__sahne);
        if (iz && iz.requestFrame) iz.requestFrame();
        if (anahtar === onceki && Z) return;
        c.fillStyle = '#ebebeb';
        c.fillRect(0, 0, 960, 720);
        if (!d && g.ZXing && !g.ZXing._tembel) {
          Z = g.ZXing;
          onceki = anahtar;
          const yazici = new Z.DataMatrixWriter();
          const ipucu = new Map([[Z.EncodeHintType.DATA_MATRIX_SHAPE, Z.DataMatrixSymbolShapeHint.FORCE_SQUARE]]);
          g.__sahne.forEach((metin, i) => {
            const m = yazici.encode(metin, Z.BarcodeFormat.DATA_MATRIX, 0, 0, ipucu);
            const ox = 70 + (i % 3) * 300;
            const oy = 70 + Math.floor(i / 3) * 330;
            c.fillStyle = '#141414';
            for (let y = 0; y < m.getHeight(); y++) for (let x = 0; x < m.getWidth(); x++) if (m.get(x, y)) c.fillRect(ox + x * 7, oy + y * 7, 7, 7);
          });
        }
      };
      ciz();
      const akis = tuval.captureStream(0);
      iz = akis.getVideoTracks()[0];
      setInterval(ciz, 100);
      return akis;
    };
  };
}

async function sayimBaslat(page, eczam, aciklama = 'E2E raf sayımı') {
  const yanit = await page.request.post(eczam.base + '/api/sayimlar', { data: { tur: 'karekod', aciklama } });
  expect(yanit.status()).toBe(201);
  return (await yanit.json()).id;
}

test('raf sayımı: kamera bir karede birden çok karekodu okur, tekrarı saymaz, sonuç listesi ve onay stoğu günceller', async ({ page, eczam }) => {
  test.setTimeout(90000);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.addInitScript(sahteKamera(), { dedektor: false, izinYok: false });
  await girisYap(page.request, eczam);
  const stok = async (id) => (await (await page.request.get(eczam.base + '/api/ilaclar/' + id)).json()).stok;
  const aspirinStok = await stok(2);

  // Açık sayım yokken yönetici buradan başlatır
  await page.goto(eczam.base + '/mobil/#/raf-sayim');
  await expect(page.getByRole('heading', { name: 'Açık sayım yok' })).toBeVisible();
  await page.getByLabel('Açıklama').fill('Aralık raf sayımı');
  await page.getByRole('button', { name: 'Sayımı başlat' }).click();
  await expect(page.getByRole('heading', { name: /^Sayım #\d+$/ })).toBeVisible();
  await page.getByLabel('Raf veya bölüm adı').fill('A1 üst raf');
  await page.getByRole('button', { name: 'Okutmaya başla' }).click();
  await expect(page.locator('.rs-ust b')).toHaveText('A1 üst raf');

  await expect(page.locator('#rs-kamera')).toHaveAttribute('data-motor', 'zxing');
  let gonderimiBirak;
  const gonderimBekliyor = new Promise((resolve) => { gonderimiBirak = resolve; });
  await page.route('**/api/raf-sayim/*/okumalar', async (route) => {
    if (route.request().postDataJSON().okumalar.length) await gonderimBekliyor;
    await route.continue();
  });
  // Beş kutu aynı rafta okunur. Başarı durumu ve sayacı sunucuyu bekler.
  try {
    await page.evaluate((k) => { globalThis.__sahne = k; }, [kod('8699504010012', 'S1'), kod('8699504010012', 'S2', '200101', 'ESKI'), kod('8699504010029', 'S3'), kod('8699504010036', 'S4'), kod('8690000000001', 'X9')]);
    await expect(page.locator('#rs-bekleyen')).toHaveText('5', { timeout: 30000 });
    await expect(page.locator('#rs-adet')).toHaveText('0');
    await expect(page.locator('#rs-son')).not.toContainText('Sayıldı');
  } finally {
    gonderimiBirak();
  }
  await expect(page.locator('#rs-sayaclar')).toContainText('SKT geçmiş 1');
  await expect(page.locator('#rs-kontrol')).toHaveText('1', { timeout: 30000 });
  await expect(page.locator('#rs-bekleyen')).toHaveText('0');
  await expect(page.locator('#rs-adet')).toHaveText('4', { timeout: 30000 });
  // Seri numarasız barkod elle: ayrı işaretlenir
  await page.getByLabel('Elle kod').fill('8699504010029');
  await page.getByRole('button', { name: 'Ekle' }).click();
  await expect(page.locator('#rs-son')).toContainText('Seri numarasız');
  await expect(page.locator('#rs-adet')).toHaveText('5');
  // Zaten okunan kutu elle girilince sayaç artmaz
  await page.getByLabel('Elle kod').fill(kod('8699504010012', 'S1').slice(1));
  await page.getByRole('button', { name: 'Ekle' }).click();
  await expect(page.locator('#rs-son')).toContainText('Zaten okundu');
  await expect(page.locator('#rs-adet')).toHaveText('5');

  // Duraklat ve devam: kamera kapanır, taslak korunur
  await page.getByRole('button', { name: 'Duraklat' }).click();
  await expect(page.locator('#rs-kamera-mesaj')).toHaveText('Duraklatıldı');
  await page.getByRole('button', { name: 'Devam et' }).click();
  await expect(page.locator('#rs-kamera')).toHaveAttribute('data-motor', 'zxing');

  await page.getByRole('button', { name: 'Bitir ve kaydet' }).click();
  await expect(page.getByText('Onaylı kutu')).toBeVisible();
  await expect(page.locator('#rs-toplam-kutu')).toHaveText('5');
  await expect(page.getByRole('tab', { name: /Sistemde yok 1/ })).toBeVisible();
  await page.getByRole('tab', { name: /Eksik/ }).click();
  const parol = page.locator('[data-urun="1"]');
  await expect(parol).toContainText('Sayılan 2');
  await expect(parol).toContainText('SKT geçmiş');
  await parol.click();
  const sayfa = page.locator('.sayfa');
  await expect(sayfa).toContainText('Seri S2');
  await expect(sayfa).toContainText('Parti ESKI');
  await expect(sayfa).toContainText('A1 üst raf');
  await sayfa.locator('.sayfa-kapat').click();
  await expect(sayfa).toHaveCount(0); // ilk ürünün penceresi tamamen kapansın

  // Gerekçeli elle düzeltme
  await page.getByRole('tab', { name: /Sayılan/ }).click();
  await page.locator('[data-urun="2"]').click();
  await page.getByLabel('Doğru adet').fill(String(aspirinStok));
  await page.getByLabel('Gerekçe').fill('Arka rafta koli');
  await page.getByRole('button', { name: 'Adedi düzelt' }).click();
  await expect(page.locator('[data-urun="2"]')).toContainText('elle düzeltildi');
  await expect(page.locator('[data-urun="2"]')).toContainText('Eşit');

  const sayimId = new URL(page.url().replace('#/', '')).searchParams.get('id');
  const sonucYolu = `${eczam.base}/api/raf-sayim/${sayimId}`;
  const sonuc = await (await page.request.get(sonucYolu + '/sonuc')).json();
  expect(sonuc.kontroller.length).toBeGreaterThan(0);
  for (const kontrol of sonuc.kontroller) {
    const yanit = await page.request.post(`${sonucYolu}/kontroller/${kontrol.id}/coz`, {
      data: { gerekce: 'Deneme kutusu şube stoğuna dahil değil' }
    });
    expect(yanit.ok()).toBe(true);
  }
  await page.reload();
  await page.getByRole('button', { name: 'Farkları onayla ve stoğu güncelle' }).click();
  await expect(page.locator('.rs-ust small')).toContainText('Onaylandı');
  expect(await stok(1)).toBe(2);
  expect(await stok(2)).toBe(aspirinStok);
  expect(hatalar).toEqual([]);
});

test('raf sayımı: ağ yokken okumalar telefonda kalır, bağlantı gelince bir kez gönderilir (BarcodeDetector yolu)', async ({ page, context, eczam }) => {
  test.setTimeout(60000);
  page.on('dialog', (d) => d.accept());
  await page.addInitScript(sahteKamera(), { dedektor: true, izinYok: false });
  await girisYap(page.request, eczam);
  const sayimId = await sayimBaslat(page, eczam);
  await page.goto(eczam.base + '/mobil/#/raf-sayim');
  await page.getByLabel('Raf veya bölüm adı').fill('B2');
  await page.getByRole('button', { name: 'Okutmaya başla' }).click();
  await expect(page.locator('#rs-kamera')).toHaveAttribute('data-motor', 'barcode-detector');

  await context.setOffline(true);
  await page.evaluate((k) => { globalThis.__sahne = k; }, [kod('8699504010012', 'C1'), kod('8699504010029', 'C2')]);
  await expect(page.locator('#rs-bekleyen')).toHaveText('2');
  await expect(page.locator('#rs-ag')).toHaveText('Çevrimdışı · telefonda', { timeout: 10000 });
  await page.evaluate((k) => { globalThis.__sahne = k; }, [kod('8699504010012', 'C1'), kod('8699504010029', 'C2'), kod('8699504010043', 'C3')]);
  await expect(page.locator('#rs-bekleyen')).toHaveText('3');
  await expect(page.locator('#rs-son')).toContainText('Telefona kaydedildi');

  // Ekrandan çıkıp dönülür: taslak telefondan (IndexedDB) okunur
  await page.getByRole('link', { name: 'Taslaklara dön' }).click();
  await expect(page.locator('#rs-giris')).toContainText('Onaylı 0 · Bekleyen 3');
  const sunucuda = async () => (await (await page.request.get(`${eczam.base}/api/raf-sayim/${sayimId}/sonuc`)).json()).ozet.sayilan_kutu;
  expect(await sunucuda()).toBe(0);
  await page.getByRole('link', { name: 'Devam et' }).click();
  await expect(page.locator('#rs-adet')).toHaveText('0');
  await expect(page.locator('#rs-bekleyen')).toHaveText('3');

  await context.setOffline(false);
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('online')));
  await expect(page.locator('#rs-ag')).toHaveText('Bekleyen kutu yok', { timeout: 15000 });
  await expect.poll(sunucuda).toBe(3);
  // Aynı kutular kamerada kalmaya devam eder, ekran yeniden açılır: sunucuda sayı artmaz
  await page.goto(eczam.base + '/mobil/#/raf-sayim');
  await page.getByRole('link', { name: 'Devam et' }).click();
  await expect(page.locator('#rs-adet')).toHaveText('3');
  await page.waitForTimeout(1500);
  expect(await sunucuda()).toBe(3);
  await page.getByRole('button', { name: 'Bitir ve kaydet' }).click();
  await expect(page.locator('#rs-toplam-kutu')).toHaveText('3');
  expect(await page.evaluate(async () => (await globalThis.EczamRafSayimCekirdek.depo().hepsi()).length)).toBe(0);
});

test('raf sayımı: kamera izni reddedilirse yol gösterilir, elle giriş çalışır', async ({ page, eczam }) => {
  await page.addInitScript(sahteKamera(), { dedektor: false, izinYok: true });
  await girisYap(page.request, eczam);
  await sayimBaslat(page, eczam);
  await page.goto(eczam.base + '/mobil/#/raf-sayim');
  await page.getByLabel('Raf veya bölüm adı').fill('Kasa önü');
  await page.getByRole('button', { name: 'Okutmaya başla' }).click();
  const uyari = page.getByRole('alert');
  await expect(uyari).toContainText('Kamera izni verilmedi');
  await expect(uyari).toContainText('Ayarlar › Eczam › Kamera');
  await page.getByRole('button', { name: 'Tekrar dene' }).click();
  await expect.poll(() => page.evaluate(() => globalThis.__getUserMediaCagri)).toBe(2);
  await page.getByLabel('Elle kod').fill(kod('8699504010012', 'E1').slice(1));
  await page.getByRole('button', { name: 'Ekle' }).click();
  await expect(page.locator('#rs-son')).toContainText('Sayıldı');
  await expect(page.locator('#rs-son')).toContainText('Parol');
});
