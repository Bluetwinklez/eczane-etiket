const { test, expect, girisYap, menudenSec } = require('./yardimcilar');
const { join } = require('node:path');

test('Telefonu Bağla menüden ve Sistem kartından açılır, QR kodu eşleştirmeye gider ve 390 pikselde taşmaz', async ({ page, browser, eczam }) => {
  const http = 'http://192.0.2.23:3000';
  const https = 'https://192.0.2.23:3443';
  const durum = {
    bilgisayar: 'deneme-bilgisayar',
    kimlik: 'A'.repeat(87),
    dinleme: { http: 3000, https: 3443 },
    aglar: [{ ad: 'Deneme Wi-Fi', ip: '192.0.2.23', adresler: [
      { tur: 'http', adres: http, sertifikaUyumlu: null },
      { tur: 'https', adres: https, sertifikaUyumlu: true }
    ] }],
    wifi: [{ ad: 'Deneme Wi-Fi', profil: 'Public' }],
    windowsDestegi: true,
    httpsYonlendirme: 'yerel',
    guvenlikDuvari: { kuralVar: true, profiller: { Public: [], Private: [3000, 3443], Domain: [3000, 3443] } }
  };
  await page.route('**/api/sistem/telefon-baglanti', (rota) => rota.fulfill({ json: durum }));
  await page.setViewportSize({ width: 390, height: 844 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#sistem?bolum=guvenlik');
  const sistemLinki = page.locator('#https-kart').getByRole('link', { name: 'Telefonu Bağla' });
  await expect(sistemLinki).toHaveAttribute('href', '#telefon-bagla');
  await sistemLinki.click();
  await expect(page.locator('#page-title')).toHaveText('Telefonu Bağla');
  await page.goto(eczam.base + '/#sistem');
  await menudenSec(page, 'telefon-bagla');
  await expect(page.locator('#page-title')).toHaveText('Telefonu Bağla');

  const denetim = page.locator('#telefon-bagla-denetim');
  await expect(denetim).toContainText('1 ağ adresi bulundu');
  await expect(denetim).toContainText('TCP 3000 portunda dinliyor');
  await expect(denetim).toContainText('TCP 3443 portunda dinliyor');
  await expect(denetim).toContainText('Deneme Wi-Fi · Ortak');
  await expect(denetim).toContainText('Ortak ağda Eczam kuralı bağlantı için gereken tüm dinleme portlarına izin vermiyor');
  await expect(denetim).toContainText('eczam-guvenlik-duvari.bat');
  await expect(page.getByLabel('QR kodunun adresi')).toHaveValue('0');
  await page.getByLabel('QR kodunun adresi').selectOption({ label: https });
  const link = page.getByRole('link', { name: 'Telefon giriş adresini aç' });
  await expect(link).toHaveAttribute('href', https + '/mobil/#/giris');
  await page.getByLabel('QR kodunun adresi').selectOption({ label: http });
  const qr = page.getByRole('img', { name: 'Telefonla eşleştirme QR kodu' });
  await expect(qr).toBeVisible();
  const icerik = await qr.evaluate(async (svg) => {
    const resim = globalThis.document.createElement('img');
    const metin = new globalThis.XMLSerializer().serializeToString(svg);
    resim.src = 'data:image/svg+xml,' + encodeURIComponent(metin);
    await resim.decode();
    const tuval = globalThis.document.createElement('canvas');
    tuval.width = resim.naturalWidth;
    tuval.height = resim.naturalHeight;
    const cizim = tuval.getContext('2d');
    cizim.fillStyle = '#fff';
    cizim.fillRect(0, 0, tuval.width, tuval.height);
    cizim.drawImage(resim, 0, 0);
    resim.src = tuval.toDataURL();
    await resim.decode();
    const okuyucu = new globalThis.ZXing.BrowserQRCodeReader();
    return (await okuyucu.decodeFromImageElement(resim)).getText();
  });
  expect(JSON.parse(icerik)).toEqual(['eczam-1', http, durum.bilgisayar, durum.kimlik]);
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBe(390);
  const alan = await qr.boundingBox();
  expect(alan.x + alan.width).toBeLessThanOrEqual(390);

  durum.guvenlikDuvari.profiller.Public = [3000, 3443];
  durum.wifi[0].profil = 'Private';
  await page.getByRole('button', { name: 'Yeniden denetle' }).click();
  await expect(denetim).toContainText('Deneme Wi-Fi · Özel');
  await expect(denetim).not.toContainText('Ortak ağda Eczam kuralı');

  const telefon = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const ekran = await telefon.newPage();
    await ekran.goto(eczam.base + '/mobil/#/giris');
    const kod = ekran.locator('.eslesme-kod');
    await expect(kod).toHaveText(/^\d{3} \d{3}$/);
    // İstek kasanın üstüne pencere açmaz; bildirimdeki düğmeyle açılır
    await page.locator('.eslesme-bildirim').getByRole('button', { name: 'Göster' }).click({ timeout: 10000 });
    const onay = page.locator('.modal', { hasText: 'Telefon bağlanmak istiyor' });
    await expect(onay.locator('.eslesme-pc-kod')).toHaveText(await kod.textContent(), { timeout: 10000 });
    await onay.getByRole('button', { name: 'İzin ver' }).click();
    await expect(ekran).toHaveURL(/#\/ozet$/);
  } finally {
    await telefon.close();
  }
});

test('Ağ ayarları bölümü gerçek değerleri, özel ağ ve sabit IP adımlarını gösterir; okunamayanı söyler', async ({ page, eczam }) => {
  const kart = { ad: 'Ethernet', ip: '192.0.2.23', mac: '02-00-5E-10-00-0A', maske: '255.255.255.0', onek: 24, gecit: '192.0.2.1', atama: 'dhcp', profil: 'Public' };
  const durum = {
    dinleme: { http: 3000, https: null }, aglar: [], wifi: [], windowsDestegi: true, bilgisayarAgi: [kart],
    guvenlikDuvari: { kuralVar: true, profiller: { Public: [3000], Private: [3000], Domain: [3000] } }
  };
  await page.route('**/api/sistem/telefon-baglanti', (rota) => rota.fulfill({ json: durum }));
  await page.setViewportSize({ width: 390, height: 844 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#telefon-bagla');
  const ag = page.locator('#telefon-bagla-ag');
  for (const deger of ['192.0.2.23', '02-00-5E-10-00-0A', '192.0.2.1', '255.255.255.0 (/24)', 'Modem dağıtıyor (DHCP)']) await expect(ag).toContainText(deger);
  const ozel = page.locator('#telefon-bagla-ozel-ag');
  await expect(ozel.locator('.telefon-bagla-uyari')).toContainText('Ortak (Genel)');
  await expect(ozel.getByText('Ağ profili türü altında')).toBeVisible();
  const ip = page.locator('#telefon-bagla-sabit-ip');
  await expect(ip.locator('.telefon-bagla-uyari')).toContainText('DHCP');
  await expect(ip.locator('summary')).toHaveText([/önerilen.*modemde/, /Windows’ta elle/]);
  await ip.locator('summary').first().click();
  await expect(ip.getByText('MAC adresli bilgisayarı seçin')).toBeVisible();
  await ip.locator('summary').last().click();
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBe(390);

  durum.bilgisayarAgi = [{ ...kart, mac: null, gecit: null, atama: null, profil: 'Private' }];
  const yenile = page.getByRole('button', { name: 'Yeniden denetle' });
  await yenile.click();
  await expect(ozel).toContainText('Değişiklik gerekmez');
  await expect(ozel.locator('details')).toHaveCount(0);
  await expect(ag.getByText('Okunamadı', { exact: true })).toHaveCount(3);
  await expect(ip).toContainText('elle mi girildiği okunamadı');

  await page.evaluate(() => globalThis.localStorage.setItem('eczam:web:dil', 'en'));
  await page.reload();
  await expect(ag.locator('h2')).toHaveText('Network settings: private network and fixed address');
  const cevrilmeyen = await ag.locator('p, summary, ol li').evaluateAll((l) => l.map((e) => e.textContent).filter((m) => /[ığşİ]/.test(m)));
  expect(cevrilmeyen).toEqual([]);
});

test('Mobil kabuk QR ile adres yazmadan bağlanır ve 390 pikselde taşmaz', async ({ page, eczam }) => {
  const www = join(__dirname, '../../mobil-uygulama/www');
  const kimlik = 'A'.repeat(87);
  const bilgisayar = 'deneme-bilgisayar';
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(({ bilgisayar, kimlik, adres }) => {
    globalThis.webkit = { messageHandlers: { eczamDepo: { postMessage: async ({ islem }) => {
      if (islem === 'dogrula' || islem === 'bagla') return true;
      return null;
    } } } };
    globalThis.ZXing = { BrowserQRCodeReader: class {
      async decodeFromConstraints(_kosullar, _video, okundu) {
        okundu({ getText: () => JSON.stringify(['eczam-1', adres, bilgisayar, kimlik]) });
      }
      reset() {}
    } };
    Object.defineProperty(globalThis.navigator, 'mediaDevices', { value: { getUserMedia() {} } });
  }, { adres: eczam.base, bilgisayar, kimlik });
  await page.route('**/a4/**', (rota) => {
    const dosya = new URL(rota.request().url()).pathname.split('/').at(-1);
    if (dosya === 'baglanti-deposu.js') return rota.fulfill({ path: join(__dirname, '../public/mobil', dosya) });
    if (dosya.endsWith('.woff2')) return rota.fulfill({ path: join(__dirname, '../public/fonts', dosya) });
    return rota.fulfill({ path: join(www, dosya) });
  });
  await page.route('**/api/health?telefon=*', (rota) => rota.fulfill({
    json: { ok: true, uygulama: 'eczam', bilgisayar, kimlik, imza: 'test-test-test' },
  }));
  await page.goto(eczam.base + '/a4/index.html');
  await expect(page.locator('#adres')).toBeHidden();
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole('button', { name: 'Bağlantı QR kodunu okut' }).click();
  await expect(page).toHaveURL(/\/mobil\//);
  const kayit = await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('eczanem:sunucu-bilgisayar')));
  expect(kayit).toEqual({ adres: eczam.base, bilgisayar, kimlik });
});

test('bulut yöneticisinin menüsünde, doğrudan rotasında ve Sistem kartında Telefonu Bağla açılmaz', async ({ page, eczam }) => {
  const onceki = process.env.ECZAM_BULUT;
  process.env.ECZAM_BULUT = '1';
  try {
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/#telefon-bagla');
    await expect(page.locator('#page-title')).toHaveText('Günün Özeti');
    await expect(page.locator('#tam-menu a[data-key="telefon-bagla"]')).toHaveCount(0);
    await page.goto(eczam.base + '/#sistem');
    await expect(page.locator('#https-kart h3')).toHaveText('Güvenli bağlantı (HTTPS)');
    await expect(page.locator('#https-kart a[href="#telefon-bagla"]')).toHaveCount(0);
  } finally {
    if (onceki === undefined) delete process.env.ECZAM_BULUT;
    else process.env.ECZAM_BULUT = onceki;
  }
});
