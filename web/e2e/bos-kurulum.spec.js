/* global window, document */
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const net = require('node:net');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test, expect, girisYap } = require('./yardimcilar');

async function bosPort() {
  const sunucu = net.createServer().listen(0, '127.0.0.1');
  await once(sunucu, 'listening');
  const { port } = sunucu.address();
  await new Promise((bitti) => sunucu.close(bitti));
  return port;
}

test('boş veritabanında ilk açılış: varsayılan girişle tek boş şube, bütün sayfalar hatasız açılır', async ({ page }) => {
  test.setTimeout(150000);
  const dizin = mkdtempSync(join(tmpdir(), 'eczam-bos-e2e-'));
  const port = await bosPort();
  const env = {
    ...process.env, PORT: String(port), ECZANEM_DB_PATH: join(dizin, 'eczane.db'), ECZAM_ORNEK_VERI: '0', ECZAM_HTTPS: '0',
    ECZANEM_OTOMATIK_YEDEK: '0', ECZANEM_GUN_SONU: '0', ECZANEM_YEDEK_DIZINI: join(dizin, 'yedekler')
  };
  delete env.ECZAM_DEMO;
  const sunucu = spawn(process.execPath, ['server/index.js'], { cwd: join(__dirname, '..'), env, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  try {
    await expect.poll(() => fetch(base + '/api/health').then((y) => y.status, () => 0), { timeout: 20000 }).toBe(200);
    const giris = await page.request.post(base + '/api/auth/login', { data: { kullanici_adi: 'admin', sifre: 'admin123' } });
    expect(giris.status()).toBe(200);
    expect((await page.request.post(base + '/api/auth/sifre-degistir', { data: { mevcut_sifre: 'admin123', yeni_sifre: 'BosKurulum2026!' } })).status()).toBe(200);
    expect(await (await page.request.get(base + '/api/subeler')).json()).toMatchObject([{ ad: 'Merkez Eczane', adres: null }]);
    for (const yol of ['/api/ilaclar', '/api/musteriler', '/api/tedarikciler']) {
      expect(JSON.stringify(await (await page.request.get(base + yol)).json())).not.toMatch(/Parol|Ahmet|Selçuk/);
    }

    const hatalar = [];
    let sayfa = 'ilk';
    page.on('pageerror', (e) => hatalar.push(`${sayfa}: ${e.message}`));
    page.on('response', (y) => { if (y.status() >= 500) hatalar.push(`${sayfa}: ${y.status()} ${y.url()}`); });
    await page.goto(base + '/#anasayfa');
    await expect(page.getByText('Kurulumu tamamlayın')).toBeVisible();
    const sayfalar = await page.locator('#nav a[data-key], #nav-diger a[data-key]').evaluateAll((l) => [...new Set(l.map((a) => a.dataset.key))]);
    expect(sayfalar.length).toBeGreaterThan(30);
    for (const key of sayfalar) {
      sayfa = key;
      await page.evaluate((k) => { window.location.hash = k; }, key);
      await page.waitForLoadState('networkidle');
      const metin = await page.locator('#content').innerText();
      if (/undefined|NaN|\[object|Bir hata oluştu|Sayfa yüklenemedi/.test(metin)) hatalar.push(`${key}: ${metin.slice(0, 200)}`);
    }
    sayfa = 'mobil';
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + '/mobil/');
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/undefined|NaN|\[object/);
    expect(hatalar).toEqual([]);
  } finally {
    sunucu.kill();
    if (sunucu.exitCode === null) await once(sunucu, 'exit');
    rmSync(dizin, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('örnek verileri kaldır: liste ve sayılar gösterilir, onayla silinir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  eczam.veritabani.prepare("UPDATE musteriler SET telefon = '05320000000' WHERE id = 1").run();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#sistem?bolum=bakim');
  const liste = page.waitForResponse((y) => y.url().endsWith('/api/sistem/ornek-veri'));
  await page.locator('#ornek-veri-bak').click();
  await liste;
  const pencere = page.getByRole('dialog', { name: 'Örnek verileri kaldır' });
  await expect(pencere).toContainText('16 ürün (stoklarıyla), 1 müşteri, 2 depo');
  await expect(pencere).toContainText('Kullanılmış, kaldırılmadı');
  await expect(pencere).toContainText('Ahmet Yılmaz — bilgileri değiştirilmiş');
  await expect(pencere.getByRole('button', { name: 'Vazgeç' })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const silme = page.waitForResponse((y) => y.url().endsWith('/api/sistem/ornek-veri/kaldir'));
  await pencere.getByRole('button', { name: /kaydı sil/ }).click();
  expect((await silme).status()).toBe(200);
  await expect(pencere).toHaveCount(0);
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM ilaclar').get().n).toBe(0);
  expect(eczam.veritabani.prepare('SELECT ad_soyad FROM musteriler').all().map((m) => m.ad_soyad)).toEqual(['Ahmet Yılmaz']);
});
