/* global document */
// Tedarikciler sayfasi telefonda kart olur: Cari Hesap / Duzenle / Sil dugmeleri ekranin icinde kalir.
const { test, expect, girisYap } = require('./yardimcilar');

test('tedarikciler telefonda kart olur, islem dugmeleri ekranin icinde', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  eczam.veritabani.prepare("INSERT INTO tedarikciler (firma_adi, yetkili, telefon, email) VALUES ('Dar Ekran Ecza Deposu Anonim Sirketi', 'Ali Veli', '05001112233', 'depo@ornek.test')").run();
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(eczam.base + '/#tedarikciler');
  const satir = page.locator('#tedarikci-tbody tr', { hasText: 'Dar Ekran Ecza' });
  await expect(satir).toBeVisible();
  for (const ad of ['Cari Hesap', 'Düzenle', 'Sil']) {
    // Düzenle ve Sil satırın Diğer menüsündedir
    if (ad === 'Düzenle') await satir.locator('.satir-menu > summary').click();
    const kutu = await satir.getByRole('button', { name: ad }).boundingBox();
    expect(kutu, ad).not.toBeNull();
    expect(kutu.x, ad + ' sol').toBeGreaterThanOrEqual(0);
    expect(kutu.x + kutu.width, ad + ' sag').toBeLessThanOrEqual(390);
  }
  // Sutun adi CSS ile (::before) etiket olarak cizilir
  const etiket = await satir.locator('td[data-et="Telefon"]').evaluate((td) => document.defaultView.getComputedStyle(td, '::before').content);
  expect(etiket).toContain('Telefon');
  const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(tasma).toBeLessThanOrEqual(0);
  expect(hatalar).toEqual([]);
});

test('Diğer menüsü yerine oturmadan görünmez; klavyeyle açılınca odak alır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(eczam.base + '/#tedarikciler');
  await expect(page.locator('#tedarikci-tbody .satir-menu').first()).toBeVisible();
  const ilk = await page.locator('#tedarikci-tbody .satir-menu').first().evaluate(async (d) => {
    const oku = () => { const l = d.querySelector('.satir-menu-liste'); return { gorunur: document.defaultView.getComputedStyle(l).visibility === 'visible', sag: l.getBoundingClientRect().right }; };
    d.querySelector('summary').click();
    const hemen = oku();
    await new Promise((r) => d.addEventListener('toggle', () => setTimeout(r, 0), { once: true }));
    return { hemen, sonra: oku() };
  });
  expect(ilk.hemen.gorunur).toBe(false);
  expect(ilk.sonra.gorunur).toBe(true);
  expect(ilk.sonra.sag).toBeLessThanOrEqual(390);
  await page.keyboard.press('Escape');
  const islem = page.locator('details.islem-menu:visible').first();
  if (await islem.count()) {
    await islem.locator('summary').focus();
    await page.keyboard.press('ArrowDown');
    await expect(islem.locator('.satir-menu-liste :focus')).toHaveCount(1);
    // Odaklanma sayfayı kaydırınca menü kapanmaz
    await page.evaluate(() => document.dispatchEvent(new Event('scroll')));
    await expect(islem).toHaveAttribute('open', '');
    await expect(islem.locator('.satir-menu-liste :focus')).toHaveCount(1);
  }
});
