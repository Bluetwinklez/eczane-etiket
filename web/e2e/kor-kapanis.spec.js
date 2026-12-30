// Kor kasa kapanisi: yonetici Kullanicilar > Yetki Ayarlari'ndan acar; kasiyer Kasa Kapanisi ekraninda
// beklenen tutari ve X raporu dugmesini gormez, sayip kapatir; gecmiste fark yerine "—" gorur.
const { test, expect } = require('./yardimcilar');
const { hashPassword } = require('../server/db');

async function rolIleGir(page, eczam, rol) {
  const sifre = 'KorKapanis-' + rol + '-7x!';
  const { hash, salt } = hashPassword(sifre);
  eczam.veritabani.prepare('UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0 WHERE kullanici_adi = ?').run(hash, salt, rol);
  const yanit = await page.request.post(eczam.base + '/api/auth/login', { data: { kullanici_adi: rol, sifre } });
  expect(yanit.status()).toBe(200);
}

test('kor kasa kapanisi: yonetici acar, kasiyer beklenen tutari gormeden kapatir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await page.setViewportSize({ width: 1366, height: 860 });
  await rolIleGir(page, eczam, 'admin');
  await page.goto(eczam.base + '/#kullanicilar');
  const kutu = page.locator('#ayar-form [name=kor_kapanis]');
  await expect(kutu).not.toBeChecked();
  await kutu.check();
  await page.locator('#ayar-form button[type=submit]').click();
  await expect(page.locator('.toast', { hasText: 'Ayarlar kaydedildi' })).toBeVisible();

  await page.request.post(eczam.base + '/api/auth/logout');
  await rolIleGir(page, eczam, 'kasiyer');
  await page.request.post(eczam.base + '/api/satislar', { data: { kalemler: [{ ilac_id: 1, adet: 1 }] } });
  await page.goto(eczam.base + '/#kasa-kapanisi');
  await expect(page.locator('#zr-kor')).toBeVisible();
  await expect(page.locator('#zr-ozet')).not.toContainText('Nakit (Sistem)');
  await expect(page.locator('#x-raporu-btn')).toBeHidden();
  await page.locator('#zr-form [name=nakit_sayilan]').fill('5');
  await page.locator('#zr-form button[type=submit]').click();
  await expect(page.locator('.toast', { hasText: 'Sayım eczacıya iletildi' })).toBeVisible();
  await expect(page.locator('#zr-gecmis tr').first()).toContainText('—');
  expect(hatalar).toEqual([]);
});

test('kasiyer kasa cikis siniri: yonetici belirler, kasiyer sinirin ustunu yazamaz', async ({ page, eczam }) => {
  await rolIleGir(page, eczam, 'admin');
  await page.goto(eczam.base + '/#kullanicilar');
  const kutu = page.locator('#ayar-kasiyer-cikis');
  await expect(kutu).toHaveValue(/500/);
  await kutu.fill('100');
  await page.locator('#ayar-form button[type=submit]').click();
  await expect(page.locator('.toast', { hasText: 'Ayarlar kaydedildi' })).toBeVisible();

  await page.request.post(eczam.base + '/api/auth/logout');
  await rolIleGir(page, eczam, 'kasiyer');
  await page.goto(eczam.base + '/#kasa-kapanisi');
  // Yalnız # değiştiği için sayfa yenilenmez; yeni oturumun kullanıcısı okunsun
  await page.reload();
  await expect(page.locator('#kh-sinir')).toContainText('100,00');
  await page.locator('#kh-tip').selectOption('cikis');
  await page.locator('#kh-tutar').fill('101');
  await page.locator('#kh-aciklama').fill('Kargo');
  await page.locator('#kh-form button[type=submit]').click();
  await expect(page.locator('.toast', { hasText: 'Bu çıkışı eczacı ya da yönetici kaydedebilir.' })).toBeVisible();
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM kasa_hareketleri').get().n).toBe(0);
  await page.locator('#kh-tutar').fill('100');
  await page.locator('#kh-form button[type=submit]').click();
  await expect(page.locator('#kh-tbody')).toContainText('Kargo');
});
