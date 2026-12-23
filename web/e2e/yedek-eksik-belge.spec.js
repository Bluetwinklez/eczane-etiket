// Yedeğe girmeyen belge ve fatura aslı sayısı: ana sayfa, Sistem ve Yedekleme ekranı.
const AxeBuilder = require('@axe-core/playwright').default;
const { test, expect, girisYap } = require('./yardimcilar');

for (const [genislik, dil] of [[390, 'tr'], [1024, 'en']]) {
  test(`yedekte eksik dosya sayısı görünür (${genislik} px, ${dil})`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: genislik, height: 844 });
    await page.addInitScript((d) => localStorage.setItem('eczanem:dil', d), dil);
    await girisYap(page.request, eczam);
    expect((await page.request.post(eczam.base + '/api/yedekleme/otomatik/simdi', { headers: { Origin: eczam.base }, data: {} })).status()).toBe(201);
    eczam.veritabani.prepare('INSERT INTO ayarlar (anahtar, deger) VALUES (?, ?) ON CONFLICT(anahtar) DO UPDATE SET deger = excluded.deger')
      .run('son_yedek_eksik', JSON.stringify({ belge: 1200, fatura: 34, neden: 'yer', zaman: new Date().toISOString(), dosya: 'x' }));
    const metin = dil === 'en'
      ? /1\.234 files are missing from the last backup: 1\.200 prescription\/report documents, 34 original invoices\..*not enough free space/
      : /Son yedekte 1\.234 dosya eksik: 1\.200 reçete\/rapor belgesi, 34 fatura aslı\..*yeterli boş yer yok/;
    const uygun = async (secici) => {
      await expect(page.locator(secici)).toContainText(metin);
      expect((await new AxeBuilder({ page }).include(secici).analyze()).violations.map((v) => v.id)).toEqual([]);
      expect(await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    };

    await page.goto(eczam.base + '/');
    await uygun('#yedek-eksik');
    await page.goto(eczam.base + '/#sistem?bolum=yedek');
    await uygun('.ys-eksik');
    await page.goto(eczam.base + '/#yedekleme');
    await uygun('#oto-eksik');

    // Eksiksiz yedek alınınca uyarı kalkar
    await page.locator('#oto-simdi').click();
    await expect(page.locator('#oto-eksik')).toBeHidden();
    await page.goto(eczam.base + '/');
    await expect(page.locator('.card').first()).toBeVisible();
    await expect(page.locator('#yedek-eksik')).toHaveCount(0);
    expect(hatalar).toEqual([]);
  });
}
