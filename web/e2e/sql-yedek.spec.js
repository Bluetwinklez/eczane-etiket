// SQL Server yedeği: gerçek .bak dosyası ekrandan yüklenir, tablolar önizlenir, ürün tablosunun
// satırları okunur ve kuru çalıştırma hiçbir kayıt yazmadan sonuç verir.
const AxeBuilder = require('@axe-core/playwright').default;
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const { test, expect, girisYap } = require('./yardimcilar');

const yedek = () => ({
  name: 'eski-program.bak', mimeType: 'application/octet-stream',
  buffer: gunzipSync(readFileSync(join(__dirname, '..', 'tests', 'fixtures', 'sql-yedek', 'tam.bak.gz')))
});
// Önerilen üç tablonun (STOK, CARI, TEDARIKCI) satırları kendiliğinden ve sırayla okunur
const otomatikOkuma = (page) => {
  let okunan = 0;
  return page.waitForResponse((r) => r.url().includes('/yedek/hazirla') && ++okunan === 3, { timeout: 60000 });
};

test('SQL Server yedeği yükle, tabloyu seç, satırları oku, kuru çalıştır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
  const once = eczam.veritabani.prepare('SELECT COUNT(*) n FROM ilaclar').get().n;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#veri-tasima');
  const okuma = otomatikOkuma(page);
  const analiz = page.waitForResponse((r) => r.url().includes('/api/veri-tasima/analiz'));
  await page.locator('#vt-dosya').setInputFiles(yedek());
  expect((await analiz).status()).toBe(200);
  await expect(page.locator('#vt-govde')).toContainText('"EczaneOrnek" veritabanı, yedek tarihi 22.12.2026');
  const kart = page.locator('[data-tablo]').filter({ hasText: 'EczaneOrnek › dbo.STOK' });
  await expect(kart).toContainText('11.877 satır');
  await expect(kart).toContainText('ÖRNEK ÜRÜN ŞĞİıçö 1 MG');
  expect(await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

  // Önerilen tablo seçili gelir, satırları kendiliğinden okunur
  expect((await okuma).status()).toBe(200);
  await expect(kart.locator('[data-onerilen]')).toHaveText('önerilen');
  await expect(kart.locator('[data-tur]')).toHaveValue('urun');
  await expect(kart.locator('[data-kolon="2"]')).toHaveValue('ad'); // URUNADI; ACIKLAMA değil
  await expect(kart.locator('[data-kolon="3"]')).toHaveValue('stok'); // STOKMIKTAR
  await expect(kart.locator('[data-sql-hazirla]')).toHaveCount(0);
  await expect(kart.locator('[data-okuma-uyari]')).toContainText('KARMA');
  await expect(kart.locator('[data-onizleme]')).toContainText('Kuru çalıştırma');

  const kuru = page.waitForResponse((r) => r.url().includes('/kuru-calistir'));
  await page.locator('#vt-kuru').click();
  expect((await kuru).status()).toBe(200);
  await expect(page.locator('.modal, [role=dialog]').last()).toContainText('EczaneOrnek › dbo.STOK');
  expect(eczam.veritabani.prepare('SELECT COUNT(*) n FROM ilaclar').get().n).toBe(once);
  expect(hatalar).toEqual([]);
});

test('çok tablolu yedek: arama, pasif kayıtları ayırma, tablo ekleme ve zorunlu deneme', async ({ page, eczam }) => {
  test.slow();
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
  const once = eczam.veritabani.prepare('SELECT COUNT(*) n FROM ilaclar').get().n;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#veri-tasima');
  const okuma = otomatikOkuma(page);
  await page.locator('#vt-dosya').setInputFiles(yedek());
  expect((await okuma).status()).toBe(200);
  const kart = page.locator('[data-tablo]').filter({ hasText: 'EczaneOrnek › dbo.STOK' });
  const cari = page.locator('[data-tablo]').filter({ hasText: 'EczaneOrnek › dbo.CARI' });
  await expect(kart.locator('[data-bayraklar]')).toBeVisible();
  await expect(cari.locator('[data-onerilen]')).toBeVisible();
  await expect(cari.locator('[data-onizleme]')).toContainText('Kuru çalıştırma');

  // Boş tablolar kapalıdır; arama sütun adında da arar ve ilgili grubu açar
  const bos = page.locator('[data-grup="bos"]');
  await expect(bos).not.toHaveAttribute('open', '');
  await page.locator('#vt-ara').fill('bostablo');
  await expect(bos.locator('[data-tablo]')).toBeVisible();
  await expect(kart).toBeHidden();
  await expect(page.locator('#vt-ara-durum')).toHaveText('1 tablo bulundu.');
  await page.locator('#vt-ara').fill('SATIŞFİYATI');
  await expect(kart).toBeVisible();
  await expect(cari).toBeHidden();
  await page.locator('#vt-ara').fill('');
  await expect(cari).toBeVisible();
  await expect(bos).not.toHaveAttribute('open', '');

  // Pasif satırlar klavyeyle dışarıda bırakılır; sayı ekranda yazar
  const kutu = kart.locator('[data-haric]').first();
  await expect(kart.locator('[data-bayraklar]')).toContainText(/AKTIF = .+ olan [\d.]+ satırı aktarma/);
  const suz = page.waitForResponse((r) => r.url().includes('/veri-tasima/onizle') && r.request().postDataJSON().haric?.length === 1);
  await kutu.focus();
  await page.keyboard.press('Space');
  expect((await suz).status()).toBe(200);

  // Başka tablo ekleme: bağlantı sütunu değerlerden önerilir, eşleşmeyen satır sayısı görünür
  await kart.locator('[data-birlestir] summary').focus();
  await page.keyboard.press('Enter');
  const ekSec = kart.locator('[data-ek-tablo]');
  const ekId = await ekSec.locator('option').filter({ hasText: 'SATIRSIKI' }).getAttribute('value');
  const oner = page.waitForResponse((r) => r.url().includes('/birlestir/oner'));
  await ekSec.selectOption(ekId);
  expect((await oner).status()).toBe(200);
  await expect(kart.locator('[data-ek-durum]')).toContainText('Öneri: ');
  await kart.locator('[data-ek-sutun]').selectOption({ label: 'BARKOD' });
  await kart.locator('[data-ek-karsi]').selectOption({ label: 'KOD' });
  const birlestir = page.waitForResponse((r) => r.url().endsWith('/veri-tasima/birlestir'));
  await kart.locator('[data-ek-birlestir]').click();
  expect((await birlestir).status()).toBe(200);
  await expect(kart.locator('[data-bagli]')).toContainText(/[\d.]+ satır eşleşti, [\d.]+ satırın karşılığı yok/);
  await expect(kart.locator('[data-haric]').first()).toBeChecked();
  await expect(kart.locator('[data-onizleme]')).toContainText(/Kuru çalıştırma: [1-9][\d.]* yeni/);
  expect(await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  for (const tema of ['light', 'dark']) {
    await page.locator('html').evaluate((el, t) => { el.dataset.theme = t; }, tema);
    const erisim = await new AxeBuilder({ page }).include('#vt-govde').withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(erisim.violations.map((v) => [v.id, v.nodes[0].html])).toEqual([]);
  }

  // Aktarım düğmesi önce deneme sonucunu gösterir; vazgeçince hiçbir şey yazılmaz
  const deneme = page.waitForResponse((r) => r.url().includes('/kuru-calistir'));
  await page.locator('#vt-aktar').click();
  const istek = (await deneme).request().postDataJSON();
  expect(istek.islemler.find((i) => i.tur === 'urun').haric).toHaveLength(1);
  const onay = page.locator('.modal').filter({ hasText: 'Veri aktarımını başlat' });
  await expect(onay.locator('[data-deneme]')).toContainText('Deneme sonucu');
  await expect(onay.locator('[data-deneme]')).toContainText('Müşteri');
  expect(await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await onay.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(onay).toHaveCount(0);

  const kaldir = page.waitForResponse((r) => r.url().endsWith('/veri-tasima/birlestir'));
  await kart.locator('[data-ek-kaldir]').click();
  expect((await kaldir).status()).toBe(200);
  await expect(kart.locator('[data-bagli]')).toHaveCount(0);
  expect(eczam.veritabani.prepare('SELECT COUNT(*) n FROM ilaclar').get().n).toBe(once);
  expect(hatalar).toEqual([]);
});
