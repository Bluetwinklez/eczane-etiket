// Faturadan stoğa girişte bedelsiz satır alış fiyatını sıfırlamaz; büyük düşüş sorulur, değişen fiyat eski → yeni görünür.
const { test, expect, girisYap } = require('./yardimcilar');

for (const yer of ['masaüstü', 'telefon']) test(`${yer}: bedelsiz satır fiyatı korur, yarıdan fazla düşüş sorulup eski ve yeni fiyatla gösterilir`, async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  const urun = (ad, barkod) => ekle('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, 20, 40)', ad, barkod);
  const [bedelsiz, dusen] = [urun('Bedelsiz Sentetik', '9900000088828'), urun('Düşen Sentetik', '9900000088835')];
  ekle("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Fiyat Deposu', '7200000002')");
  const f = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam, belge_tipi, belge_turu)
    VALUES (1, 'elle', 'onaylandi', 'Fiyat Deposu', '7200000002', 'FIYAT-E2E', '2026-12-10', 'TRY', 50, 0, 50, 'alis', 'alis')`);
  const kalem = (sira, ad, id, miktar, tutar) => ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, ?, ?, ?, ?, 'KUTU', ?, ?, 0, 0)`, f, sira, ad, id, miktar, tutar / miktar, tutar);
  kalem(1, 'Bedelsiz Sentetik', bedelsiz, 2, 0);
  kalem(2, 'Düşen Sentetik', dusen, 10, 50);
  const alis = (id) => db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id = ?').get(id).alis_fiyati;
  const stok = (id) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id)?.stok || 0;
  if (yer === 'masaüstü') {
    await page.addInitScript((id) => sessionStorage.setItem('eczam:fatura-stok', String(id)), f);
    await page.goto(`${eczam.base}/#mal-kabul`);
    await page.locator('#ef-aktar').click();
    await page.locator('#mk-kaydet').click();
    const soru = page.getByRole('alertdialog', { name: 'Alış fiyatı çok düştü' });
    await expect(soru).toContainText('Düşen Sentetik 20,00 → 5,00 TL');
    expect(stok(dusen)).toBe(0);
    await soru.getByRole('button', { name: 'Yeni fiyatı yaz' }).click();
    const satirlar = page.getByRole('dialog', { name: 'Alış fiyatı değişen ürünler' }).locator('tbody tr');
    await expect(satirlar).toHaveCount(1);
    await expect(satirlar).toContainText('Düşen Sentetik20,00 TL5,00 TL');
  } else {
    await page.setViewportSize({ width: 390, height: 844 });
    const sorular = [];
    page.on('dialog', (d) => { sorular.push(d.message()); return d.accept(); });
    await page.goto(eczam.base + '/mobil/#/faturalar');
    await page.locator(`[data-ft-kalem="${f}"]`).click();
    const pencere = page.getByRole('dialog', { name: /fatura kalemleri/ });
    await pencere.getByRole('button', { name: 'Stoğa al' }).click();
    await expect(pencere.locator('.ft-esle-durum')).toContainText('Alış fiyatı değişti: Düşen Sentetik 20,00 TL → 5,00 TL');
    expect(sorular.join()).toContain('Düşen Sentetik 20,00 → 5,00 TL');
  }
  expect([stok(bedelsiz), stok(dusen), alis(bedelsiz), alis(dusen)]).toEqual([2, 10, 20, 5]);
});
