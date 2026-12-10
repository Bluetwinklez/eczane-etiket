/* global location -- page.evaluate icindeki kod tarayicida calisir */
// Yarim kalan is baska sayfaya gecince kaybolmaz:
//  - doldurulmus pencere geri donunce aynen durur,
//  - suren kayit arkada biter, bildirim cikar, geri donunce sonuc listede gorunur,
//  - yarim isi olmayan sayfa eskisi gibi bastan cizilir (guncel veri).
const { test, expect, girisYap } = require('./yardimcilar');
const { yerelGun } = require('../server/zaman');

test('sayfa saklama: doldurulmuş pencere başka sayfaya gidip dönünce durur', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#giderler');
  await page.locator('#yeni-gider-btn').click();
  const aciklama = page.locator('#gider-form [name="aciklama"]');
  // Gercek tus vuruslari: sayfa yalnizca kullanicinin yazdigini yarim is sayar
  await aciklama.pressSequentially('Yarım kalan kira');
  await page.evaluate(() => { location.hash = '#anasayfa'; });
  await expect(page.locator('#page-title')).not.toHaveText('Giderler');
  // Baska sayfadayken pencere gorunmez
  await expect(page.locator('#gider-form')).toBeHidden();
  await page.evaluate(() => { location.hash = '#giderler'; });
  await expect(aciklama).toBeVisible();
  await expect(aciklama).toHaveValue('Yarım kalan kira');
  expect(hatalar).toEqual([]);
});

test('sayfa saklama: süren kayıt arkada biter, dönünce sonuç görünür', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  // Kayit istegi 1,5 saniye surer: kullanici beklemeden baska sayfaya gecer
  await page.route('**/api/giderler', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await new Promise((r) => setTimeout(r, 1500));
    return route.continue();
  });
  await page.goto(eczam.base + '/#giderler');
  await page.locator('#yeni-gider-btn').click();
  await page.locator('#gider-form [name="tarih"]').fill(yerelGun());
  await page.locator('#gider-form [name="aciklama"]').fill('Arkada biten kayıt');
  await page.locator('#gider-form [name="tutar"]').fill('250');
  await page.locator('#gider-form button[type="submit"]').click();
  await page.evaluate(() => { location.hash = '#anasayfa'; });
  await expect(page.locator('#page-title')).not.toHaveText('Giderler');
  await expect(page.locator('#toast-wrap')).toContainText('işlem tamamlandı');
  await page.evaluate(() => { location.hash = '#giderler'; });
  await expect(page.locator('#gider-tbody')).toContainText('Arkada biten kayıt');
  await expect(page.locator('#gider-form')).toHaveCount(0);
  expect(hatalar).toEqual([]);
});

test('sayfa saklama: yarım işi olmayan sayfa baştan çizilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#giderler');
  await expect(page.locator('#gider-tbody')).toBeVisible();
  await page.evaluate(() => { location.hash = '#anasayfa'; });
  await expect(page.locator('#page-title')).not.toHaveText('Giderler');
  // Kullanici baska sayfadayken eklenen kayit donuste listede olmali
  const r = await page.request.post(eczam.base + '/api/giderler', { data: { tarih: yerelGun(), kategori: 'diger', aciklama: 'Sonradan eklenen', tutar: 10 } });
  expect(r.status()).toBe(201);
  await page.evaluate(() => { location.hash = '#giderler'; });
  await expect(page.locator('#gider-tbody')).toContainText('Sonradan eklenen');
  // Yuklenirken birakilan ana sayfa, yuklemesi bitince bellekten atilir
  await expect(page.locator('#sakli-sayfalar > *')).toHaveCount(0);
});
