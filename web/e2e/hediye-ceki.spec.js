// Hediye ceki: Hediye Cekleri sayfasinda satilir (kod ve yazdirma), kasada kodla uygulanir,
// kalan odeme ve para ustu cekten kalan tutarla hesaplanir, satista cekle odenen tutar kaydedilir.
const { test, expect, girisYap } = require('./yardimcilar');

const PAROL = 'Parol 500mg 20 Tablet';

test('hediye ceki: sat, kasada kullan, bakiyeden dus', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto(eczam.base + '/#hediye-cekleri');
  await page.locator('[data-form-ac="hc-panel"]').click();
  await page.locator('#hc-tutar').fill('10');
  await page.locator('#hc-form button[type=submit]').click();
  await expect(page.locator('#hc-yeni-kart')).toContainText('HC-');
  const kod = (await page.locator('#hc-yeni-kart b').textContent()).trim();
  await expect(page.locator('#hc-liste')).toContainText(kod);
  await page.locator('#hc-yeni-yazdir').click();
  await expect(page.locator('#hc-fis')).toContainText(kod);
  await page.locator('[data-action=kapat]').click();

  await page.goto(eczam.base + '/#satis');
  await page.locator('#pos-arama').fill('Parol 500');
  await page.locator('#arama-tbody tr[data-id]').filter({ hasText: PAROL }).click();
  await expect(page.locator('#sepet-liste')).toContainText(PAROL);
  await page.locator('#pos-cek summary').click();
  await page.locator('#pos-cek-kod').fill(kod.toLowerCase());
  await page.keyboard.press('Enter');
  await expect(page.locator('#pos-cek-bilgi')).toContainText('çekten');
  await expect(page.locator('#pos-cek-bilgi')).toContainText('10,00');
  // Para ustu cekten kalan tutarla hesaplanir
  const toplam = eczam.veritabani.prepare("SELECT satis_fiyati FROM ilaclar WHERE ad = ?").get(PAROL).satis_fiyati;
  await page.locator('#pos-nakit-alinan').fill(String(Math.ceil(toplam)));
  const ustu = Math.round((Math.ceil(toplam) - (toplam - 10)) * 100) / 100;
  await expect(page.locator('#pos-para-ustu')).toContainText(ustu.toLocaleString('tr-TR', { minimumFractionDigits: 2 }));
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toContainText('Hediye çekiyle ödenen');
  const satis = eczam.veritabani.prepare('SELECT hediye_ceki_tutari, toplam_tutar FROM satislar ORDER BY id DESC LIMIT 1').get();
  expect(satis.hediye_ceki_tutari).toBe(10);
  expect(satis.toplam_tutar).toBe(toplam);
  expect(eczam.veritabani.prepare('SELECT bakiye FROM hediye_cekleri WHERE kod = ?').get(kod).bakiye).toBe(0);
  expect(hatalar).toEqual([]);
});
