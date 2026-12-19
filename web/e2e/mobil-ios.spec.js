const { test, expect } = require('@playwright/test');
const { join } = require('node:path');

for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
  test.describe(`iPhone ${viewport.width} px`, () => {
    test.use({ viewport, hasTouch: true, serviceWorkers: 'block' });

    test('satış fişinde ilk dokunuş kullanım notu düğmesine ulaşır', async ({ page }) => {
      let notIstegi = 0;
      let satisIstegi = 0;
      let ayarlariYanitla;
      let satisiYanitla;
      const ayarlarBekliyor = new Promise((resolve) => { ayarlariYanitla = resolve; });
      const satisBekliyor = new Promise((resolve) => { satisiYanitla = resolve; });
      await page.route('https://eczam.test/**', async (route) => {
        const yol = new URL(route.request().url()).pathname;
        if (yol === '/mobil/') return route.fulfill({ path: join(__dirname, '../public/mobil/index.html') });
        if (yol.startsWith('/mobil/') || yol.startsWith('/js/') || yol.startsWith('/img/')) {
          return route.fulfill({ path: join(__dirname, '../public', yol) }).catch(() => route.abort());
        }
        if (yol === '/api/auth/me') return route.fulfill({ json: { user: { id: 1, ad_soyad: 'Deneme Kullanıcı', rol: 'eczaci' } } });
        if (yol === '/api/health') return route.fulfill({ json: { ok: true } });
        if (yol === '/api/ayarlar') {
          await ayarlarBekliyor;
          return route.fulfill({ json: {} });
        }
        if (yol === '/api/satislar') {
          satisIstegi++;
          await satisBekliyor;
          return route.fulfill({ json: { id: 1, toplam_tutar: 25 } });
        }
        if (yol === '/api/etkilesimler/kontrol') return route.fulfill({ json: { etkilesimler: [], mukerrer: [], alerji: [], hasta: [] } });
        if (yol === '/api/urun-rehberi/hasta-notu/1') {
          notIstegi++;
          return route.fulfill({ status: 500, json: { error: 'Deneme yanıtı' } });
        }
        if (yol === '/api/ilaclar/ara') return route.fulfill({ json: { satirlar: [{ id: 1, ad: 'Deneme Urun 1', satis_fiyati: 25, stok: 5 }] } });
        return route.fulfill({ json: [] });
      });
      const mesaj = page.locator('.toast');
      let adet;
      try {
        await page.goto('https://eczam.test/mobil/#/hizli-satis');
        await page.locator('#ua-ara').fill('Deneme Urun');
        await page.locator('#ua-ara').press('Enter');
        await page.locator('#hs-ara button[data-id]').tap();
        adet = await page.getByRole('button', { name: 'Artır', exact: true }).boundingBox();
        await expect(mesaj).toContainText('Deneme Urun 1 eklendi');
        await expect(mesaj).toHaveCSS('pointer-events', 'none', { timeout: 350 });
        await page.locator('#hs-tamamla').tap();
        await expect.poll(() => satisIstegi).toBe(1);
        ayarlariYanitla();
        await expect(page.locator('#hs-indirim')).toBeDisabled();
        await expect(page.locator('#hs-tamamla')).toBeDisabled();
      } finally {
        ayarlariYanitla();
        satisiYanitla();
      }
      const not = page.locator('#hs-not');
      await not.waitFor({ state: 'visible', timeout: 2000 });
      expect(await mesaj.isHidden()).toBe(true);
      const hedef = await not.evaluate((dugme) => {
        const { x, y, width, height } = dugme.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      });
      expect(await page.evaluate(({ x, y }) => globalThis.document.elementFromPoint(x, y)?.closest('button')?.id, hedef)).toBe('hs-not');
      await page.touchscreen.tap(hedef.x, hedef.y);
      await expect.poll(() => notIstegi).toBe(1);
      expect(adet.width).toBeGreaterThanOrEqual(44);
      expect(adet.height).toBeGreaterThanOrEqual(44);
    });
  });
}
