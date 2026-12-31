// Fatura satırından yeni ürün: barkod ve satış fiyatı listelerden dolar, elle yazılan korunur, kararsızsa seçtirilir
const { test, expect, girisYap } = require('./yardimcilar');

function kur(eczam, satirAdi) {
  const vt = eczam.veritabani;
  const id = Number(vt.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'elle', 'bekliyor', 'Deneme Ecza Deposu', 'BUL2026000000001', ?, 'TRY', 100, 10, 110)`).run(new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10)).lastInsertRowid);
  vt.prepare("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim, birim_fiyat, kdv_orani, kdv_tutari, tutar) VALUES (?, 1, ?, 1, 'KUTU', 100, 10, 10, 100)").run(id, satirAdi);
  return id;
}
const listeler = (vt) => {
  const t = vt.prepare("INSERT INTO titck_ilaclar (barkod, ad, firma, durum) VALUES (?, ?, 'DENEME İLAÇ', 'aktif')");
  t.run('8690000000011', 'ORNEKOL SR 20 MG UZATILMIŞ SALIMLI SERT KAPSÜL (30 KAPSÜL)');
  t.run('8690000000042', 'BENZEROL 10 MG 20 TABLET');
  t.run('8690000000059', 'BENZEROL 10 MG 20 TABLET (İTHAL)');
  vt.prepare("INSERT INTO liste_fiyatlari (barkod, psf, tarih) VALUES ('8690000000011', 1250.40, '2026-12-30'), ('8690000000059', 88.5, '2026-12-30')").run();
};
async function ac(page, eczam, id) {
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
  await page.locator('#fa-kalemler tbody tr').first().getByRole('button', { name: 'Ürün seç' }).click();
  await page.locator('#fa-us-yeni > summary').click();
}

test('tam eşleşen ürün barkod ve fiyatıyla dolar, tek tıkla açılıp satıra bağlanır', async ({ page, eczam }) => {
  listeler(eczam.veritabani);
  const id = kur(eczam, 'ORNEKOL SR 20 MG 30 KAPSUL');
  await ac(page, eczam, id);
  await expect(page.locator('#fa-us-barkod')).toHaveValue('8690000000011');
  await expect(page.locator('#fa-us-satis')).toHaveValue('1.250,40');
  if (process.env.CIKTI) await page.screenshot({ path: `${process.env.CIKTI}/yeni-urun.png` });
  await page.locator('#fa-us-form button[type=submit]').click();
  await expect.poll(() => ({ ...eczam.veritabani.prepare('SELECT i.barkod, i.satis_fiyati, i.uretici FROM fatura_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id WHERE k.fatura_id = ?').get(id) }))
    .toEqual({ barkod: '8690000000011', satis_fiyati: 1250.40, uretici: 'DENEME İLAÇ' });
});

test('iki olası ürün varsa kendisi seçmez; seçilince dolar, elle yazılan fiyat korunur', async ({ page, eczam }) => {
  listeler(eczam.veritabani);
  await ac(page, eczam, kur(eczam, 'BENZEROL 10 MG 20 TB'));
  await expect(page.locator('#fa-us-bulunan [data-aday]')).toHaveCount(2);
  await expect(page.locator('#fa-us-barkod')).toHaveValue('');
  await page.locator('#fa-us-satis').fill('99,90');
  await page.locator('#fa-us-bulunan [data-aday]', { hasText: '8690000000059' }).click();
  await expect(page.locator('#fa-us-barkod')).toHaveValue('8690000000059');
  await expect(page.locator('#fa-us-satis')).toHaveValue(/^99,90?$/);
});

test('listeler yüklü değilken ne yapılacağı yazar; fiyat listesi pencereden yüklenir', async ({ page, eczam }) => {
  eczam.veritabani.prepare("INSERT INTO titck_ilaclar (barkod, ad, durum) VALUES ('8690000000011', 'ORNEKOL SR 20 MG 30 KAPSUL', 'aktif')").run();
  const id = kur(eczam, 'ORNEKOL SR 20 MG 30 KAPSUL');
  await ac(page, eczam, id);
  await expect(page.locator('#fa-us-barkod')).toHaveValue('8690000000011');
  await page.locator('#fa-us-fiyat').setInputFiles({ name: 'fiyat.csv', mimeType: 'text/csv', buffer: Buffer.from('Barkod;PSF\n8690000000011;120,50\n') });
  await expect(page.locator('#fa-us-satis')).toHaveValue('120,50');
  eczam.veritabani.prepare('DELETE FROM titck_ilaclar').run();
  await page.goto('about:blank');
  await ac(page, eczam, id);
  await expect(page.locator('#fa-us-bulunan')).toContainText('Resmî ilaç listesinde bulunamadı');
  await expect(page.locator('#fa-us-barkod')).toHaveValue('');
});

test('fatura penceresinde bütün ilaç listesinden seçilen ürün adı ve barkoduyla forma gelir, açılıp satıra bağlanır', async ({ page, eczam }) => {
  const id = kur(eczam, 'CORASPIN 100MG 30 TB');
  await ac(page, eczam, id);
  await page.locator('#fa-us-ara').fill('coraspin 100');
  const satir = page.locator('#fa-us-liste [data-listeden]').first();
  await expect(satir).toContainText('CORASPIN 100 MG');
  if (process.env.CIKTI) await page.screenshot({ path: `${process.env.CIKTI}/listeden.png` });
  const barkod = await satir.locator('small').textContent();
  await satir.click();
  await expect(page.locator('#fa-us-barkod')).toHaveValue(barkod);
  await page.locator('#fa-us-satis').fill('99,90');
  await page.locator('#fa-us-form button[type=submit]').click();
  await expect.poll(() => eczam.veritabani.prepare('SELECT i.barkod FROM fatura_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id WHERE k.fatura_id = ?').get(id)?.barkod).toBe(barkod);
});

test('stok sayfasında katalogda olmayan ilaç bulunur ve eklenir', async ({ page, eczam }) => {
  await girisYap(page.request, eczam);
  await page.goto(`${eczam.base}/#ilaclar`);
  await page.locator('#ilac-ara').fill('coraspin 100');
  const satir = page.locator('#ilac-rehber [data-rehber]').first();
  await expect(satir).toContainText('CORASPIN 100 MG');
  if (process.env.CIKTI) await page.screenshot({ path: `${process.env.CIKTI}/stok-liste.png`, fullPage: true });
  const barkod = await satir.getAttribute('data-rehber');
  await satir.click();
  await page.locator('.modal input').last().fill('99,90');
  await page.keyboard.press('Enter');
  await expect(page.locator('#ilac-tbody')).toContainText(barkod);
  expect(eczam.veritabani.prepare('SELECT satis_fiyati FROM ilaclar WHERE barkod = ?').get(barkod).satis_fiyati).toBe(99.9);
});
