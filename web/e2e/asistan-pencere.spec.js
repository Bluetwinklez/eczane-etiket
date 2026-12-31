const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap, menudenSec } = require('./yardimcilar');
// Erişilebilirlik denetimi yerleşmiş ekranda yapılır; soluktan belirme sırasında ölçülen kontrast gerçek değildir.
test.use({ reducedMotion: 'reduce' });

const AD = 'Yapay zekâ asistanı';
const ac = (page) => page.getByRole('button', { name: AD, exact: true });
const panel = (page) => page.getByRole('dialog', { name: AD, exact: true });

async function hazirla(page, eczam, etkin = true) {
  await page.route('**/api/asistan/durum?pencere=1', (route) => route.fulfill({ json: { etkin, saglayici: 'anthropic' } }));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
}

test('asistan düğmesi menüdeki her sayfada görünür ve klavyeyle açılıp kapanır', async ({ page, eczam }) => {
  test.setTimeout(180000);
  await hazirla(page, eczam);
  await ac(page).focus();
  await page.keyboard.press('Enter');
  await expect(panel(page).getByRole('textbox', { name: 'Mesajınız' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  await expect(ac(page)).toBeFocused();
  await ac(page).click();
  await expect(panel(page)).toBeVisible();
  await ac(page).click();
  await expect(panel(page)).toBeHidden();

  const sayfalar = await page.locator('#tam-menu a[data-key]').evaluateAll((linkler) => linkler.map((link) => link.dataset.key));
  expect(sayfalar.length).toBeGreaterThan(20);
  for (const sayfa of sayfalar) {
    await menudenSec(page, sayfa);
    await expect(page).toHaveURL(new RegExp(`#${sayfa}$`));
    await expect(ac(page)).toBeVisible();
  }
});

test('yazıyor göstergesi, sohbet geçmişi, sayfa önerisi ve yeni konuşma çalışır', async ({ page, eczam }) => {
  const istekler = [];
  let yanitla;
  const bekle = new Promise((resolve) => { yanitla = resolve; });
  await page.route('**/api/asistan', async (route) => {
    istekler.push(route.request().postDataJSON());
    if (istekler.length === 1) await bekle;
    await route.fulfill({ json: { yanit: 'Deneme Urun 1 rafta var.', sayfa: 'ilaclar' } });
  });
  try {
    await hazirla(page, eczam);
    await ac(page).click();
    const kutu = panel(page);
    const metin = kutu.getByRole('textbox', { name: 'Mesajınız' });
    await expect(kutu.getByRole('status')).toBeEmpty();
    await metin.fill('Deneme Urun 1');
    await metin.press('Shift+Enter');
    await metin.press('End');
    await page.keyboard.insertText('stokta mı?');
    await metin.press('Enter');
    await expect(kutu.getByRole('status')).toHaveText('Asistan yazıyor…');
    await menudenSec(page, 'stok');
    await expect(page).toHaveURL(/#stok$/);
    yanitla();
    await expect(kutu.getByText('Deneme Urun 1 rafta var.')).toBeVisible();
    expect(istekler[0]).toEqual({ pencere: true, mesajlar: [{ rol: 'kullanici', metin: 'Deneme Urun 1\nstokta mı?' }] });
    await kutu.getByRole('button', { name: 'Sayfayı aç' }).click();
    await expect(page).toHaveURL(/#ilaclar$/);
    await expect(kutu.getByText('Deneme Urun 1 rafta var.')).toBeVisible();
    await expect(page.locator('#content #asistan-panel')).toHaveCount(0);

    await metin.fill('Fiyatı nedir?');
    await kutu.getByRole('button', { name: 'Gönder' }).click();
    await expect(kutu.getByText('Deneme Urun 1 rafta var.')).toHaveCount(2);
    expect(istekler[1].mesajlar.map((m) => m.rol)).toEqual(['kullanici', 'asistan', 'kullanici']);
    await kutu.getByRole('button', { name: 'Yeni konuşma' }).click();
    await expect(kutu.getByRole('log')).toBeEmpty();
    await expect(metin).toBeFocused();
    await metin.fill('Son deneme');
    await metin.press('Enter');
    await expect(kutu.getByText('Deneme Urun 1 rafta var.')).toBeVisible();
    expect(istekler[2].mesajlar).toEqual([{ rol: 'kullanici', metin: 'Son deneme' }]);
    await page.reload();
    await ac(page).click();
    await expect(kutu.getByRole('log')).toBeEmpty();
  } finally {
    yanitla();
  }
});

test('390 pikselde panel alt çubuğun üstündedir, taşmaz ve erişilebilirlik taramasını geçer', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    globalThis.localStorage.setItem('eczanem-tema', 'dark');
    globalThis.localStorage.setItem('eczam_hafif', '1');
  });
  await page.route('**/api/asistan', (route) => route.fulfill({ json: { yanit: 'Deneme'.repeat(90) } }));
  await hazirla(page, eczam);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-hafif', '1');
  await ac(page).click();
  const kutu = panel(page);
  await kutu.getByRole('textbox').fill('Deneme Urun 1');
  await kutu.getByRole('button', { name: 'Gönder' }).click();
  await expect(kutu.getByText('Deneme'.repeat(90))).toBeVisible();
  const pencere = await kutu.boundingBox();
  const cubuk = await page.locator('#alt-cubuk').boundingBox();
  expect(pencere.x).toBe(0);
  expect(pencere.width).toBe(390);
  expect(pencere.y + pencere.height).toBeLessThanOrEqual(cubuk.y);
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBe(390);
  const { violations } = await new AxeBuilder({ page }).include('#asistan-pencere')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
});

test('bağlantı varken asistan penceresinden yerel komutlar bulunabilir', async ({ page, eczam }) => {
  await hazirla(page, eczam);
  await ac(page).click();
  const kutu = panel(page);
  await expect(kutu.getByRole('status')).toBeEmpty();
  await kutu.getByRole('button', { name: 'Komut paletini aç (Ctrl+K)' }).click();
  await expect(kutu).toBeHidden();
  const palet = page.getByRole('dialog', { name: 'Komut paleti' });
  await expect(palet.getByRole('combobox', { name: 'Sayfa veya araç ara' })).toBeFocused();
  await palet.getByRole('combobox', { name: 'Sayfa veya araç ara' }).fill('stok');
  await expect(palet.getByText('Kritik stok listesi', { exact: true })).toBeVisible();
});

test('bağlantı yokken kasiyer komut paletini açabilir ve ayar bağlantısı görmez', async ({ page, eczam }) => {
  eczam.veritabani.prepare("UPDATE kullanicilar SET rol = 'kasiyer' WHERE kullanici_adi = 'admin'").run();
  await hazirla(page, eczam, false);
  await ac(page).click();
  const kutu = panel(page);
  await expect(kutu.getByRole('status')).toHaveText("Yapay zekâ bağlantısı kurulmamış. Yönetici, Ayarlar'dan Claude anahtarını girebilir.");
  await expect(kutu.getByRole('button', { name: 'Gönder' })).toBeDisabled();
  await expect(kutu.getByRole('link')).toHaveCount(0);
  await kutu.getByRole('button', { name: 'Komut paletini aç (Ctrl+K)' }).click();
  const palet = page.getByRole('dialog', { name: 'Komut paleti' });
  await expect(palet).toBeVisible();
  await palet.getByRole('combobox', { name: 'Sayfa veya araç ara' }).fill('sistem durumu');
  await expect(palet.getByText('Sonuç bulunamadı', { exact: true })).toBeVisible();
});

test('sağlayıcı kapalıyken web asistanı yerel sorguyu gönderir', async ({ page, eczam }) => {
  await page.route('**/api/asistan/durum?pencere=1', (route) =>
    route.fulfill({ json: { etkin: false, yerel: true, saglayici: 'anthropic' } }));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await ac(page).click();
  const kutu = panel(page);
  await expect(kutu.getByRole('status')).toContainText('Yerel mod');
  await kutu.getByRole('textbox').fill('Stok durumu');
  await kutu.getByRole('button', { name: 'Gönder' }).click();
  await expect(kutu.getByRole('log').getByText(/Kritik stok: \d/)).toBeVisible();
});

test('dış kota dolduğunda soru korunur ve kullanıcı yerelde yeniden gönderebilir', async ({ page, eczam }) => {
  const istekler = [];
  await page.route('**/api/asistan', (route) => {
    istekler.push(route.request().postDataJSON());
    return istekler.length === 1
      ? route.fulfill({ status: 429, json: { error: 'İstek sınırı', disKotaDoldu: true } })
      : route.continue();
  });
  await hazirla(page, eczam);
  await ac(page).click();
  const kutu = panel(page);
  await expect(kutu.getByRole('status')).toBeEmpty();
  const metin = kutu.getByRole('textbox');
  const gonder = kutu.getByRole('button', { name: 'Gönder' });
  await metin.fill('Stok durumu');
  await gonder.click();
  await expect(kutu.getByRole('status')).toContainText('Dış yapay zekâ kotası doldu');
  await expect(metin).toHaveValue('Stok durumu');
  await gonder.click();
  await expect(kutu.getByRole('log').getByText(/Kritik stok: \d/)).toBeVisible();
  expect(istekler.map((i) => i.yerel)).toEqual([undefined, true]);
});

test('istek hatası yayınlanır, bağlantı kesilirse soru taslakta kalır', async ({ page, eczam }) => {
  let istek = 0;
  await page.route('**/api/asistan', (route) => {
    if (++istek === 1) return route.fulfill({ status: 502, json: { error: 'Yapay zeka şu an yanıt veremiyor.' } });
    return route.abort('internetdisconnected');
  });
  await hazirla(page, eczam);
  await ac(page).click();
  const kutu = panel(page);
  const metin = kutu.getByRole('textbox');
  const gonder = kutu.getByRole('button', { name: 'Gönder' });
  await metin.fill('Deneme Urun 1');
  await gonder.click();
  await expect(kutu.getByRole('status')).toHaveText('Yapay zeka şu an yanıt veremiyor.');
  await expect(metin).toHaveValue('Deneme Urun 1');
  await gonder.click();
  // Tek kopma anahtar eksikliği gibi gösterilmez ve Gönder kapanmaz.
  await expect(kutu.getByRole('status')).toHaveText('Eczam’a ulaşılamıyor. Bağlantıyı kontrol edip tekrar deneyin.');
  await expect(gonder).toBeEnabled();
  await expect(metin).toHaveValue('Deneme Urun 1');
  await expect(kutu.getByRole('button', { name: /Komut paletini aç/ })).toBeVisible();
});

test('hazır finans sorusu dış yapay zekâ olmadan sunucunun kartıyla yanıtlanır', async ({ page, eczam }) => {
  await page.route('**/api/asistan/durum?pencere=1', (route) => route.fulfill({ json: { etkin: false, yerel: true, saglayici: 'anthropic' } }));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await ac(page).click();
  const kutu = panel(page);
  await kutu.getByRole('textbox').fill('Bu ay ne oldu?');
  await kutu.getByRole('button', { name: 'Gönder' }).click();
  const kart = kutu.getByRole('region', { name: 'Alış özeti' });
  await expect(kart).toBeVisible();
  await expect(kart.getByText(/^Dönem: Bu ay \(\d{4}-\d{2}-01 – /)).toBeVisible();
  await expect(kart.getByText(/^Şube: /)).toBeVisible();
  await expect(kart.getByText(/^Filtreler: Belge durumu/)).toBeVisible();
  // Belge yoksa sıfır kartı uydurulmaz; veri olmadığı açıkça söylenir.
  await expect(kutu.getByText(/doğrulanmış kayıt yok|^KDV dahil net alış: [\d.]+,\d\d TL$/).first()).toBeVisible();
  await expect(kart.getByText(/^Kaynak: Ay Sonu Alış Özeti · AAR-/)).toBeVisible();
});
