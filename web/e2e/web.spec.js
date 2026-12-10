/* global location */
const { join } = require('node:path');
const { mkdtempSync, mkdirSync, copyFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { test, expect, girisYap } = require('./yardimcilar');
const { kodUret } = require('../server/totp');
const { powershellAyarla } = require('../server/yerelKaynak');

const ornek = (yol) => join(__dirname, '..', 'tests', 'ornekler', yol);
const PAROL = /Parol 500\s*mg\s*20 Tablet/i;

test('iki adımlı girişte doğrulama kodu istenir ve kabul edilir', async ({ page, playwright, eczam }) => {
  const api = await playwright.request.newContext();
  try {
    await girisYap(api, eczam);
    const kurulum = await api.post(eczam.base + '/api/auth/iki-adim/baslat');
    expect(kurulum.ok()).toBeTruthy();
    const { sir } = await kurulum.json();
    const etkinlestir = await api.post(eczam.base + '/api/auth/iki-adim/etkinlestir', { data: { kod: kodUret(sir) } });
    expect(etkinlestir.ok()).toBeTruthy();
    await page.goto(eczam.base + '/login.html');
    await page.locator('#kullanici_adi').fill('admin');
    await page.locator('#sifre').fill(eczam.sifre);
    await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
    const kod = page.getByRole('textbox', { name: 'Doğrulama kodu' });
    await expect(kod).toBeVisible();
    await kod.fill(kodUret(sir));
    await page.locator('#login-form button[type=submit]').click();
    await expect(page.locator('#page-title')).toHaveText('Ana Sayfa');
  } finally {
    await api.dispose();
  }
});

test('F9 ile hızlı satış açılır ve klavyeyle sepete ürün eklenir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base);
  await expect(page.locator('#page-title')).toHaveText('Ana Sayfa');
  await page.keyboard.press('F9');
  const arama = page.locator('#hs-ara');
  await expect(arama).toBeFocused();
  await arama.fill('Parol 500');
  await expect(page.locator('#hs-sonuc button').filter({ hasText: PAROL })).toBeVisible();
  await arama.press('Enter');
  await expect(page.locator('#hs-sepet')).toContainText(PAROL);
  await expect(page.locator('#hs-tamamla')).toBeEnabled();
});

test('kasada satış tamamlanınca fiş gösterilir ve stok düşer', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  const stok = () => eczam.veritabani.prepare(`SELECT s.stok FROM ilac_stok s JOIN ilaclar i ON i.id=s.ilac_id
    WHERE i.ad = 'Parol 500mg 20 Tablet' AND s.sube_id = 1`).get().stok;
  const onceki = stok();
  await page.goto(eczam.base + '/#satis');
  await page.locator('#pos-arama').fill('Parol 500');
  await page.locator('#arama-tbody tr[data-id]').filter({ hasText: PAROL }).click();
  await expect(page.locator('#sepet-liste')).toContainText(PAROL);
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toContainText(PAROL);
  expect(stok()).toBe(onceki - 1);
});

test('UBL faturası stoğa alınır ve mal kabule bağlanır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#faturalar');
  await page.locator('#fa-xml').setInputFiles(ornek('e-fatura-ornek.xml'));
  await expect(page.locator('#fa-form input[name=fatura_no]')).toHaveValue('DEP2026000012345');
  await page.locator('#fa-stok').click();
  await expect(page).toHaveURL(/#mal-kabul$/);
  await page.locator('#ef-aktar').click();
  await expect(page.locator('#mk-fatura')).toHaveValue('DEP2026000012345');
  await page.locator('#mk-kaydet').click();
  await expect.poll(() => eczam.veritabani.prepare('SELECT mal_kabul_id FROM faturalar').get()?.mal_kabul_id).toBeGreaterThan(0);
});

test('eski Excel dosyası önizlenir ve kataloğa aktarılır', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#veri-tasima');
  await page.locator('#vt-dosya').setInputFiles(ornek('tasima/stok.xls'));
  await expect(page.locator('[data-tablo]').first()).toContainText('ŞURUP ÇOCUK İĞDE');
  await expect(page.locator('[data-onizleme]').first()).toContainText('yeni kayıt');
  page.once('dialog', (d) => d.accept());
  await page.locator('#vt-aktar').click();
  await expect(page.getByRole('heading', { name: /Aktarım tamamlandı/ })).toBeVisible();
  expect(eczam.veritabani.prepare('SELECT id FROM ilaclar WHERE ad = ?').get('ŞURUP ÇOCUK İĞDE')).toBeDefined();
});

test('ilaç kartında ürün bilgisi sekmesi hazırlanmış rehberi açar', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#ilac-karti');
  await page.locator('#kart-ara').fill('Parol 500');
  await page.locator('[data-kart]').filter({ hasText: PAROL }).click();
  await page.locator('[data-sekme=rehber]').click();
  await expect(page.locator('#kart-rehber')).toContainText(/parasetamol/i);
});

test('yönetici menüsündeki bütün sayfalar konsol hatası vermeden açılır', async ({ page, eczam }) => {
  test.setTimeout(90000);
  const hatalar = [];
  page.on('pageerror', (err) => hatalar.push(err.message));
  page.on('console', (m) => {
    if (m.type() === 'error') hatalar.push(m.text());
  });
  await girisYap(page.request, eczam);
  await page.goto(eczam.base);
  await expect(page.locator('#nav a[data-key]').first()).toBeVisible();
  const anahtarlar = await page.locator('#nav a[data-key]').evaluateAll((links) => links.map((a) => a.dataset.key));
  expect(anahtarlar.length).toBeGreaterThan(40);
  for (const anahtar of anahtarlar) {
    await test.step(anahtar, async () => {
      await page.locator(`#nav a[data-key="${anahtar}"]`).click();
      await expect(page.locator(`#nav a[data-key="${anahtar}"]`)).toHaveClass(/active/);
      await expect(page.locator('#content > *').first()).toBeAttached();
      await page.waitForLoadState('networkidle');
      await expect(page.locator('#content > .empty-state').filter({ hasText: /^Hata:/ })).toHaveCount(0);
      expect(hatalar.splice(0), anahtar).toEqual([]);
    });
  }
});

test('Veri Taşıma: "Bilgisayarı tara" eczane programı klasörünü bulur, okur, eşleştirir ve aktarır', async ({ page, eczam }) => {
  // Sahte bir eczane programı kurulumu: program klasöründe eski programdan kalan stok/hasta listesi
  const kok = mkdtempSync(join(tmpdir(), 'eczam-tarama-'));
  mkdirSync(join(kok, 'Eczane Otomasyonu', 'Veri'), { recursive: true });
  copyFileSync(ornek('tasima/stok.xls'), join(kok, 'Eczane Otomasyonu', 'Veri', 'stok.xls'));
  const oncekiKok = process.env.ECZAM_TARAMA_KOKLERI;
  process.env.ECZAM_TARAMA_KOKLERI = kok;
  // Klasor ve dosya gercek. Kayit defteri ve SQL kurulumlari fiksturun parcasi degil.
  powershellAyarla(async (islem) => {
    expect(islem).toBe('programlar');
    return { programlar: [], sql: [] };
  });
  try {
    await girisYap(page.request, eczam);
    await page.goto(eczam.base + '/#veri-tasima');
    await page.route('**/api/veri-tasima/yerel/tara', async (route) => {
      const yanit = await route.fetch();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.fulfill({ response: yanit });
    });
    await page.getByRole('button', { name: 'Bilgisayarı tara' }).click();
    await page.evaluate(() => { location.hash = '#destek'; });
    await expect(page.locator('#page-title')).toHaveText('Destek / Hata Bildir');
    await expect(page.locator('#toast-wrap')).toContainText('Veri Taşıma (başka programdan aktar): işlem tamamlandı');
    await page.evaluate(() => { location.hash = '#veri-tasima'; });
    await expect(page.locator('#vt-yerel')).toContainText('Eczane Otomasyonu');
    await expect(page.locator('#vt-yerel')).toContainText('stok.xls');
    await page.locator('#vt-yerel-oku').click();
    await expect(page.locator('#vt-govde')).toContainText('Otomatik seçildi');
    page.once('dialog', (d) => d.accept());
    await page.locator('#vt-aktar').click();
    await expect(page.locator('.modal').last()).toContainText('Aktarım tamamlandı');
    expect(eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE ad = 'ŞURUP ÇOCUK İĞDE'").get().n).toBe(1);
  } finally {
    powershellAyarla();
    if (oncekiKok === undefined) delete process.env.ECZAM_TARAMA_KOKLERI;
    else process.env.ECZAM_TARAMA_KOKLERI = oncekiKok;
    rmSync(kok, { recursive: true, force: true });
  }
});
