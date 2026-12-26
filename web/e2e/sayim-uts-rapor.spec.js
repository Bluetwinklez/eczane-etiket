// Sayım ekranında ÜTS stok dosyasıyla karşılaştırma. Bütün veri sentetiktir.
const { randomUUID } = require('node:crypto');
const { test, expect, girisYap } = require('./yardimcilar');

const GS = '\x1d';
const kod = (gtin, seri, lot, skt = '290131') => `01${gtin.padStart(14, '0')}${seri ? '21' + seri + GS : ''}17${skt}10${lot}`;
const CIHAZ = '8691234500017';

async function sayimHazirla(api, base) {
  const urun = await api.post(base + '/api/ilaclar', { data: { ad: 'Deneme Cihaz', barkod: CIHAZ, urun_tipi: 'medikal', alis_fiyati: 10, satis_fiyati: 15 } });
  expect(urun.status(), await urun.text()).toBe(201);
  const sayim = await (await api.post(base + '/api/sayimlar', { data: { tur: 'karekod', aciklama: 'Deneme sayımı' } })).json();
  const r = await api.post(`${base}/api/raf-sayim/${sayim.id}/okumalar`, { data: {
    bolum: { istemci_id: randomUUID(), ad: 'Cihaz dolabı', durum: 'bitti' },
    okumalar: [kod(CIHAZ, null, 'L1'), kod(CIHAZ, null, 'L1'), kod('8699504010012', 'I1', 'P1')].map((ham) => ({ id: randomUUID(), ham }))
  } });
  expect(r.status(), await r.text()).toBe(200);
  return sayim;
}

test('ÜTS stok dosyası sayımla karşılaştırılır; tanınmayan dosyanın eksiği yazılır, sonuç yenilemede kalır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await sayimHazirla(page.request, eczam.base);
  const ac = async () => {
    await page.goto(eczam.base + '/#sayim');
    await page.getByRole('button', { name: 'Devam Et' }).first().click();
  };
  await ac();
  const bolum = page.locator('#sayim-uts');
  await expect(bolum.getByRole('button', { name: 'Karşılaştır' })).toBeHidden();
  await bolum.getByText('Tıbbi cihazları ÜTS stok dosyasıyla karşılaştır').click();
  const yukle = async (buffer) => {
    await bolum.locator('#sayim-uts-dosya').setInputFiles({ name: 'uts.csv', mimeType: 'text/csv', buffer });
    await bolum.getByRole('button', { name: 'Karşılaştır' }).click();
  };
  await yukle(Buffer.from('Ad;Adet\nx;1'));
  await expect(page.getByText(/Eksik: Ürün numarası/)).toBeVisible();
  // Excel'in Türkçe CSV'si (windows-1254): "Ürün Numarası" başlığı bozulmadan okunur
  await yukle(Buffer.concat([Buffer.from([0xdc]), Buffer.from('r', 'latin1'), Buffer.from([0xfc]), Buffer.from(`n Numaras`, 'latin1'), Buffer.from([0xfd]),
    Buffer.from(`;Lot No;Adet;SKT\r\n${CIHAZ};L1;3;31.01.2029\r\n${CIHAZ};L9;1;31.01.2029`, 'latin1')]));
  const grup = (ad) => bolum.locator('#sayim-uts-sonuc details').filter({ hasText: ad });
  await expect(grup('Adet farklı · 1').getByRole('row').nth(1)).toContainText('Deneme Cihaz');
  await expect(grup('Adet farklı · 1').getByRole('row').nth(1).getByRole('cell').nth(3)).toHaveText('3');
  await expect(grup('ÜTS’de var, sayımda yok · 1')).toContainText('L9');
  await expect(grup('Sayımda var, ÜTS’de yok · 0')).toHaveCount(1);
  await page.reload();
  await ac();
  await expect(grup('Adet farklı · 1')).toBeVisible();
  expect(hatalar).toEqual([]);
});

test('sonuç raporu tek menüden PDF ve Excel olarak iner; menü iptal edilen sayımda görünmez', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const sayim = await sayimHazirla(page.request, eczam.base);
  await page.goto(eczam.base + '/#sayim');
  await page.getByRole('button', { name: 'Devam Et' }).first().click();
  const menu = page.locator('#sayim-rapor');
  for (const [ad, uzanti] of [['PDF indir', 'pdf'], ['Excel indir', 'xlsx']]) {
    if (!await menu.getByRole('link', { name: ad }).isVisible()) await menu.getByText('Sonuç raporu').click();
    const [dosya] = await Promise.all([page.waitForEvent('download'), menu.getByRole('link', { name: ad }).click()]);
    expect(dosya.suggestedFilename()).toBe(`sayim-${sayim.id}-sonuc-raporu.${uzanti}`);
    expect(await dosya.failure()).toBeNull();
  }
  expect((await page.request.post(`${eczam.base}/api/sayimlar/${sayim.id}/iptal`, { data: { gerekce: 'Deneme' } })).status()).toBe(200);
  await page.reload();
  await page.getByRole('button', { name: 'Görüntüle' }).first().click();
  await expect(page.getByRole('heading', { name: new RegExp(`Sayım #${sayim.id}`) })).toBeVisible();
  await expect(menu).toHaveCount(0);
  expect(hatalar).toEqual([]);
});

test('adedi elle yazılan cihaz ÜTS karşılaştırmasında "lot okunmadı" notuyla eşleşir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const urun = await (await page.request.post(eczam.base + '/api/ilaclar', { data: { ad: 'Elle Cihaz', barkod: CIHAZ, urun_tipi: 'medikal', alis_fiyati: 10, satis_fiyati: 15 } })).json();
  const sayim = await (await page.request.post(eczam.base + '/api/sayimlar', { data: { tur: 'karekod' } })).json();
  const url = `${eczam.base}/api/sayimlar/${sayim.id}`;
  expect((await page.request.put(url + '/kalemler', { data: { ilac_id: urun.id, sayilan: 10 } })).status()).toBe(200);
  expect((await page.request.post(url + '/uts-karsilastir', { data: { metin: `Ürün No;Lot No;Adet\n${CIHAZ};LB;10` } })).status()).toBe(200);
  await page.goto(eczam.base + '/#sayim');
  await page.getByRole('button', { name: 'Devam Et' }).first().click();
  const sonuc = page.locator('#sayim-uts-sonuc');
  await expect(sonuc.getByText('Eşleşen 1 üründe lot okunmadı; yalnız ürün toplamı karşılaştırıldı.')).toBeVisible();
  const grup = sonuc.locator('details').filter({ hasText: 'Eşleşen · 1' });
  await grup.locator('summary').click();
  const satir = grup.getByRole('row').nth(1);
  await expect(satir).toContainText('Lot okunmadı, yalnız ürün toplamı karşılaştırıldı');
  await expect(satir).toContainText('ÜTS’deki lot/seri: LB');
  await expect(satir.getByRole('cell').nth(2)).toHaveText('10');
  await expect(satir.getByRole('cell').nth(3)).toHaveText('10');
  await expect(sonuc.getByText(/ÜTS’de var, sayımda yok · 0/)).toBeVisible();
});

test('çelişen seri satırları dosya sırasından bağımsız reddedilir ve geçerli sonuç kalır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const urun = await page.request.post(eczam.base + '/api/ilaclar', { data: { ad: 'Deneme Seri Cihaz', barkod: CIHAZ, urun_tipi: 'medikal', alis_fiyati: 10, satis_fiyati: 15 } });
  expect(urun.status(), await urun.text()).toBe(201);
  const sayim = await (await page.request.post(eczam.base + '/api/sayimlar', { data: { tur: 'karekod' } })).json();
  const url = `${eczam.base}/api/sayimlar/${sayim.id}/uts-karsilastir`;
  expect((await page.request.post(`${eczam.base}/api/raf-sayim/${sayim.id}/okumalar`, { data: {
    bolum: { istemci_id: randomUUID(), ad: 'Cihaz dolabı', durum: 'bitti' },
    okumalar: [{ id: randomUUID(), ham: kod(CIHAZ, 'T1', 'L1') }]
  } })).status()).toBe(200);
  const ac = async () => {
    await page.goto(eczam.base + '/#sayim');
    await page.getByRole('button', { name: 'Devam Et' }).first().click();
  };
  await ac();
  const bolum = page.locator('#sayim-uts');
  await bolum.getByText('Tıbbi cihazları ÜTS stok dosyasıyla karşılaştır').click();
  const sonuc = bolum.locator('#sayim-uts-sonuc');
  const a = `${CIHAZ};T1;L1;1;31.01.2029`;
  const b = `${CIHAZ};T1;L2;1;28.02.2029`;
  const yukle = async (...satirlar) => {
    const buffer = Buffer.from(['Ürün No;Seri No;Lot No;Adet;SKT', ...satirlar].join('\n'));
    await bolum.locator('#sayim-uts-dosya').setInputFiles({ name: 'uts.csv', mimeType: 'text/csv', buffer });
    const [r] = await Promise.all([page.waitForResponse((r) => r.url() === url && r.request().method() === 'POST'),
      bolum.getByRole('button', { name: 'Karşılaştır' }).click()]);
    return r;
  };
  expect((await yukle(a, a)).status()).toBe(200);
  await expect(sonuc.getByText('Eşleşen · 1')).toBeVisible();
  const ilk = await (await page.request.get(url)).json();
  for (const satirlar of [[a, b], [b, a]]) {
    expect((await yukle(...satirlar)).status()).toBe(400);
    await expect(page.getByText(/aynı ürün ve seri için çelişen lot veya SKT/).last()).toBeVisible();
    expect(await (await page.request.get(url)).json()).toEqual(ilk);
  }
  await page.reload();
  await ac();
  await expect(sonuc.getByText('Eşleşen · 1')).toBeVisible();
  expect(hatalar).toEqual([]);
});
