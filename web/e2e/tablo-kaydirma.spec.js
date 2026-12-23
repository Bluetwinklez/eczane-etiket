/* global NAV, TITLES, menuIcinRolUygunMu, location, document, getComputedStyle -- page.evaluate içindeki kod tarayıcıda çalışır */
// Yana kayan tablolara klavyeyle ulaşılır: taşan tablo kutusu sekme durağıdır, taşmayan değildir.
// Menüdeki bütün sayfalar 390, 1024 ve 1366 px genişlikte, açık ve koyu temada denetlenir.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce' });

const GENISLIKLER = [390, 1024, 1366];

// Tarayıcıda çalışır: içinde doğrudan tablo olan kutular (ve kendisi kayan tablolar)
function denetle() {
  const sorunlar = [];
  for (const e of document.querySelectorAll('#content table, #content :has(> table), .modal table, .modal :has(> table)')) {
    if (e.id === 'content' || !e.getClientRects().length) continue;
    const s = getComputedStyle(e);
    const kayar = (/auto|scroll/.test(s.overflowX) && e.scrollWidth - e.clientWidth > 1) || (/auto|scroll/.test(s.overflowY) && e.scrollHeight - e.clientHeight > 1);
    const ad = `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}.${String(e.className).trim().replace(/\s+/g, '.')}`;
    if (kayar && e.tabIndex !== 0) sorunlar.push(`${ad} kayıyor ama sekme durağı değil`);
    if (kayar && !e.getAttribute('aria-label') && !e.getAttribute('aria-labelledby') && !e.querySelector(':scope > caption')) sorunlar.push(`${ad} etiketsiz`);
    if (kayar && e.tagName !== 'TABLE' && e.getAttribute('role') !== 'region' && !e.matches('.modal')) sorunlar.push(`${ad} bölge değil`);
    if (!kayar && e.getAttribute('tabindex') === '0') sorunlar.push(`${ad} taşmıyor ama sekme durağı`);
  }
  return sorunlar;
}

async function ekraniDenetle(page, ad, sorunlar) {
  for (const genislik of GENISLIKLER) {
    await page.setViewportSize({ width: genislik, height: 844 });
    // Boyut değişince kutular bir sonraki çizimde yeniden ölçülür
    await page.evaluate(() => new Promise((coz) => { globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(() => setTimeout(coz, 50))); }));
    for (const tema of ['light', 'dark']) {
      await page.evaluate((k) => { if (k === 'dark') document.documentElement.setAttribute('data-theme', 'dark'); else document.documentElement.removeAttribute('data-theme'); }, tema);
      const bulunan = await page.evaluate(denetle);
      const { violations } = await new AxeBuilder({ page }).withRules(['scrollable-region-focusable']).analyze();
      for (const n of violations.flatMap((v) => v.nodes)) bulunan.push(`axe scrollable-region-focusable ${n.target.join(' ')}`);
      for (const s of bulunan) sorunlar.push(`${ad} ${genislik}px ${tema}: ${s}`);
    }
  }
}

test('bütün sayfalarda yana kayan tablolar klavyeyle ulaşılır, taşmayanlar sekme durağı olmaz', async ({ page, eczam }) => {
  test.setTimeout(600000);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base);
  await expect(page.locator('#page-title')).toHaveText('Günün Özeti');
  const menu = await page.evaluate(() => NAV.filter((n) => menuIcinRolUygunMu(n)).map((n) => n.key));
  expect(menu.length).toBeGreaterThan(20);
  const sorunlar = [];
  for (const anahtar of menu) {
    await page.setViewportSize({ width: 1366, height: 844 });
    await page.evaluate((k) => { location.hash = '#' + k; }, anahtar);
    await expect(page.locator('#page-title')).toHaveText(await page.evaluate((k) => TITLES[k] || '', anahtar));
    await page.waitForLoadState('networkidle');
    await expect.poll(() => page.locator('#content').evaluate((icerik) => icerik.innerHTML.length)).toBeGreaterThanOrEqual(80);
    await ekraniDenetle(page, anahtar, sorunlar);
  }
  expect([...new Set(sorunlar)], [...new Set(sorunlar)].join('\n')).toEqual([]);
});

test('taşan tablo ok tuşlarıyla kayar; genişleyince sekme durağı kalkar', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#sgk-mali?sekme=aktar');
  const satirlar = [['Fatura listesi'], ['Dönem', 'Fatura Grubu', 'Döküm No', 'Reçete Sayısı', 'Ödenecek Tutar', 'Kesinti Tutarı', 'Ödenen Tutar'], ['2026/10', 'A', 'D-500', '3', '1.000,00', '0,00', '0,00']];
  await page.locator('#sgk-metin').fill(satirlar.map((s) => s.join('\t')).join('\n'));
  const bekle = page.waitForResponse((r) => r.url().includes('/api/sgk-alacak/oku'));
  await page.getByRole('button', { name: 'Metni önizle' }).click();
  await bekle;
  await expect(page.locator('[data-onizleme] table').last()).toBeVisible();
  const sorunlar = [];
  await ekraniDenetle(page, 'sgk önizleme', sorunlar);
  expect([...new Set(sorunlar)]).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  const kutu = page.locator('[data-onizleme] [tabindex="0"]').filter({ visible: true }).first();
  await expect(kutu).toBeVisible();
  await kutu.focus();
  await expect(kutu).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => kutu.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
});
