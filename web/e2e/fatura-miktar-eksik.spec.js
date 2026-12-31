// Miktarı okunamayan satır: miktar yazılınca birim fiyat tutardan dolar; stok istenirken miktar boşsa onaydan önce sorulur.
const { test, expect, girisYap, kutuDegeri } = require('./yardimcilar');
const { faturaEkle, durumu } = require('./birim-yardimci');

// Uydurma belge: tutar 300,00, %25 iskonto; miktar ve birim fiyat okunamamış
async function hazirla(page, eczam, no, alanlar = 'miktar = NULL, birim_fiyat = NULL, iskonto_orani = 25') {
  const db = eczam.veritabani;
  const f = faturaEkle(db, no);
  db.prepare(`UPDATE fatura_kalemleri SET birim = 'KUTU', ${alanlar} WHERE fatura_id = ?`).run(f.id);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${f.id}`);
  const alan = (a) => page.locator(`#fa-kalemler tbody tr [data-a="${a}"]`).first();
  await expect(alan('miktar')).toBeVisible();
  return { db, f, alan, kalem: () => ({ ...db.prepare('SELECT miktar, birim_fiyat, tutar FROM fatura_kalemleri WHERE fatura_id = ?').get(f.id) }) };
}
const pencere = (page) => page.getByRole('alertdialog', { name: 'Miktar eksik' });

test('miktar yazılınca birim fiyat tutar ÷ miktar olur; iskonto ikinci kez düşülmez, tutar değişmez', async ({ page, eczam }) => {
  const { alan, kalem } = await hazirla(page, eczam, 'MKE-3001');
  await alan('miktar').pressSequentially('12'); // ilk haneden sonra 300 olur, ikinciyle 25'e iner
  await kutuDegeri(alan('birim_fiyat'), '25');
  await kutuDegeri(alan('tutar'), '300');
  await alan('iskonto_orani').fill('20');
  await kutuDegeri(alan('birim_fiyat'), '25');
  await kutuDegeri(alan('tutar'), '300');
  await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
  await expect(page.getByText('Fatura kaydedildi')).toBeVisible();
  expect(kalem()).toEqual({ miktar: 12, birim_fiyat: 25, tutar: 300 });
  await kutuDegeri(alan('tutar'), '300');
  await expect(page.locator('#fa-sabit-toplam [data-t="fark"]')).toHaveText('Fark yok');
});

test('yazılan birim fiyat ezilmez; imleç fiyat kutusundayken dolmaz, boş bırakılıp çıkılınca dolar', async ({ page, eczam }) => {
  const { alan } = await hazirla(page, eczam, 'MKE-3002', 'miktar = NULL, birim_fiyat = NULL');
  await alan('birim_fiyat').fill('90');
  await alan('miktar').fill('3');
  await kutuDegeri(alan('birim_fiyat'), '90');
  await kutuDegeri(alan('tutar'), '270'); // yazılan fiyatla bugünkü hesap sürer
  await alan('tutar').fill('300');
  await alan('birim_fiyat').click();
  await alan('birim_fiyat').press('Control+a');
  await alan('birim_fiyat').press('Backspace');
  await expect(alan('birim_fiyat')).toHaveValue('');
  await alan('birim_fiyat').blur();
  await kutuDegeri(alan('birim_fiyat'), '100');
});

test('miktarı ve tutarı kayıtlı, fiyatı boş satır açılınca dolar; değişiklik yapılmış sayılmaz', async ({ page, eczam }) => {
  const { alan } = await hazirla(page, eczam, 'MKE-3003', 'birim_fiyat = NULL');
  await kutuDegeri(alan('birim_fiyat'), '100');
  await page.goto(`${eczam.base}/#kasa`);
  await expect(page.getByText('Kaydedilmemiş değişiklik')).toHaveCount(0);
});

test('stok istenirken miktar boşsa onaydan önce durur, satırı söyler ve kutuya gider; yazılınca soru çıkmadan stoğa girer', async ({ page, eczam }) => {
  const { db, f, alan } = await hazirla(page, eczam, 'MKE-3004');
  await page.locator('#fa-stok-sec').check();
  await page.locator('#fa-onayla').click();
  await expect(pencere(page)).toContainText('1. satırın (Birim MKE-3004) miktarı boş. Miktar yazılmadan bu faturadaki ürünler stoğa girmez.');
  await pencere(page).getByRole('button', { name: 'Miktarı yaz' }).click();
  await expect(alan('miktar')).toBeFocused();
  expect(durumu(db, f)).toEqual({ durum: 'okundu', birim: 'KUTU', stok: 0 });
  await alan('miktar').fill('3');
  await page.locator('#fa-onayla').click();
  await expect(page.getByText('Bu fatura stoğa alındı')).toBeVisible();
  await expect(pencere(page)).toHaveCount(0);
  expect(durumu(db, f)).toEqual({ durum: 'onaylandi', birim: 'KUTU', stok: 3 });
});

test('"Stoğa almadan onayla" yalnız onaylar, stoğa almaz', async ({ page, eczam }) => {
  const ilk = await hazirla(page, eczam, 'MKE-3005');
  await page.locator('#fa-stok-sec').check();
  await page.locator('#fa-onayla').click();
  await pencere(page).getByRole('button', { name: 'Stoğa almadan onayla' }).click();
  await expect.poll(() => durumu(ilk.db, ilk.f)).toEqual({ durum: 'onaylandi', birim: 'KUTU', stok: 0 });
  // Sonuç ekranı çizildi: neden orada da yazar
  await expect(page.locator('#fa-stok-nedeni')).toContainText('1. satırın miktarını');
});

test('stok istenmeyen onayda soru çıkmaz', async ({ page, eczam }) => {
  const iki = await hazirla(page, eczam, 'MKE-3006');
  await page.locator('#fa-stok-sec').uncheck();
  await page.locator('#fa-onayla').click();
  await expect.poll(() => durumu(iki.db, iki.f).durum).toBe('onaylandi');
  await expect(pencere(page)).toHaveCount(0);
});
