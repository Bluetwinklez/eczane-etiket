const assert = require('node:assert/strict');
const test = require('node:test');
const { chromium } = require('playwright');
const { sunucuBaslat, girisliIstemci } = require('../tests/helpers');

test('CSP altında giriş sayfası ve bütün yönetici ekranları çalışır', { timeout: 90000 }, async () => {
  const browser = await chromium.launch({ executablePath: process.env.ECZAM_CHROMIUM || undefined });
  const s = await sunucuBaslat();
  try {
    await girisliIstemci(s.base, 'admin');
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const hatalar = [];
    await context.exposeBinding('cspHatasi', ({ page }, direktif) => hatalar.push(page.url() + ' ' + direktif));
    await context.addInitScript(() => {
      globalThis.addEventListener('securitypolicyviolation', (e) => globalThis.cspHatasi(e.violatedDirective));
    });
    page.on('pageerror', (err) => hatalar.push(page.url() + ' ' + err.stack));
    const yanit = await page.goto(s.base + '/login.html');
    assert.match(yanit.headers()['content-security-policy'], /script-src 'self'/);
    await page.locator('#kullanici_adi').fill('admin');
    await page.locator('#sifre').fill('adminYeni2026');
    await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
    await page.locator('#nav-kategoriler a[data-key]').first().waitFor();
    // Bütün sayfalar tam menüde birer kez yer alır; üst satırlar yalnız seçilen kategoriyi gösterir
    const rotalar = await page.locator('#tam-menu-govde a[data-key]').evaluateAll((a) => a.map((x) => x.getAttribute('href')));
    assert.ok(rotalar.length > 35);
    for (const rota of rotalar) {
      await page.goto(s.base + '/index.html' + rota);
      await page.waitForFunction((rota) => {
        const aktif = globalThis.document.querySelector('#tam-menu-govde a[aria-current="page"]');
        const icerik = globalThis.document.querySelector('#content');
        return aktif?.getAttribute('href') === rota && icerik?.childElementCount > 0;
      }, rota);
      await page.waitForLoadState('networkidle');
    }
    await page.evaluate(() => { globalThis.location.hash = '#recete-oku'; });
    await page.locator('#ro-foto').waitFor({ state: 'attached' });
    const fotograf = await page.evaluate(() => {
      const c = globalThis.document.createElement('canvas');
      c.width = 700;
      c.height = 140;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = '#000';
      ctx.font = '44px sans-serif';
      ctx.fillText('DENEME 500 MG', 20, 85);
      return c.toDataURL('image/png').split(',')[1];
    });
    await page.locator('#ro-foto').setInputFiles({ name: 'deneme.png', mimeType: 'image/png', buffer: Buffer.from(fotograf, 'base64') });
    await page.waitForFunction(() => globalThis.document.querySelector('#ro-metin').value.includes('500'), null, { timeout: 30000 });
    if (process.env.ECZAM_CSP_SCREENSHOT) {
      await page.screenshot({ path: process.env.ECZAM_CSP_SCREENSHOT });
    }
    await page.goto(s.base + '/index.html?kart-betikleri#ilac-karti');
    await page.locator('#kart-liste [data-kart]').filter({ hasText: 'Parol 500mg 20 Tablet' }).click();
    await page.locator('[data-sekme="rehber"]').click();
    const [not] = await Promise.all([
      page.waitForEvent('popup'),
      page.locator('#rh-yazdir').click()
    ]);
    await not.getByRole('heading', { name: 'Parol 500mg 20 Tablet', exact: true }).waitFor();
    await not.close();
    await page.locator('[data-sekme="sut"]').click();
    await page.locator('#kart-sgk .card', { hasText: 'SGK SUT listeleri yüklü değil.' }).waitFor();
    await page.goto(s.base + '/musteri-ekrani.html');
    await page.waitForLoadState('networkidle');
    await page.goto(s.base + '/mobil/');
    await page.waitForLoadState('networkidle');
    assert.deepEqual(hatalar, []);
  } finally {
    await browser.close();
    await s.kapat();
  }
});
