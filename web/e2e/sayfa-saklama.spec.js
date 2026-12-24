/* global location, document -- page.evaluate icindeki kod tarayicida calisir */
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

// Paket 19: Ana sayfanin Escape ve "/" dinleyicileri sayfadan cikinca kalkar, sakli sayfa donunce geri gelir.
// Eskiden sakli sayfadayken basilan ilk tus bu dinleyicileri kalici olarak siliyordu.
async function anaSayfaKlavyesiCalisir(page) {
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('/');
  await expect(page.locator('#v16-board-ara')).toBeFocused();
  // Dar ekranda sag panel cekmecedir; Escape acik cekmeceyi kapatir
  await page.evaluate(() => document.querySelector('#v15-ins').classList.add('acik'));
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Escape');
  await expect(page.locator('#v15-ins')).not.toHaveClass(/\bacik\b/);
}

test('sayfa saklama: taslaklı ana sayfaya dönünce arama taslağı, "/" ve Escape çalışır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  const ara = page.locator('#v16-board-ara');
  await expect(page.locator('#content #v15-cols')).toBeVisible();
  await ara.pressSequentially('Deneme');
  await page.evaluate(() => { location.hash = '#giderler'; });
  await expect(page.locator('#page-title')).toHaveText('Giderler');
  await expect(page.locator('#sakli-sayfalar > [data-sakli-sayfa="anasayfa"]')).toHaveCount(1);
  // Saklı sayfadayken basılan tuşlar ana sayfanın dinleyicilerini tetiklemez ve silmez
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('/');
  await page.keyboard.press('Escape');
  await expect(page.locator('#v16-board-ara')).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#anasayfa?pano=banko'; });
  await expect(ara).toHaveValue('Deneme');
  await anaSayfaKlavyesiCalisir(page);
  expect(hatalar).toEqual([]);
});

test('sayfa saklama: istek sürerken bırakılan ana sayfa dönünce isteği tamamlar, klavye yolu çalışır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await girisYap(page.request, eczam);
  const gorev = await page.request.post(eczam.base + '/api/gorevler', { data: { baslik: 'Deneme görevi 19', oncelik: 'yuksek' } });
  expect(gorev.status()).toBe(201);
  let birak;
  const bekle = new Promise((resolve) => { birak = resolve; });
  await page.route((adres) => adres.pathname === '/api/gorevler' && adres.searchParams.get('durum') === 'bekliyor', async (route) => {
    await bekle;
    await route.continue();
  });
  await page.goto(eczam.base + '/#anasayfa?pano=banko');
  await expect(page.locator('#content #v15-cols')).toBeVisible();
  const yapilacak = page.locator('#content [data-slot="yapilacak"]');
  await expect(yapilacak).not.toContainText('Deneme görevi 19');
  await page.evaluate(() => { location.hash = '#giderler'; });
  await expect(page.locator('#page-title')).toHaveText('Giderler');
  await expect(page.locator('#sakli-sayfalar > [data-sakli-sayfa="anasayfa"]')).toHaveCount(1);
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('/');
  await page.evaluate(() => { location.hash = '#anasayfa?pano=banko'; });
  await expect(page.locator('#content #v15-cols')).toBeVisible();
  await expect(yapilacak).not.toContainText('Deneme görevi 19');
  await anaSayfaKlavyesiCalisir(page);
  // Süren istek iptal edilmedi: yanıt gelince kart dolar
  birak();
  await expect(yapilacak).toContainText('Deneme görevi 19');
  expect(hatalar).toEqual([]);
});

test('sayfa saklama: satış ekranı kısayolları (F2, F8, Ctrl+Enter) gidip dönünce çalışır, başka sayfada çalışmaz', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  const arama = page.locator('#pos-arama');
  await expect(arama).toBeVisible();
  const f2Dene = async () => {
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('F2');
    await expect(arama).toBeFocused();
  };
  await f2Dene();
  // Baska sayfadayken kisayol satis ekranini etkilemez (tek dinleyici, sayfaya bagli)
  await page.evaluate(() => { location.hash = '#giderler'; });
  await expect(page.locator('#page-title')).toHaveText('Giderler');
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('F2');
  expect(await page.evaluate(() => document.activeElement?.id)).not.toBe('pos-arama');
  // Donuste kisayollar yeniden calisir
  await page.evaluate(() => { location.hash = '#satis'; });
  await expect(arama).toBeVisible();
  await f2Dene();
  // F8 ve Ctrl+Enter ilgili dugmeleri tiklar
  await page.evaluate(() => {
    globalThis.__kisayol = [];
    for (const id of ['pos-beklet', 'pos-tamamla']) {
      document.getElementById(id).addEventListener('click', (e) => { e.stopImmediatePropagation(); globalThis.__kisayol.push(id); }, true);
    }
  });
  await page.keyboard.press('F8');
  await page.keyboard.press('Control+Enter');
  expect(await page.evaluate(() => globalThis.__kisayol)).toEqual(['pos-beklet', 'pos-tamamla']);
  expect(hatalar).toEqual([]);
});
