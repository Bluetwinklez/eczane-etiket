/* global location, document, aktifSayfa -- page.evaluate tarayıcıda çalışır */
const { test, expect, girisYap } = require('./yardimcilar');
const { yerelGun } = require('../server/zaman');
const { AxeBuilder } = require('@axe-core/playwright');
const G = require('../server/guncellemeServisi');
test.use({ reducedMotion: 'reduce' });

test.beforeEach(() => {
  G.sifirla();
  G.ayarla({
    platform: 'win32', onbellekDosyasi: null,
    simdi: () => new Date(2030, 0, 15, 3).getTime(),
    surumFn: () => ({ surum: '2.9.0', etiket: 'v2.9.0', kurulum: 'sihirbaz' }),
    fetchFn: async () => new Response(JSON.stringify({ tag_name: 'v2.10.0', draft: false, prerelease: false,
      published_at: '2029-12-10T12:00:00Z', body: '- Sentetik test sürümü',
      assets: [{ name: 'Eczam-Kurulum.exe', state: 'uploaded', size: 1 }, { name: 'Eczam-Kurulum.exe.sha256', state: 'uploaded', size: 85 }]
    }))
  });
});
test.afterEach(() => G.sifirla());

test('iki adımlı giriş ilkesi reddedildiğinde kutu kayıtlı değere döner', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#sistem?bolum=guvenlik');
  const kutu = page.locator('#iki-adim-zorunlu');
  await expect(kutu).toBeVisible();
  await expect(kutu).not.toBeChecked();
  await kutu.check();
  const yanit = page.waitForResponse((r) => r.url().endsWith('/api/sistem/iki-adim-politikasi') && r.request().method() === 'PUT');
  await page.locator('#iki-adim-politika-kaydet').click();
  expect((await yanit).status()).toBe(409);
  await expect(kutu).not.toBeChecked();
});

test('Klasik Ana Sayfa, farklı SKT ölçümlerinin gün eşiklerini gösterir', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  vt.prepare('UPDATE ilac_partileri SET miktar = 0').run();
  const parti = vt.prepare('INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, 1, ?, ?, 20, 20)');
  const stok = vt.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 20) ON CONFLICT DO UPDATE SET stok = 20');
  for (const gun of [60, 120]) {
    const urun = vt.prepare('INSERT INTO ilaclar (ad, alis_fiyati) VALUES (?, 10)').run('Deneme Urun ' + gun).lastInsertRowid;
    stok.run(urun);
    parti.run(urun, 'Deneme Parti ' + gun, yerelGun(gun));
  }
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await page.locator('.gorunum-cubugu [data-g="klasik"]').click();
  const kart = page.locator('.kpi-etiket').filter({ hasText: 'SKT ≤30 gün' }).locator('..');
  await expect(kart.locator('.kpi-deger')).toHaveText('0');
  await expect(page.getByText('SKT ≤90 gün ve miadı geçmiş partiler')).toBeVisible();
  await expect(page.getByText(/2 ürün SKT ≤180 gün riskli/)).toBeVisible();
});

test('Güncelleme kartında otomatik / elle seçimi hemen kaydedilir ve geri alınabilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#sistem');
  const kart = page.locator('#guncelleme-kart');
  const otomatik = kart.getByRole('radio', { name: 'Otomatik güncelleme' });
  const elle = kart.getByRole('radio', { name: 'Elle güncelleme' });
  await expect(otomatik).toBeChecked();
  await expect(kart.locator('[data-g-bas]')).toHaveValue('02:00');
  await expect(kart.locator('[data-g-bit]')).toHaveValue('05:00');
  await expect(kart.getByLabel('Saat aralığı')).toHaveValue('02:00');
  // İki saat kutusu yan yana ve eşit genişliktedir
  for (const [width, height] of [[1366, 768], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const [bas, bit] = await Promise.all(['[data-g-bas]', '[data-g-bit]'].map((s) => kart.locator(s).boundingBox()));
    expect(Math.abs(bas.y - bit.y), `${width}`).toBeLessThan(1);
    expect(Math.abs(bas.width - bit.width), `${width}`).toBeLessThan(1);
    expect(bit.x).toBeGreaterThan(bas.x + bas.width);
    expect(bas.width).toBeGreaterThan(90);
  }
  let yanit = page.waitForResponse((r) => r.url().endsWith('/api/sistem/guncelleme/otomatik') && r.request().method() === 'PUT');
  await elle.check();
  expect((await yanit).status()).toBe(200);
  await expect(kart.locator('[data-g-oto-durum]')).toContainText('Elle güncelleme seçili');
  await expect(kart.locator('[data-g-pencere]')).toBeHidden();
  await page.reload();
  await expect(kart.getByRole('radio', { name: 'Elle güncelleme' })).toBeChecked();
  yanit = page.waitForResponse((r) => r.url().endsWith('/api/sistem/guncelleme/otomatik') && r.request().method() === 'PUT');
  await kart.getByRole('radio', { name: 'Otomatik güncelleme' }).check();
  expect((await yanit).status()).toBe(200);
  await expect(kart.locator('[data-g-pencere]')).toBeVisible();
  expect(JSON.parse(eczam.veritabani.prepare("SELECT deger FROM ayarlar WHERE anahtar = 'guncelleme_otomatik'").get().deger).acik).toBe(true);
});

test('yönetici 30 dakika erteler; sonraki deneme yenilemede korunur ve iki temada kontrast geçer', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#sistem');
  const kart = page.locator('#guncelleme-kart');
  const yanit = page.waitForResponse((r) => r.url().endsWith('/api/sistem/guncelleme/ertele'));
  await kart.getByRole('button', { name: '30 dakika ertele', exact: true }).click();
  const ertelemeYaniti = await yanit;
  expect(ertelemeYaniti.status()).toBe(200);
  const sonraki = (await ertelemeYaniti.json()).otomatik.sonraki_deneme;
  const saat = await page.evaluate((t) => new Date(t).toLocaleString('tr-TR'), sonraki);
  await expect(kart.locator('[data-g-oto-durum]')).toContainText('30 dakika ertelendi');
  await expect(kart.locator('[data-g-oto-durum]')).toContainText(saat);
  await page.reload();
  await expect(kart.locator('[data-g-oto-durum]')).toContainText(saat);
  await expect(kart.getByRole('radio', { name: 'Otomatik güncelleme' })).toBeChecked();
  for (const tema of ['light', 'dark']) {
    await page.locator('html').evaluate((el, t) => el.dataset.theme = t, tema);
    const { violations } = await new AxeBuilder({ page }).include('#guncelleme-kart').withRules(['color-contrast']).analyze();
    expect(violations).toEqual([]);
  }
});

test('erteleme reddedilirse hata gösterilir ve düğme yeniden kullanılabilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.route('**/api/sistem/guncelleme/ertele', (route) => route.fulfill({ status: 409, json: { error: 'Başlamış kurulum ertelenemez.' } }));
  await page.goto(eczam.base + '/#sistem');
  const dugme = page.getByRole('button', { name: '30 dakika ertele', exact: true });
  await dugme.click();
  await expect(page.getByText('Başlamış kurulum ertelenemez.', { exact: true })).toBeVisible();
  await expect(dugme).toBeEnabled();
});

test('eczacı erteleme düğmesini görmez; sunucu da isteği reddeder', async ({ page, eczam }) => {
  eczam.veritabani.prepare("UPDATE kullanicilar SET rol = 'eczaci' WHERE kullanici_adi = 'admin'").run();
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#sistem');
  await expect(page.getByRole('button', { name: 'Yeni sürüm', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '30 dakika ertele', exact: true })).toHaveCount(0);
  expect((await page.request.post(eczam.base + '/api/sistem/guncelleme/ertele', { headers: { Origin: eczam.base }, data: {} })).status()).toBe(403);
});

test('kasiyerin açık ve saklanmış satış ekranı etkinlik bildirimiyle korunur', async ({ page, eczam }) => {
  eczam.veritabani.prepare("UPDATE kullanicilar SET rol = 'kasiyer' WHERE kullanici_adi = 'admin'").run();
  await girisYap(page.request, eczam);
  const bildirim = page.waitForResponse((r) => r.url().endsWith('/api/sistem/guncelleme/etkinlik') && r.request().postDataJSON().acik);
  await page.goto(eczam.base + '/#satis');
  expect((await bildirim).status()).toBe(204);
  const kayit = JSON.parse(eczam.veritabani.prepare("SELECT deger FROM ayarlar WHERE anahtar = 'guncelleme_etkinlik'").get().deger);
  expect(kayit[0].acik).toBe(true);
  expect(kayit[0].sube_id).toBe(1);
  await expect(page.locator('#pos-arama')).toBeVisible();
  await page.locator('#pos-arama').fill('Sentetik taslak');
  await page.evaluate(() => { location.hash = 'anasayfa'; });
  await expect(page.locator('[data-sakli-sayfa="satis"]')).toHaveCount(1);
  const sonKayit = JSON.parse(eczam.veritabani.prepare("SELECT deger FROM ayarlar WHERE anahtar = 'guncelleme_etkinlik'").get().deger);
  expect(sonKayit[0].acik).toBe(true);
});

test('aynı sayfada açılan hızlı satış hemen bildirilir; kapatılması da kaydedilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await expect(page.locator('#nav-kategoriler')).toBeVisible();
  let yanit = page.waitForResponse((r) => r.url().endsWith('/api/sistem/guncelleme/etkinlik') && r.request().postDataJSON().acik);
  await page.keyboard.press('F9');
  expect((await yanit).status()).toBe(204);
  await expect(page.getByRole('dialog', { name: 'Hızlı satış' })).toBeVisible();
  yanit = page.waitForResponse((r) => r.url().endsWith('/api/sistem/guncelleme/etkinlik') && !r.request().postDataJSON().acik);
  await page.keyboard.press('Escape');
  expect((await yanit).status()).toBe(204);
  const kayit = JSON.parse(eczam.veritabani.prepare("SELECT deger FROM ayarlar WHERE anahtar = 'guncelleme_etkinlik'").get().deger);
  expect(kayit[0].acik).toBe(false);
});

test('geciken etkinlik bildirimi taslaksız stok analizini saklatmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#stok-analizi');
  await expect(page.locator('#sa-sayi')).toContainText(' / ');
  await page.waitForFunction(() => aktifSayfa?.key === 'stok-analizi' && aktifSayfa.mesgul === 0);
  await page.locator('#sa-icerik').evaluate((el) => { el.dataset.oncekiListe = ''; });

  let birak;
  const bekle = new Promise((resolve) => { birak = resolve; });
  await page.route('**/api/sistem/guncelleme/etkinlik', async (route) => {
    await bekle;
    await route.continue();
  });
  const istek = page.waitForRequest('**/api/sistem/guncelleme/etkinlik');
  const yanit = page.waitForResponse('**/api/sistem/guncelleme/etkinlik');
  try {
    await page.evaluate(() => {
      location.hash = '#ilac-karti';
      // DOM gözlemcisi hashchange olayından önce de bildirebilir (ör. satır odağı değişirken).
      const oge = document.createElement('span');
      document.body.appendChild(oge);
      oge.remove();
    });
    expect((await istek).postDataJSON().acik).toBe(true);
    await page.waitForFunction(() => aktifSayfa?.key === 'ilac-karti');
    await expect(page.locator('[data-sakli-sayfa="stok-analizi"]')).toHaveCount(0);
  } finally {
    birak();
  }
  expect((await yanit).status()).toBe(204);
  await page.waitForFunction(() => aktifSayfa?.key === 'ilac-karti' && aktifSayfa.mesgul === 0);
  await expect(page.locator('#toast-wrap')).not.toContainText('işlem tamamlandı');

  await page.goto(eczam.base + '/#stok-analizi');
  await expect(page.locator('#sa-sayi')).toContainText(' / ');
  await expect(page.locator('[data-onceki-liste]')).toHaveCount(0);
});
