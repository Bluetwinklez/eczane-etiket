// Telefon: kör sayımda boş değer yazmaz, hızlı sepette az istek, iadede hediye çeki / nakit seçimi (iPhone 13)
const { test, expect, girisYap } = require('./yardimcilar');
const { hashPassword } = require('../server/db');

function urun(eczam, fiyat) {
  const vt = eczam.veritabani;
  const id = Number(vt.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati, alis_fiyati) VALUES ('Sentetik Telefon Ürünü', '8690000200007', ?, 5)").run(fiyat).lastInsertRowid);
  vt.prepare('INSERT OR REPLACE INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 50)').run(id);
  return id;
}
test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: 'reduce' }));

test('kör sayımda kasiyerin ilaç ekranları "Sayım sürüyor" yazar, analiz istenmez', async ({ page, eczam }) => {
  const ilac = urun(eczam, 40);
  const vt = eczam.veritabani;
  const { hash, salt } = hashPassword(eczam.sifre);
  vt.prepare("UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0 WHERE kullanici_adi = 'kasiyer'").run(hash, salt);
  await girisYap(page.request, eczam);
  expect((await page.request.post(eczam.base + '/api/sayimlar', { data: { tur: 'adet' } })).ok()).toBe(true);
  expect((await page.request.post(eczam.base + '/api/auth/login', { data: { kullanici_adi: 'kasiyer', sifre: eczam.sifre } })).status()).toBe(200);
  const analiz = [];
  const hatalar = [];
  page.on('request', (r) => { if (/\/analiz/.test(r.url())) analiz.push(r.url()); });
  page.on('pageerror', (e) => hatalar.push(e.message));
  for (const yol of ['', '#/urunler', `#/urunler?urun=${ilac}`, '#/satis']) {
    await page.goto(`${eczam.base}/mobil/${yol}`);
    await page.waitForLoadState('networkidle');
    expect(await page.locator('body').innerText(), yol).not.toMatch(/\b(null|undefined|NaN)\b/);
    if (yol.includes('urun=')) await expect(page.getByText('Sayım sürüyor').first()).toBeVisible();
  }
  expect(analiz).toEqual([]);
  expect(hatalar).toEqual([]);
});

test('iade: süresi dolmuş çekte seçim zorunlu; yeni çek kodu ve nakit tutarı gösterilir', async ({ page, eczam }) => {
  const ilac = urun(eczam, 20);
  await girisYap(page.request, eczam);
  const post = async (yol, data) => (await page.request.post(eczam.base + yol, { data })).json();
  const cek = await post('/api/hediye-cekleri', { tutar: 30, odeme_tipi: 'nakit' });
  const satis = await post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 2 }], odeme_tipi: 'nakit', hediye_ceki_kodu: cek.kod });
  eczam.veritabani.prepare("UPDATE hediye_cekleri SET son_kullanma = '2026-01-31' WHERE id = ?").run(cek.id);
  await page.goto(eczam.base + '/mobil/#/iade');
  const ac = async () => {
    await page.locator('#ia-fis').fill(String(satis.id));
    await page.locator('#ia-fis').press('Enter');
    await expect(page.locator('#ia-cek-secimi')).toHaveCount(0);
    await page.locator('[data-arti]').click();
    await expect(page.locator('#ia-cek-secimi')).toContainText('15,00');
    await expect(page.locator('#ia-cek-secimi')).toContainText('tarihinde doldu');
  };
  await ac();
  await expect(page.locator('#ia-cek-secimi input:checked')).toHaveCount(0);
  await page.locator('#ia-onayla').click();
  await expect(page.getByText('Hediye çeki payının nasıl verileceğini seçin')).toBeVisible();
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM iadeler').get().n).toBe(0);
  await page.locator('#ia-cek-secimi').getByText('Yeni hediye çeki').click();
  await page.locator('#ia-onayla').click();
  const son = page.locator('.sayfa', { has: page.locator('#ia-cek-tamam') });
  const yeni = eczam.veritabani.prepare('SELECT * FROM hediye_cekleri ORDER BY id DESC LIMIT 1');
  await expect(son).toContainText('Yeni hediye çeki');
  await expect(son).toContainText('Bu çekin son kullanma tarihi yoktur.');
  await expect(son).toContainText(yeni.get().kod);
  expect(yeni.get().bakiye).toBe(15);
  await expect(son).toContainText('5,00');
  await page.locator('#ia-cek-tamam').click();

  await ac();
  await page.locator('#ia-cek-secimi').locator('input[value="nakit"]').check();
  // Adet düğmesi ekranı yeniden çizer: seçim kalır
  await page.locator('[data-eksi]').click();
  await page.locator('[data-arti]').click();
  await expect(page.locator('#ia-cek-secimi input[value="nakit"]')).toBeChecked();
  await page.locator('#ia-onayla').click();
  await expect(son).toContainText('Müşteriye verilecek nakit');
  await expect(son).toContainText('15,00');
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM hediye_cekleri').get().n).toBe(2);
});
