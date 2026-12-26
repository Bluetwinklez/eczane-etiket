/* global document -- page.evaluate icindeki kod tarayicida calisir */
// Kâğıt reçete yardımı: kontrol listesi, tanı yardımcısı ve dikkat soruları; bilgisayarda ve 390 px'te taşma yok.
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const { test, expect, girisYap } = require('./yardimcilar');

const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';
async function goruntu(page, ad, yer) {
  if (!GORUNTU) return;
  mkdirSync(GORUNTU, { recursive: true });
  await page.waitForTimeout(500);
  if (yer) await page.locator(yer).screenshot({ path: join(GORUNTU, ad) });
  else await page.screenshot({ path: join(GORUNTU, ad), fullPage: true });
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
    await expect(kagit.locator('details[hidden]')).toHaveCount(2);
    await sayfaSec(page, '#rk-kagit');
    await expect(kagit.locator('details:visible')).toHaveCount(2);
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
    await expect(page.locator('#rk-kagit-yas-sonuc')).toHaveText('Son karşılaştırmada yaş eşleşmedi.');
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

test('tanı ara: aday düğmesine basılmadan hiçbir tanı yazılmaz; sözlük düzenlenir', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const hatalar = await ac(page, eczam);
  const tanilar = page.locator('#rk-tanilar');
  await sayfaSec(page, '#rk-tani-kutu');
  const kutu = page.locator('#rk-tani-ara');
  const adaylar = page.locator('#rk-tani-adaylar');
  await kutu.fill('üsye');
  await kutu.press('Enter');
  const dugme = adaylar.getByRole('button', { name: /J06\.9/ });
  await expect(dugme).toBeVisible();
  await expect(adaylar).toContainText('Doğrulanmadı');
  await expect(adaylar).toContainText('EK-4/D listesi yüklü değil');
  await expect(tanilar).toHaveValue('');
  // Enter aradı, reçeteyi kaydetmedi
  await expect(page.locator('#rk-liste')).toContainText('Bu süzgece uyan reçete yok');
  expect(await tasma(page)).toBeLessThanOrEqual(1);
  await goruntu(page, 'tani-ara-390.png', '#rk-tani-kutu');

  // Tek aday olsa bile seçilmeden kaydedilirse tanı boş kalır ve kâğıt reçetede uyarı çıkar
  await sayfaSec(page, '#rk-kagit');
  await page.getByLabel('Hekim imzası').selectOption('var');
  await ilacEkle(page, 'DENEME ŞURUP', 'deneme maddesi');
  await kaydet(page);
  const sonuc = page.locator('#rk-sonuc');
  await expect(sonuc).toContainText('Tanı girilmedi');
  await expect(tanilar).toHaveValue('');
  await expect(adaylar).toBeEmpty();

  await sayfaSec(page, '#rk-tani-kutu');
  await tanilar.fill('I10');
  await kutu.fill('epistaksis');
  await page.locator('#rk-tani-ara-dugme').click();
  await expect(adaylar.getByRole('button', { name: /R04\.0/ })).toBeVisible();
  await expect(tanilar).toHaveValue('I10');
  await adaylar.getByRole('button', { name: /R04\.0/ }).click();
  await adaylar.getByRole('button', { name: /R04\.0/ }).click();
  await expect(page.locator('#toast-wrap .toast').filter({ hasText: 'zaten var' }).first()).toBeVisible();
  await expect(tanilar).toHaveValue('I10, R04.0');
  await kutu.fill('zzzz');
  await kutu.press('Enter');
  await expect(adaylar).toContainText('Aday bulunamadı');
  await kaydet(page);
  await expect(sonuc).not.toContainText('Tanı girilmedi');

  // Sözlük: kayıt ekle, düzelt, doğrula
  await page.locator('#rk-tani-kart > summary').click();
  const kart = page.locator('#rk-tani-kart');
  await expect(kart.locator('tr[data-yardim-id]')).toHaveCount(2);
  await expect(kart.getByLabel('Kısaltma ya da ad')).toBeHidden();
  await kart.getByRole('button', { name: '+ Kayıt ekle' }).click();
  await kart.getByLabel('Kısaltma ya da ad').fill('DNM');
  await kart.getByLabel('Aday ICD-10 kodları').fill('I10');
  await kart.getByRole('button', { name: 'Kaydı ekle' }).click();
  const satir = kart.locator('tr', { hasText: 'DNM' });
  await expect(satir).toContainText('Doğrulanmadı');
  await satir.getByRole('button', { name: 'Düzenle' }).click();
  await expect(kart.getByLabel('Aday ICD-10 kodları')).toHaveValue('I10');
  await expect(kart.getByRole('button', { name: 'Vazgeç' })).toBeVisible();
  await kart.getByLabel(/Doğruladım/).check();
  await kart.getByRole('button', { name: 'Değişikliği kaydet' }).click();
  await expect(satir.locator('.badge')).toHaveText('Doğrulandı');
  await expect(kart.getByLabel('Kısaltma ya da ad')).toBeHidden();
  await expect(kart.getByLabel('Kısaltma ya da ad')).toHaveValue('');
  await expect(kart.locator('tr[data-yardim-id]')).toHaveCount(3);
  expect(await tasma(page)).toBeLessThanOrEqual(1);
  await goruntu(page, 'tani-sozluk-390.png', '#rk-tani-kart');
  expect(hatalar).toEqual([]);
});

for (const en of [1366, 390]) {
  test(`dikkat soruları ${en} px: tanı ve ilaca göre soru çıkar, kural ekrandan düzenlenir`, async ({ page, eczam }) => {
    await page.setViewportSize({ width: en, height: 860 });
    const hatalar = await ac(page, eczam);
    const sonuc = page.locator('#rk-sonuc');
    await page.locator('#rk-tanilar').fill('R04.0');
    await sayfaSec(page, '#rk-kagit');
    await sayfaSec(page, '#rk-kagit-diger');
    await page.getByLabel('Notta profilaksi (koruyucu kullanım)').selectOption('evet');
    await page.getByLabel('Kaç gün kullanılacak').fill('5');
    await ilacEkle(page, 'DENEME A', 'ibuprofen');
    await ilacEkle(page, 'DENEME B', 'amoksisilin');
    await kaydet(page);
    await expect(sonuc.locator('h3')).toContainText('İncele');
    await expect(sonuc.locator('.etkilesim', { hasText: 'profilaksi' })).toContainText('Yazılan süre: 5 gün');
    await expect(sonuc.locator('tbody tr').nth(0)).toContainText('hekime soruldu mu?');
    await expect(sonuc.locator('tbody tr').nth(1)).toContainText('ilaç alerjisi olup olmadığı soruldu mu?');
    await expect(sonuc.locator('tbody tr').nth(1).locator('.badge')).toHaveText('Hata bulunamadı');
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await goruntu(page, `dikkat-sonuc-${en}.png`, '#rk-sonuc');

    await page.locator('#rk-dikkat-kart > summary').click();
    const kart = page.locator('#rk-dikkat-kart');
    await expect(kart.locator('tr[data-yardim-id]')).toHaveCount(4);
    await expect(kart.locator('tr[data-yardim-id] .badge.warn')).toHaveCount(4);
    await expect(kart.getByLabel('Kural açık')).toBeHidden();
    const satir = kart.locator('tr', { hasText: 'Penisilin grubu ve alerji' });
    await satir.getByRole('button', { name: 'Düzenle' }).click();
    await kart.getByLabel('Kural açık').uncheck();
    expect(await tasma(page)).toBeLessThanOrEqual(1);
    await goruntu(page, `dikkat-kurallar-${en}.png`, '#rk-dikkat-kart');
    await kart.getByRole('button', { name: 'Değişikliği kaydet' }).click();
    await expect(satir).toContainText('Kapalı');
    await expect(kart.getByLabel('Kural açık')).toBeHidden();
    await kart.getByRole('button', { name: '+ Kayıt ekle' }).click();
    await expect(kart.getByLabel('Kural açık')).toBeChecked();
    await page.locator('#rk-yeniden').click();
    await expect(sonuc).not.toContainText('ilaç alerjisi');
    await expect(sonuc).toContainText('hekime soruldu mu?');
    expect(hatalar).toEqual([]);
  });
}
