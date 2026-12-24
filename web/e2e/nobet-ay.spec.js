const { test, expect, girisYap } = require('./yardimcilar');

test.use({ timezoneId: 'Europe/Istanbul' });

test('nöbet takviminde ay düğmeleri Türkiye saatinde birer ay ilerler ve geriler', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00+03:00'));
  await page.goto(eczam.base + '/#nobetler');
  const baslik = page.locator('#nobet-grid').locator('xpath=ancestor::*[.//button[@id="nobet-onceki"]][1]').locator('h3').first();
  await expect(baslik).toHaveText('Aralık 2026');
  for (const [dugme, ay] of [['sonraki', 'Ocak 2027'], ['sonraki', 'Şubat 2027'], ['onceki', 'Ocak 2027'], ['onceki', 'Aralık 2026'], ['onceki', 'Kasım 2026']]) {
    await page.locator(`#nobet-${dugme}`).click();
    await expect(baslik).toHaveText(ay);
  }
});
