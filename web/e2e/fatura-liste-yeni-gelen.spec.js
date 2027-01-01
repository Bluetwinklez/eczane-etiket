// Liste açıkken ve okunan fatura yokken başka cihazdan gelen fatura sayfa yenilenmeden görünür; yazılan arama bozulmaz.
const { test, expect, girisYap } = require('./yardimcilar');

const ekle = (db, no) => db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, para_birimi, toplam)
  VALUES (1, 'foto', 'okundu', 'Yeni Gelen Deposu', ?, date('now', '+3 hours'), 'TRY', 110)`).run(no);

test('başka cihazdan gelen fatura açık listeye kendiliğinden düşer', async ({ page, eczam }) => {
  ekle(eczam.veritabani, 'YG-1');
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar`);
  const tablo = page.locator('#fa-liste-kart');
  await expect(tablo).toContainText('YG-1');
  await page.locator('#fa-q').fill('YG-');
  await expect(tablo).toContainText('YG-1');
  await page.waitForTimeout(2000); // aramanın kendi yenilemesi bitsin: sonraki fatura ondan sonra gelir
  ekle(eczam.veritabani, 'YG-2');
  await expect(tablo).toContainText('YG-2', { timeout: 30000 });
  await expect(page.locator('#fa-q')).toHaveValue('YG-');
});
