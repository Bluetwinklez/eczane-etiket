const { test, expect, girisYap } = require('./yardimcilar');
const { yerelGun } = require('../server/zaman');

test('iki adımlı giriş ilkesi reddedildiğinde kutu kayıtlı değere döner', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#sistem');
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
