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
