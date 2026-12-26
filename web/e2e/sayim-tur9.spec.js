// Sayımda girilmemiş ikinci sayım, masaüstünde serisiz cihaz karekodu ve başlık özeti; ürün formunda boş alış fiyatı;
// Depoya İade'de çift tıklama. Bütün veri sentetiktir.
const { randomUUID } = require('node:crypto');
const { test, expect, girisYap } = require('./yardimcilar');
const { yerelGun } = require('../server/zaman');

const CIHAZ = '8691234500017';
const karekod = `01${CIHAZ.padStart(14, '0')}1729063010274218`;

async function urunEkle(page, eczam, ek) {
  const r = await page.request.post(eczam.base + '/api/ilaclar', { data: { alis_fiyati: 10, satis_fiyati: 15, stok: 4, ...ek } });
  expect(r.status(), await r.text()).toBe(201);
  return r.json();
}

test('serisiz cihaz karekodu sayılır, parti/SKT görünür, girilmemiş ikinci sayım "-" durur, başlık güncel kalır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await urunEkle(page, eczam, { ad: 'Deneme Cihaz', barkod: CIHAZ, urun_tipi: 'medikal' });
  const diger = await urunEkle(page, eczam, { ad: 'Deneme Diger', barkod: '8691234500024' });
  const sayim = await (await page.request.post(eczam.base + '/api/sayimlar', { data: { tur: 'karekod' } })).json();
  const ac = async () => {
    await page.goto(eczam.base + '/#sayim');
    await page.getByRole('button', { name: 'Devam Et' }).first().click();
    await expect(page.locator('#sayim-barkod')).toBeVisible();
  };
  await ac();
  for (let n = 1; n <= 3; n++) {
    const yanit = page.waitForResponse((r) => r.url().endsWith(`/api/sayimlar/${sayim.id}/karekod`));
    await page.locator('#sayim-barkod').fill(karekod);
    await page.locator('#sayim-barkod').press('Enter');
    expect((await yanit).status()).toBe(200);
  }
  await page.reload();
  await ac();
  const raf = page.locator('#sayim-raf');
  const satir = raf.locator('tr[data-raf-urun]').filter({ hasText: 'Deneme Cihaz' });
  await expect(satir).toContainText('274218');
  await expect(satir).toContainText('2029-06-30');

  await raf.getByRole('button', { name: 'Farklı Ürünlere 2. Sayım Başlat' }).click();
  const ikinci = page.locator('#sayim-ikinci-panel tbody tr').filter({ hasText: 'Deneme Cihaz' });
  await expect(ikinci).toContainText('Bekliyor');
  for (const sutun of [4, 5, 6, 7]) await expect(ikinci.getByRole('cell').nth(sutun)).toHaveText('-');
  await expect(ikinci.getByRole('button', { name: '2. Sayımı Esas Al' })).toHaveCount(0);
  await expect(ikinci.getByRole('button', { name: '1. Sayımı Koru' })).toBeVisible();

  // Sayfa açıkken telefondan gelen sayım başlık özetine de yansır
  const ozet = page.locator('#sayim-ozet .stat-tile').first();
  await expect(ozet).toContainText('1 / ');
  const r = await page.request.post(`${eczam.base}/api/raf-sayim/${sayim.id}/okumalar`, { data: { okumalar: [{ id: randomUUID(), ham: diger.barkod }] } });
  expect(r.status(), await r.text()).toBe(200);
  await expect(raf.getByRole('tab', { name: 'Sayılan (2)' })).toBeVisible();
  await expect(ozet).toContainText('2 / ');
  expect(hatalar).toEqual([]);
});

test('ürün formunda boş bırakılan alış fiyatı sorulmadan 0 kaydedilmez', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#ilaclar');
  await page.locator('[data-sayfa-komutu="yeni-ilac-btn"]').or(page.locator('#content #yeni-ilac-btn')).filter({ visible: true }).first().click();
  const form = page.locator('#ilac-form');
  await form.locator('[name=ad]').fill('Deneme Fiyatsiz');
  await form.locator('[name=satis_fiyati]').fill('20');
  const sayisi = () => eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE ad = 'Deneme Fiyatsiz'").get().n;
  await form.getByRole('button', { name: 'Kaydet' }).click();
  const soru = page.getByRole('alertdialog');
  await expect(soru).toContainText('Alış fiyatı boş');
  await soru.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(form.locator('[name=ad]')).toHaveValue('Deneme Fiyatsiz');
  expect(sayisi()).toBe(0);
  await form.getByRole('button', { name: 'Kaydet' }).click();
  await soru.getByRole('button', { name: '0 olarak kaydet' }).click();
  await expect(form).toHaveCount(0);
  expect(sayisi()).toBe(1);
});

test('Depoya İade: düğmeye çift tıklamak onay penceresini kapatmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const urun = await urunEkle(page, eczam, { ad: 'Deneme Miad', barkod: '8691234500031', stok: 0 });
  const vt = eczam.veritabani;
  vt.prepare('INSERT OR REPLACE INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 5)').run(urun.id);
  vt.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, 1, 'P-MIAD', ?, 5, 5)").run(urun.id, yerelGun(20));
  await page.goto(eczam.base + '/#depo-iade');
  const kart = page.locator('#di-gruplar .card').filter({ hasText: 'Deneme Miad' });
  await kart.getByRole('checkbox', { name: 'Deneme Miad seç' }).check();
  await kart.getByRole('button', { name: /iade et$/ }).dblclick();
  const soru = page.getByRole('alertdialog');
  await expect(soru).toContainText('iade edilecek');
  await soru.getByRole('button', { name: 'Tamam' }).click();
  await expect(page.getByRole('heading', { name: 'İADE FORMU' })).toBeVisible();
  expect(vt.prepare('SELECT COUNT(*) AS n FROM depo_iadeleri').get().n).toBe(1);
});
