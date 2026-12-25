// Peşin fatura stoğa alınırken nasıl ödendiği sorulur: masaüstünde onay ekranı ve cari hesap, telefonda fatura penceresi.
const { test, expect, girisYap } = require('./yardimcilar');

async function hazirla(page, eczam) {
  await girisYap(page.request, eczam);
  const db = eczam.veritabani;
  const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  const urun = ekle("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Peşin Sentetik', '9900000088866', 166.67, 250)");
  ekle("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Peşin Deneme Deposu', '7200000005')");
  const fatura = (no, durum = 'okundu') => {
    const f = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam, belge_tipi, belge_turu,
        odeme_sekli, odeme_sekli_kaynak) VALUES (1, 'elle', ?, 'Peşin Deneme Deposu', '7200000005', ?, '2026-12-10', 'TRY', 333.33, 0, 333.33, 'alis', 'alis', 'pesin', 'kullanici')`, durum, no);
    ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, ilac_id, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari, skt)
      VALUES (?, 1, 'Peşin Sentetik', '9900000088866', ?, 1, 'KUTU', 333.33, 333.33, 0, 0, '2030-01-31')`, f, urun);
    return f;
  };
  const ozet = async () => (await (await page.request.get(eczam.base + '/api/kasa-kapanislari/ozet')).json()).kasa_cikis;
  const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun)?.stok || 0;
  const odemeler = () => db.prepare("SELECT tutar, odeme_sekli FROM tedarikci_hareketleri WHERE tip = 'odeme' ORDER BY id").all().map((h) => ({ ...h }));
  return { fatura, ozet, stok, odemeler };
}

test('masaüstü: onayda sorulur, vazgeçince yazılmaz, "Sonra belirteceğim" cari hesaptan tamamlanır', async ({ page, eczam }) => {
  const { fatura, ozet, stok, odemeler } = await hazirla(page, eczam);
  const once = await ozet();
  const f = fatura('PESIN-WEB-1');
  await page.goto(`${eczam.base}/#faturalar?fatura=${f}`);
  await page.locator('#fa-stok-sec').check();
  for (const kutu of await page.locator('#fa-kontrol [data-kontrol]').all()) await kutu.check();
  const onayla = page.locator('#fa-form button[data-onay]');
  const soru = page.getByRole('dialog', { name: 'Peşin ödeme' });
  await onayla.click();
  await expect(soru).toContainText(/333,33.*nasıl ödendi/);
  await expect(soru.getByRole('button', { name: 'Sonra belirteceğim' })).toBeFocused();
  await soru.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(soru).toHaveCount(0);
  expect([stok(), odemeler(), await ozet()]).toEqual([0, [], once]);
  await onayla.click();
  await soru.getByRole('button', { name: 'Sonra belirteceğim' }).click();
  await expect.poll(stok).toBe(1);
  expect([odemeler(), await ozet()]).toEqual([[{ tutar: 333.33, odeme_sekli: 'nakit' }], once]);

  // Cari hesaptaki ödeme satırından tamamlanır
  await page.goto(`${eczam.base}/#tedarikciler`);
  await page.locator('tr', { hasText: 'Peşin Deneme Deposu' }).getByRole('button', { name: 'Cari Hesap' }).click();
  const icerik = page.locator('#cari-icerik');
  await icerik.getByRole('button', { name: 'Nasıl ödendi?' }).click();
  await expect(soru.getByRole('button', { name: 'Sonra belirteceğim' })).toHaveCount(0);
  await soru.getByRole('button', { name: 'Kasadan nakit' }).click();
  await expect(icerik).toContainText('Ödeme · Nakit · kasadan');
  await expect(icerik.getByRole('button', { name: 'Nasıl ödendi?' })).toHaveCount(0);
  expect(Math.round((await ozet() - once) * 100)).toBe(33333);

  // Mal Kabul ekranı da aynı soruyu sorar
  const g = fatura('PESIN-WEB-2', 'onaylandi');
  await page.evaluate((id) => sessionStorage.setItem('eczam:fatura-stok', String(id)), g);
  await page.goto(`${eczam.base}/#mal-kabul`);
  await page.locator('#ef-aktar').click();
  await page.locator('#mk-kaydet').click();
  await soru.getByRole('button', { name: 'Kasadan nakit' }).click();
  await expect.poll(stok).toBe(2);
  expect(Math.round((await ozet() - once) * 100)).toBe(66666);
});

test('telefon: onayda ve "Stoğa al" adımında sorulur; kasadan nakit bir kez yazılır', async ({ page, eczam }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { fatura, ozet, stok, odemeler } = await hazirla(page, eczam);
  const once = await ozet();
  const [f, g] = [fatura('PESIN-TEL-1'), fatura('PESIN-TEL-2', 'onaylandi')];
  const soru = page.getByRole('dialog', { name: 'Nasıl ödendi?' });
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator(`[data-ft-kalem="${f}"]`).click();
  const pencere = page.getByRole('dialog', { name: /PESIN-TEL-1 fatura kalemleri/ });
  await pencere.locator('.ft-stok-sec').check();
  await pencere.getByRole('button', { name: 'Faturayı onayla', exact: true }).click();
  const kesin = pencere.locator('.ft-kalem-kontrol-onay');
  await expect(soru.or(kesin).first()).toBeVisible();
  if (await kesin.isVisible()) {
    for (const kutu of await pencere.locator('[data-mobil-kontrol]').all()) await kutu.check();
    await kesin.click();
  }
  await expect(soru).toContainText('333,33');
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await soru.getByRole('button', { name: 'Banka/kart' }).click();
  await expect(pencere.getByText('Stoğa alındı')).toBeVisible();
  expect([stok(), odemeler(), await ozet()]).toEqual([1, [{ tutar: 333.33, odeme_sekli: 'havale' }], once]);

  await page.goto(eczam.base + '/mobil/#/ozet');
  await page.goto(eczam.base + '/mobil/#/faturalar');
  await page.locator(`[data-ft-kalem="${g}"]`).click();
  const ikinci = page.getByRole('dialog', { name: /PESIN-TEL-2 fatura kalemleri/ });
  await ikinci.getByRole('button', { name: 'Stoğa al' }).click();
  await soru.getByRole('button', { name: 'Vazgeç' }).click();
  await expect(soru).toHaveCount(0);
  expect(stok()).toBe(1);
  await ikinci.getByRole('button', { name: 'Stoğa al' }).click();
  await soru.getByRole('button', { name: 'Kasadan nakit' }).click();
  await expect(ikinci.getByText('Stoğa alındı')).toBeVisible();
  expect(stok()).toBe(2);
  expect(Math.round((await ozet() - once) * 100)).toBe(33333);
});
