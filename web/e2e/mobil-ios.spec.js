const { test, expect } = require('@playwright/test');
const { join } = require('node:path');

for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
  test.describe(`iPhone ${viewport.width} px`, () => {
    test.use({ viewport, hasTouch: true, serviceWorkers: 'block' });

    test('fatura mükerrer uyarısı, aslına geçiş ve yeniden gönderim görünür kalır', async ({ page }) => {
      let istek = 0;
      await page.route('https://eczam.test/**', async (route) => {
        const yol = new URL(route.request().url()).pathname;
        if (yol === '/mobil/') return route.fulfill({ path: join(__dirname, '../public/mobil/index.html') });
        if (yol.startsWith('/mobil/') || yol.startsWith('/js/') || yol.startsWith('/img/')) {
          return route.fulfill({ path: join(__dirname, '../public', yol) }).catch(() => route.abort());
        }
        if (yol === '/api/auth/me') return route.fulfill({ json: { user: { id: 1, sube_id: 1, ad_soyad: 'Sentetik Kullanıcı', rol: 'eczaci' } } });
        if (yol === '/api/health') return route.fulfill({ json: { ok: true } });
        if (yol === '/api/faturalar' && route.request().method() === 'POST') {
          istek++;
          return istek === 1
            ? route.fulfill({ status: 409, json: { kod: 'kesin_mukerrer', error: 'Sentetik mükerrer', adaylar: [{ id: 1 }] } })
            : route.fulfill({ status: 201, json: { id: 3 } });
        }
        if (yol === '/api/faturalar') return route.fulfill({ json: [{ id: 3, durum: 'hata', mukerrer_fatura_id: 1, kalem_sayisi: 0, toplam: null }] });
        if (yol === '/api/faturalar/1') return route.fulfill({ json: { id: 1, durum: 'okundu', kalemler: [], revizyon: 0 } });
        return route.fulfill({ json: {} });
      });
      await page.goto('https://eczam.test/mobil/#/ozet');
      // Windows WebKit'in IndexedDB File sınırı nedeniyle sentetik, dosyasız bir tarama taslağı açılır.
      // Gerçek IndexedDB okuma/yazması ve gönderim akışı kullanılır.
      await page.evaluate(async () => {
        await new Promise((resolve, reject) => {
          const s = globalThis.document.createElement('script');
          s.src = '/mobil/fatura-taslak.js';
          s.onload = resolve;
          s.onerror = reject;
          globalThis.document.head.appendChild(s);
        });
        const c = globalThis.document.createElement('canvas');
        c.width = 160;
        c.height = 220;
        c.getContext('2d').fillText('SENTETİK FATURA', 10, 40);
        const depo = globalThis.FaturaTaslak.oturumAc(() => ({ id: 1, sube_id: 1 }));
        await depo.yaz('tarama', {
          sayfalar: [c.toDataURL('image/png')], ozgunler: [], kaynaklar: new Map(),
          uyarilar: new Map(), qr: null, qrKaynak: null, sonGonderim: null
        });
        depo.kapat();
        globalThis.location.hash = '#/fatura-tara';
      });
      await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
      await page.locator('#ft-gonder').tap();
      const hata = page.locator('#ft-gonderim-hata');
      await expect(hata).toContainText('Bu belge daha önce yüklenmiş (Fatura #1).');
      await expect(hata).toHaveAttribute('role', 'alert');
      await expect(page.locator('#ft-gonder')).toBeEnabled();
      await hata.getByRole('button', { name: 'Mevcut faturayı aç (#1)' }).tap();
      await expect(page.locator('.ft-kalem-pencere .ft-kalem-bilgi')).toHaveText('Bu faturada henüz kalem yok.');
      await page.locator('.ft-kalem-pencere').getByRole('button', { name: 'Kapat', exact: true }).tap();
      await expect(hata).toBeVisible();
      await expect(page.locator('#ft-sayfalar img')).toHaveCount(1);
      expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth)).toBeLessThanOrEqual(1);
      await page.locator('#ft-gonder').tap();
      await expect(page.locator('#ft-gonderim-durum')).toContainText('Fatura #3 web panele gönderildi');
      await expect(page.locator('#ft-son')).toContainText('Mükerrer belge');
      await expect(page.locator('#ft-son')).not.toContainText('Okunamadı');
      await expect(hata).toBeHidden();
      await expect(page.locator('#ft-sayfalar img')).toHaveCount(0);
      expect(istek).toBe(2);
    });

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
