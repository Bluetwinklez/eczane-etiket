// Telefonda mal kabul: bilinmeyen alış fiyatı 0 sayılmaz, sorulur; bedelsiz açıkça seçilir (iPhone 13).
const { test, expect, girisYap } = require('./yardimcilar');
const { AxeBuilder } = require('@axe-core/playwright');

test('alışı bilinmeyen ürün fiyat sormadan stoğa girmez; bilinen fiyat ve Bedelsiz doğru gider', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const urun = (ad, barkod, alis) => Number(db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, ?, 150)').run(ad, barkod, alis).lastInsertRowid);
  const fiyatsiz = urun('Fiyatsız Deneme', '9900000077701', 0);
  const bedava = urun('Bedelsiz Deneme', '9900000077702', 0);
  const bilinen = urun('Bilinen Deneme', '9900000077703', 80);
  const govdeler = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/api/mal-kabul')) govdeler.push(r.postDataJSON()); });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/mal-kabul');
  for (const [i, barkod] of ['9900000077701', '9900000077702', '9900000077703'].entries()) {
    await page.locator('#mk-ara #ua-ara').fill(barkod);
    await page.locator('#mk-ara #ua-ara').press('Enter');
    await expect(page.locator('#mk-liste [data-satir]')).toHaveCount(i + 1);
  }
  // Yalnız fiyatı bilinmeyen üründe sorulur
  await expect(page.getByLabel('Alış fiyatı')).toHaveCount(2);
  await expect(page.locator(`[data-satir="${bilinen}"] [data-alis]`)).toHaveCount(0);
  await page.locator('#mk-kaydet').tap();
  const alan = page.locator(`[data-alis="${fiyatsiz}"]`);
  await expect(alan).toBeFocused();
  await expect(page.getByText('Alış fiyatını yazın ya da Bedelsiz’i seçin.').filter({ visible: true })).toHaveCount(2);
  for (const tema of ['light', 'dark']) {
    await page.locator('html').evaluate((el, t) => el.setAttribute('data-theme', t), tema);
    expect((await new AxeBuilder({ page }).include('#mk-liste').withRules(['color-contrast', 'label']).analyze()).violations).toEqual([]);
  }
  // Yazılan 0 bedelsiz sayılmaz
  await alan.fill('0');
  await page.locator(`[data-bedelsiz="${bedava}"]`).check();
  await page.locator('#mk-kaydet').tap();
  await expect(alan).toHaveAttribute('aria-invalid', 'true');
  expect(govdeler).toEqual([]);
  // Adet değişince yazılan fiyat ve seçim durur
  await alan.fill('1.250,50');
  await page.locator(`[data-arti="${fiyatsiz}"]`).tap();
  await expect(alan).toHaveValue('1.250,50');
  await expect(page.locator(`[data-bedelsiz="${bedava}"]`)).toBeChecked();
  await page.locator('#mk-kaydet').tap();
  await expect(page.getByText('Stoğa girildi')).toBeVisible();
  expect(govdeler).toHaveLength(1);
  expect(govdeler[0].kalemler.map((k) => [k.ilac_id, k.adet, k.alis_fiyati])).toEqual([[fiyatsiz, 2, 1250.5], [bedava, 1, 0], [bilinen, 1, 80]]);
  const maliyet = db.prepare('SELECT ilac_id, alis_fiyati FROM mal_kabul_kalemleri ORDER BY ilac_id').all().filter((x) => [fiyatsiz, bedava, bilinen].includes(x.ilac_id));
  expect(maliyet.map((x) => x.alis_fiyati)).toEqual([1250.5, 0, 80]);
});

test('faturada fiyatı okunamayan satır 0 maliyetle stoğa girmez; ne yapılacağı yazar', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  const urun = ekle("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Okunmayan Deneme', '9900000077704', 80, 150)");
  ekle("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Fiyatsız Depo', '7200000003')");
  const f = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, toplam, belge_tipi, belge_turu)
    VALUES (1, 'elle', 'onaylandi', 'Fiyatsız Depo', '7200000003', 'FIYATSIZ-1', '2026-12-10', 'TRY', 100, 'alis', 'alis')`);
  ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, 'Okunmayan Deneme', ?, 2, 'KUTU', NULL, NULL, 10, NULL)`, f, urun);
  let gonderilen = 0;
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/api/mal-kabul')) gonderilen++; });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator(`[data-ft-kalem="${f}"]`).click();
  const pencere = page.getByRole('dialog', { name: /fatura kalemleri/ });
  await pencere.getByRole('button', { name: 'Stoğa al' }).click();
  await expect(pencere.locator('.ft-esle-durum')).toContainText('Okunmayan Deneme: alış fiyatı faturada okunamadı');
  expect(gonderilen).toBe(0);
  expect(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun)?.stok || 0).toBe(0);
});
