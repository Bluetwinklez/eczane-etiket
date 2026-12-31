// Telefonda düğmenin görünen yazısı okunan adında geçer; günlük kasa işleri "Tümü"ne basmadan açılır (iPhone 13).
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

test.beforeEach(async ({ page, eczam }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
});

test('görünen ve okunan ad uyuşur', async ({ page, eczam }) => {
  for (const yol of ['ozet', 'hizli-satis', 'musteriler', 'urunler', 'kasa']) {
    await page.goto(eczam.base + '/mobil/#/' + yol);
    await expect(page.locator('#uygulama .yukleniyor')).toHaveCount(0);
    const { violations } = await new AxeBuilder({ page }).withRules(['label-content-name-mismatch']).analyze();
    expect(violations.flatMap((v) => v.nodes.map((n) => n.html)), yol).toEqual([]);
  }
});

test('Günün kasası, İade ve Gün sonu ana sayfada doğrudan görünür; alt menü beş yerdir', async ({ page, eczam }) => {
  await page.goto(eczam.base + '/mobil/#/ozet');
  for (const k of ['kasa', 'iade', 'gun-sonu', 'fatura-tara']) await expect(page.locator(`a.islem[href="#/${k}"]`)).toBeVisible();
  await expect(page.locator('#alt-gezinme a')).toHaveCount(5);
  await expect(page.getByRole('link', { name: 'Yeni satış' })).toBeVisible();
});
