/* global document, window -- page.evaluate tarayıcıda çalışır */
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');
const { dbContext } = require('../server/db');
const sabah = require('../server/itsSabah');

// Kontrast, tema geçişinin ara renginde değil son renginde ölçülür.
test.use({ reducedMotion: 'reduce' });

test('sabah kontrolü: yönetici ayarı, gerçek işçi sonucu, 390 px, klavye ve iki temada kontrast', async ({ page, eczam }) => {
  test.setTimeout(90000);
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  const me = await (await page.request.get(eczam.base + '/api/auth/me')).json();
  const sube = me.user.sube_id;
  const urun = Number(eczam.veritabani.prepare(`INSERT INTO ilaclar (ad, barkod, recete_turu)
    VALUES ('<b>Sentetik kontrol ürünü</b>', '9900000000059', 'yesil')`).run().lastInsertRowid);
  eczam.veritabani.prepare('UPDATE ilac_stok SET stok = 0 WHERE sube_id = ?').run(sube);
  eczam.veritabani.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 7)').run(urun, sube);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#its?sekme=sabah');
  await expect(page.locator('#its-sabah-sonuc')).toContainText('Henüz kontrol yapılmadı');
  await expect(page.locator('#its-sabah-gecmis')).toBeHidden();
  await expect(page.locator('#its-sabah-acik')).not.toBeChecked();
  await expect(page.locator('#its-sabah-saat')).toHaveValue('07:30');
  await expect(page.locator('#its-sabah')).toContainText('Canlı İTS sorgusu yapılmaz');
  await page.locator('#its-sabah-acik').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#its-sabah-acik')).toBeChecked();
  await page.locator('#its-sabah-saat').fill('00:00');
  await page.locator('#its-sabah-kaydet').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#its-sabah-mesaj')).toContainText('kaydedildi');

  await page.getByRole('link', { name: 'Stok eşitlemeye git ve listeyi kaydet' }).click();
  await page.locator('#its-metin').fill('GTIN;Adet\n9900000000059;5');
  await page.locator('#its-liste-kaydet').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#its-liste-durum')).toContainText('liste kaydedildi');
  const id = await dbContext.run(eczam.veritabani, () => sabah.subeKontrol(sube));
  expect(id).toBeGreaterThan(0);
  await page.goto(eczam.base + `/#its?sekme=sabah&kosu=${id}`);
  await expect(page.locator('#its-sabah-sonuc')).toContainText('<b>Sentetik kontrol ürünü</b>');
  await expect(page.locator('#its-sabah-sonuc li b')).toHaveText('<b>Sentetik kontrol ürünü</b>');
  await expect(page.locator('#its-sabah-sonuc')).toContainText('Kontrollü ilaçlar');
  await expect(page.locator('#its-sabah-sonuc')).toContainText('Yeni · 0 gün');
  await expect(page.locator('#its-sabah-sonuc')).toContainText('Fark: -2');
  await expect(page.locator('#its-sabah-sonuc')).toContainText('Neden bulunamadı');
  await expect(page.locator('#its-sabah-sonuc li a')).toHaveAttribute('href', '#its?sekme=esitleme');
  await page.setViewportSize({ width: 1366, height: 900 });
  expect((await page.locator('#its-sabah-gecmis').boundingBox()).width).toBeLessThan(600);
  expect((await page.locator('#its-sabah-saat').boundingBox()).width).toBeLessThan(300);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, tema);
    const { violations } = await new AxeBuilder({ page }).include('#its-sabah')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) }))).toEqual([]);
  }
  const bildirim = await (await page.request.get(eczam.base + '/api/bildirim-merkezi?taze=1')).json();
  expect(bildirim.ogeler.filter((o) => o.kod === `its_sabah_${id}`)).toHaveLength(1);
  expect(eczam.veritabani.prepare('SELECT stok FROM ilac_stok WHERE sube_id = ? AND ilac_id = ?').get(sube, urun).stok).toBe(7);
  expect(hatalar).toEqual([]);
});

test('eski liste uyarısı, boş geçmiş ve masaüstünde dar alanlar', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const me = await (await page.request.get(eczam.base + '/api/auth/me')).json();
  await dbContext.run(eczam.veritabani, () => sabah.listeKaydet(me.user.sube_id, new Map(), new Date(Date.now() - 3 * 86400000)));
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(eczam.base + '/#its?sekme=sabah');
  await expect(page.locator('#its-sabah-liste-uyari')).toContainText('3 gün');
  await expect(page.locator('#its-sabah-gecmis')).toBeHidden();
  expect((await page.locator('#its-sabah-saat').boundingBox()).width).toBeLessThan(300);
  const bildirim = await (await page.request.get(eczam.base + '/api/bildirim-merkezi?taze=1')).json();
  expect(bildirim.ogeler.find((b) => b.kod === 'its_sabah_eski_liste').aciklama).toContain('3 gün');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, tema);
    const { violations } = await new AxeBuilder({ page }).include('#its-sabah').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) }))).toEqual([]);
  }
});
