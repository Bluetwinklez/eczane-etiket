/* global UI -- page.evaluate tarayıcıda çalışır */
const { test, expect, girisYap } = require('./yardimcilar');
const { yerelGun } = require('../server/zaman');

test('Gider silme onayı odak ve klavye desteğiyle uygulama içinde açılır', async ({ page, eczam }) => {
  const tarayiciKutulari = [];
  page.on('dialog', async (kutu) => {
    tarayiciKutulari.push(kutu.type());
    await kutu.dismiss();
  });
  await girisYap(page.request, eczam);
  const kayit = await page.request.post(eczam.base + '/api/giderler', {
    data: { tarih: yerelGun(), kategori: 'diger', aciklama: 'Deneme Gider 1', tutar: 100 }
  });
  expect(kayit.status()).toBe(201);
  await page.goto(eczam.base + '/#giderler');
  const satir = page.getByRole('row', { name: /Deneme Gider 1/ });
  const sil = satir.getByRole('button', { name: 'Sil', exact: true });
  const pencere = page.getByRole('alertdialog', { name: 'Onay' });
  const vazgec = pencere.getByRole('button', { name: 'Vazgeç' });

  await sil.click();
  await expect(pencere).toContainText('Bu gider kaydı silinsin mi?');
  await expect(vazgec).toBeFocused();
  await vazgec.click();
  await expect(pencere).toHaveCount(0);
  await expect(satir).toBeVisible();
  await expect(sil).toBeFocused();

  await sil.click();
  await page.keyboard.press('Escape');
  await expect(pencere).toHaveCount(0);
  await expect(sil).toBeFocused();

  await sil.click();
  await page.keyboard.press('Enter');
  await expect(pencere).toHaveCount(0);
  await expect(sil).toBeFocused();
  await expect(satir).toBeVisible();

  await sil.click();
  await pencere.getByRole('button', { name: 'Sil', exact: true }).click();
  await expect(satir).toHaveCount(0);
  expect(tarayiciKutulari).toEqual([]);
});

test('Bilgi ve metin pencereleri Enter, Esc ve çok satırlı girişle çalışır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#giderler');
  const yeniGider = page.locator('#yeni-gider-btn');
  await yeniGider.focus();
  const pencere = page.getByRole('alertdialog');

  const bilgi = page.evaluate(() => UI.bilgi('Deneme <etiket>', { baslik: 'Deneme Bilgisi' }));
  await expect(pencere).toHaveAccessibleName('Deneme Bilgisi');
  await expect(pencere).toHaveAccessibleDescription('Deneme <etiket>');
  await expect(pencere.getByRole('button', { name: 'Tamam' })).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await bilgi).toBeUndefined();
  await expect(yeniGider).toBeFocused();

  const iptal = page.evaluate(() => UI.sor('Deneme sorusu', { varsayilan: 'Deneme 1', yerTutucu: 'Yanıt yazın' }));
  await expect(pencere.getByPlaceholder('Yanıt yazın')).toHaveValue('Deneme 1');
  await page.keyboard.press('Escape');
  expect(await iptal).toBeNull();
  await expect(yeniGider).toBeFocused();

  const metin = page.evaluate(() => UI.sor('Deneme satırları', { varsayilan: 'Deneme 1\nDeneme 2' }));
  const alan = pencere.getByRole('textbox', { name: 'Yanıt' });
  await expect(alan).toHaveValue('Deneme 1\nDeneme 2');
  await alan.press('End');
  await alan.press('Enter');
  await expect(pencere).toBeVisible();
  await alan.fill('Deneme 3\nDeneme 4');
  await pencere.getByRole('button', { name: 'Tamam' }).click();
  expect(await metin).toBe('Deneme 3\nDeneme 4');
  await expect(yeniGider).toBeFocused();
});

test('Dar ekranda hızlı satışın üzerindeki metin penceresi kullanılabilir', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  await page.locator('#pos-arama').waitFor();
  await page.keyboard.press('F9');
  const hizliSatis = page.getByRole('dialog', { name: 'Hızlı satış' });
  const kapat = hizliSatis.getByRole('button', { name: 'Kapat' });
  await kapat.focus();
  const sonuc = page.evaluate(() => UI.sor('Deneme metni', { varsayilan: 'Deneme 1' }));
  const pencere = page.getByRole('alertdialog');
  const onay = pencere.getByRole('button', { name: 'Tamam' });
  await onay.click({ trial: true });
  await page.keyboard.press('F9');
  await expect(hizliSatis).toBeVisible();
  await onay.click();
  expect(await sonuc).toBe('Deneme 1');
  await expect(kapat).toBeFocused();
});
