// Yedekleme ekranı: yedek Eczam bilgisayarındaki klasörden seçilir, bozuk dosya açıklanır, şifreli yedek geri yüklenir.
const AxeBuilder = require('@axe-core/playwright').default;
const { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test, expect, girisYap } = require('./yardimcilar');
const { sifrele } = require('../server/bulutYedek');

const SIFRE = 'sentetik-deneme-sifresi';

for (const genislik of [390, 1024]) {
  test(`büyük yedek bilgisayardan seçilip geri yüklenir (${genislik} px)`, async ({ page, eczam }) => {
    test.slow();
    const kok = realpathSync.native(mkdtempSync(join(tmpdir(), 'eczam-e2e-yedek-')));
    const oncekiKok = process.env.ECZAM_TARAMA_KOKLERI;
    process.env.ECZAM_TARAMA_KOKLERI = kok;
    const hatalar = [];
    page.on('pageerror', (e) => hatalar.push(e.message));
    try {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width: genislik, height: 844 });
      await girisYap(page.request, eczam);
      const metin = await (await page.request.get(eczam.base + '/api/yedekleme/export')).text();
      const klasor = join(kok, 'Yedek <b>klasörü');
      try {
        mkdirSync(klasor);
      } catch {
        mkdirSync(join(kok, 'Yedek klasörü')); // Windows dosya adında < kabul etmez
      }
      const alt = require('node:fs').readdirSync(kok)[0];
      writeFileSync(join(kok, alt, 'yarim.json'), metin.slice(0, -50));
      writeFileSync(join(kok, alt, 'tam.eczam'), sifrele(metin, SIFRE));
      writeFileSync(join(kok, alt, 'notlar.txt'), 'yedek değil');
      eczam.veritabani.prepare("INSERT INTO duyurular (baslik) VALUES ('Yedekten sonra')").run();
      const eklenen = () => eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM duyurular WHERE baslik = 'Yedekten sonra'").get().n;

      const ayar = page.waitForResponse((r) => r.url().endsWith('/api/yedekleme/otomatik/ayar'));
      await page.goto(eczam.base + '/#yedekleme');
      await ayar;
      await expect(page.locator('#oto-sifre')).toContainText('web\\.env');
      await expect(page.locator('#oto-sifre')).toContainText('kaybolursa şifreli yedekler bir daha açılamaz');
      await expect(page.locator('#oto-sifre')).toContainText('eski yedekler eski şifreyle açılır');
      await expect(page.locator('#oto-sifre input')).toHaveCount(0);

      // Klavyeyle açılır; klasör gezilir, yalnızca yedek dosyaları görünür
      const kokler = page.waitForResponse((r) => r.url().includes('/yerel/secenekler'));
      await page.locator('#yedek-sunucu > summary').focus();
      await page.keyboard.press('Enter');
      expect((await kokler).status()).toBe(200);
      const liste = page.locator('#yedek-sunucu-liste');
      await liste.locator('[data-girdi]').first().click();
      await liste.getByRole('button', { name: alt }).click();
      await expect(liste.getByRole('button', { name: 'yarim.json' })).toBeVisible();
      await expect(liste).not.toContainText('notlar.txt');
      expect(await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      const erisim = await new AxeBuilder({ page }).include('#yedek-sunucu').include('#oto-sifre').analyze();
      expect(erisim.violations.map((v) => v.id)).toEqual([]);

      const yukle = async () => {
        const yanit = page.waitForResponse((r) => r.url().includes('/api/yedekleme/import-sunucu'), { timeout: 90000 });
        await page.locator('#yedek-yukle-btn').click();
        const onay = page.getByRole('alertdialog');
        await expect(onay).toContainText('güvenlik yedeği alınır');
        await onay.getByRole('button', { name: 'Geri yükle' }).click();
        return (await yanit).status();
      };
      const sonuc = page.locator('#yedek-yukle-sonuc');
      await liste.getByRole('button', { name: 'yarim.json' }).click();
      await expect(page.locator('#yedek-sunucu-secilen')).toHaveText('Seçilen yedek: yarim.json');
      expect(await yukle()).toBe(400);
      await expect(sonuc).toContainText('bozuk ya da yarım kalmış');
      await expect(sonuc).toContainText('Mevcut veri değiştirilmedi');
      expect(eklenen()).toBe(1);

      await liste.getByRole('button', { name: 'tam.eczam' }).click();
      await page.locator('#yedek-sifre').fill('yanlis-sifre');
      expect(await yukle()).toBe(400);
      await expect(sonuc).toContainText('Şifre yanlış ya da dosya bozuk');
      expect(eklenen()).toBe(1);

      await page.locator('#yedek-sifre').fill(SIFRE);
      expect(await yukle()).toBe(200);
      await expect(sonuc).toContainText('Yedek geri yüklendi');
      await expect(sonuc).toContainText('eczanem-otomatik-');
      await expect(page.locator('#yedek-sifre')).toHaveValue('');
      await expect(page.locator('#yedek-sunucu-secilen')).toBeHidden();
      expect(eklenen()).toBe(0);
      expect(hatalar).toEqual([]);
    } finally {
      if (oncekiKok === undefined) delete process.env.ECZAM_TARAMA_KOKLERI;
      else process.env.ECZAM_TARAMA_KOKLERI = oncekiKok;
      rmSync(kok, { recursive: true, force: true });
    }
  });
}
