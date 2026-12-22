// SQL Server yedeği: gerçek .bak dosyası ekrandan yüklenir, tablolar önizlenir, ürün tablosunun
// satırları okunur ve kuru çalıştırma hiçbir kayıt yazmadan sonuç verir.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const { test, expect, girisYap } = require('./yardimcilar');

test('SQL Server yedeği yükle, tabloyu seç, satırları oku, kuru çalıştır', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
  const once = eczam.veritabani.prepare('SELECT COUNT(*) n FROM ilaclar').get().n;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#veri-tasima');
  const analiz = page.waitForResponse((r) => r.url().includes('/api/veri-tasima/analiz'));
  await page.locator('#vt-dosya').setInputFiles({
    name: 'eski-program.bak', mimeType: 'application/octet-stream',
    buffer: gunzipSync(readFileSync(join(__dirname, '..', 'tests', 'fixtures', 'sql-yedek', 'tam.bak.gz')))
  });
  expect((await analiz).status()).toBe(200);
  await expect(page.locator('#vt-govde')).toContainText('"EczaneOrnek" veritabanı, yedek tarihi 22.12.2026');
  const kart = page.locator('[data-tablo]').filter({ hasText: 'EczaneOrnek › dbo.STOK' });
  await expect(kart).toContainText('11.877 satır');
  await expect(kart).toContainText('ÖRNEK ÜRÜN ŞĞİıçö 1 MG');
  expect(await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

  await kart.locator('[data-tur]').selectOption('urun');
  const hazirla = page.waitForResponse((r) => r.url().includes('/yedek/hazirla'));
  await kart.locator('[data-sql-hazirla] button').focus();
  await page.keyboard.press('Enter');
  expect((await hazirla).status()).toBe(200);
  await expect(kart.locator('[data-okuma-uyari]')).toContainText('KARMA');
  await expect(kart.locator('[data-onizleme]')).toContainText('Kuru çalıştırma');

  const kuru = page.waitForResponse((r) => r.url().includes('/kuru-calistir'));
  await page.locator('#vt-kuru').click();
  expect((await kuru).status()).toBe(200);
  await expect(page.locator('.modal, [role=dialog]').last()).toContainText('EczaneOrnek › dbo.STOK');
  expect(eczam.veritabani.prepare('SELECT COUNT(*) n FROM ilaclar').get().n).toBe(once);
  expect(hatalar).toEqual([]);
});
