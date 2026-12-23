/* global document, window, KeyboardEvent */
const { test, expect, girisYap } = require('./yardimcilar');
const { AxeBuilder } = require('@axe-core/playwright');
const { execFileSync } = require('node:child_process');

test.use({ reducedMotion: 'reduce' });

async function gorunurVeAcik(page, secici) {
  const oge = page.locator(secici);
  await expect(oge).toBeVisible();
  const kutu = await oge.boundingBox();
  const boyut = page.viewportSize();
  expect(kutu.x, secici).toBeGreaterThanOrEqual(0);
  expect(kutu.y, secici).toBeGreaterThanOrEqual(0);
  expect(kutu.x + kutu.width, secici).toBeLessThanOrEqual(boyut.width);
  expect(kutu.y + kutu.height, secici).toBeLessThanOrEqual(boyut.height);
  expect(await oge.evaluate(el => {
    const r = el.getBoundingClientRect();
    const dx = Math.min(8, r.width / 4), dy = Math.min(8, r.height / 4);
    return [dx, r.width / 2, r.width - dx].every(x =>
      [dy, r.height / 2, r.height - dy].every(y => el.contains(document.elementFromPoint(r.left + x, r.top + y))));
  }), secici + ' başka bir öğenin altında kalmamalı').toBe(true);
  return kutu;
}

async function asistanCarpismasiYok(page) {
  const asistan = await gorunurVeAcik(page, '#asistan-ac');
  const kutular = await page.locator('.odeme-panel :is(button, input, select, summary, .ozet-deger, label, .nakit-etiket, #pos-para-ustu, .net-toplam-kutu)')
    .evaluateAll(ogeler => ogeler.filter(el => el.getClientRects().length).map(el => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }));
  for (const r of kutular) {
    expect(asistan.x < r.x + r.width && asistan.x + asistan.width > r.x &&
      asistan.y < r.y + r.height && asistan.y + asistan.height > r.y).toBe(false);
  }
}

test('satış ekranı üç boyutta görüntülenir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  if (process.env.SATIS_ONCESI) {
    for (const yol of ['js/views/satis.js', 'css/eczam-pro.css']) {
      const body = execFileSync('git', ['show', 'HEAD:web/public/' + yol], { encoding: 'utf8' });
      await page.route('**/' + yol + '*', route => route.fulfill({ body, contentType: yol.endsWith('.js') ? 'text/javascript' : 'text/css' }));
    }
  }
  for (const boyut of [{ width: 1366, height: 768 }, { width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(boyut);
    await page.goto(eczam.base + '/#satis');
    await expect(page.locator('#pos-arama')).toBeVisible();
    await page.waitForLoadState('networkidle');
    if (process.env.SATIS_ONCESI) {
      await page.screenshot({ path: `test-results/satis-once-${boyut.width}.png` });
      continue;
    }
    const hatalar = [];
    page.on('pageerror', e => hatalar.push(e.message));
    for (const secici of ['#sepet-toplam', '#pos-tamamla']) {
      await expect(page.locator(secici)).toBeInViewport({ ratio: 1 });
    }
    await expect(page.locator('#pos-odeme')).toBeHidden();
    expect(await page.locator('#pos-odeme option').evaluateAll(l => l.map(e => e.value).sort()))
      .toEqual(await page.locator('[data-odeme-sec]').evaluateAll(l => l.map(e => e.dataset.odemeSec).sort()));
    await expect(page.locator('#pos-hizli-kutu')).toBeVisible();
    const hizli = page.locator('[data-hizli]:not([disabled])').first();
    await hizli.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#sepet-liste tr.cart-item')).toHaveCount(1);
    await page.keyboard.press('Alt+2');
    await expect(page.locator('[data-odeme-sec="karma"]')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#pos-karma')).toBeVisible();
    await page.keyboard.press('Alt+3');
    await expect(page.locator('#pos-odeme')).toHaveValue('sgk');
    await page.keyboard.press('F11');
    await expect(page.locator('#pos-odeme')).toHaveValue('veresiye');
    await page.keyboard.press('F12');
    await expect(page.locator('#pos-odeme')).toHaveValue('kredi_karti');
    await page.keyboard.press('Alt+1');
    await page.locator('[data-odeme-sec="nakit"]').focus();
    await page.keyboard.press('End');
    await expect(page.locator('#pos-odeme')).toHaveValue('sgk');
    await page.keyboard.press('Home');
    await expect(page.locator('#pos-odeme')).toHaveValue('nakit');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('[data-odeme-sec="kredi_karti"]')).toBeFocused();
    await expect(page.locator('#pos-odeme')).toHaveValue('kredi_karti');
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('[data-odeme-sec="nakit"]')).toBeFocused();
    await expect(page.locator('#pos-nakit')).toBeVisible();
    await page.locator('[data-banknot="tam"]').click();
    await expect(page.locator('#pos-para-ustu')).toHaveText('Para üstü: 0,00 TL');
    // Hazır indirimler indirim alanına girilince açılır
    await page.locator('#pos-indirim').focus();
    await page.locator('[data-indirim-sec]:not([data-indirim-sec="0"])').click();
    await expect(page.locator('#pos-indirim')).toHaveValue('10');
    await page.locator('[data-indirim-sec="0"]').click();
    await page.waitForLoadState('networkidle');
    await page.locator('#pos-nakit-alinan').fill('50');
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.getElementById('content').scrollTop = 0;
      document.querySelector('.odeme-govde').scrollTop = 0;
    });
    for (const secici of ['#sepet-toplam', '#pos-tamamla']) {
      await gorunurVeAcik(page, secici);
      if (boyut.width > 800) {
        const kutu = await page.locator(secici).boundingBox();
        const alt = await page.locator('.f-cubuk').boundingBox();
        expect(kutu.y + kutu.height).toBeLessThanOrEqual(alt.y);
      }
    }
    await expect(page.locator('#pos-nakit-alinan')).toHaveValue('50');
    await expect(page.locator('#pos-para-ustu')).not.toBeEmpty();
    await asistanCarpismasiYok(page);
    if (boyut.width > 800) {
      await page.locator('#pos-indirim').focus();
      for (const secici of ['label[for="pos-nakit-alinan"]', '.nakit-etiket', '#pos-nakit-alinan', '#pos-para-ustu',
        '[data-banknot="tam"]', '[data-banknot="200"]', '[data-banknot="500"]', '[data-banknot="1000"]']) {
        await gorunurVeAcik(page, secici);
      }
      const dugmeler = await page.locator('[data-odeme-sec]').all();
      const kutular = [];
      for (const dugme of dugmeler) kutular.push(await dugme.boundingBox());
      for (const deger of ['nakit', 'kredi_karti', 'karma', 'veresiye', 'sgk']) await gorunurVeAcik(page, `[data-odeme-sec="${deger}"]`);
      for (const secici of ['#pos-indirim', '[data-indirim-sec="0"]', '#pos-cek summary', '#pos-beklet', '#pos-iptal']) await gorunurVeAcik(page, secici);
      expect(kutular[0].y).toBe(kutular[2].y);
      expect(kutular[3].y).toBeGreaterThan(kutular[2].y);
      const indirim = await page.locator('label[for="pos-indirim"]').boundingBox();
      const cipler = await page.locator('.pos-indirim-cipler').boundingBox();
      expect(indirim.y).toBeGreaterThanOrEqual(cipler.y);
      expect(indirim.y + indirim.height).toBeLessThanOrEqual(cipler.y + cipler.height);
      expect(await page.locator('.odeme-govde').evaluate(el => el.scrollTop)).toBe(0);
    } else {
      const arama = await gorunurVeAcik(page, '#pos-arama');
      const sepet = await gorunurVeAcik(page, '#pos-sepet');
      const musteri = await page.locator('.recete-kutu').boundingBox();
      expect(sepet.y).toBeGreaterThan(arama.y + arama.height);
      expect(sepet.y + sepet.height).toBeLessThanOrEqual(musteri.y);
      expect(sepet.y - arama.y - arama.height).toBeLessThan(160);
      const ustDugmeler = page.locator('.satis-tur-serit > .satis-ust-sag .satis-dugme');
      await expect(ustDugmeler).toHaveCount(3);
      for (const secici of ['#pos-bekleyenler', '.satis-tur-serit a[href="#recete-oku"]', '#pos-musteri-ekrani']) await gorunurVeAcik(page, secici);
      const satirlar = await ustDugmeler.evaluateAll(l => l.map(el => el.getBoundingClientRect().y));
      expect(new Set(satirlar).size).toBe(1);
      for (const ipucu of await page.locator('.satis-kisayol').all()) await expect(ipucu).toBeHidden();
    }
    await page.locator('#pos-indirim').focus();
    for (const secici of ['[data-odeme-sec]', '[data-banknot]', '[data-indirim-sec]', '#pos-nakit-alinan']) {
      for (const oge of await page.locator(secici).all()) expect((await oge.boundingBox()).height, secici).toBeGreaterThanOrEqual(40);
    }
    await page.screenshot({ path: `test-results/satis-sonra-${boyut.width}.png` });
    if (boyut.width === 390) {
      await page.locator('#pos-nakit').scrollIntoViewIfNeeded();
      // Sabit alt alanın üzerinde nakit kontrollerini denetle.
      await page.evaluate(() => {
        const icerik = document.getElementById('content');
        const el = icerik.scrollHeight > icerik.clientHeight + 1 ? icerik : document.scrollingElement; // telefon genişliğinde sayfanın kendisi kayar
        el.scrollTop += document.getElementById('pos-nakit').getBoundingClientRect().top - 180;
      });
      for (const secici of ['#pos-nakit-alinan', '#pos-para-ustu', '[data-banknot="tam"]', '[data-banknot="1000"]']) await gorunurVeAcik(page, secici);
      await asistanCarpismasiYok(page);
      await page.screenshot({ path: 'test-results/satis-sonra-390-nakit.png' });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    for (const tema of ['light', 'dark']) {
      await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), tema);
      const { violations } = await new AxeBuilder({ page }).include('.satis-ekran').withRules(['color-contrast']).analyze();
      expect(violations).toEqual([]);
    }
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    // Aynı tuşun yinelenmesi ve eşzamanlı tıklamalar yalnızca bir kayıt üretir.
    const once = eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM satislar WHERE sube_id = 1').get().n;
    await page.evaluate(() => {
      const b = document.getElementById('pos-tamamla');
      b.click(); b.click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, repeat: true, bubbles: true }));
    });
    await expect(page.locator('#fis-icerik')).toBeVisible();
    expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM satislar WHERE sube_id = 1').get().n).toBe(once + 1);
    await page.locator('.modal [data-action="kapat"]').click();
    await expect(page.locator('.toast')).toHaveCount(0, { timeout: 10000 });
    expect(hatalar).toEqual([]);
  }
});

test.describe('dokunmatik kullanım', () => {
  test.use({ hasTouch: true, viewport: { width: 1280, height: 720 } });
  test('geniş dokunmatik ekranda da klavye ipuçları gizlenir', async ({ page, eczam }) => {
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/#satis');
    await expect(page.locator('#pos-arama')).toBeVisible();
    for (const ipucu of await page.locator('.satis-kisayol').all()) await expect(ipucu).toBeHidden();
    await expect(page.locator('.barkod-durum')).toBeHidden();
    for (const ipucu of await page.locator('.f-tus kbd').all()) await expect(ipucu).toBeHidden();
    await page.locator('[data-hizli]:not([disabled])').first().tap();
    await page.locator('#pos-nakit-alinan').fill('50');
    for (const secici of ['#pos-nakit-alinan', '#pos-para-ustu', '#pos-tamamla']) await gorunurVeAcik(page, secici);
    await asistanCarpismasiYok(page);
    await page.locator('#asistan-ac').focus();
    await expect(page.locator('#asistan-ac')).toBeFocused();
  });
});

test('ara genişliklerde toplam ve tamamla düğmesi kaydırmadan görünür ve örtülmez', async ({ page, eczam }) => {
  test.setTimeout(120000);
  await girisYap(page.request, eczam);
  for (const width of [1120, 1024, 961, 960, 820]) {
    await page.setViewportSize({ width, height: 768 });
    await page.goto('about:blank');
    await page.goto(eczam.base + '/#satis');
    await page.waitForLoadState('networkidle');
    await page.locator('#pos-arama').fill('Parol 500');
    await page.locator('#arama-tbody tr[data-id]').first().click();
    await expect(page.locator('#sepet-liste tr.cart-item')).toHaveCount(1);
    const gorunur = ['#sepet-toplam', '#pos-tamamla', ...(width > 960 ? ['.nakit-satir'] : [])];
    for (const secici of gorunur) {
      await expect(page.locator(secici).first(), `${width}: ${secici}`).toBeInViewport({ ratio: 1 });
      expect(await page.locator(secici).first().evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }), `${width}: ${secici} örtülü`).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${width}: yatay taşma`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/satis-ara-${width}.png` });
  }
});
