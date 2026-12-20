// Doviz kurlari ayarlanir, kasada EUR ile nakit odemede para ustu TL hesaplanir; ozel sigorta kurumu eklenir,
// kasada kurum payi girilir, satis kurum alacagina yazilir ve kurum sayfasinda gorunur.
const { test, expect, girisYap } = require('./yardimcilar');

const PAROL = 'Parol 500mg 20 Tablet';

async function sepeteParol(page) {
  await page.locator('#pos-arama').fill('Parol 500');
  await page.locator('#arama-tbody tr[data-id]').filter({ hasText: PAROL }).click();
  await expect(page.locator('#sepet-liste')).toContainText(PAROL);
}

async function fisKapat(page) {
  // Fiş POST yanıtında açılır; kasanın yeniden çizimi sonraki GET'leri bekler.
  // Eski form saklanmadan ve sonraki sayfaya geçmeden bu çizim bitmiş olmalı.
  await expect(page.locator('#pos-arama')).toHaveValue('');
  const pencere = page.locator('.modal-backdrop').filter({ has: page.locator('#fis-icerik') });
  await pencere.getByRole('button', { name: 'Tamam', exact: true }).click();
  await expect(pencere).toHaveCount(0);
}

test('doviz ile nakit ve ozel sigortali satis', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 860 });
  const fiyat = eczam.veritabani.prepare('SELECT satis_fiyati FROM ilaclar WHERE ad = ?').get(PAROL).satis_fiyati;

  // Kur: Kullanicilar sayfasindaki doviz karti
  await page.goto(eczam.base + '/#kullanicilar');
  await page.locator('#doviz-EUR').fill('40');
  await page.locator('#doviz-form button[type=submit]').click();
  await expect(page.locator('#doviz-form')).toContainText('Elle');

  // Kasada EUR ile odeme
  await page.goto(eczam.base + '/#satis');
  await sepeteParol(page);
  await page.locator('#pos-doviz-cins').selectOption('EUR');
  const eur = Math.ceil(fiyat / 40) + 1;
  await page.locator('#pos-nakit-alinan').fill(String(eur));
  const ustu = Math.round((eur * 40 - fiyat) * 100) / 100;
  await expect(page.locator('#pos-para-ustu')).toContainText(ustu.toLocaleString('tr-TR', { minimumFractionDigits: 2 }));
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toContainText('Döviz alındı');
  let satis = eczam.veritabani.prepare('SELECT doviz_cinsi, doviz_tutari, doviz_kuru FROM satislar ORDER BY id DESC LIMIT 1').get();
  expect(satis).toEqual({ doviz_cinsi: 'EUR', doviz_tutari: eur, doviz_kuru: 40 });
  await fisKapat(page);

  // Ozel sigorta kurumu
  await page.goto(eczam.base + '/#ozel-sigorta');
  await page.locator('#os-ad').fill('E2E Sigorta');
  await page.locator('#os-form button[type=submit]').click();
  await expect(page.locator('#os-liste')).toContainText('E2E Sigorta');

  await page.goto(eczam.base + '/#satis');
  await sepeteParol(page);
  await page.locator('#pos-sigorta summary').click();
  await page.locator('#pos-sigorta-kurum').selectOption({ label: 'E2E Sigorta' });
  await page.locator('#pos-sigorta-tutar').fill('5');
  await page.locator('#pos-sigorta-provizyon').fill('E2E-1');
  await expect(page.locator('#pos-sigorta-bilgi')).toContainText('5,00');
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toContainText('Özel sigorta kurum payı');
  satis = eczam.veritabani.prepare('SELECT sigorta_tutari, sigorta_provizyon, toplam_tutar FROM satislar ORDER BY id DESC LIMIT 1').get();
  expect(satis).toEqual({ sigorta_tutari: 5, sigorta_provizyon: 'E2E-1', toplam_tutar: fiyat });
  await fisKapat(page);

  await page.goto(eczam.base + '/#ozel-sigorta');
  await expect(page.locator('#os-toplam')).toContainText('5,00');
  await page.locator('[data-detay]').first().click();
  await expect(page.locator('#os-detay')).toContainText('E2E-1');
  await page.locator('[data-tahsilat]').first().click();
  await page.locator('#os-t-form button[type=submit]').click();
  await expect(page.locator('#os-toplam')).toContainText('0,00');
  expect(hatalar).toEqual([]);
});
