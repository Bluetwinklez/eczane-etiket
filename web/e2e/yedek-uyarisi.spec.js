// Yedek alınamıyorsa eczacı bunu ana sayfada ve Sistem ekranında, son sağlam yedeğin tarihiyle görür.
const AxeBuilder = require('@axe-core/playwright').default;
const { mkdirSync, readdirSync, utimesSync } = require('node:fs');
const { join } = require('node:path');
const { test, expect, girisYap } = require('./yardimcilar');

for (const [genislik, dil] of [[390, 'tr'], [1024, 'en']]) {
  test(`yedek alınamadığı ana sayfada ve Sistem'de görünür (${genislik} px, ${dil})`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: genislik, height: 844 });
    await page.addInitScript((d) => localStorage.setItem('eczanem:dil', d), dil);
    await girisYap(page.request, eczam);
    expect((await page.request.post(eczam.base + '/api/yedekleme/otomatik/simdi', { headers: { Origin: eczam.base }, data: {} })).status()).toBe(201);
    const dizin = process.env.ECZANEM_YEDEK_DIZINI;
    mkdirSync(dizin, { recursive: true });
    const otuzSaatOnce = new Date(Date.now() - 30 * 3600 * 1000);
    for (const ad of readdirSync(dizin)) utimesSync(join(dizin, ad), otuzSaatOnce, otuzSaatOnce);
    const ayar = (ad, deger) => eczam.veritabani.prepare('INSERT INTO ayarlar (anahtar, deger) VALUES (?, ?) ON CONFLICT(anahtar) DO UPDATE SET deger = excluded.deger').run(ad, JSON.stringify(deger));
    ayar('son_yedek_hatasi', { zaman: new Date().toISOString(), mesaj: 'Diskte yer kalmadı' });
    ayar('bulut_yedek', { aktif: true, klasor: join(dizin, 'bulut'), son: { durum: 'hata', mesaj: '<b>klasör</b> yok', tarih: new Date().toISOString() } });

    const saglik = () => page.waitForResponse((r) => r.url().endsWith('/api/sistem/yedek-saglik'));
    const metin = dil === 'en' ? /No good backup has been taken since .*20\d\d/ : /\d\d\.\d\d\.20\d\d \d\d:\d\d tarihinden beri sağlam yedek alınmadı\./;
    let yanit = saglik();
    await page.goto(eczam.base + '/');
    expect((await (await yanit).json()).durum).toBe('kritik');
    const kart = page.locator('.ana-uyari', { has: page.locator('#yedek-saglam') });
    await expect(page.locator('#yedek-saglam')).toHaveText(metin);
    await expect(kart).toContainText('Diskte yer kalmadı');
    expect((await new AxeBuilder({ page }).include('.ana-uyari:has(#yedek-saglam)').analyze()).violations.map((v) => v.id)).toEqual([]);

    yanit = saglik();
    await kart.locator('a[href="#sistem?bolum=yedek"]').focus();
    await page.keyboard.press('Enter');
    await yanit;
    await expect(page.locator('#ys-saglam')).toHaveText(metin);
    await expect(page.locator('#ys-bulut')).toContainText('<b>klasör</b> yok');
    await expect(page.locator('#ys-bulut')).toContainText(dil === 'en' ? 'No cloud copy has been made yet.' : 'Henüz hiç bulut kopyası alınmadı.');
    expect((await new AxeBuilder({ page }).include('#yedek-saglik').analyze()).violations.map((v) => v.id)).toEqual([]);
    expect(await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

    // Başarılı yedek uyarıyı kaldırır
    yanit = page.waitForResponse((r) => r.url().endsWith('/api/yedekleme/otomatik/simdi'));
    await page.locator('#ys-simdi').click();
    expect((await yanit).status()).toBe(201);
    await expect(page.locator('#ys-saglam')).toHaveCount(0);
    expect(hatalar).toEqual([]);
  });
}
