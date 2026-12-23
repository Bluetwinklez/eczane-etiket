// Kayıtlı faturayı düzeltirken eczacının yazdığı ne ise o kalmalı: ürün bağlamak ya da listeye dönmek yazılanı sessizce silmez, belge iskontosu borcu şişirmez.
const { test, expect, girisYap, bolumunuAc, kutuDegeri } = require('./yardimcilar');

async function faturaAc(page, eczam, baslik, kalemler) {
  await girisYap(page.request, eczam);
  const yanit = await page.request.post(eczam.base + '/api/faturalar/elle', { data: baslik });
  expect(yanit.status()).toBe(201);
  const { id } = await yanit.json();
  kalemler.forEach((k, i) => eczam.veritabani.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, barkod, miktar, birim_fiyat, tutar, kdv_orani, kdv_tutari, ilac_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, i + 1, k.ad, k.barkod || null, k.miktar, k.fiyat, k.tutar, k.kdv, k.kdvTutari, k.ilac || null));
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await expect(page.locator('#fa-form')).toBeVisible();
  await expect(page.locator('#fa-kontrol')).toContainText('Onaydan önce');
  return id;
}
const hucre = (page, satir, alan) => page.locator('#fa-kalemler tbody tr').nth(satir).locator(`[data-a=${alan}]`);
const yaz = async (page, satir, alan, deger) => {
  await hucre(page, satir, alan).fill(deger);
  await hucre(page, satir, alan).press('Tab');
};
const kaydet = async (page, id) => {
  const yanit = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(`/api/faturalar/${id}`));
  await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
  expect((await yanit).status()).toBe(200);
};

test('önerilen ürüne bağlamak kaydedilmemiş miktarı silmez', async ({ page, eczam }) => {
  const urun = eczam.veritabani.prepare("SELECT id, ad FROM ilaclar WHERE ad LIKE 'Aspirin%' LIMIT 1").get();
  const id = await faturaAc(page, eczam, { tedarikci_ad: 'Deneme Deposu', fatura_no: 'DUZ-2' }, [
    { ad: 'Aspirin 100 mg 30 tb', miktar: 4, fiyat: 25, tutar: 100, kdv: 10, kdvTutari: 10 }
  ]);
  await yaz(page, 0, 'miktar', '7');
  await (await bolumunuAc(page.locator('#fa-form [name=notlar]'))).fill('kapıda sayıldı');
  const yenile = page.waitForResponse((r) => r.request().method() === 'GET' && new RegExp(`/api/faturalar/${id}(\\?|$)`).test(r.url()));
  await page.locator(`#fa-kontrol [data-bagla][data-ilac-id="${urun.id}"]`).click();
  await yenile;
  await expect(page.locator('#fa-kalemler .badge.ok')).toHaveText('Katalog');
  await expect(hucre(page, 0, 'miktar')).toHaveValue('7');
  await expect(page.locator('#fa-form [name=notlar]')).toHaveValue('kapıda sayıldı');
  await kaydet(page, id);
  expect({ ...eczam.veritabani.prepare('SELECT miktar, tutar, ilac_id FROM fatura_kalemleri WHERE fatura_id = ?').get(id) }).toEqual({ miktar: 7, tutar: 175, ilac_id: urun.id });
});

test('kaydedilmemiş düzeltme varken listeye dönüş sorulur; değişiklik yoksa sorulmaz', async ({ page, eczam }) => {
  const id = await faturaAc(page, eczam, { tedarikci_ad: 'Deneme Deposu', fatura_no: 'DUZ-3' }, [
    { ad: 'Sentetik A', miktar: 10, fiyat: 20, tutar: 200, kdv: 10, kdvTutari: 20 }
  ]);
  await yaz(page, 0, 'miktar', '12');
  await page.locator('#fa-geri').click();
  await page.getByRole('button', { name: 'Faturada kal' }).click();
  await expect(hucre(page, 0, 'miktar')).toHaveValue('12');
  // Sayfa kapatılırken de yenilenirken de tarayıcı aynı soruyu sorar; "Vazgeç" yazılanı yerinde bırakır
  const [soru] = await Promise.all([page.waitForEvent('dialog'), page.close({ runBeforeUnload: true })]);
  expect(soru.type()).toBe('beforeunload');
  await soru.dismiss();
  await expect(hucre(page, 0, 'miktar')).toHaveValue('12');
  await kaydet(page, id);
  await expect(page.getByText('Fatura kaydedildi')).toBeVisible();
  await page.locator('#fa-geri').click();
  await expect(page.locator('#fa-liste-kart')).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('barkod düzeltilince satırın adı da yeni ürüne geçer', async ({ page, eczam }) => {
  const [eski, yeni] = ['Parol%', 'Cipralex%'].map((ad) => eczam.veritabani.prepare('SELECT id, ad, barkod FROM ilaclar WHERE ad LIKE ? LIMIT 1').get(ad));
  const id = await faturaAc(page, eczam, { tedarikci_ad: 'Deneme Deposu', fatura_no: 'DUZ-4' }, [
    { ad: eski.ad, barkod: eski.barkod, miktar: 1, fiyat: 20, tutar: 20, kdv: 10, kdvTutari: 2, ilac: eski.id },
    { ad: 'PAROL OKUNAN YAZI', barkod: eski.barkod, miktar: 1, fiyat: 20, tutar: 20, kdv: 10, kdvTutari: 2, ilac: eski.id }
  ]);
  await yaz(page, 0, 'barkod', yeni.barkod);
  await expect(hucre(page, 0, 'urun_adi')).toHaveValue(yeni.ad);
  await yaz(page, 1, 'barkod', yeni.barkod);
  await expect.poll(() => page.locator('#fa-kalemler tbody tr').nth(1).getAttribute('data-ilac')).toBe(String(yeni.id));
  await expect(hucre(page, 1, 'urun_adi')).toHaveValue('PAROL OKUNAN YAZI');
  await kaydet(page, id);
  expect({ ...eczam.veritabani.prepare('SELECT urun_adi, ilac_id FROM fatura_kalemleri WHERE fatura_id = ? AND sira = 1').get(id) }).toEqual({ urun_adi: yeni.ad, ilac_id: yeni.id });
});

test('belge iskontosu satırlardan doldurulan toplamdan düşülür ve alt toplam fark göstermez', async ({ page, eczam }) => {
  const id = await faturaAc(page, eczam, { tedarikci_ad: 'Deneme Deposu', fatura_no: 'DUZ-5' }, [
    { ad: 'Sentetik A', miktar: 10, fiyat: 20, tutar: 200, kdv: 10, kdvTutari: 20 }
  ]);
  await (await bolumunuAc(page.locator('#fa-form [name=iskonto]'))).fill('20');
  await page.locator('#fa-toplam-doldur').click();
  await kutuDegeri(page.locator('#fa-form [name=toplam]'), '198');
  await expect(page.locator('#fa-sabit-toplam')).toContainText('Fark yok');
  await kaydet(page, id);
  expect({ ...eczam.veritabani.prepare('SELECT kdv_haric, kdv, toplam FROM faturalar WHERE id = ?').get(id) }).toEqual({ kdv_haric: 180, kdv: 18, toplam: 198 });
});
