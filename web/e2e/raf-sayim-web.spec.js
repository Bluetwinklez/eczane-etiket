// Web panelinde telefonla yürüyen karekod raf sayımını izleme, ayrıntı, gerekçeli düzeltme ve onay.
// Telefonun okumaları API'ye doğrudan gönderilir (telefon akışı raf-sayim-mobil.spec.js'te sınanır).
const { randomUUID } = require('node:crypto');
const { test, expect, girisYap } = require('./yardimcilar');

const GS = '\x1d';
const kod = (gtin, seri, skt = '291231', parti = 'P1') => `01${gtin.padStart(14, '0')}21${seri}${GS}17${skt}${GS}10${parti}`;

test('web paneli telefonla yürüyen raf sayımını canlı izler, ayrıntıyı gösterir, gerekçeyle düzeltir ve onaylar', async ({ page, eczam }) => {
  test.setTimeout(60000);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const api = page.request;
  const sayim = await (await api.post(eczam.base + '/api/sayimlar', { data: { tur: 'karekod', aciklama: 'Web izleme' } })).json();
  const bolum = { istemci_id: randomUUID(), ad: 'Vitrin 1' };
  const gonder = (okumalar, durum = 'acik') => api.post(`${eczam.base}/api/raf-sayim/${sayim.id}/okumalar`, {
    data: { bolum: { ...bolum, durum }, okumalar: okumalar.map((ham) => ({ id: randomUUID(), ham })) }
  });
  expect((await gonder([kod('8699504010012', 'W1'), kod('8699504010012', 'W2', '270101', 'L2'), kod('8690000000009', 'Y1')])).status()).toBe(200);
  const stok = async (id) => (await (await api.get(eczam.base + '/api/ilaclar/' + id)).json()).stok;

  await page.goto(eczam.base + '/#sayim');
  await page.getByRole('button', { name: 'Devam Et' }).first().click();
  const kart = page.locator('#sayim-raf');
  await expect(kart).toContainText('Raf sayımı (telefon)');
  await expect(kart).toContainText('Vitrin 1');
  await expect(kart).toContainText('Onaylı 2 · Bekleyen — · Tekrar — · Kontrol 1');
  await expect(kart.getByRole('tab', { name: 'Sistemde yok (1)' })).toBeVisible();
  await expect(kart.locator('tr[data-raf-urun="1"]')).toContainText('2 seri');

  // Telefon okumaya devam eder: panel birkaç saniye içinde yansıtır
  expect((await gonder([kod('8699504010029', 'W3')], 'duraklatildi')).status()).toBe(200);
  await expect(kart.locator('tr[data-raf-urun="2"]')).toBeVisible({ timeout: 15000 });
  await expect(kart).toContainText('Duraklatıldı');

  await kart.getByRole('tab', { name: /Sistemde yok/ }).click();
  await expect(kart).toContainText('8690000000009');
  await expect(kart).toContainText('Katalogda yok');
  await kart.getByRole('tab', { name: /Eksik/ }).click();
  await kart.locator('tr[data-raf-urun="1"]').click();
  const modal = page.locator('.modal');
  await expect(modal).toContainText('W2');
  await expect(modal).toContainText('L2');
  await modal.getByLabel('Doğru adet').fill('3');
  await modal.getByLabel('Gerekçe').fill('Depoda bir kutu');
  await modal.getByRole('button', { name: 'Adedi düzelt' }).click();
  await expect(kart.locator('tr[data-raf-urun="1"]')).toContainText('elle düzeltildi');
  await expect(kart).toContainText('Onaylı 3 · Bekleyen — · Tekrar — · Kontrol 1');

  expect((await gonder([], 'bitti')).status()).toBe(200);
  await kart.getByRole('button', { name: 'Gerekçeyle çöz' }).click();
  const cozum = page.getByRole('alertdialog');
  await cozum.getByRole('textbox').fill('Deneme kutusu şube stoğunda bulunmuyor');
  await cozum.getByRole('button', { name: 'Tamam' }).click();
  await expect(kart.getByRole('button', { name: 'Gerekçeyle çöz' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Farkları Onayla ve Stoğu Güncelle' }).click();
  await page.locator('[data-uyari-onay]').click();
  await expect(page.getByText(/Onaylayan:/)).toBeVisible();
  expect(await stok(1)).toBe(3);
  expect(await stok(2)).toBe(1);
  expect(hatalar).toEqual([]);
});
