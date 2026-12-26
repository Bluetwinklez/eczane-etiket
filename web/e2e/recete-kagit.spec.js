/* global document -- page.evaluate icindeki kod tarayicida calisir */
// Kâğıt reçete yardımı: kontrol listesi, tanı yardımcısı ve dikkat soruları; bilgisayarda ve 390 px'te taşma yok.
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const { test, expect, girisYap } = require('./yardimcilar');

const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';
async function goruntu(page, ad) {
  if (!GORUNTU) return;
  mkdirSync(GORUNTU, { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(GORUNTU, ad), fullPage: true });
}
const tasma = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function ac(page, eczam) {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#recete-kontrol');
  await expect(page.locator('#rk-form')).toBeVisible();
  return hatalar;
}
async function ilacEkle(page, ad, etken, kullanim) {
  const i = await page.locator('.rk-kalem').count();
  await page.locator('#rk-serbest').fill(ad);
  await page.locator('#rk-ilac-ekle').click();
  await page.locator(`#rk-kalem-etken-${i}`).fill(etken);
  if (kullanim) await page.locator(`#rk-kalem-kullanim-${i}`).fill(kullanim);
}
const kaydet = (page) => page.locator('#rk-form').getByRole('button', { name: 'Kontrol et ve kaydet' }).click();
const sayfaSec = (page, id) => page.locator(`${id} > summary`).click();

for (const en of [1366, 390]) {
  test(`kâğıt reçete bölümü ${en} px: işaretlenenler uyarı, bakılmayanlar bilgi olur`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: en, height: 860 });
    const hatalar = await ac(page, eczam);
    const kagit = page.locator('#rk-kagit');
    await expect(kagit).not.toHaveAttribute('open', '');
    await sayfaSec(page, '#rk-kagit');
    await expect(kagit.locator('select:visible')).toHaveCount(4);
    await page.locator('#rk-recete-no').fill('KAGIT01');
    await page.locator('#rk-recete-tarihi').fill('2026-12-07');
    await page.locator('#rk-hasta-yas').fill('34');
    await page.locator('#rk-tanilar').fill('J06.9');
    await page.getByLabel('Hekim kaşesi').selectOption('var');
    await expect(page.getByLabel('Bu bir kâğıt reçete')).toBeChecked();
    await page.getByLabel('Hekim imzası').selectOption('yok');
    await sayfaSec(page, '#rk-kagit-diger');
    await page.getByLabel('Hastane etiketindeki tarih').fill('2026-12-05');
    await page.getByLabel('Doğum tarihi (kaydedilmez)').fill('1992-12-08');
    await sayfaSec(page, '#rk-kagit-medula');
    await page.getByLabel('Hekimin branşı').selectOption('farkli');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await ilacEkle(page, 'DENEME ŞURUP', 'deneme maddesi');
    await goruntu(page, `kagit-form-${en}.png`);
    await kaydet(page);

    const sonuc = page.locator('#rk-sonuc');
    await expect(sonuc.locator('h3')).toContainText('İncele');
    await expect(sonuc.locator('.etkilesim.orta')).toContainText([/iş günü|bugünden sonra/, /imzası yok/, /branşı Medula’daki/, /etiketindeki tarih.*önce/, /yazan yaş \(34\)/]);
    await expect(sonuc.locator('.etkilesim.hafif')).toContainText('bakılmadı: “e-reçete çalışmıyor” notu, tarih kutusu, protokol numarası');
    // Doğum tarihi ekranda kalmaz; sonuç kalır ve yeniden kontrolde korunur
    await expect(page.locator('#rk-kagit-dogum_tarihi')).toHaveValue('');
    await expect(page.locator('#rk-kagit-yas-sonuc')).toHaveText('Son karşılaştırmada yaş uyuşmadı.');
    await page.locator('#rk-yeniden').click();
    await expect(sonuc).toContainText('yazan yaş (34)');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await goruntu(page, `kagit-sonuc-${en}.png`);

    // Yeni reçetede bölüm kapalı ve boş başlar; kullanılmadan kaydedilirse bir şey yazmaz
    await page.locator('#rk-yeni').click();
    await expect(kagit).not.toHaveAttribute('open', '');
    await ilacEkle(page, 'DENEME ŞURUP', 'deneme maddesi');
    await kaydet(page);
    await expect(sonuc.locator('h3')).toContainText('Hata bulunamadı');
    await expect(sonuc.locator('.etkilesim')).toHaveCount(0);
    expect(hatalar).toEqual([]);
  });
}
