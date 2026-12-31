// Dövizli fatura her yerde kendi parasıyla; ödenmemiş listesinde kalan borç; düzeltmeden sonra eski kontrol sonucu gösterilmez.
const { test, expect, girisYap } = require('./yardimcilar');
const hazirla = require('./yardimci-doviz-kalan');

test('liste, yan ayrıntı ve fatura ekranı EUR yazar; ödenmemiş toplamı kalanların toplamıdır', async ({ page, eczam }) => {
  const { odenen, avro } = hazirla(eczam.veritabani);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar`);
  const liste = page.locator('#fa-liste-kart');
  const satir = liste.locator(`tr[data-id="${avro}"]`);
  await expect(satir).toContainText('622,00 EUR');
  await expect(satir).not.toContainText('TL');
  await satir.locator('.fa-fatura-sec').click();
  const yan = page.locator('#fa-secili-detay');
  await expect(yan).toContainText('622,00 EUR');
  await expect(yan).not.toContainText(/\d TL/);

  await page.locator('#fa-suzgec-ac').click();
  await page.locator('[data-fa-odeme="odenmemis_vadeli"]').click();
  await expect(liste.locator(`tr[data-id="${odenen}"]`)).toContainText('Kalan 422,00 TL');
  await expect(liste.locator('.fa-liste-toplam')).toContainText('Kalan toplam 722,00 TL · 622,00 EUR');

  await page.goto(`${eczam.base}/#faturalar?fatura=${avro}`);
  const form = page.locator('#fa-form');
  await expect(form.locator('#fa-sabit-toplam')).toContainText('Faturada yazan: 622,00 EUR');
  await expect(form.locator('#fa-sabit-toplam')).toContainText('Hesaplanan: 622,00 EUR');
  await expect(form.locator('#fa-ozet')).toContainText('Toplam 622,00 EUR');
});

test('kaydedilmemiş düzeltme varken kontrol sonucu eski sayılır; geç gelen eski yanıt yeni kayda yazılmaz', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const { bekleyen } = hazirla(db);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${bekleyen}`);
  const kontrol = page.locator('#fa-kontrol');
  const eski = kontrol.locator('.fa-kontrol-eski');
  await expect(kontrol.locator('.fa-kontrol-baslik')).toBeVisible();
  await expect(eski).toBeHidden();
  const no = page.locator('#fa-form [name=fatura_no]');
  await no.fill('KLN-2X');
  await expect(eski).toBeVisible();
  await expect(eski).toHaveText('Kaydedince yeniden denetlenecek');
  await no.fill('KLN-2');
  await expect(eski).toBeHidden();

  // Kontrol yanıtı beklerken fatura başka yerde değişir: yanıt yeni kayda aittir, ekran güncel faturayı açar
  let birak;
  const bekle = new Promise((c) => { birak = c; });
  let ilk = true;
  await page.route('**/api/faturalar/*/kontrol', async (route) => {
    if (ilk) { ilk = false; await bekle; }
    await route.continue();
  });
  await page.goto('about:blank');
  await page.goto(`${eczam.base}/#faturalar?fatura=${bekleyen}`);
  await expect(no).toHaveValue('KLN-2');
  db.prepare("UPDATE faturalar SET fatura_no = 'KLN-2Y', revizyon = revizyon + 1 WHERE id = ?").run(bekleyen);
  birak();
  await expect(no).toHaveValue('KLN-2Y');
  await expect(kontrol.locator('.fa-kontrol-baslik')).toBeVisible();
});
