/* global window -- page.evaluate tarayıcıda çalışır */
const { test, expect, girisYap } = require('./yardimcilar');
const paket = require('../package.json');

async function kayitAnahtari(page, eczam) {
  await girisYap(page.request, eczam);
  const { user } = await (await page.request.get(eczam.base + '/api/auth/me')).json();
  return 'eczam:son-gorulen-surum:' + user.id;
}

const saklanan = (page, anahtar) => page.evaluate((k) => localStorage.getItem(k), anahtar);

test('eski sürüm kaydıyla pencere açılır, Tamam ile kapanır ve bir daha açılmaz', async ({ page, eczam }) => {
  const anahtar = await kayitAnahtari(page, eczam);
  await page.addInitScript(([k]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, '1.0.0'); }, [anahtar]);
  const pencere = page.getByRole('dialog', { name: 'Bu sürümde ne değişti' });
  await page.goto(eczam.base + '/#anasayfa');
  await expect(pencere).toBeVisible();
  await expect(pencere.getByRole('heading', { level: 4 }).first()).toHaveText(/^v\d+\.\d+\.\d+$/);
  await expect(pencere.getByRole('button', { name: 'Tamam' })).toBeFocused();
  await pencere.getByRole('button', { name: 'Tamam' }).click();
  await expect(pencere).toHaveCount(0);
  expect(await saklanan(page, anahtar)).toBe(paket.version);
  await page.reload();
  await expect(page.locator('#content')).toBeVisible();
  await page.waitForTimeout(800);
  await expect(pencere).toHaveCount(0);
});

test('ilk kurulumda pencere açılmaz, sürüm kaydedilir', async ({ page, eczam }) => {
  const anahtar = await kayitAnahtari(page, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await expect.poll(() => saklanan(page, anahtar)).toBe(paket.version);
  await expect(page.getByRole('dialog', { name: 'Bu sürümde ne değişti' })).toHaveCount(0);
});

test('sürüm metinleri düz metin çizilir ve telefonda pencere ekrana sığar', async ({ page, eczam }) => {
  const anahtar = await kayitAnahtari(page, eczam);
  await page.route('**/api/sistem/yenilikler*', (rota) => rota.fulfill({
    json: [{ surum: paket.version, maddeler: [
      { baslik: '<img src=x onerror="window.xss=1"> Deneme madde 1', kalin: '<img src=x onerror="window.xss=1">', alt: ['<script>window.xss=2</script>'] }
    ] }]
  }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(([k]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, '1.0.0'); }, [anahtar]);
  await page.goto(eczam.base + '/#anasayfa');
  const pencere = page.getByRole('dialog', { name: 'Bu sürümde ne değişti' });
  await expect(pencere).toContainText('<script>window.xss=2</script>');
  await expect(pencere.locator('img, script')).toHaveCount(0);
  expect(await page.evaluate(() => window.xss)).toBeUndefined();
  const kutu = await pencere.boundingBox();
  expect(kutu.x).toBeGreaterThanOrEqual(0);
  expect(kutu.x + kutu.width).toBeLessThanOrEqual(390);
  const tamam = await pencere.getByRole('button', { name: 'Tamam' }).boundingBox();
  expect(tamam.y + tamam.height).toBeLessThanOrEqual(844);
});

test('Sistem sayfasındaki bağlantı notları açar; İngilizce kipte başlık çevrilir', async ({ page, eczam }) => {
  const anahtar = await kayitAnahtari(page, eczam);
  await page.addInitScript(([k]) => {
    localStorage.setItem(k, '99.0.0');
    localStorage.setItem('eczam:web:dil', 'en');
  }, [anahtar]);
  await page.goto(eczam.base + '/#sistem');
  await page.getByRole('button', { name: 'Show release notes' }).click();
  const pencere = page.getByRole('dialog', { name: 'What changed in this version' });
  await expect(pencere).toBeVisible();
  await pencere.getByRole('button', { name: 'OK' }).click();
  await expect(pencere).toHaveCount(0);
  expect(await saklanan(page, anahtar)).toBe('99.0.0');
});
