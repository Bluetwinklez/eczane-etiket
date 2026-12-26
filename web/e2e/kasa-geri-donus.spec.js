// Kasa kapanışı sayfasına dönünce rakamlar yenilenir; kapanan günün hareketi silinemez; kasadan büyük depo ödemesi sorulur
const { test, expect, girisYap } = require('./yardimcilar');

// Uygulama içi geçiş: sayfa yeniden yüklenmez, ayrılınan sayfa saklanır
const git = (page, rota) => page.evaluate((r) => { globalThis.location.hash = r; }, rota);

async function hazirla(page, eczam) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await girisYap(page.request, eczam);
  const yaz = async (yol, data) => {
    const r = await page.request.post(eczam.base + yol, { data });
    expect(r.status()).toBe(201);
    return r.json();
  };
  return { yaz };
}

test('sayfaya dönünce beklenen nakit yenilenir, yazılan sayım durur; kapanınca "Sil" kapalıdır', async ({ page, eczam }) => {
  const { yaz } = await hazirla(page, eczam);
  await yaz('/api/kasa-kapanislari/hareketler', { tip: 'giris', tutar: 100, aciklama: 'Bozuk para' });
  await page.goto(eczam.base + '/#kasa-kapanisi');
  const ozet = page.locator('#zr-ozet');
  await expect(ozet).toContainText('100,00');
  await page.locator('#zr-nakit-sayilan').fill('132,50');
  await git(page, 'tedarikciler');
  await expect(page.locator('#zr-ozet')).toHaveCount(0);
  await yaz('/api/kasa-kapanislari/hareketler', { tip: 'giris', tutar: 32.5, aciklama: 'İkinci giriş' });
  await git(page, 'kasa-kapanisi');
  await expect(ozet).toContainText('132,50');
  await expect(page.locator('#kh-tbody tr')).toHaveCount(2);
  await expect(page.locator('#zr-nakit-sayilan')).toHaveValue('132,50');
  const sil = page.locator('#kh-tbody [data-kh-sil]').first();
  await expect(sil).toBeEnabled();

  // Yenilenen rakamdan sonra da kapatırken değişiklik denetimi çalışır
  await yaz('/api/kasa-kapanislari/hareketler', { tip: 'giris', tutar: 10, aciklama: 'Üçüncü giriş' });
  await page.locator('#zr-form button[type=submit]').click();
  const onay = page.getByRole('alertdialog').filter({ hasText: 'beklenen nakit değişti' });
  await expect(onay).toContainText('142,50');
  await onay.getByRole('button', { name: 'Kasayı kapat' }).click();
  await expect(page.locator('#zr-ozet')).toContainText('zaten kapatılmış');
  await expect(sil).toBeDisabled();
  await expect(page.locator('#kh-sil-neden')).toContainText('Kasası kapatılmış günün hareketi silinemez');
});

test('kasadan büyük nakit depo ödemesi sorulur; vazgeçince yazılmaz, onaylayınca yazılır', async ({ page, eczam }) => {
  const { yaz } = await hazirla(page, eczam);
  const t = await yaz('/api/tedarikciler', { firma_adi: 'Aşım Ekran Deposu' });
  await yaz(`/api/tedarikciler/${t.id}/hareketler`, { tip: 'fatura', tutar: 500 });
  await yaz('/api/kasa-kapanislari/hareketler', { tip: 'giris', tutar: 100, aciklama: 'Bozuk para' });
  const odemeler = () => eczam.veritabani.prepare("SELECT COUNT(*) AS n FROM tedarikci_hareketleri WHERE tip = 'odeme'").get().n;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(eczam.base + '/#tedarikciler');
  await page.locator('tr', { hasText: 'Aşım Ekran Deposu' }).getByRole('button', { name: 'Cari Hesap' }).click();
  const form = page.locator('#cari-form');
  await form.locator('[name=odeme_sekli]').selectOption('nakit');
  await form.locator('[name=tutar]').fill('300');
  const soru = page.getByRole('alertdialog').filter({ hasText: 'Ödeme yine de kaydedilsin mi?' });
  await form.locator('button[type=submit]').click();
  await expect(soru).toContainText(/Kasada 100,00 TL görünüyor; ödenecek tutar 300,00 TL\./);
  await soru.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(soru).toHaveCount(0);
  expect(odemeler()).toBe(0);
  await form.locator('button[type=submit]').click();
  await soru.getByRole('button', { name: 'Yine de öde' }).press('Enter');
  await expect(page.locator('.toast', { hasText: 'kasadan düşüldü' })).toBeVisible();
  expect(odemeler()).toBe(1);
});
