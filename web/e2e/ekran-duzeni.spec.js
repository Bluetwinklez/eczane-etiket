/* global document, getComputedStyle */
// Hesaplamalar'da sonuçlar başka kartın üstüne binmez; arama kutularının ipucu yazısı ve seçenekler kesilmez.
const { test, expect, girisYap } = require('./yardimcilar');

for (const width of [390, 1366, 1920]) {
  test(`hesaplamalar: sonuç kutuları başka kartla çakışmaz (${width})`, async ({ page, eczam }) => {
    await page.setViewportSize({ width, height: 900 });
    await girisYap(page.request, eczam);
    await page.goto(`${eczam.base}/#hesaplamalar`);
    await expect(page.locator('[data-sonuc]').first()).not.toBeEmpty();
    const cakisan = await page.locator('[data-sonuc]').evaluateAll((kutular) => {
      const kartlar = [...document.querySelectorAll('.content .card')];
      return kutular.flatMap((kutu) => {
        const a = kutu.getBoundingClientRect();
        return kartlar.filter((kart) => {
          const b = kart.getBoundingClientRect();
          const kendi = kart.contains(kutu);
          // Kendi kartının içinde kalmalı, başka karta değmemeli
          return kendi ? a.bottom > b.bottom + 1 || a.right > b.right + 1
            : a.height > 0 && a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
        }).map(() => kutu.dataset.sonuc);
      });
    });
    expect(cakisan).toEqual([]);
  });
}

test('arama kutularının ipucu ve seçenek yazıları 1366 pikselde tam görünür', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  const ekranlar = {
    satis: '#pos-musteri-ara', 'recete-kontrol': '#rk-ilac-ara', stok: '.urun-secici input[type=search]', etkilesimler: '#etk-ilac-ara',
    istekler: '#ist-urun-adi', emanetler: '#em-yon', etiketler: '#et-ara', gezgin: '#gz-ara', karsilastir: '#kr-ara', vardiya: '[name=metin]',
    hesaplamalar: '#hs-doz-ayar', sistem: '#ayar-arama'
  };
  for (const [ekran, kutu] of Object.entries(ekranlar)) {
    await page.goto(`${eczam.base}/#${ekran}`);
    const alan = page.locator(kutu).first();
    const panel = await alan.evaluate((el) => el.closest('.form-panel[hidden]')?.id);
    if (panel) await page.locator(`[data-form-ac="${panel}"]`).click();
    await expect(alan, ekran).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const kesilen = await page.evaluate(() => {
      const c = document.createElement('canvas').getContext('2d');
      return [...document.querySelectorAll('.content input[placeholder], .content select')].filter((e) => e.checkVisibility() && e.offsetWidth > 1).flatMap((e) => {
        const st = getComputedStyle(e);
        c.font = st.font;
        const yazilar = e.tagName === 'SELECT' ? [...e.options].map((o) => o.text) : [e.placeholder];
        const yer = e.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight) - (e.tagName === 'SELECT' ? 16 : 0);
        return yazilar.filter((y) => c.measureText(y).width > yer + 1);
      });
    });
    expect(kesilen, ekran).toEqual([]);
  }
});

test('müşteri listesi sayfanın tamamını kullanır', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#musteriler`);
  await expect(page.locator('#musteri-tbody tr').first()).toBeVisible();
  expect((await page.locator('.musteri-tablo').boundingBox()).width).toBeGreaterThan(1200);
});
