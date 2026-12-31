// Otomatik stok girişinden sonra eski kalan alış fiyatı ekranda yazar; düğmeyle kataloğa yazılır (masaüstü ve telefon).
const { test, expect, girisYap } = require('./yardimcilar');

for (const yer of ['masaüstü', 'telefon']) test(`${yer}: alış fiyatının değişmediği yazar, büyük düşüş sorulur, istenince yazılır`, async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  const urun = ekle("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Fiyatı Kalan Sentetik', '9900000077716', 150.8, 200)");
  ekle("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Fiyat Kaldı Deposu', '7900000002')");
  const id = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'xml', 'okundu', 'Fiyat Kaldı Deposu', '7900000002', 'KALDI-E2E', date('now', '+3 hours'), 'TRY', 330, 0, 330)`);
  ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, 'Fiyatı Kalan Sentetik', ?, 20, 'KUTU', 16.5, 330, 0, 0)`, id, urun);
  const alis = () => db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id = ?').get(urun).alis_fiyati;
  const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun)?.stok || 0;
  await girisYap(page.request, eczam);
  const cumle = '1 ürünün katalogdaki alış fiyatı değişmedi';
  let not;
  if (yer === 'masaüstü') {
    await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
    await page.locator('#fa-stok-sec').check();
    await expect(page.locator('#fa-kontrol')).toContainText('Onaydan önce');
    for (const k of await page.locator('#fa-kontrol [data-kontrol]').all()) await k.check();
    await page.locator('#fa-onayla').click();
    not = page.locator('#fa-fiyat-kaldi');
    await expect(not).toContainText('150,80 TL → 16,50 TL');
  } else {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${eczam.base}/mobil/#/faturalar`);
    await page.locator(`[data-ft-kalem="${id}"]`).click();
    const pencere = page.getByRole('dialog', { name: /KALDI-E2E fatura kalemleri/ });
    await pencere.locator('.ft-stok-sec').check();
    await pencere.getByRole('button', { name: 'Faturayı onayla' }).click();
    await expect(pencere.locator('[data-mobil-kontrol]').first()).toBeVisible(); // kutular sunucu yanıtıyla gelir
    for (const k of await pencere.locator('[data-mobil-kontrol]').all()) await k.check();
    await pencere.locator('.ft-kalem-kontrol-onay').click();
    not = pencere.locator('[data-fiyat-kaldi]');
    await expect(not).toContainText('150,80 TL → 16,50 TL');
  }
  await expect(not).toContainText(cumle);
  expect([stok(), alis()]).toEqual([20, 150.8]);
  const yaz = not.getByRole('button', { name: 'Yeni alış fiyatlarını yaz' });
  if (yer === 'masaüstü') {
    await yaz.click();
    const soru = page.getByRole('alertdialog', { name: 'Alış fiyatı çok düştü' });
    await expect(soru).toContainText('150,80 → 16,50 TL');
    expect(alis()).toBe(150.8);
    await soru.getByRole('button', { name: 'Yeni fiyatı yaz' }).click();
  } else {
    const sorular = [];
    page.on('dialog', (d) => { sorular.push(d.message()); return d.accept(); });
    await yaz.click();
    await expect.poll(() => sorular.length).toBe(1);
    expect(sorular[0]).toContain('150,80 → 16,50 TL');
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  }
  await expect(not).toHaveCount(0);
  expect([stok(), alis()]).toEqual([20, 16.5]);
});
