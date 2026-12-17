const { test, expect, girisYap, menudenSec } = require('./yardimcilar');

test('Telefonu Bağla menüden ve Sistem kartından açılır, QR kodu eşleştirmeye gider ve 390 pikselde taşmaz', async ({ page, browser, eczam }) => {
  const http = 'http://192.0.2.23:3000';
  const https = 'https://192.0.2.23:3443';
  const durum = {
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
  await page.goto(eczam.base + '/#sistem');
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
  const url = await qr.evaluate(async (svg) => {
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
  expect(url).toBe(http + '/mobil/#/giris');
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
    const hedef = new URL(url);
    await ekran.goto(eczam.base + hedef.pathname + hedef.hash);
    const kod = ekran.locator('.eslesme-kod');
    await expect(kod).toHaveText(/^\d{3} \d{3}$/);
    const onay = page.locator('.modal', { hasText: 'Telefon bağlanmak istiyor' });
    await expect(onay.locator('.eslesme-pc-kod')).toHaveText(await kod.textContent(), { timeout: 10000 });
    await onay.getByRole('button', { name: 'İzin ver' }).click();
    await expect(ekran).toHaveURL(/#\/ozet$/);
  } finally {
    await telefon.close();
  }
});

test('bulut yöneticisinin menüsünde, doğrudan rotasında ve Sistem kartında Telefonu Bağla açılmaz', async ({ page, eczam }) => {
  const onceki = process.env.ECZAM_BULUT;
  process.env.ECZAM_BULUT = '1';
  try {
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/#telefon-bagla');
    await expect(page.locator('#page-title')).toHaveText('Günün Özeti');
    await expect(page.locator('#nav a[data-key="telefon-bagla"]')).toHaveCount(0);
    await page.goto(eczam.base + '/#sistem');
    await expect(page.locator('#https-kart h3')).toHaveText('Güvenli bağlantı (HTTPS)');
    await expect(page.locator('#https-kart a[href="#telefon-bagla"]')).toHaveCount(0);
  } finally {
    if (onceki === undefined) delete process.env.ECZAM_BULUT;
    else process.env.ECZAM_BULUT = onceki;
  }
});
