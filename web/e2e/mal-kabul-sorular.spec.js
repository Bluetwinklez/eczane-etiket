// Mal kabulün her giriş noktası soruyu sorar: kullanıcı çıkışsız bir hata iletisiyle kalmaz.
const { test, expect, girisYap } = require('./yardimcilar');

const ekle = (db, sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
const urunEkle = (db) => ekle(db, "INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Soru Deneme', '9900000088866', 100, 150)");
const stok = (db, id) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id)?.stok || 0;

test('masaüstü: tedarikçisi tanınmayan faturaya bağlarken tedarikçi sorulur, borç yazılır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const urun = urunEkle(db);
  await girisYap(page.request, eczam);
  const kabul = (await (await page.request.post(`${eczam.base}/api/mal-kabul`, { data: { kalemler: [{ ilac_id: urun, adet: 3, alis_fiyati: 110 }] } })).json()).id;
  const f = ekle(db, `INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'elle', 'onaylandi', 'Tanınmayan Depo', '7300000002', 'BAG-E2E', date('now'), 'TRY', 300, 30, 330)`);
  ekle(db, `INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, 'Soru Deneme', ?, 3, 'KUTU', 100, 300, 10, 30)`, f, urun);
  await page.goto(`${eczam.base}/#mal-kabul?psf=${f}`);
  await page.locator('#ef-bagla').click();
  await page.locator(`[data-gb-bagla="${kabul}"]`).click();
  const soru = page.getByRole('dialog', { name: 'Tedarikçiyi seçin' });
  await expect(soru).toContainText('Tanınmayan Depo');
  await soru.getByLabel('Faturadaki bilgilerle yeni tedarikçi aç').check();
  await soru.getByRole('button', { name: 'Borcu bu tedarikçiye yaz' }).click();
  await expect(page.getByText(`Mal kabul #${kabul} faturaya bağlandı`)).toBeVisible();
  expect(db.prepare("SELECT h.tutar, t.firma_adi FROM tedarikci_hareketleri h JOIN tedarikciler t ON t.id = h.tedarikci_id WHERE h.belge_no = 'BAG-E2E'").all().map((x) => ({ ...x })))
    .toEqual([{ tutar: 330, firma_adi: 'Tanınmayan Depo' }]);
  expect(stok(db, urun)).toBe(3);
});

test('telefon: aynı fatura numarası sorulur; onaylanınca mal kabul kaybolmaz', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const urun = urunEkle(db);
  await page.setViewportSize({ width: 390, height: 844 });
  await girisYap(page.request, eczam);
  expect((await page.request.post(`${eczam.base}/api/mal-kabul`, { data: { fatura_no: 'TEK-1', kalemler: [{ ilac_id: urun, adet: 1, alis_fiyati: 100 }] } })).status()).toBe(201);
  const sorular = [];
  page.on('dialog', (d) => { sorular.push(d.message()); return d.accept(); });
  await page.goto(eczam.base + '/mobil/#/mal-kabul');
  await page.locator('#mk-ara #ua-ara').fill('9900000088866');
  await page.locator('#mk-ara #ua-ara').press('Enter');
  await expect(page.locator('#mk-liste')).toContainText('Soru Deneme');
  await page.locator('#mk-fatura').fill('TEK-1');
  await page.locator('#mk-kaydet').click();
  await expect(page.getByText('Stoğa girildi')).toBeVisible();
  expect(sorular.join()).toContain('TEK-1');
  expect(stok(db, urun)).toBe(2);
});
