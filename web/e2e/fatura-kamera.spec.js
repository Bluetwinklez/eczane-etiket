// Fatura belge kamerası (Paket 20): iPhone 13 görünümünde telefon ekranı, masaüstünde web paneli. Gerçek telefon kamerası kullanılmaz: kamera,
// canvas.captureStream ile çizilen sentetik bir belgeyle beslenir (koyu masa, beyaz kâğıt, yazı satırları).
// Fener (torch) ve yakınlaştırma (zoom) yetenekleri sahte iz üzerinden bildirilir; gerçek cihaz davranışı
// bu testlerle kanıtlanmaz.
const { Buffer } = require('node:buffer');
const { createHash } = require('node:crypto');
const { test, expect, girisYap } = require('./yardimcilar');

const telefon = () => test.skip(test.info().project.name !== 'iPhone 13', 'telefon ekranı testi');

test('mobil galeri yan sayfanın sağ alt karekodunu ortak bulucuyla çözer ve gönderir', async ({ page, eczam }) => {
  await page.addInitScript(() => { globalThis.BarcodeDetector = undefined; });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await expect(page.locator('#ft-galeri')).toBeAttached();
  expect(await page.evaluate(() => Boolean(globalThis.FaturaKarekod))).toBe(false);
  await page.addScriptTag({ url: eczam.base + '/mobil/vendor/zxing.min.js' });
  const qr = JSON.stringify({ no: 'TST2026000000901', ettn: 'aaaaaaaa-1111-4222-8333-bbbbbbbbbbbb', vkntckn: '1234567890' });
  const b64 = await page.evaluate((metin) => {
    const { document, ZXing } = globalThis;
    const sayfa = document.createElement('canvas');
    sayfa.width = 1800;
    sayfa.height = 2400;
    const c = sayfa.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, sayfa.width, sayfa.height);
    c.fillStyle = '#111';
    const m = new ZXing.QRCodeWriter().encode(metin, ZXing.BarcodeFormat.QR_CODE, 0, 0, new Map());
    for (let y = 0; y < m.getHeight(); y++) {
      for (let x = 0; x < m.getWidth(); x++) if (m.get(x, y)) c.fillRect(1450 + x * 3, 120 + y * 3, 3, 3);
    }
    const yan = document.createElement('canvas');
    yan.width = sayfa.height;
    yan.height = sayfa.width;
    const g = yan.getContext('2d');
    g.translate(yan.width, 0);
    g.rotate(Math.PI / 2);
    g.drawImage(sayfa, 0, 0);
    // Eski tek görüntü okuyucusuna geri dönülürse test başarısız olsun.
    ZXing.BrowserMultiFormatReader.prototype.decodeFromImageUrl = () => { throw new Error('Ortak bulucu bekleniyor'); };
    return yan.toDataURL('image/png').split(',')[1];
  }, qr);
  await page.locator('#ft-galeri').setInputFiles({ name: 'sentetik-yan-fatura.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') });
  await expect(page.locator('#ft-qr')).toContainText('Fatura karekodu okundu');
  expect(await page.evaluate(() => typeof globalThis.FaturaKarekod?.oku)).toBe('function');
  let govde;
  await page.route('**/api/faturalar', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    govde = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: 999, durum: 'bekliyor', qr: true } });
  });
  await page.locator('#ft-gonder').click();
  await expect.poll(() => govde?.qr).toBe(qr);
  expect(govde.sayfalar).toHaveLength(1);
});

// Sahte kamera: window.__belge = 'tam' (dört köşe görünür) | 'kesik' (sağ alt köşe kadrajın dışında)
function sahteKamera() {
  return ({ yetenek, izinYok, kameraYok }) => {
    const g = globalThis;
    g.__kisitlar = [];
    g.__belge = 'kesik';
    if (kameraYok) {
      Object.defineProperty(g.navigator, 'mediaDevices', { configurable: true, value: undefined });
      return;
    }
    const md = g.navigator.mediaDevices || {};
    Object.defineProperty(g.navigator, 'mediaDevices', { configurable: true, value: md });
    md.getUserMedia = async () => {
      if (izinYok) throw new g.DOMException('Kamera izni yok', 'NotAllowedError');
      const tuval = g.document.createElement('canvas');
      tuval.width = 1280;
      tuval.height = 960;
      tuval.style.cssText = 'position:fixed;left:-3000px;top:0;pointer-events:none';
      g.document.body.appendChild(tuval);
      const c = tuval.getContext('2d');
      let iz = null;
      const ciz = () => {
        c.fillStyle = '#3a3a3a';
        c.fillRect(0, 0, 1280, 960);
        // Kesik sahnede belge dörtgeni yalnız sağ alt köşesiyle kadrajın dışına taşar
        const koseler = g.__belge === 'tam' ? [[260, 60], [1020, 60], [1020, 900], [260, 900]] : [[300, 120], [1100, 100], [1420, 1060], [320, 880]];
        c.save();
        c.beginPath();
        koseler.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
        c.closePath();
        c.fillStyle = '#f2f2ee';
        c.fill();
        c.clip();
        c.fillStyle = '#151515';
        for (let sy = 180; sy < 860; sy += 34) {
          for (let sx = 360; sx < 1000; sx += 130) c.fillRect(sx, sy, 100, 12);
        }
        c.restore();
        if (iz && iz.requestFrame) iz.requestFrame();
      };
      ciz();
      const akis = tuval.captureStream(0);
      iz = akis.getVideoTracks()[0];
      if (yetenek) {
        iz.getCapabilities = () => ({ torch: true, zoom: { min: 1, max: 4, step: 0.5 }, focusMode: ['continuous', 'single-shot'] });
      } else {
        iz.getCapabilities = () => ({});
      }
      iz.applyConstraints = async (k) => { g.__kisitlar.push(JSON.parse(JSON.stringify(k))); };
      setInterval(ciz, 80);
      return akis;
    };
  };
}

// Kenarlı sentetik belge fotoğrafı (galeri yolu için)
async function belgeFotografi(page) {
  const b64 = await page.evaluate(() => {
    const t = globalThis.document.createElement('canvas');
    t.width = 900;
    t.height = 1200;
    const c = t.getContext('2d');
    c.fillStyle = '#404040';
    c.fillRect(0, 0, 900, 1200);
    c.fillStyle = '#f4f4f0';
    c.fillRect(120, 100, 660, 1000);
    c.fillStyle = '#111';
    for (let y = 160; y < 1040; y += 40) for (let x = 160; x < 700; x += 120) c.fillRect(x, y, 90, 14);
    return t.toDataURL('image/png').split(',')[1];
  });
  return Buffer.from(b64, 'base64');
}

test('rehberli çekim: canlı köşe uyarısı, fener/zoom, önizleme, kırpma ve çok sayfa; özgün kare ayrıca saklanır', async ({ page, eczam }) => {
  telefon();
  test.setTimeout(90000);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.addInitScript(sahteKamera(), { yetenek: true });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await page.getByRole('button', { name: /Rehberli çekim/ }).click();
  const pencere = page.getByRole('dialog', { name: 'Fatura sayfası çek' });
  await expect(pencere).toBeVisible();
  const yonlendirme = pencere.locator('.ftr-yonlendirme');
  // Belge kadraja sığmıyor: köşe adıyla canlı uyarı
  await expect(yonlendirme).toHaveText('Belgenin sağ alt köşesi görünmüyor.', { timeout: 15000 });
  // Cihaz destekliyorsa fener ve yakınlaştırma
  const fener = pencere.getByRole('button', { name: /Flaş/ });
  await fener.click();
  await expect(fener).toHaveAttribute('aria-pressed', 'true');
  await pencere.getByRole('slider', { name: 'Yakınlaştırma' }).fill('2');
  await expect.poll(() => page.evaluate(() => globalThis.__kisitlar)).toEqual(expect.arrayContaining([{ advanced: [{ torch: true }] }, { advanced: [{ zoom: 2 }] }]));

  await page.evaluate(() => { globalThis.__belge = 'tam'; });
  await expect(yonlendirme).toHaveText('Belge okumaya hazır.', { timeout: 15000 });
  await pencere.getByRole('button', { name: /Çek$/ }).click();
  // Çekim sonrası önizleme
  await expect(pencere.getByRole('img', { name: 'Çekilen sayfanın önizlemesi' })).toBeVisible();
  await expect(pencere.locator('.ftr-saklama')).toContainText('Düzenlenmedi');
  // Elle kırpma: sağ alt köşe klavyeyle içeri alınır
  await pencere.getByRole('button', { name: /Kırp \/ köşeler/ }).click();
  const duzenleyici = page.getByRole('dialog', { name: 'Sayfayı kırp ve döndür' });
  await expect(duzenleyici).toBeVisible();
  const kose = duzenleyici.getByRole('button', { name: 'Sağ alt köşe' });
  await kose.focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowUp');
  await expect(duzenleyici.locator('.ftr-durum')).toContainText('kırpılmış');
  await duzenleyici.getByRole('button', { name: 'Uygula' }).click();
  await expect(duzenleyici).toBeHidden();
  await expect(pencere.locator('.ftr-saklama')).toContainText('Düzenlendi');
  await pencere.getByRole('button', { name: 'Sayfayı ekle' }).click();
  await expect(pencere.locator('.ftr-sayac')).toHaveText('1 / 6 sayfa');
  // İkinci sayfa: yeniden çek, sonra düzenlemeden ekle
  await pencere.getByRole('button', { name: /Çek$/ }).click();
  await pencere.getByRole('button', { name: /Yeniden çek/ }).click();
  await pencere.getByRole('button', { name: /Çek$/ }).click();
  await pencere.getByRole('button', { name: 'Sayfayı ekle' }).click();
  await pencere.getByRole('button', { name: 'Bitti (2 sayfa)' }).click();
  await expect(pencere).toBeHidden();

  // Her karekodsuz sayfa ortak bulucunun 12 saniyelik bütçesini kullanabilir.
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(2, { timeout: 30000 });
  await expect(page.locator('#ft-ozgun-durum')).toContainText('Sayfa 1 düzenlendi');
  await expect(page.locator('#ft-ozgun-durum')).not.toContainText('Sayfa 2');
  const istek = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/faturalar'));
  await page.locator('#ft-gonder').click();
  const govde = (await istek).postDataJSON();
  expect(govde.sayfalar).toHaveLength(2);
  // Yalnız düzenlenen sayfanın özgün kamera karesi gider; JPEG ve gönderilen sayfadan farklı (işlenmemiş)
  expect(govde.ozgun_belgeler).toHaveLength(1);
  const ozgun = Buffer.from(govde.ozgun_belgeler[0].veri, 'base64');
  expect(ozgun.subarray(0, 2).toString('hex')).toBe('ffd8');
  expect(govde.sayfalar[0]).not.toBe('data:image/jpeg;base64,' + govde.ozgun_belgeler[0].veri);
  await expect.poll(() => eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM fatura_ozgun_belgeleri').get().n).toBe(1);
  const kayit = eczam.veritabani.prepare('SELECT sha256, boyut FROM fatura_ozgun_belgeleri').get();
  expect(kayit).toEqual({ sha256: createHash('sha256').update(ozgun).digest('hex'), boyut: ozgun.length });
  expect(eczam.veritabani.prepare('SELECT sayfa_sayisi FROM faturalar').get().sayfa_sayisi).toBe(2);
  expect(hatalar).toEqual([]);
});

test('galeriden gelen fotoğraf kırpılınca özgün dosya baytı değişmeden gider; döndürme açıyı korur', async ({ page, eczam }) => {
  telefon();
  test.setTimeout(60000);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  const foto = await belgeFotografi(page);
  await page.locator('#ft-galeri').setInputFiles({ name: 'sentetik-belge.png', mimeType: 'image/png', buffer: foto });
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1, { timeout: 15000 });
  await expect(page.locator('#ft-ozgun-durum')).toBeHidden();
  const ilkSrc = await page.locator('#ft-sayfalar img').getAttribute('src');

  await page.getByRole('button', { name: 'Sayfa 1 kırp ve köşeleri ayarla' }).click();
  const duzenleyici = page.getByRole('dialog', { name: 'Sayfa 1: kırp ve döndür' });
  await expect(duzenleyici).toBeVisible();
  // Kâğıdın köşeleri otomatik bulunur
  await duzenleyici.getByRole('button', { name: 'Belgeyi bul' }).click();
  await expect(duzenleyici.locator('.ftr-durum')).toContainText('kırpılmış');
  await duzenleyici.getByRole('button', { name: '90° sağa döndür' }).click();
  await expect(duzenleyici.locator('.ftr-durum')).toContainText('Döndürme: 90°');
  await duzenleyici.getByRole('button', { name: 'Uygula' }).click();
  await expect(duzenleyici).toBeHidden();
  const img = page.locator('#ft-sayfalar img');
  await expect.poll(() => img.getAttribute('src')).not.toBe(ilkSrc);
  // Kâğıt 660×1000 oranında kırpılıp 90° döndü: genişlik > yükseklik
  const [w, h] = await img.evaluate((el) => [el.naturalWidth, el.naturalHeight]);
  expect(w).toBeGreaterThan(h);
  expect(Math.abs(w / h - 1000 / 660)).toBeLessThan(0.08);
  await expect(page.locator('#ft-sayfalar span')).toHaveText('1 ✎');
  await expect(page.locator('#ft-ozgun-durum')).toContainText('özgün fotoğraf değiştirilmeden ayrıca saklanır');

  // Vazgeç sayfayı değiştirmez
  const kirpSrc = await img.getAttribute('src');
  await page.getByRole('button', { name: 'Sayfa 1 kırp ve köşeleri ayarla' }).click();
  await page.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await img.getAttribute('src')).toBe(kirpSrc);

  const istek = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/faturalar'));
  await page.locator('#ft-gonder').click();
  const govde = (await istek).postDataJSON();
  expect(govde.sayfalar).toEqual([kirpSrc]);
  expect(govde.ozgun_belgeler).toEqual([{ ad: 'sentetik-belge.png', veri: foto.toString('base64') }]);
  await expect.poll(() => eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM fatura_ozgun_belgeleri').get().n).toBe(1);
  expect(eczam.veritabani.prepare('SELECT sha256 FROM fatura_ozgun_belgeleri').get().sha256).toBe(createHash('sha256').update(foto).digest('hex'));
  expect(hatalar).toEqual([]);
});

test('kamera izni reddedilince açıklama çıkar, telefonun kendi kamerası ve galeri yolu sürer', async ({ page, eczam }) => {
  telefon();
  await page.addInitScript(sahteKamera(), { izinYok: true });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await page.getByRole('button', { name: /Rehberli çekim/ }).click();
  await expect(page.locator('#ft-kamera-hata')).toContainText('Kamera izni verilmedi');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#ft-foto')).toBeEnabled();
  await page.locator('#ft-galeri').setInputFiles({ name: 'elle.png', mimeType: 'image/png', buffer: await belgeFotografi(page) });
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(1, { timeout: 15000 });
  await expect(page.locator('#ft-gonder')).toBeEnabled();
});

test('yeteneksiz kamerada fener ve yakınlaştırma gösterilmez; kamera API\'si olmayan cihazda rehberli çekim düğmesi çıkmaz', async ({ page, eczam }) => {
  telefon();
  await page.addInitScript(sahteKamera(), { yetenek: false });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/fatura-tara');
  await page.getByRole('button', { name: /Rehberli çekim/ }).click();
  const pencere = page.getByRole('dialog', { name: 'Fatura sayfası çek' });
  await expect(pencere.getByRole('button', { name: /Çek$/ })).toBeVisible();
  await expect(pencere.getByRole('button', { name: /Flaş/ })).toHaveCount(0);
  await expect(pencere.getByRole('slider')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(pencere).toBeHidden();
  await expect(page.locator('#ft-sayfalar img')).toHaveCount(0);

  const ikinci = await page.context().newPage();
  await ikinci.addInitScript(sahteKamera(), { kameraYok: true });
  await ikinci.goto(eczam.base + '/mobil/#/fatura-tara');
  await expect(ikinci.locator('#ft-gonder')).toBeVisible();
  await expect(ikinci.getByRole('button', { name: /Rehberli çekim/ })).toHaveCount(0);
  await ikinci.locator('#ft-galeri').setInputFiles({ name: 'elle.png', mimeType: 'image/png', buffer: await belgeFotografi(ikinci) });
  await expect(ikinci.locator('#ft-sayfalar img')).toHaveCount(1, { timeout: 15000 });
  await ikinci.close();
});

test('web paneli: bilgisayar kamerasıyla çekilen ve kırpılan sayfa yüklenir, özgün kare ayrıca saklanır', async ({ page, eczam }) => {
  test.skip(test.info().project.name !== 'web', 'web paneli testi');
  test.setTimeout(90000);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.addInitScript(sahteKamera(), { yetenek: false });
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto(eczam.base + '/#faturalar');
  await page.getByRole('button', { name: /Kamerayla tara/ }).click();
  const pencere = page.getByRole('dialog', { name: 'Fatura sayfası çek' });
  await expect(pencere.locator('.ftr-yonlendirme')).toHaveText('Belgenin sağ alt köşesi görünmüyor.', { timeout: 15000 });
  await page.evaluate(() => { globalThis.__belge = 'tam'; });
  await expect(pencere.locator('.ftr-yonlendirme')).toHaveText('Belge okumaya hazır.', { timeout: 15000 });
  await pencere.getByRole('button', { name: /Çek$/ }).click();
  await pencere.getByRole('button', { name: /Kırp \/ köşeler/ }).click();
  const duzenleyici = page.getByRole('dialog', { name: 'Sayfayı kırp ve döndür' });
  await duzenleyici.getByRole('button', { name: 'Belgeyi bul' }).click();
  await duzenleyici.getByRole('button', { name: 'Uygula' }).click();
  await expect(pencere.locator('.ftr-saklama')).toContainText('Düzenlendi');
  await pencere.getByRole('button', { name: 'Sayfayı ekle' }).click();
  await pencere.getByRole('button', { name: 'Bitti (1 sayfa)' }).click();
  await expect(page.locator('#fa-form')).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole('img', { name: 'Fatura sayfa 1' })).toHaveCount(1);
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM fatura_ozgun_belgeleri').get().n).toBe(1);
  // Kırpılan sayfa (yalnız kâğıt, 760×840) özgün kareden (1280×960) farklı oranda saklanır
  await expect.poll(() => page.getByRole('img', { name: 'Fatura sayfa 1' }).evaluate((el) => el.naturalWidth)).toBeGreaterThan(0);
  const [w, h] = await page.getByRole('img', { name: 'Fatura sayfa 1' }).evaluate((el) => [el.naturalWidth, el.naturalHeight]);
  expect(Math.abs(w / h - 760 / 840)).toBeLessThan(0.06);
  expect(hatalar).toEqual([]);
});

test('web paneli: kamera izni yoksa açıklayıcı hata verilir ve fotoğraf yükleme kullanılabilir kalır', async ({ page, eczam }) => {
  test.skip(test.info().project.name !== 'web', 'web paneli testi');
  await page.addInitScript(sahteKamera(), { izinYok: true });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#faturalar');
  await page.getByRole('button', { name: /Kamerayla tara/ }).click();
  await expect(page.getByText(/Kamera izni verilmedi/)).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Fatura sayfası çek' })).toHaveCount(0);
  await expect(page.locator('#fa-foto')).toBeEnabled();
  await expect(page.getByRole('button', { name: /Kamerayla tara/ })).toBeEnabled();
});

test('Fatura Tara 390 ve 360 piksel genişlikte yatay taşmaz; uzun düğme etiketleri satır kırar', async ({ page, eczam }) => {
  telefon();
  await page.addInitScript(sahteKamera(), { yetenek: false });
  await girisYap(page.request, eczam);
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(eczam.base + '/mobil/#/fatura-tara');
    await page.locator('#ft-galeri').setInputFiles({ name: 'dar.png', mimeType: 'image/png', buffer: await belgeFotografi(page) });
    await expect(page.locator('#ft-sayfalar .ft-kirp')).toHaveCount(1, { timeout: 15000 });
    const olcum = await page.evaluate(() => {
      const d = globalThis.document;
      const dugmeler = [d.querySelector('#ft-kamera-ac'), ...d.querySelectorAll('.ft-girisler .hap')];
      return {
        sayfa: d.documentElement.scrollWidth,
        pencere: globalThis.innerWidth,
        tasanDugme: dugmeler.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent.trim()),
        sagKenar: Math.max(...dugmeler.map((b) => b.getBoundingClientRect().right))
      };
    });
    expect(olcum.pencere, `${width} px`).toBe(width);
    expect(olcum.sayfa, `${width} px`).toBeLessThanOrEqual(width);
    expect(olcum.tasanDugme, `${width} px`).toEqual([]);
    expect(olcum.sagKenar).toBeLessThanOrEqual(width);
    // Taslak sayfa yenilenince korunur; sonraki genişlik ölçümüne boş taslakla başla.
    await page.locator('#ft-sayfalar [data-sil]').tap();
    await expect(page.locator('#ft-sayfalar .ft-kirp')).toHaveCount(0);
  }
});
