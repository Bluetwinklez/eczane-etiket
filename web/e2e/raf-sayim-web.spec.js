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

test('ikinci sayımda iki okutma arasında satış olursa ürün yeniden sayılır; web ve telefon bunu gösterir', async ({ page, eczam }) => {
  test.setTimeout(60000);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const gonder = async (yol, data, beklenen) => {
    const r = await page.request.post(eczam.base + yol, { data });
    expect(r.status(), await r.text()).toBe(beklenen);
    return r.json();
  };
  const barkod = '8690000300001';
  const urun = await gonder('/api/ilaclar', { ad: 'Deneme "Sayım" Ürünü', barkod, satis_fiyati: 20, alis_fiyati: 10, stok: 10 }, 201);
  const kutular = Array.from({ length: 10 }, (_, i) => kod(barkod, `IK${i}`));
  const okumalar = (kodlar) => kodlar.map((ham) => ({ id: randomUUID(), ham }));
  const sayim = await gonder('/api/sayimlar', { tur: 'karekod' }, 201);
  const raf = `/api/raf-sayim/${sayim.id}`;
  await gonder(`${raf}/okumalar`, { bolum: { istemci_id: randomUUID(), ad: 'Vitrin', durum: 'bitti' }, okumalar: okumalar(kutular.slice(0, 4)) }, 200);
  await gonder(`${raf}/ikinci-sayim/baslat`, { ilac_idler: [urun.id] }, 201);
  await gonder(`${raf}/ikinci-sayim/okumalar`, { okumalar: okumalar(kutular.slice(0, 5)) }, 200);

  const kart = page.locator('#sayim-raf');
  const panel = kart.locator('#sayim-ikinci-panel');
  const ac = async () => {
    await page.goto(eczam.base + '/#sayim');
    await page.getByRole('button', { name: 'Devam Et' }).first().click();
    await expect(kart).toContainText('Raf sayımı (telefon)');
    if (await kart.locator('#raf-analiz-anahtar').getAttribute('aria-pressed') === 'false') await kart.locator('#raf-analiz-anahtar').click();
    await expect(panel).toBeVisible();
  };
  await ac();
  await expect(page.getByRole('spinbutton', { name: 'Deneme "Sayım" Ürünü sayılan adet' })).toHaveValue('4');
  await expect(panel.getByRole('button', { name: '2. Sayımı Esas Al' })).toBeVisible();

  await gonder('/api/satislar', { kalemler: [{ ilac_id: urun.id, adet: 1 }], odeme_tipi: 'nakit' }, 201);
  await gonder(`${raf}/ikinci-sayim/okumalar`, { okumalar: okumalar(kutular.slice(5, 9)) }, 200);
  await gonder(`${raf}/ikinci-sayim/${urun.id}/tamamla`, {}, 200);
  await page.reload();
  await ac();
  await expect(panel).toContainText('↻ Yeniden sayın');
  await expect(panel.locator('#raf-ikinci-uyari')).toContainText('iki okutma arasında stok değişti');
  await expect(panel.getByRole('button', { name: '2. Sayımı Esas Al' })).toHaveCount(0);

  // Telefon: sonuç listesinde rozet ve hızlı yeniden sayım düğmesi
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${eczam.base}/mobil/#/raf-sayim-sonuc?id=${sayim.id}`);
  const satir = page.locator(`[data-urun="${urun.id}"]`);
  await expect(satir).toContainText('Yeniden sayım');
  await satir.click();
  await expect(page.locator('#rs-hizli-sayim')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await ac();
  await panel.getByRole('button', { name: '2. Sayımı Yeniden Başlat' }).click();
  await expect(panel.locator('#raf-ikinci-uyari')).toHaveCount(0);
  await gonder(`${raf}/ikinci-sayim/okumalar`, { okumalar: okumalar(kutular.slice(0, 9)) }, 200);
  await page.reload();
  await ac();
  await panel.getByRole('button', { name: '2. Sayımı Esas Al' }).click();
  const gerekce = page.getByRole('alertdialog');
  await gerekce.getByRole('textbox').fill('Baştan sayıldı');
  await gerekce.getByRole('button', { name: 'Tamam' }).click();
  await expect(panel).toContainText('2. sayım esas alındı');
  await gonder(`/api/sayimlar/${sayim.id}/tamamla`, { skt_incelendi: true }, 200);
  expect((await (await page.request.get(`${eczam.base}/api/ilaclar/${urun.id}`)).json()).stok).toBe(9);
  expect(hatalar).toEqual([]);
});
