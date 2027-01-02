// Emanet defteri: karekodsuz kutular adetle kısmi döner; her adım tarih, kullanıcı ve adetle görünür.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');

const tasma = (page) => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
const yanit = (page, yol) => page.waitForResponse((r) => r.url().includes(yol) && r.request().method() === 'POST');

// Kapatma geçmişi satırları açık ve koyu temada okunur
async function gecmisKontrasti(page) {
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => {
      const kok = globalThis.document.documentElement;
      if (t === 'dark') kok.setAttribute('data-theme', 'dark'); else kok.removeAttribute('data-theme');
    }, tema);
    const { violations } = await new AxeBuilder({ page }).include('.em-adimlar').withRules(['color-contrast']).analyze();
    expect(violations.map((v) => [tema, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  }
}

for (const [width, height] of [[390, 844], [1024, 768]]) {
  test(`3 kutunun 1'i geri gelir, kalanı mahsup edilir (${width} px)`, async ({ page, eczam }) => {
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    await girisYap(page.request, eczam);
    const ilac = eczam.veritabani.prepare(`SELECT i.id, s.stok FROM ilaclar i JOIN ilac_stok s ON s.ilac_id = i.id
      WHERE s.sube_id = (SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin') AND s.stok >= 3 ORDER BY i.id LIMIT 1`).get();
    const stok = () => eczam.veritabani.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = (SELECT sube_id FROM kullanicilar WHERE kullanici_adi = \'admin\')').get(ilac.id).stok;
    const { id } = await (await page.request.post(eczam.base + '/api/emanetler',
      { data: { yon: 'verilen', karsi_eczane: 'Deneme Komşu', ilac_id: ilac.id, adet: 3 } })).json();
    await page.goto(eczam.base + '/#emanetler');
    const satir = page.locator('#em-tbody tr').filter({ has: page.locator(`[data-kapat="${id}"]`) });

    // Klavyeyle: pencereyi aç, adedi yaz, Enter
    await satir.getByRole('button', { name: 'Geri geldi' }).press('Enter');
    const pencere = page.locator('.modal-backdrop');
    const adet = pencere.getByLabel('Kutu adedi');
    await expect(adet).toHaveValue('3');
    for (const tema of ['light', 'dark']) {
      await page.evaluate((t) => {
        const kok = globalThis.document.documentElement;
        if (t === 'dark') kok.setAttribute('data-theme', 'dark'); else kok.removeAttribute('data-theme');
      }, tema);
      const { violations } = await new AxeBuilder({ page }).include('.modal-backdrop').withRules(['color-contrast', 'button-name', 'label']).analyze();
      expect(violations.map((v) => [tema, v.id, v.nodes.map((n) => n.target)])).toEqual([]);
    }
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await adet.fill('1');
    const ilk = yanit(page, `/api/emanetler/${id}/kismi-kapat`);
    await adet.press('Enter');
    expect((await ilk).status()).toBe(200);
    await expect(satir).toContainText('2 kutu açık');
    await expect(satir.locator('.em-adimlar li')).toHaveCount(1);
    await expect(satir.locator('.em-adimlar li')).toContainText('1 kutu geri geldi');
    expect(stok()).toBe(ilac.stok - 2);
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await gecmisKontrasti(page);

    await satir.getByRole('button', { name: 'Mahsup' }).click();
    await expect(pencere.getByLabel('Kutu adedi')).toHaveValue('2');
    const son = yanit(page, `/api/emanetler/${id}/kismi-kapat`);
    await pencere.getByRole('button', { name: 'Mahsubu kaydet' }).click();
    expect((await son).status()).toBe(200);
    const kapanan = page.locator('#em-tbody tr').filter({ hasText: '2 kutu mahsup edildi' });
    await expect(kapanan).toContainText('Kapandı');
    await expect(kapanan.locator('.em-adimlar li')).toHaveCount(2);
    await gecmisKontrasti(page);

    // İngilizce arayüz: geçmiş satırları çevrilmiş görünür
    await page.addInitScript(() => globalThis.localStorage.setItem('eczam:web:dil', 'en'));
    await page.reload();
    await expect(page.locator('.em-adimlar li').filter({ hasText: '1 box(es) returned' })).toHaveCount(1);
    await expect(page.locator('.em-adimlar li').filter({ hasText: '2 box(es) offset' })).toHaveCount(1);
    await expect(page.locator('.em-adimlar').first()).toHaveAttribute('aria-label', 'Closing history');
    await page.screenshot({ path: test.info().outputPath('emanet-en.png'), fullPage: true });
    expect(stok()).toBe(ilac.stok - 2);
    expect(hatalar).toEqual([]);
  });
}

test('miadı geçmiş kutu transferdeki gibi onayla verilir; vazgeçilirse kayıt açılmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const { id, ad, sube } = db.prepare(`SELECT i.id, i.ad, s.sube_id AS sube FROM ilaclar i JOIN ilac_stok s ON s.ilac_id = i.id
    WHERE s.sube_id = (SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin') AND s.stok >= 2 ORDER BY i.id LIMIT 1`).get();
  db.prepare("UPDATE ilac_partileri SET skt = '2020-01-01' WHERE ilac_id = ? AND sube_id = ?").run(id, sube);
  const kayit = () => db.prepare('SELECT COUNT(*) AS n FROM emanetler WHERE ilac_id = ?').get(id).n;
  const once = kayit();
  await page.addInitScript(() => globalThis.localStorage.setItem('eczam:web:dil', 'en'));
  await page.goto(eczam.base + '/#emanetler');
  await page.locator('[data-form-ac="em-panel"]').click();
  const form = page.locator('#em-form');
  await form.locator('[name="yon"]').selectOption('verilen');
  await form.locator('[name="karsi_eczane"]').fill('Deneme Komşu');
  await form.locator('[name="adet"]').fill('2');
  await form.locator('input[role="combobox"]').fill(ad);
  await form.getByRole('option').filter({ hasText: ad }).first().click();
  await expect(form.locator('[name="ilac_id"]')).toHaveValue(String(id));
  const gonder = () => form.locator('button[type="submit"]').click();
  const pencere = page.locator('.modal-backdrop');
  await gonder();
  await expect(pencere).toContainText(`Not enough unexpired stock: ${ad} (unexpired: 0, requested: 2). Send the expired boxes too?`);
  await page.keyboard.press('Escape');
  await expect(pencere).toHaveCount(0);
  expect(kayit()).toBe(once);
  await gonder();
  await pencere.locator('[data-uyari-onay]').click();
  await expect.poll(kayit).toBe(once + 1);
});
