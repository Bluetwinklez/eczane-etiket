// Banka mutabakati: hesap eklenir, Windows-1254 kodlu ekstre yuklenir, gider kendiliginden eslesir,
// karsiligi olmayan masraf aciklamayla kapatilir.
const { test, expect, girisYap } = require('./yardimcilar');

test('banka ekstresi yukle, eslestir, acikla', async ({ page, eczam }) => {
  const hatalar = [];
  page.on('pageerror', (e) => hatalar.push(e.message));
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 860 });
  const bugun = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
  await page.request.post(eczam.base + '/api/giderler', { data: { kategori: 'kira', tutar: 2468.1, tarih: bugun, aciklama: 'E2E kira' } });

  await page.goto(eczam.base + '/#banka-mutabakati');
  await expect(page.locator('#bm-liste')).toContainText('Banka hesabı ekleyip');
  await page.locator('#bm-yeni-hesap').click();
  await page.locator('#bm-h-ad').fill('E2E Vadesiz');
  await page.locator('#bm-hesap-form button[type=submit]').click();
  await expect(page.locator('#bm-hesap')).toContainText('E2E Vadesiz');

  const [y, a, g] = bugun.split('-');
  // Turkce karakterli basliklar Windows-1254 ile kodlanir (bankalarin cogu boyle verir)
  const metin = `İşlem Tarihi;Açıklama;Tutar\n${g}.${a}.${y};KİRA;-2.468,10\n${g}.${a}.${y};HESAP İŞLETİM ÜCRETİ;-15,00\n`;
  const harita = { 'İ': 0xdd, 'ş': 0xfe, 'ı': 0xfd, 'Ç': 0xc7, 'ç': 0xe7, 'Ü': 0xdc, 'ü': 0xfc, 'Ş': 0xde, 'ğ': 0xf0, 'Ğ': 0xd0, 'ö': 0xf6, 'Ö': 0xd6 };
  const bayt = Buffer.from([...metin].map((c) => harita[c] ?? c.charCodeAt(0)));
  await page.locator('#bm-dosya').setInputFiles({ name: 'ekstre.csv', mimeType: 'text/csv', buffer: bayt });
  await page.locator('#bm-yukle').click();
  await expect(page.locator('#bm-sonuc')).toContainText('2 yeni');
  await expect(page.locator('#bm-sonuc')).toContainText('1 hareket kendiliğinden eşleşti');
  await expect(page.locator('#bm-liste')).toContainText('HESAP İŞLETİM ÜCRETİ');
  await expect(page.locator('#bm-liste')).not.toContainText('KİRA');

  await page.locator('[data-acikla]').first().click();
  await page.locator('#bm-not').fill('Banka masrafı');
  await page.locator('#bm-acikla-form button[type=submit]').click();
  await expect(page.locator('#bm-liste')).toContainText('Bekleyen hareket yok');
  await page.locator('#bm-sekmeler [data-durum="eslesti"]').click();
  await expect(page.locator('#bm-liste')).toContainText('E2E kira');
  expect(hatalar).toEqual([]);
});
