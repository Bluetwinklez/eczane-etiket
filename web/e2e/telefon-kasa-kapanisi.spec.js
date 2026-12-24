// Telefondan kasa kapanışı: bilgisayar ekranı uygulamanın içinde, aynı oturumla açılır; açılamazsa ne yapılacağı yazar (iPhone 13).
const { test, expect, girisYap } = require('./yardimcilar');

async function kasa(page, eczam) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Telefon uygulaması gibi: yeni pencere dış tarayıcıya gider, orada oturum yoktur
  await page.addInitScript(() => {
    globalThis.disari = [];
    globalThis.open = (u) => { globalThis.disari.push(String(u)); return null; };
  });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/kasa');
  await expect(page.getByRole('link', { name: 'Web kasa kapanışını aç' })).toBeVisible();
}

test('kasa kapanışı uygulamanın içinde oturumla açılır; kapatınca Günün Kasası yenilenir', async ({ page, eczam, context }) => {
  await kasa(page, eczam);
  for (let i = 0; i < 2; i++) {
    await page.getByRole('link', { name: 'Web kasa kapanışını aç' }).tap();
    const ic = page.frameLocator('#kk-sayfa');
    await expect(ic.locator('#page-title')).toHaveText('Kasa Kapanışı');
    await expect(ic.locator('#content')).toContainText('Nakit');
    await expect(page.locator('#kk-durum')).toBeHidden();
    const kutu = await page.locator('#kk-sayfa').boundingBox();
    expect(kutu.width).toBeGreaterThanOrEqual(389);
    expect(kutu.height).toBeGreaterThan(450);
    expect(await ic.locator('html').evaluate((x) => x.scrollWidth - x.clientWidth)).toBeLessThanOrEqual(1);
    const ozet = page.waitForResponse((r) => r.url().endsWith('/api/kasa-kapanislari/ozet') && r.frame() === page.mainFrame());
    await page.locator('.kk-kutu .sayfa-kapat').tap();
    await ozet;
    await expect(page.locator('.perde')).toHaveCount(0);
  }
  expect(await page.evaluate(() => globalThis.disari)).toEqual([]);
  expect(context.pages()).toHaveLength(1);
  await expect(page).toHaveURL(/\/mobil\/#\/kasa$/);
});

for (const [ad, boz] of [
  ['giriş sayfasına düşerse', (page) => page.route((u) => u.pathname === '/', (r) => r.fulfill({ status: 302, headers: { location: '/login.html' } }))],
  ['sayfaya ulaşılamıyorsa', (page) => page.route((u) => u.pathname === '/', (r) => r.abort())]
]) {
  test(`kasa kapanışı ${ad} ölü düğme yerine bilgisayarda ne yapılacağı yazar`, async ({ page, eczam }) => {
    await kasa(page, eczam);
    await boz(page);
    await page.getByRole('link', { name: 'Web kasa kapanışını aç' }).tap();
    await expect(page.locator('#kk-durum')).toHaveText('Kasa kapanışı burada açılamadı. Bilgisayarda Eczam’ı açıp Kasa Kapanışı ekranından kapatın.', { timeout: 20000 });
    await expect(page.locator('#kk-sayfa')).toHaveCount(0);
    expect(await page.evaluate(() => globalThis.disari)).toEqual([]);
  });
}
