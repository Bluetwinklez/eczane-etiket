// Fatura ekranı: hesaplanan vade fatura tarihini izler, tarihten önceki vade işaret ister; bağlı ürünün adı görünür ve değiştirilir.
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap, bolumunuAc } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce' });
const VKN = '6540000321';

async function faturaAc(page, eczam, baslik, satirlar) {
  const db = eczam.veritabani;
  await girisYap(page.request, eczam);
  if (!db.prepare('SELECT 1 FROM tedarikciler WHERE vergi_no = ?').get(VKN)) {
    db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no, vade_gun, varsayilan_odeme_sekli) VALUES ('Para Deneme Deposu', ?, 60, 'vadeli')").run(VKN);
  }
  const { id } = await (await page.request.post(`${eczam.base}/api/faturalar/elle`, { data: {} })).json();
  const r = await page.request.put(`${eczam.base}/api/faturalar/${id}`, { data: {
    tedarikci_ad: 'Para Deneme Deposu', tedarikci_vkn: VKN, tarih: '2026-10-05', kdv_haric: 100 * satirlar.length, kdv: 10 * satirlar.length, toplam: 110 * satirlar.length,
    kalemler: satirlar.map((k) => ({ miktar: 2, birim: 'KUTU', birim_fiyat: 50, kdv_orani: 10, kdv_tutari: 10, tutar: 100, ...k })), ...baslik } });
  expect(r.status()).toBe(200);
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await expect(page.locator('#fa-kontrol')).toContainText('Onaydan önce');
  return id;
}
const kaydet = async (page, id) => {
  const yanit = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(`/api/faturalar/${id}`));
  await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
  expect((await yanit).status()).toBe(200);
};
const urunEkle = (db, ad) => Number(db.prepare('INSERT INTO ilaclar (ad, alis_fiyati, satis_fiyati) VALUES (?, 0, 90)').run(ad).lastInsertRowid);

test('hesaplanan vade düzeltilen fatura tarihini izler; elle yazılan vade tarihten önceyse onaydan önce işaretlenir', async ({ page, eczam }) => {
  const urun = urunEkle(eczam.veritabani, 'ZORBALIN 500 MG 20 TABLET');
  const id = await faturaAc(page, eczam, { fatura_no: 'PRK-E1' }, [{ urun_adi: 'ZORBALIN 500 MG 20 TABLET', ilac_id: urun }]);
  const alan = (ad) => page.locator(`#fa-form [name=${ad}]`);
  await expect(alan('vade_tarihi')).toHaveValue('2026-12-04');
  await (await bolumunuAc(alan('tarih'))).fill('2026-11-05');
  await kaydet(page, id);
  await expect(alan('vade_tarihi')).toHaveValue('2027-01-04');
  await expect(page.locator('#fa-kontrol')).not.toContainText('Vade tarihi fatura tarihinden önce');

  await (await bolumunuAc(alan('vade_tarihi'))).fill('2026-10-20');
  await kaydet(page, id);
  const madde = page.locator('#fa-kontrol [data-kontrol="vade"]');
  await expect(page.locator('#fa-kontrol')).toContainText('Vade tarihi fatura tarihinden önce');
  await expect(madde).not.toBeChecked();
  await expect(page.locator('#fa-onayla')).toBeDisabled();
  for (const kutu of await page.locator('#fa-kontrol [data-kontrol]').all()) await kutu.check();
  await expect(page.locator('#fa-onayla')).toBeEnabled();
  await (await bolumunuAc(alan('tarih'))).fill('2026-11-06');
  await kaydet(page, id);
  await expect(alan('vade_tarihi')).toHaveValue('2026-10-20');
});

test('bağlı ürünün adı satırda yazar; "Değiştir" benzemeyen üründe bir kez sorar', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const yanlis = urunEkle(db, 'MERCANOL SAC KREMI 50 ML');
  const dogru = urunEkle(db, 'ZORBALIN 500 MG 20 TABLET');
  const id = await faturaAc(page, eczam, { fatura_no: 'PRK-E2' }, [
    { urun_adi: 'ZORBALIN 500 MG 20 TB', ilac_id: yanlis }, { urun_adi: 'ZORBALIN 500 MG 20 TABLET', ilac_id: dogru }]);
  const bagli = () => db.prepare('SELECT ilac_id FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(id).map((k) => k.ilac_id);
  const satir = (i) => page.locator('#fa-kalemler tbody tr').nth(i);
  await expect(satir(0).locator('.fa-bagli-urun')).toHaveText('Bağlı ürün: MERCANOL SAC KREMI 50 ML');
  await expect(satir(1).locator('.fa-bagli-urun')).toHaveCount(0);
  for (const tema of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' });
    const axe = await new AxeBuilder({ page }).include('#fa-kalemler').withRules(['color-contrast']).analyze();
    expect(axe.violations.map((v) => `${tema} ${v.id}: ${v.nodes.map((x) => x.target).join(' ')}`)).toEqual([]);
  }

  // Doğru satırda yanlış ürün seçilir: vazgeçince bağ değişmez
  await satir(1).getByRole('button', { name: 'Değiştir' }).click();
  await page.locator('#fa-us-ara').fill('MERCANOL');
  await page.locator(`#fa-us-liste [data-urun="${yanlis}"]`).click();
  const soru = page.getByRole('alertdialog', { name: 'Ürün adları benzemiyor' });
  await expect(soru).toContainText('Faturada "ZORBALIN 500 MG 20 TABLET" yazıyor, seçtiğiniz ürün "MERCANOL SAC KREMI 50 ML".');
  await soru.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(soru).toHaveCount(0);
  expect(bagli()).toEqual([yanlis, dogru]);
  await page.locator('[data-kapat]').click();

  // Yanlış bağ düzeltilir: ad benzediği için sorulmaz
  await satir(0).getByRole('button', { name: 'Değiştir' }).click();
  await page.locator(`#fa-us-liste [data-urun="${dogru}"]`).click();
  await expect.poll(bagli).toEqual([dogru, dogru]);
  await expect(satir(0).locator('.fa-bagli-urun')).toHaveText('Bağlı ürün: ZORBALIN 500 MG 20 TABLET');

  // Benzemeyen ürün onaylanırsa bağlanır
  await satir(1).getByRole('button', { name: 'Değiştir' }).click();
  await page.locator('#fa-us-ara').fill('MERCANOL');
  await page.locator(`#fa-us-liste [data-urun="${yanlis}"]`).click();
  await soru.getByRole('button', { name: 'Evet, bağla' }).click();
  await expect.poll(bagli).toEqual([dogru, yanlis]);
});

test('yeni satırda kaydetmeden ürün seçilir; adı yazılıp bağ kaydedilir', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const urun = urunEkle(db, 'ZORBALIN 500 MG 20 TABLET');
  const id = await faturaAc(page, eczam, { fatura_no: 'PRK-E3' }, [{ urun_adi: 'ZORBALIN 500 MG 20 TABLET', ilac_id: urun }]);
  await page.locator('#fa-ekle').click();
  const yeni = page.locator('#fa-kalemler tbody tr').nth(1);
  await yeni.getByRole('button', { name: 'Ürün seç' }).click();
  await page.locator('#fa-us-ara').fill('ZORBALIN');
  await page.locator(`#fa-us-liste [data-urun="${urun}"]`).click();
  await expect(yeni.locator('[data-a=urun_adi]')).toHaveValue('ZORBALIN 500 MG 20 TABLET');
  await expect(yeni.locator('.badge.ok')).toHaveText('Katalog');
  await yeni.locator('[data-a=miktar]').fill('1');
  await yeni.locator('[data-a=birim_fiyat]').fill('50');
  await kaydet(page, id);
  expect(db.prepare('SELECT ilac_id FROM fatura_kalemleri WHERE fatura_id = ? AND sira = 2').get(id).ilac_id).toBe(urun);

  // Ad elle değişince bağ düşer, düğme geri gelir
  const ilk = page.locator('#fa-kalemler tbody tr').first();
  await ilk.locator('[data-a=urun_adi]').fill('BASKA BIR AD');
  await expect(ilk.getByRole('button', { name: 'Ürün seç' })).toBeVisible();
});

test('okunamadı düğmesi "Elle girilecek" yazan fotoğrafı da sayar ve listeler', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const id = Number(eczam.veritabani.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no) VALUES (1, 'foto', 'bekliyor', 'PRK-E4')").run().lastInsertRowid);
  await page.goto(`${eczam.base}/#faturalar`);
  const cip = page.locator('[data-fa-durum="okunamayan"]');
  await cip.click();
  await expect(cip).toHaveText('Okunamadı 1');
  await expect(page.locator(`#fa-liste-kart tr[data-id="${id}"]`)).toContainText('Elle girilecek');
});
