// Telefonda bütün ilaç listesi: Ürünler aramasında ve fatura eşleştirmesinde
const { test, expect, girisYap } = require('./yardimcilar');

test('telefonda kayıtlı olmayan ilaç aranınca listede görünür', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/mobil/#/urunler');
  await page.locator('#u-ara').fill('coraspin 100');
  await expect(page.locator('#u-rehber')).toContainText('CORASPIN 100 MG');
  if (process.env.CIKTI) await page.screenshot({ path: `${process.env.CIKTI}/mobil-urun.png` });
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth)).toBeLessThanOrEqual(0);
});

test('telefonda barkodu olmayan fatura satırı ilaç listesindeki ürüne bağlanır', async ({ page, eczam }) => {
  const vt = eczam.veritabani;
  const id = Number(vt.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'elle', 'okundu', 'Deneme Ecza Deposu', 'RHB2026000000001', ?, 'TRY', 100, 10, 110)`).run(new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10)).lastInsertRowid);
  vt.prepare("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim, birim_fiyat, kdv_orani, kdv_tutari, tutar) VALUES (?, 1, 'CONCOR 5MG 30 TB', 1, 'KUTU', 100, 10, 10, 100)").run(id);
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/mobil/#/faturalar?fatura=${id}`);
  await page.locator('[data-esle="1"]').first().tap();
  const pencere = page.locator('.ft-esle-pencere');
  await expect(pencere.locator('.ft-esle-yeni')).toContainText('CONCOR 5 MG');
  const aday = pencere.locator('.ft-esle-yeni [data-aday]').first();
  if (await aday.count()) await aday.tap();
  await pencere.locator('input[name="satis_fiyati"]').fill('99,90');
  if (process.env.CIKTI) await page.screenshot({ path: `${process.env.CIKTI}/mobil-esle.png` });
  await pencere.locator('.ft-esle-yeni button[type=submit]').tap();
  await expect.poll(() => vt.prepare('SELECT i.ad FROM fatura_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id WHERE k.fatura_id = ?').get(id)?.ad).toMatch(/CONCOR 5 MG/);
});
