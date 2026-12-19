const { test, expect, girisYap } = require('./yardimcilar');

test('Ctrl+K ve üst arama aynı paleti açar, ok tuşu ve Enter ile sayfaya gider', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  const ustArama = page.locator('#ez-top-search');
  await ustArama.click();
  const dialog = page.getByRole('dialog', { name: 'Komut paleti' });
  const arama = dialog.getByRole('combobox', { name: 'Sayfa veya araç ara' });
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(arama).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Kapat' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByLabel('Komut türü')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(arama).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(ustArama).toBeFocused();

  await page.keyboard.press('Control+k');
  await arama.fill('stok');
  await expect(dialog.getByRole('option', { name: /Stok Hareketleri/ })).toBeVisible();
  await expect(arama).toHaveAttribute('aria-activedescendant', 'cp-secenek-0');
  await arama.press('ArrowDown');
  await expect(arama).toHaveAttribute('aria-activedescendant', 'cp-secenek-1');
  await arama.press('ArrowUp');
  await arama.fill('stok hareketleri');
  await expect(dialog.getByRole('option', { name: /Stok ve Miat/ })).toHaveCount(0);
  await expect(arama).toHaveAttribute('aria-activedescendant', 'cp-secenek-0');
  await arama.press('Enter');
  await expect(page).toHaveURL(/#stok$/);
  await expect(dialog).toHaveCount(0);
});

test('kasiyer paletten onaylı komutları süzer ve yerel görev formundan kayıt açar', async ({ page, eczam }) => {
  eczam.veritabani.prepare("UPDATE kullanicilar SET rol = 'kasiyer' WHERE kullanici_adi = 'admin'").run();
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await page.locator('#ez-top-search').click();
  const dialog = page.getByRole('dialog', { name: 'Komut paleti' });
  const filtre = dialog.getByLabel('Komut türü');
  await expect(filtre).toBeVisible();
  await filtre.selectOption('okuma');
  await expect(dialog.getByRole('option', { name: /Kritik stok listesi/ })).toBeVisible();
  await expect(dialog.getByRole('option', { name: /Görev ekle/ })).toHaveCount(0);
  await filtre.selectOption('yazma');
  await expect(dialog.getByRole('option', { name: /Görev ekle.*Onaylı işlem/ })).toBeVisible();
  await expect(dialog.getByRole('option', { name: /Gider kaydı ekle|Kritik stok listesi/ })).toHaveCount(0);
  await dialog.getByRole('option', { name: /Görev ekle/ }).click();
  await dialog.getByLabel('Görev başlığı').fill('Raf kontrolü');
  const gorev = () => eczam.veritabani.prepare("SELECT oncelik FROM gorevler WHERE baslik = 'Raf kontrolü'").get();
  await dialog.getByRole('button', { name: 'Önizle' }).click();
  await expect(dialog.getByRole('heading', { name: 'Sonra', exact: true })).toBeVisible();
  expect(gorev()).toBeUndefined();
  await dialog.getByRole('button', { name: 'Onayla' }).click();
  await expect(dialog.getByRole('heading', { name: 'İşlem uygulandı' })).toBeVisible();
  expect(gorev()?.oncelik).toBe('orta');
});

test('okuma sonucu paletin içinde gösterilir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await page.locator('#ez-top-search').click();
  const dialog = page.getByRole('dialog', { name: 'Komut paleti' });
  const arama = dialog.getByRole('combobox', { name: 'Sayfa veya araç ara' });
  await arama.fill('stok uyarı özeti');
  await expect(dialog.getByRole('option', { name: /Stok uyarı özeti/ })).toBeVisible();
  await arama.press('Enter');
  await expect(dialog.getByRole('heading', { name: 'Stok uyarı özeti' })).toBeVisible();
  await expect(dialog.getByText('Kritik stok', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#anasayfa$/);
});

test('ekran kilitlenince açık palet kapanır ve kilit altında yeniden açılmaz', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await page.locator('#ez-top-search').click();
  const dialog = page.getByRole('dialog', { name: 'Komut paleti' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Control+Shift+l');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Ekran kilitli' })).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(dialog).toHaveCount(0);
});

test('gider önizlemesinden vazgeçmek veri yazmaz, onaylamak tek kayıt ekler', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  await page.locator('#ez-top-search').click();
  const dialog = page.getByRole('dialog', { name: 'Komut paleti' });
  const arama = dialog.getByRole('combobox', { name: 'Sayfa veya araç ara' });
  const say = () => eczam.veritabani.prepare("SELECT COUNT(*) AS adet FROM giderler WHERE aciklama = 'Palet denemesi'").get().adet;
  const once = say();
  async function onizle() {
    await arama.fill('gider kaydı ekle');
    await expect(dialog.getByRole('option', { name: /Gider kaydı ekle/ })).toBeVisible();
    await arama.press('Enter');
    await dialog.getByLabel('Kategori').selectOption('diger');
    await dialog.getByLabel('Tutar (TL)', { exact: true }).fill('37');
    await dialog.getByLabel('Açıklama (isteğe bağlı)', { exact: true }).fill('Palet denemesi');
    await dialog.getByRole('button', { name: 'Önizle' }).click();
    await expect(dialog.getByRole('heading', { name: 'Önce', exact: true })).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Sonra', exact: true })).toBeVisible();
    await expect(dialog.getByText('Palet denemesi', { exact: true })).toBeVisible();
  }
  await onizle();
  expect(say()).toBe(once);
  await dialog.getByRole('button', { name: 'Vazgeç' }).click();
  expect(say()).toBe(once);
  await onizle();
  await dialog.getByRole('button', { name: 'Onayla' }).click();
  await expect(dialog.getByRole('heading', { name: 'İşlem uygulandı' })).toBeVisible();
  expect(say()).toBe(once + 1);
});

test('onaylı etiket raf önizlemesine gelir ve mevcut düğmeyle temizlenir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const urun = eczam.veritabani.prepare('SELECT id, ad FROM ilaclar ORDER BY id LIMIT 1').get();
  await page.goto(eczam.base + '/#anasayfa');
  await page.locator('#ez-top-search').click();
  const dialog = page.getByRole('dialog', { name: 'Komut paleti' });
  const arama = dialog.getByRole('combobox', { name: 'Sayfa veya araç ara' });
  await arama.fill('etiket kuyruğuna ekle');
  await expect(dialog.getByRole('option', { name: /Etiket kuyruğuna ekle/ })).toBeVisible();
  await arama.press('Enter');
  await dialog.getByLabel('Ürün numarası', { exact: true }).fill(String(urun.id));
  await dialog.getByLabel('Eklenecek etiket adedi', { exact: true }).fill('2');
  await dialog.getByRole('button', { name: 'Önizle' }).click();
  await expect(dialog.getByText(urun.ad, { exact: true })).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Onayla' }).click();
  await expect(dialog.getByRole('heading', { name: 'İşlem uygulandı' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto(eczam.base + '/#etiketler');
  await expect(page.locator('#et-sayac')).toHaveText('2 etiket');
  await expect(page.locator('#etiket-sayfa .raf-ad')).toHaveText([urun.ad, urun.ad]);
  await page.getByRole('button', { name: 'Seçimi temizle' }).click();
  await expect(page.locator('#et-sayac')).toHaveText('0 etiket');
  await page.reload();
  await expect(page.locator('#et-sayac')).toHaveText('0 etiket');
});

