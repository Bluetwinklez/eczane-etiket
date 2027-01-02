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
    VALUES (1, 'elle', 'onaylandi', 'Tanınmayan Depo', '7300000002', 'BAG-E2E', date('now', '+3 hours'), 'TRY', 300, 30, 330)`);
  ekle(db, `INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, 'Soru Deneme', ?, 3, 'KUTU', 100, 300, 10, 30)`, f, urun);
  await page.goto(`${eczam.base}/#mal-kabul?psf=${f}`);
  await expect(page.locator('#mk-panel')).toBeVisible();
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

test('masaüstü 1366: arşivde olmayan e-Faturada tedarikçi sorulur; vazgeçince hiçbir şey yazılmaz, seçilince borç yazılır', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const urun = ekle(db, "INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Arşivsiz Deneme', '8691234567890', 40, 90)");
  const p = 'currencyID="TRY"';
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
<cbc:ID>ARS2026000000001</cbc:ID><cbc:UUID>7c1d9a52-1111-4222-8333-944455556666</cbc:UUID><cbc:IssueDate>2026-12-01</cbc:IssueDate><cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
<cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">7300000077</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>Arşivsiz Sağlık Deposu</cbc:Name></cac:PartyName></cac:Party></cac:AccountingSupplierParty>
<cac:TaxTotal><cbc:TaxAmount ${p}>15.00</cbc:TaxAmount></cac:TaxTotal>
<cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount ${p}>150.00</cbc:TaxExclusiveAmount><cbc:PayableAmount ${p}>165.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
<cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="NIU">3</cbc:InvoicedQuantity><cbc:LineExtensionAmount ${p}>150.00</cbc:LineExtensionAmount>
<cac:TaxTotal><cbc:TaxAmount ${p}>15.00</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxAmount ${p}>15.00</cbc:TaxAmount><cbc:Percent>10</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal>
<cac:Item><cbc:Name>Arşivsiz Deneme</cbc:Name><cac:StandardItemIdentification><cbc:ID>8691234567890</cbc:ID></cac:StandardItemIdentification></cac:Item><cac:Price><cbc:PriceAmount ${p}>50</cbc:PriceAmount></cac:Price></cac:InvoiceLine></Invoice>`;
  await page.setViewportSize({ width: 1366, height: 768 });
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#mal-kabul`);
  await expect(page.locator('#mk-panel')).toBeHidden();
  await page.locator('[data-form-ac="mk-panel"]').click();
  await page.locator('#mk-efatura').setInputFiles({ name: 'fatura.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) });
  await page.locator('#ef-aktar').click();
  await expect(page.locator('#mk-fatura')).toHaveValue('ARS2026000000001');
  await page.keyboard.press('Escape');
  await expect(page.locator('#mk-panel')).toBeHidden();
  await page.locator('[data-form-ac="mk-panel"]').click();
  await expect(page.locator('#mk-fatura')).toHaveValue('ARS2026000000001');
  await page.locator('#mk-kaydet').click();
  const soru = page.getByRole('dialog', { name: 'Tedarikçiyi seçin' });
  await expect(soru).toContainText('Arşivsiz Sağlık Deposu');
  await expect(soru).toContainText('7300000077');
  await soru.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(page.locator('#mk-kaydet')).toBeEnabled();
  expect(stok(db, urun)).toBe(0);
  await page.locator('#mk-kaydet').click();
  await soru.getByLabel('Faturadaki bilgilerle yeni tedarikçi aç').check();
  await expect(soru.locator('#ts-ad')).toHaveValue('Arşivsiz Sağlık Deposu');
  await soru.getByRole('button', { name: 'Borcu bu tedarikçiye yaz' }).click();
  await expect(page.getByText(/Mal kabul #\d+ kaydedildi/)).toBeVisible();
  await expect(page.locator('#mk-panel')).toBeHidden();
  expect(db.prepare("SELECT h.tutar, t.firma_adi, t.vergi_no FROM tedarikci_hareketleri h JOIN tedarikciler t ON t.id = h.tedarikci_id WHERE h.belge_no = 'ARS2026000000001'").all().map((x) => ({ ...x })))
    .toEqual([{ tutar: 165, firma_adi: 'Arşivsiz Sağlık Deposu', vergi_no: '7300000077' }]);
  expect(stok(db, urun)).toBe(3);
});
