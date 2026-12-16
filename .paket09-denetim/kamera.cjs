const assert = require('node:assert/strict');
const { chromium, expect } = require('@playwright/test');
const { sunucuBaslat, girisliIstemci } = require('../web/tests/helpers');

(async () => {
  const app = await sunucuBaslat();
  let browser;
  try {
    const istemci = await girisliIstemci(app.base, 'admin');
    const [name, ...value] = istemci.cerez().split('=');
    browser = await chromium.launch({
      executablePath: process.env.ECZAM_CHROMIUM_PATH,
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    const context = await browser.newContext({ permissions: ['camera'], viewport: { width: 390, height: 844 } });
    await context.addCookies([{ name, value: value.join('='), url: app.base }]);
    const page = await context.newPage();
    await page.goto(app.base + '/mobil/');
    await expect(page.locator('#alt-gezinme')).toBeVisible();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const kameraOnbellekte = () => page.evaluate(async () => !!(await caches.match('/mobil/vendor/zxing.min.js', { ignoreSearch: true })));
    assert.equal(await kameraOnbellekte(), false);
    await context.setOffline(true);
    const sayfa = await page.goto(app.base + '/mobil/?kaynak=deneme#/tara');
    assert.equal(sayfa.fromServiceWorker(), true);
    await expect(page.locator('#kamera')).toContainText('ilk kullanım için bağlantı');
    await expect(page.locator('#elle')).toBeEditable();
    await context.setOffline(false);
    await page.reload();
    const videoBasladi = () => page.waitForFunction(() => document.querySelector('#kamera video')?.srcObject?.getVideoTracks().some((t) => t.readyState === 'live'));
    await videoBasladi();
    assert.equal(await kameraOnbellekte(), true);
    await context.setOffline(true);
    await page.reload();
    await videoBasladi();
    console.log('Mobil kabuk, elle giriş ve ilk çevrimiçi / sonraki çevrimdışı kamera geçti.');
  } finally {
    await browser?.close();
    await app.kapat();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });
