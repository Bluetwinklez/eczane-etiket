/* global document, window */
const { test, expect, girisYap } = require('./yardimcilar');

const DOSYA = { name: 'sube.csv', mimeType: 'text/csv', buffer: Buffer.from('Barkod;Ürün Adı;Alış Fiyatı;Satış Fiyatı;Stok\n9900300000001;Şube Deneme Ürünü;10;20;4', 'utf8') };
const ONAY = 'Veri aktarımını başlat';

for (const genislik of [390, 1024]) {
  test(`veri taşımada hedef şube seçilir (${genislik} px)`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: genislik, height: 800 });
    await girisYap(page.request, eczam);
    // Tek şubeli kurulumda ek alan yoktur
    await page.route('**/api/subeler', (route) => route.fulfill({ json: [{ id: 1, ad: 'Tek Şube' }] }));
    await page.goto(eczam.base + '/#veri-tasima');
    await expect(page.locator('#vt-dosya')).toBeAttached();
    await expect(page.locator('#vt-sube')).toHaveCount(0);

    await page.unroute('**/api/subeler');
    const sube = Number(eczam.veritabani.prepare("INSERT INTO subeler (ad) VALUES ('Çarşı Şubesi')").run().lastInsertRowid);
    await page.reload();
    const secim = page.getByLabel('Hedef şube');
    await expect(secim).toBeVisible();
    const kendi = await secim.inputValue();
    await page.locator('#vt-dosya').setInputFiles(DOSYA);
    await expect(page.locator('[data-onizleme]').first()).toContainText('1 yeni');

    // Onaydan vazgeçip şube değiştirince deneme yeni şube için yeniden yapılır
    const onay = page.getByRole('dialog', { name: ONAY });
    await page.locator('#vt-aktar').click();
    await expect(onay).toContainText('Hedef şube: ');
    await expect(onay).not.toContainText('Çarşı Şubesi');
    await onay.getByRole('button', { name: 'Vazgeç' }).click();
    await secim.selectOption(String(sube));
    const deneme = page.waitForResponse('**/api/veri-tasima/kuru-calistir');
    await page.locator('#vt-aktar').click();
    expect((await deneme).request().postDataJSON().sube_id).toBe(sube);
    await expect(onay).toContainText('Hedef şube: Çarşı Şubesi.');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await onay.getByRole('button', { name: 'Aktarımı başlat' }).click();
    await expect(page.getByRole('heading', { name: /Aktarım tamamlandı/ })).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Tamam' }).click();

    const stok = eczam.veritabani.prepare("SELECT s.sube_id, s.stok FROM ilac_stok s JOIN ilaclar i ON i.id = s.ilac_id WHERE i.barkod = '9900300000001' AND s.stok <> 0").all();
    expect(stok.map((s) => [s.sube_id, s.stok])).toEqual([[sube, 4]]);
    const gecmis = page.locator('#vt-gecmis');
    await expect(gecmis).toContainText('Geçmiş aktarımlar — Çarşı Şubesi');
    await expect(gecmis.getByRole('button', { name: 'Geri al' })).toHaveCount(1);
    await secim.selectOption(kendi);
    await expect(gecmis).toContainText('Henüz kaydedilmiş bir aktarım yok.');
    await secim.selectOption(String(sube));
    await gecmis.getByRole('button', { name: 'Geri al' }).click();
    const geri = page.getByRole('dialog', { name: 'Aktarımı geri al' });
    await expect(geri).toContainText('Hedef şube: Çarşı Şubesi.');
    await geri.getByRole('button', { name: 'Evet, geri al' }).click();
    await expect(page.getByRole('dialog', { name: /geri alındı/ })).toBeVisible();
    expect(eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE barkod = '9900300000001'").get().n).toBe(0);
  });
}
