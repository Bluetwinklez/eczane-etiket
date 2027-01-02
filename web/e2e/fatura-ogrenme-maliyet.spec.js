/* global document -- page.evaluate tarayıcıda çalışır */
const { AxeBuilder } = require('@axe-core/playwright');
const { test, expect, girisYap, bolumunuAc } = require('./yardimcilar');
test.use({ reducedMotion: 'reduce' });

function hazirla(vt) {
  const id = Number(vt.prepare("INSERT INTO faturalar (sube_id, kaynak, fatura_no, tarih, durum) VALUES (1, 'elle', 'SENTETIK-GECMIS', date('now', '+3 hours'), 'bekliyor')").run().lastInsertRowid);
  vt.prepare("INSERT INTO fatura_ogrenme_depolari (sube_id, vkn, durum, ogrenilme_tarihi) VALUES (1, '1234567890', 'ogrenildi', '2026-12-20 10:00:00')").run();
  vt.prepare(`INSERT INTO fatura_ogrenme_kurallari (sube_id, vkn, tur, kaynak, anahtar, deger, sayac, faturalar)
    VALUES (1, '1234567890', 'metin', 'kullanici', '20NG', '20MG', 1000, ?)`).run(JSON.stringify([id]));
  vt.prepare(`INSERT INTO fatura_yz_kullanimi (sube_id, fatura_id, model, saglayici, giris, cikis, basarili)
    VALUES (1, ?, 'sentetik-model', 'anthropic', 100, 50, 0)`).run(id);
  return id;
}

test('kaynak faturaya gidilir; tek kural kapatılır ve son sıfırlama bir kez geri alınır', async ({ page, eczam }) => {
  const id = hazirla(eczam.veritabani);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#sistem?bolum=yapay-zeka');
  const kart = page.locator('#fatura-ogrenme');
  await expect(kart).toBeVisible();
  await expect(kart).toContainText('2026-12-20 10:00:00');
  await kart.getByRole('button', { name: 'Kurallar ve kaynaklar' }).click();
  await expect(kart.getByRole('link', { name: 'SENTETIK-GECMIS' })).toHaveAttribute('href', `#faturalar?fatura=${id}`);
  await kart.getByRole('button', { name: 'Kuralı kapat', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Tamam', exact: true }).click();
  await expect(kart.locator('#ogrenme-gecmis')).toContainText('Kapalı');
  await kart.getByRole('button', { name: 'Sıfırla', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Sıfırla', exact: true }).click();
  await expect(kart).toContainText('Henüz öğrenilen depo yok');
  await kart.getByRole('button', { name: 'Son sıfırlamayı geri al' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Tamam', exact: true }).click();
  await expect(kart.getByRole('button', { name: 'Kurallar ve kaynaklar' })).toBeVisible();
  await expect(kart.getByRole('button', { name: 'Son sıfırlamayı geri al' })).toBeHidden();
  await kart.getByRole('button', { name: 'Kurallar ve kaynaklar' }).click();
  await expect(kart.locator('#ogrenme-gecmis')).toContainText('Kapalı');
  await kart.getByRole('link', { name: 'SENTETIK-GECMIS' }).click();
  await expect(page).toHaveURL(new RegExp(`fatura=${id}`));
  await bolumunuAc(page.locator('section[aria-label="Faturanın yapay zekâ kullanımı"]'));
  await expect(page.getByRole('region', { name: 'Faturanın yapay zekâ kullanımı' })).toContainText('sentetik-model');
});

test('aylık kullanım fiyat girilince TL gösterir; belge kartı başarısız çağrıyı içerir', async ({ page, eczam }) => {
  const id = hazirla(eczam.veritabani);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#sistem?bolum=yapay-zeka');
  const kart = page.locator('#fatura-yz-kullanim');
  await expect(kart).toContainText('100 giriş / 50 çıkış');
  await expect(kart).toContainText('TL hesaplanmadı');
  await expect(kart.locator('[name=giris]')).toHaveValue('');
  await kart.getByText('Token fiyatları', { exact: true }).click();
  await kart.locator('[name=model]').fill('sentetik-model');
  await kart.locator('[name=giris]').fill('0,001');
  await kart.locator('[name=cikis]').fill('0,002');
  await kart.getByRole('button', { name: 'Token fiyatlarını kaydet' }).click();
  await expect(kart.locator('[data-yz-ozet]')).toContainText('0,20 TL');
  await page.goto(eczam.base + '/#faturalar');
  await page.locator(`tr[data-id="${id}"] .fa-fatura-sec`).click();
  const belge = page.getByRole('region', { name: 'Faturanın yapay zekâ kullanımı' });
  await expect(belge).toContainText('sentetik-model');
  await expect(belge).toContainText('Başarısız');
  await expect(belge).toContainText('0,20 TL');
});

test('öğrenme ve kullanım alanları açık ve koyu temada kontrastı geçer', async ({ page, eczam }) => {
  const id = hazirla(eczam.veritabani);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#sistem?bolum=yapay-zeka');
  await page.getByRole('button', { name: 'Kurallar ve kaynaklar' }).click();
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), tema);
    const sonuc = await new AxeBuilder({ page }).include('#fatura-ogrenme').withRules(['color-contrast']).analyze();
    expect(sonuc.violations).toEqual([]);
  }
  await page.goto(eczam.base + '/#faturalar');
  await page.locator(`tr[data-id="${id}"] .fa-fatura-sec`).click();
  await expect(page.getByRole('region', { name: 'Faturanın yapay zekâ kullanımı' })).toBeVisible();
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), tema);
    const sonuc = await new AxeBuilder({ page }).include('section[aria-label="Faturanın yapay zekâ kullanımı"]').withRules(['color-contrast']).analyze();
    expect(sonuc.violations).toEqual([]);
  }
});
