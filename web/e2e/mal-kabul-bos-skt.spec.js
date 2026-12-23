// Stoğa alırken SKT boşsa ekran sorar; vazgeçen hiçbir şey yazmaz, seçen gördüğü tarihi yazar.
const { test, expect, girisYap } = require('./yardimcilar');

for (const yer of ['masaüstü', 'telefon']) test(`${yer}: boş SKT sorulur, karttaki tarih ancak seçilirse yazılır`, async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  const urun = ekle("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati, skt) VALUES ('Tarihsiz Sentetik', '9900000088842', 20, 40, '2031-11-03')");
  ekle("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Tarih Deposu', '7200000003')");
  const f = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam, belge_tipi, belge_turu)
    VALUES (1, 'elle', 'onaylandi', 'Tarih Deposu', '7200000003', 'TARIH-E2E', '2026-12-10', 'TRY', 40, 0, 40, 'alis', 'alis')`);
  ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, 'Tarihsiz Sentetik', ?, 2, 'KUTU', 20, 40, 0, 0)`, f, urun);
  const partiler = () => db.prepare('SELECT skt, miktar FROM ilac_partileri WHERE ilac_id = ?').all(urun).map((p) => [p.skt, p.miktar]);
  if (yer === 'masaüstü') {
    await page.addInitScript((id) => sessionStorage.setItem('eczam:fatura-stok', String(id)), f);
    await page.goto(`${eczam.base}/#mal-kabul`);
    await page.locator('#ef-aktar').click();
    await page.locator('#mk-kaydet').click();
    const soru = page.getByRole('dialog', { name: 'SKT girilmedi' });
    await expect(soru).toContainText('Tarihsiz Sentetik (ürün kartındaki tarih 03.11.2031)');
    await soru.getByRole('button', { name: 'Vazgeç' }).click();
    await expect(soru).toHaveCount(0);
    expect(partiler()).toEqual([]);
    await page.locator('#mk-kaydet').click();
    await soru.getByRole('button', { name: 'Karttaki tarihi kullan' }).click();
    await expect.poll(partiler).toEqual([['2031-11-03', 2]]);
  } else {
    await page.setViewportSize({ width: 390, height: 844 });
    const sorular = [];
    page.on('dialog', (d) => { sorular.push(d.message()); return d.dismiss(); });
    await page.goto(eczam.base + '/mobil/#/fatura-tara');
    await page.locator(`[data-ft-kalem="${f}"]`).click();
    await page.getByRole('dialog', { name: /fatura kalemleri/ }).getByRole('button', { name: 'Stoğa al' }).click();
    await expect.poll(partiler).toEqual([[null, 2]]);
    expect(sorular.join()).toContain('03.11.2031');
  }
});

test('telefon: adla eşleşen depo onaylandıktan sonra SKT sorulursa depo ikinci kez sorulmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  const urun = ekle("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati, skt) VALUES ('Tek Soru Sentetik', '9900000088859', 20, 40, '2031-11-03')");
  const depo = ekle("INSERT INTO tedarikciler (firma_adi) VALUES ('Tek Soru Deposu')");
  const f = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam, belge_tipi, belge_turu)
    VALUES (1, 'elle', 'onaylandi', 'Tek Soru Deposu', '7200000004', 'TEKSORU-E2E', '2026-12-10', 'TRY', 40, 0, 40, 'alis', 'alis')`);
  ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, 'Tek Soru Sentetik', ?, 2, 'KUTU', 20, 40, 0, 0)`, f, urun);
  await page.setViewportSize({ width: 390, height: 844 });
  const sorular = [];
  page.on('dialog', (d) => { sorular.push(d.message()); return d.accept(); });
  await page.goto(`${eczam.base}/mobil/#/fatura-tara`);
  await page.locator(`[data-ft-kalem="${f}"]`).click();
  const pencere = page.getByRole('dialog', { name: /TEKSORU-E2E fatura kalemleri/ });
  await pencere.getByRole('button', { name: 'Stoğa al' }).click();
  await expect(pencere.getByText('Stoğa alındı')).toBeVisible();
  expect(sorular).toHaveLength(2);
  expect(sorular[0]).toContain('adla eşleşti, kontrol edin');
  expect(sorular[1]).toContain('Son kullanma tarihi girilmedi');
  expect(db.prepare('SELECT miktar, skt FROM ilac_partileri WHERE ilac_id = ?').all(urun).map((p) => [p.miktar, p.skt])).toEqual([[2, '2031-11-03']]);
  expect(db.prepare('SELECT tutar FROM tedarikci_hareketleri WHERE tedarikci_id = ?').all(depo).map((h) => h.tutar)).toEqual([40]);
});
