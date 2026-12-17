// Fiyat farki faturasi ayrintisinda "Tedarikci hesabina isle": vergi no eslesmezse tedarikci secilir,
// islenince dugme "islendi" olur ve tedarikci borcu fatura kadar artar.
const { test, expect, girisYap } = require('./yardimcilar');

test('fiyat farki faturasi tedarikci hesabina tek tikla islenir', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  const vt = eczam.veritabani;
  const ted = Number(vt.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Fark Deposu A.Ş.')").run().lastInsertRowid);
  vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, belge_tipi, tedarikci_ad, fatura_no, tarih, toplam) VALUES (1, 'elle', 'okundu', 'fiyat_farki', 'Fark Deposu A.Ş.', 'FF-99', '2026-12-01', 75.5)").run();
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(eczam.base + '/#faturalar?durum=onay_bekleyen');
  await page.locator('#fa-liste-kart tbody tr', { hasText: 'FF-99' }).click();
  await page.locator('#fa-onizleme-ac').click();
  await expect(page.locator('.fa-fiyat-farki').first()).toBeVisible();
  await page.locator('#fa-ff-isle').click();
  const pencere = page.locator('.modal', { hasText: 'Tedarikçiyi seçin' });
  await expect(pencere.locator('#fa-ff-ted')).toHaveValue(String(ted));
  await pencere.getByRole('button', { name: 'Hesaba işle' }).click();
  await expect(page.locator('#fa-ff-islendi')).toBeVisible();
  const h = vt.prepare("SELECT tip, tutar FROM tedarikci_hareketleri WHERE tedarikci_id = ?").all(ted);
  expect(h).toEqual([{ tip: 'fatura', tutar: 75.5 }]);
  expect(hatalar).toEqual([]);
});
