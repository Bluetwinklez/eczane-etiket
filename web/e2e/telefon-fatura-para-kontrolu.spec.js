// Telefon: satırın bağlı olduğu ürün yazar; adı satıra benzemeyen ürün bağlanmadan önce bir kez sorulur.
const { test, expect, girisYap } = require('./yardimcilar');

test('telefonda bağlı ürün görünür, benzemeyen ürün sorulur, vazgeçince bağ değişmez', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const urun = (ad) => Number(db.prepare('INSERT INTO ilaclar (ad, alis_fiyati, satis_fiyati) VALUES (?, 0, 90)').run(ad).lastInsertRowid);
  const yanlis = urun('MERCANOL SAC KREMI 50 ML');
  const dogru = urun('ZORBALIN 500 MG 20 TABLET');
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'elle', 'okundu', 'Para Deneme Deposu', '6540000321', 'PRK-T1', '2026-12-10', 'TRY', 100, 10, 110)`).run().lastInsertRowid);
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id, ilac_kaynak)
    VALUES (?, 1, 'ZORBALIN 500 MG 20 TB', 2, 'KUTU', 50, 10, 10, 100, ?, 'elle')`).run(id, dogru);
  const bagli = () => db.prepare('SELECT ilac_id FROM fatura_kalemleri WHERE fatura_id = ?').get(id).ilac_id;
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/mobil/#/faturalar`);
  await page.locator('.fl-ac', { hasText: 'PRK-T1' }).click();
  const kart = page.locator('dialog [data-kalem-sira="1"]');
  await expect(kart).toContainText('Bağlı ürün: ZORBALIN 500 MG 20 TABLET');

  const sorular = [];
  let yanit = false;
  page.on('dialog', async (d) => {
    sorular.push(d.message());
    await (yanit ? d.accept() : d.dismiss());
  });
  const esle = page.getByRole('dialog', { name: 'Ürünle eşleştir' });
  await kart.getByRole('button', { name: 'Ürünü değiştir' }).click();
  await esle.getByLabel('Ürün ara').fill('MERCANOL');
  const secenek = esle.locator('.ft-esle-ara').getByRole('button', { name: /MERCANOL/ });
  await secenek.click();
  await expect.poll(() => sorular).toEqual(['Faturada "ZORBALIN 500 MG 20 TB" yazıyor, seçtiğiniz ürün "MERCANOL SAC KREMI 50 ML". Yine de bağlansın mı?']);
  await expect(esle.getByLabel('Ürün ara')).toBeEnabled();
  expect(bagli()).toBe(dogru);

  yanit = true;
  await esle.getByLabel('Ürün ara').fill('MERCANOL');
  await secenek.click();
  await expect.poll(bagli).toBe(yanlis);
  await expect(kart).toContainText('Bağlı ürün: MERCANOL SAC KREMI 50 ML');

  // Benzeyen ürün sorulmaz
  await kart.getByRole('button', { name: 'Ürünü değiştir' }).click();
  await esle.getByLabel('Ürün ara').fill('ZORBALIN');
  await esle.locator('.ft-esle-ara').getByRole('button', { name: /ZORBALIN/ }).click();
  await expect.poll(bagli).toBe(dogru);
  expect(sorular).toHaveLength(2);
});

test('tedarikçi adından sonra vergi no yazılınca kendiliğinden dolan numaraya eklenmez', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.request.post(eczam.base + '/api/tedarikciler', { data: { firma_adi: 'SENTETİK VERGİ DEPOSU', vergi_no: '1112223334' } });
  const { id } = await (await page.request.post(eczam.base + '/api/faturalar/elle', { data: {} })).json();
  await page.goto(`${eczam.base}/mobil/#/fatura-tara?fatura=${id}`);
  await page.getByRole('button', { name: 'Fatura bilgilerini değiştir' }).click();
  await expect(page.locator('datalist option[value="SENTETİK VERGİ DEPOSU"]')).toHaveCount(1);
  const vkn = page.locator('[name=tedarikci_vkn]');
  await page.locator('[name=tedarikci_ad]').fill('SENTETİK VERGİ DEPOSU');
  await vkn.tap();
  await expect(vkn).toHaveValue('1112223334');
  await expect.poll(() => vkn.evaluate((el) => el.selectionEnd - el.selectionStart)).toBe(10);
  await page.keyboard.type('1112223334');
  await expect(vkn).toHaveValue('1112223334');
});
