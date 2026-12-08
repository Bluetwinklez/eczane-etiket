/* global document -- page.evaluate icindeki kod tarayicida calisir */
// Recete kontrol ekrani: recete girilir, sonuc ve nedenler gorunur, elle sonuc / kendim kontrol ettim / not calisir,
// sayaclar suzgec olarak calisir, numara listesi yapistirilir, kural kapatilip acilir; telefon genisliginde tasma yok.
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const { test, expect, girisYap } = require('./yardimcilar');

const GORUNTU = process.env.ECZAM_TARAMA_KLASORU || '';
async function goruntu(page, ad) {
  if (!GORUNTU) return;
  mkdirSync(GORUNTU, { recursive: true });
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(GORUNTU, ad), fullPage: true });
}

test('recete kontrol ekrani uctan uca', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/#recete-kontrol');
  await expect(page.locator('#rk-sayaclar')).toContainText('Toplam');
  await expect(page.getByText('karar desteğidir, resmi SGK kararı değildir')).toBeVisible();

  // Recete: klopidogrel raporsuz → Hatali; parasetamol 3x1 → hata yok
  const f = page.locator('#rk-form');
  await f.locator('[name=recete_no]').fill('7XK2P9Q');
  await f.locator('[name=tanilar]').fill('I25');
  await page.locator('#rk-serbest').fill('PLAVIX 75 MG 28 TABLET');
  await page.locator('#rk-ilac-ekle').click();
  await page.locator('.rk-kalem[data-i="0"] [data-alan=etken_madde]').fill('klopidogrel');
  await page.locator('#rk-serbest').fill('PAROL 500 MG TABLET');
  await page.locator('#rk-ilac-ekle').click();
  await page.locator('.rk-kalem[data-i="1"] [data-alan=etken_madde]').fill('parasetamol');
  await page.locator('.rk-kalem[data-i="1"] [data-alan=kullanim]').fill('3x1');
  await f.getByRole('button', { name: 'Kontrol et ve kaydet' }).click();

  const sonuc = page.locator('#rk-sonuc');
  await expect(sonuc).toBeVisible();
  await expect(sonuc.locator('h3')).toContainText('Hatalı');
  await expect(sonuc).toContainText('rapor gerekiyor');
  await expect(sonuc).toContainText('Hesaplanan günlük doz: 1500');
  await expect(page.locator('#rk-liste tr[data-id]')).toHaveCount(1);
  await goruntu(page, 'recete-kontrol-sonuc.png');

  // Elle "Hata bulunamadi" → recete sonucu degisir, otomatik sonuc yazilir; geri alinir
  await sonuc.locator('select[data-elle="0"]').selectOption('hata_yok');
  await expect(sonuc.locator('h3')).toContainText('Hata bulunamadı');
  await expect(sonuc).toContainText('Otomatik sonuç: Hatalı');
  await sonuc.locator('select[data-elle="0"]').selectOption('');
  await expect(sonuc.locator('h3')).toContainText('Hatalı');

  // Kendim kontrol ettim ve not
  await sonuc.locator('#rk-kendim').check();
  await expect(sonuc.locator('#rk-kendim')).toBeChecked();
  await expect(page.locator('#rk-liste')).toContainText('Bakıldı');
  await sonuc.locator('#rk-not-form [name=metin]').fill('Doktor aranacak');
  await sonuc.getByRole('button', { name: 'Not ekle' }).click();
  await expect(sonuc).toContainText('Doktor aranacak');

  // Sayac suzgeci
  await page.locator('[data-suz="hata_yok"]').click();
  await expect(page.locator('#rk-liste')).toContainText('Bu süzgece uyan reçete yok');
  await page.locator('[data-suz="hatali"]').click();
  await expect(page.locator('#rk-liste tr[data-id]')).toHaveCount(1);

  // Numara listesi → bekleyen
  await page.getByText('Reçete numaralarını yapıştırarak iş listesi oluştur').click();
  await page.locator('#rk-numara-metin').fill('Bugünkü reçeteler: 2AB3CD4, 5EF6GH7');
  await page.locator('#rk-numaralar').click();
  await expect(page.locator('#rk-liste tr[data-id]')).toHaveCount(2);
  await expect(page.locator('[data-suz="bekleyen"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#rk-liste tr[data-id]').first().click();
  await expect(sonuc).toContainText('henüz ilaç girilmedi');
  await expect(page.locator('#rk-form-baslik')).toContainText('düzenle');

  // Toplu kontrol: tumunu sec → secilenleri kontrol et; bekleyenler "ilaci girilmemis" sayilir
  await page.locator('[data-suz=""]').click();
  await expect(page.locator('#rk-liste tr[data-id]')).toHaveCount(3);
  await expect(page.locator('#rk-toplu')).toBeDisabled();
  await page.locator('#rk-hepsi').check();
  await expect(page.locator('#rk-secim-sayi')).toHaveText('3');
  await page.locator('#rk-atla').uncheck();
  await page.locator('#rk-toplu').click();
  await expect(page.locator('.toast').last()).toContainText('1 reçete kontrol edildi, 2 reçetenin ilacı girilmemiş');

  // Ana sayfa (gosterge gorunumu) Yapilacaklar: bu ayki recete kontrol satiri
  await page.goto(eczam.base + '/#anasayfa');
  const satir = page.locator('.gst-recete');
  await expect(satir).toContainText('Bakılacak reçete: 2'); // hatali olan "kendim kontrol ettim" ile isaretli
  await expect(satir).toContainText('3 reçete · 1 hatalı');
  await satir.locator('a[href="#recete-kontrol"]').click();
  await expect(page.locator('#rk-sayaclar')).toBeVisible();

  // Kurallar: hazir kural "dogrulanmadi" rozetiyle gorunur; kapatilip acilir
  await page.getByText('Kurallar ve genel kontroller').click();
  const kurallar = page.locator('#rk-kurallar');
  await expect(kurallar).toContainText('doğrulanmadı');
  await expect(kurallar).toContainText('Kapatırsam ne olur?');
  const ac = kurallar.locator('tr', { hasText: 'Klopidogrel raporu' }).locator('[data-kural-ac]');
  await ac.uncheck();
  await expect(kurallar.locator('tr', { hasText: 'Klopidogrel raporu' }).locator('[data-kural-ac]')).not.toBeChecked();
  await kurallar.locator('tr', { hasText: 'Klopidogrel raporu' }).locator('[data-kural-ac]').check();
  await expect(kurallar.locator('tr', { hasText: 'Klopidogrel raporu' }).locator('[data-kural-ac]')).toBeChecked();
  await goruntu(page, 'recete-kontrol-kurallar.png');

  // Telefon genisligi: yatay tasma yok
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(tasma).toBeLessThanOrEqual(1);
  await goruntu(page, 'recete-kontrol-telefon.png');
  expect(hatalar).toEqual([]);
});
