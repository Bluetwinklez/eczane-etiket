const { test, expect, girisYap } = require('./yardimcilar');

test('etiketler sayfasında toplu fiyat özet ve onaydan geçer, geri alınır', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const id = Number(vt.prepare("INSERT INTO ilaclar(ad,barkod,satis_fiyati) VALUES ('Sentetik onaylı','9900000066001',10)").run().lastInsertRowid);
  const fiyat = () => vt.prepare('SELECT satis_fiyati AS f FROM ilaclar WHERE id=?').get(id).f;
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#etiketler');
  const pencere = page.locator('.modal-backdrop').filter({ hasText: 'Toplu fiyat değişikliği' });
  const yukle = () => page.locator('#fl-dosya').setInputFiles({ name: 'sentetik.csv', mimeType: 'text/csv', buffer: Buffer.from('Barkod;PSF\n9900000066001;12,50\n') });

  await page.locator('#fl-kart > summary').click();
  // "Hemen uygula" isaretliyken de sorar; vazgecince fiyat degismez
  await page.locator('#fl-otomatik').check();
  await yukle();
  await expect(pencere).toContainText('1 ürünün satış fiyatı şimdi değişecek.');
  await expect(pencere).toContainText('En yüksek değişim: +2,50');
  await expect(pencere).toContainText('Sentetik onaylı: 10,00');
  await pencere.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(pencere).toHaveCount(0);
  expect(fiyat()).toBe(10);

  await page.locator('#fl-uygula').click();
  await expect(pencere).toBeVisible();
  expect(fiyat()).toBe(10);
  await pencere.getByRole('button', { name: 'Fiyatları değiştir' }).click();
  await expect.poll(fiyat).toBe(12.5);
  await page.locator('#fl-geri-al').click();
  await expect.poll(fiyat).toBe(10);
  await expect(page.locator('#fl-geri-al')).toHaveCount(0);
});

test('yüzdelik toplu fiyat sonucunda geri al düğmesi eski fiyatları döndürür', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const id = Number(vt.prepare("INSERT INTO ilaclar(ad,satis_fiyati,alis_fiyati,kategori) VALUES ('Sentetik yüzdelik',100,60,'Sentetik Yüzde')").run().lastInsertRowid);
  const fiyat = () => Object.values(vt.prepare('SELECT satis_fiyati, alis_fiyati FROM ilaclar WHERE id=?').get(id));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#ilaclar');
  await page.locator('#stok-diger > summary').click();
  await page.locator('#toplu-fiyat-btn').click();
  const form = page.locator('#tf-form');
  await form.locator('[name=hedef]').selectOption('kategori|Sentetik Yüzde');
  await form.locator('[name=alan]').selectOption('ikisi');
  const pencere = page.locator('.modal-backdrop').filter({ hasText: 'Toplu Fiyat Güncelleme' });
  await pencere.locator('[data-action=onizle]').click();
  await pencere.locator('[data-action=uygula]').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Tamam' }).click();

  await expect(pencere).toContainText('1 ürünün fiyatı güncellendi.');
  await expect(form).toBeHidden();
  await expect(pencere.locator('[data-action=uygula]')).toHaveCount(0);
  expect(fiyat()).toEqual([110, 66]);
  await pencere.locator('#tf-geri-al').click();
  await expect(pencere).toContainText('1 ürün eski fiyatına döndü');
  expect(fiyat()).toEqual([100, 60]);
  await expect(page.locator('#tf-geri-al')).toHaveCount(0);
  await pencere.getByRole('button', { name: 'Kapat', exact: true }).last().click();
  await expect(pencere).toHaveCount(0);
});
