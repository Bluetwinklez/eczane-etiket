// Veresiye: havale/EFT tahsilatı kasaya girmez, yanlış tahsilat hesap penceresinden tek adımda geri alınır.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const tasma = (page) => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
const yanit = (page, yol) => page.waitForResponse((r) => r.url().includes(yol) && r.request().method() === 'POST');

async function borclu(page, eczam, ad) {
  const { id } = await (await page.request.post(eczam.base + '/api/musteriler', { data: { ad_soyad: ad } })).json();
  eczam.veritabani.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, (SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'), 'borc', 100, 'Deneme borcu')").run(id);
  return id;
}

for (const [width, height] of [[390, 844], [1024, 768]]) {
  test(`havale ile tahsilat, geri alma ve kapanmış kasa uyarısı (${width} px)`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    await girisYap(page.request, eczam);
    const id = await borclu(page, eczam, 'Havale Deneme');
    await page.goto(eczam.base + '/#veresiye');
    await page.locator(`#veresiye-tbody button[data-musteri="${id}"]`).click();

    const pencere = page.locator('.modal-backdrop');
    const tahsil = async (tutar, odeme) => {
      const form = pencere.locator('#tahsilat-form');
      await form.locator('[name=tutar]').fill(tutar);
      await form.getByLabel('Ödeme').selectOption(odeme);
      const cevap = yanit(page, `/api/veresiye/${id}/tahsilat`);
      await form.locator('button[type=submit]').click();
      expect((await cevap).status()).toBe(201);
    };
    await tahsil('30.25', 'havale');
    const satirlar = pencere.locator('#cari-hareketler tbody tr');
    await expect(satirlar).toHaveCount(2);
    await expect(satirlar.first()).toContainText('havale/EFT');

    for (const [tema, tasarim] of [['light', 'cam'], ['dark', 'cam'], ['light', null], ['dark', null]]) {
      await page.evaluate(([t, b]) => {
        const kok = globalThis.document.documentElement;
        if (t === 'dark') kok.setAttribute('data-theme', 'dark'); else kok.removeAttribute('data-theme');
        if (b) kok.setAttribute('data-tasarim', b); else kok.removeAttribute('data-tasarim');
      }, [tema, tasarim]);
      const { violations } = await new AxeBuilder({ page }).include('.modal-backdrop').withRules(['color-contrast', 'button-name', 'select-name']).analyze();
      expect(violations.map((v) => [tema, tasarim, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
    }
    expect(await tasma(page)).toBeLessThanOrEqual(1);

    // Klavyeyle geri alma: düğme, onay, iki satır da kalır
    await satirlar.first().getByRole('button', { name: 'Geri al' }).press('Enter');
    const soru = page.getByRole('alertdialog');
    await expect(soru).toContainText('30,25');
    const geri = yanit(page, '/geri-al');
    await soru.getByRole('button', { name: 'Tahsilatı geri al' }).click();
    expect((await geri).status()).toBe(201);
    await expect(satirlar).toHaveCount(3);
    await expect(satirlar.nth(0)).toContainText('Geri alma');
    await expect(satirlar.nth(1)).toContainText('Geri alındı');
    await expect(pencere.locator('[data-tahsilat-geri-al]')).toHaveCount(0);

    // Kasa ekranı: havale ayrı görünür, nakde eklenmez
    await tahsil('12.50', 'havale');
    await expect(satirlar).toHaveCount(4);
    const ozet = await (await page.request.get(eczam.base + '/api/kasa-kapanislari/ozet')).json();
    expect([ozet.tahsilat_havale, ozet.tahsilat_nakit]).toEqual([12.5, 0]);
    const kapat = await page.request.post(eczam.base + '/api/kasa-kapanislari', { data: { nakit_sayilan: 0 } });
    expect(kapat.status()).toBe(201);
    await satirlar.first().getByRole('button', { name: 'Geri al' }).click();
    const red = yanit(page, '/geri-al');
    await soru.getByRole('button', { name: 'Tahsilatı geri al' }).click();
    expect((await red).status()).toBe(409);
    await expect(pencere.locator('#tahsilat-geri-al-mesaj')).toContainText('kasası kapatılmış');
    await expect(satirlar).toHaveCount(4);

    eczam.veritabani.prepare('DELETE FROM kasa_kapanislari').run();
    await page.goto(eczam.base + '/#kasa-kapanisi');
    await page.reload();
    await expect(page.locator('#zr-ozet .stat-tile', { hasText: 'Havale/EFT tahsilat' })).toContainText('12,50');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    expect(hatalar).toEqual([]);
  });
}

test('telefon ekranı: tahsilatta havale seçilir ve hareket listesinde görünür', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await girisYap(page.request, eczam);
  const id = await borclu(page, eczam, 'Telefon Havale');
  await page.goto(eczam.base + '/mobil/#/musteriler');
  await page.getByText('Telefon Havale').first().click();
  await page.locator('#mk-odeme').selectOption('havale');
  page.once('dialog', (d) => d.accept('40,10'));
  const cevap = yanit(page, `/api/veresiye/${id}/tahsilat`);
  await page.locator('#mk-tahsilat').click();
  // Okunan tutar onaylanmadan tahsilat yazılmaz
  await page.locator('#th-onayla').click();
  expect((await cevap).status()).toBe(201);
  await expect(page.locator('.perde .satir', { hasText: 'Havale/EFT' })).toContainText('40,10');
  const satir = eczam.veritabani.prepare("SELECT tutar, odeme_tipi FROM cari_hareketler WHERE musteri_id = ? AND tip = 'tahsilat'").get(id);
  expect({ ...satir }).toEqual({ tutar: 40.1, odeme_tipi: 'havale' });
});
