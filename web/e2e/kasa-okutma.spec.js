// Kasada okutma kaybolmaz: okuyucu gibi harf harf yazılır; imlecin nerede olduğuna bakılmaz.
const { test, expect, girisYap } = require('./yardimcilar');

const KODLAR = ['8690000001016', '8690000001023', '8690000001030', '8690000001047'];

async function hazirla(page, eczam) {
  const vt = eczam.veritabani;
  KODLAR.forEach((barkod, i) => {
    const id = vt.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati, alis_fiyati) VALUES (?, ?, ?, 5)").run(`Okutma Deneme ${i + 1}`, barkod, 10 * (i + 1)).lastInsertRowid;
    vt.prepare('INSERT OR REPLACE INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 50)').run(id);
  });
  await girisYap(page.request, eczam);
}
async function okut(page, kod) {
  for (const h of kod) await page.keyboard.press(h);
  await page.keyboard.press('Enter');
}
const satirlar = (page) => page.locator('#pos-sepet tr.cart-item');

for (const [en, boy] of [[1366, 768], [683, 384]]) {
  test(`menüden Satış'a girip hemen okutulan üç ürün sepete düşer (${en} px)`, async ({ page, eczam }) => {
    await hazirla(page, eczam);
    await page.setViewportSize({ width: en, height: boy });
    await page.goto(eczam.base + '/#anasayfa');
    await page.waitForLoadState('networkidle');
    if (en >= 768) await page.locator('#nav-kategoriler a[data-kategori="satis"]').click();
    else await page.locator('#ez-yeni-satis-btn').click();
    // Sayfa çizilmeden okutmaya başlanır
    for (const kod of KODLAR.slice(0, 3)) await okut(page, kod);
    await expect(satirlar(page)).toHaveCount(3);
    await expect(page.locator('#pos-arama')).toBeFocused();
  });
}

test('Satış açılınca imleç barkod kutusundadır; saklanan sayfaya dönünce de', async ({ page, eczam }) => {
  await hazirla(page, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#anasayfa');
  await page.locator('#nav-kategoriler a[data-kategori="satis"]').click();
  await expect(page.locator('#pos-arama')).toBeFocused();
  await okut(page, KODLAR[0]);
  await expect(satirlar(page)).toHaveCount(1);
  await page.locator('#nav-kategoriler a[data-kategori="fatura"]').click();
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
  await page.locator('#nav-kategoriler a[data-kategori="satis"]').click();
  await expect(page.locator('#pos-arama')).toBeFocused();
  await okut(page, KODLAR[1]);
  await expect(satirlar(page)).toHaveCount(2);
});

test('fiş penceresi açıkken okutulan ürün pencereyi kapatır ve yeni sepete düşer', async ({ page, eczam }) => {
  await hazirla(page, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#satis');
  await expect(page.locator('#pos-arama')).toBeFocused();
  await okut(page, KODLAR[0]);
  await expect(satirlar(page)).toHaveCount(1);
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toBeVisible();
  await expect(page.locator('.modal [data-action="kapat"]')).toBeFocused();
  await okut(page, KODLAR[1]);
  await okut(page, KODLAR[2]);
  await expect(page.locator('.modal-backdrop')).toHaveCount(0);
  await expect(satirlar(page)).toHaveCount(2);
  await expect(page.locator('#pos-sepet')).not.toContainText('Okutma Deneme 1');
  expect(eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM satis_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id WHERE i.ad LIKE 'Okutma Deneme%'").get().n).toBe(1);
});

test('satış kaydedilirken okutulan ürün bekler, eski satışa karışmaz', async ({ page, eczam }) => {
  await hazirla(page, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#satis');
  await expect(page.locator('#pos-arama')).toBeFocused();
  await okut(page, KODLAR[0]);
  await expect(satirlar(page)).toHaveCount(1);
  let birak;
  const bekle = new Promise((coz) => { birak = coz; });
  await page.route('**/api/satislar', async (rota) => { await bekle; await rota.continue(); });
  const istek = page.waitForRequest('**/api/satislar');
  await page.locator('#pos-tamamla').click();
  await istek;
  await okut(page, KODLAR[3]);
  birak();
  await expect(satirlar(page)).toHaveCount(1);
  await expect(page.locator('#pos-sepet')).toContainText('Okutma Deneme 4');
  await expect.poll(() => eczam.veritabani.prepare('SELECT toplam_tutar FROM satislar ORDER BY id DESC LIMIT 1').get().toplam_tutar).toBe(10);
});

test('satış reddedilirse beklerken okutulan kod sepete eklenmez, kutuda durur', async ({ page, eczam }) => {
  await hazirla(page, eczam);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(eczam.base + '/#satis');
  await expect(page.locator('#pos-arama')).toBeFocused();
  await okut(page, KODLAR[0]);
  await expect(satirlar(page)).toHaveCount(1);
  let birak;
  const bekle = new Promise((coz) => { birak = coz; });
  await page.route('**/api/satislar', async (rota) => { await bekle; await rota.fulfill({ status: 400, json: { error: 'Deneme reddi' } }); });
  const istek = page.waitForRequest('**/api/satislar');
  await page.locator('#pos-tamamla').click();
  await istek;
  await okut(page, KODLAR[3]);
  birak();
  await expect(page.locator('#pos-arama')).toHaveValue(KODLAR[3]);
  await expect(satirlar(page)).toHaveCount(1);
});
