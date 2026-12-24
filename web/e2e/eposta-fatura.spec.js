/* global document, innerWidth -- page.evaluate içinde tarayıcıda çalışır */
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap } = require('./yardimcilar');
const { sahteImapBaslat, eposta, ek } = require('../tests/sahteImap');
const { testSertifikasiAyarla, MESAJLAR } = require('../server/imapIstemci');

// Kontrast, tema geçişinin ara renginde değil son renginde ölçülür.
test.use({ reducedMotion: 'reduce' });

const SIFRE = randomBytes(12).toString('hex');
let posta;
test.beforeEach(async () => {
  process.env.ECZAM_EPOSTA_SIFRE = SIFRE;
  posta = await sahteImapBaslat({ sifre: SIFRE });
  testSertifikasiAyarla(posta.ca);
});
test.afterEach(async () => {
  delete process.env.ECZAM_EPOSTA_SIFRE;
  testSertifikasiAyarla(null);
  await posta.kapat();
});

const yanit = (page, yol, yontem) => page.waitForResponse((r) => r.url().endsWith('/api/faturalar/eposta' + yol) && r.request().method() === yontem);

test('390 px ve klavyeyle e-posta ayarı: bağlantı denemesi, kaydetme, denetim ve gelen fatura', async ({ page, eczam }) => {
  test.setTimeout(90000);
  const xml = readFileSync(join(__dirname, '..', 'tests', 'ornekler', 'e-fatura-ornek.xml'));
  posta.iletiler.set(1, eposta('fatura@depo-ornek.test', [ek('fatura.xml', xml), ek('bozuk.xml', '<a><img src=x onerror=alert(1)></a>')]));
  posta.iletiler.set(2, eposta('kotu@baska.test', [ek('fatura.xml', xml)]));
  const hatalar = [];
  page.on('pageerror', (err) => hatalar.push(err.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#sistem?bolum=baglantilar');
  const kart = page.locator('#fatura-eposta');
  await expect(kart).toBeVisible();
  await expect(kart).toContainText('Gönderen adresi taklit edilebilir.');
  await expect(kart.locator('[data-eposta-sifre]')).toContainText('Tanımlı');
  await expect(kart.getByLabel('E-postadan fatura almayı aç')).not.toBeChecked();
  await expect(kart.locator('input[type=password]')).toHaveCount(0);

  await kart.getByLabel('Sunucu (IMAP)').fill('127.0.0.1');
  await kart.getByLabel('Port (TLS)').fill(String(posta.port));
  await kart.getByLabel('Kullanıcı adı').fill('yanlis@ornek.test');
  let bekle = yanit(page, '/dene', 'POST');
  await kart.getByRole('button', { name: 'Bağlantıyı dene' }).focus();
  await page.keyboard.press('Enter');
  await bekle;
  await expect(kart.locator('[data-eposta-durum]')).toHaveText(MESAJLAR.giris);
  await kart.getByLabel('Kullanıcı adı').fill('eczane@ornek.test');
  bekle = yanit(page, '/dene', 'POST');
  await kart.getByRole('button', { name: 'Bağlantıyı dene' }).click();
  await bekle;
  await expect(kart.locator('[data-eposta-durum]')).toContainText('2 ileti var');

  // İzinli gönderen olmadan açılamaz; yazılanlar silinmez
  await kart.getByLabel('E-postadan fatura almayı aç').check();
  bekle = yanit(page, '', 'PUT');
  await kart.getByRole('button', { name: 'Kaydet' }).click();
  expect((await bekle).status()).toBe(400);
  await expect(kart.locator('[data-eposta-durum]')).toContainText('En az bir izinli gönderen');
  await expect(kart.getByLabel('Sunucu (IMAP)')).toHaveValue('127.0.0.1');
  await kart.getByLabel(/İzinli gönderenler/).fill('depo-ornek.test');
  bekle = yanit(page, '', 'PUT');
  await kart.getByRole('button', { name: 'Kaydet' }).click();
  expect((await bekle).status()).toBe(200);
  await expect(kart.locator('[data-eposta-durum]')).toHaveText('E-posta ayarı kaydedildi.');

  bekle = yanit(page, '/tara', 'POST');
  await kart.getByRole('button', { name: 'Şimdi denetle' }).click();
  await bekle;
  await expect(kart).toContainText('1 fatura alındı');
  await expect(kart).toContainText('1 ileti izinli değil');
  await kart.locator('[data-eposta-iletiler] > summary').click();
  await expect(kart.locator('[data-eposta-iletiler]')).toContainText('fatura@depo-ornek.test');
  await expect(kart.locator('[data-eposta-iletiler]')).toContainText('Hatalı');
  await expect(kart).not.toContainText('GIZLI-KONU');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const f = eczam.veritabani.prepare('SELECT id, epostadan, durum, mal_kabul_id FROM faturalar').all();
  expect(f).toHaveLength(1);
  expect(f[0]).toMatchObject({ epostadan: 1, mal_kabul_id: null });

  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), tema);
    const sonuc = await new AxeBuilder({ page }).include('#fatura-eposta').withRules(['color-contrast', 'label', 'button-name', 'link-name']).analyze();
    expect(sonuc.violations.map((v) => `${tema}: ${v.id} ${v.nodes[0].target}`)).toEqual([]);
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await kart.getByRole('link', { name: /Faturayı aç/ }).click();
  await expect(page.locator('#content')).toContainText('E-postadan gelen');
  expect(hatalar).toEqual([]);
});
