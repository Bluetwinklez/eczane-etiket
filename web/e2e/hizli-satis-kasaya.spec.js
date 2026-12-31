// Hızlı satış (F9) sepeti tam kasaya bütün taşınır; kasadaki sepet ezilmez. Masaüstü müşteri listesi. Veriler sentetik, sonuçlar elle hesaplanmıştır.
const { test, expect, girisYap, menudenTikla } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce', viewport: { width: 1366, height: 860 } });

const GS = '\x1d';
const gun = (fark) => new Date(Date.now() + 3 * 3600000 + fark * 86400000).toISOString().slice(0, 10);
const kutu = (barkod, seri, parti, skt) => `010${barkod}21${seri}${GS}17${skt.slice(2).replaceAll('-', '')}10${parti}`;

// P1 (yakın tarih) ve P2 partisinde birer kutu; fiyat 100
function partiliUrun({ veritabani: db }, ad, barkod, etken = null) {
  const id = Number(db.prepare('INSERT INTO ilaclar (ad, barkod, etken_madde, alis_fiyati, satis_fiyati) VALUES (?, ?, ?, 50, 100)').run(ad, barkod, etken).lastInsertRowid);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 2)').run(id);
  const parti = db.prepare('INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, 1, ?, ?, 1, 1)');
  parti.run(id, 'P1', gun(60));
  parti.run(id, 'P2', gun(300));
  return { id, ad, barkod };
}
function duzUrun({ veritabani: db }, ad, fiyat, etken = null) {
  const id = Number(db.prepare('INSERT INTO ilaclar (ad, etken_madde, alis_fiyati, satis_fiyati) VALUES (?, ?, 5, ?)').run(ad, etken, fiyat).lastInsertRowid);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 20)').run(id);
  return { id, ad };
}
const musteriEkle = ({ veritabani: db }, ad) => Number(db.prepare('INSERT INTO musteriler (ad_soyad) VALUES (?)').run(ad).lastInsertRowid);
const satisSayisi = ({ veritabani: db }) => db.prepare('SELECT COUNT(*) AS n FROM satislar').get().n;
function iz({ veritabani: db }, urun) {
  const satis = db.prepare(`SELECT s.odeme_tipi, s.toplam_tutar, s.musteri_id, k.adet, k.kullanim FROM satislar s
    JOIN satis_kalemleri k ON k.satis_id = s.id WHERE k.ilac_id = ?`).all(urun.id);
  return {
    satis: satis.map((s) => ({ ...s })),
    partiler: Object.fromEntries(db.prepare('SELECT parti_no, miktar FROM ilac_partileri WHERE ilac_id = ? ORDER BY parti_no').all(urun.id).map((p) => [p.parti_no, p.miktar])),
    seriler: db.prepare("SELECT parti_no, skt FROM karekod_hareketleri WHERE ilac_id = ? AND tip = 'satis'").all(urun.id).map((h) => ({ ...h }))
  };
}

async function ac(page, eczam, adres = '#anasayfa') {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/' + adres);
}
async function hizliAc(page) {
  await expect(page.locator('.hs-perde')).toHaveCount(0); // kapanan pencerenin canlandırması bitsin
  await expect(async () => {
    if (!(await page.locator('#hs-ara').isVisible())) await page.keyboard.press('F9');
    await expect(page.locator('#hs-ara')).toBeVisible({ timeout: 1000 });
  }).toPass();
}
async function hizliOkut(page, kod, ad) {
  await page.locator('#hs-ara').fill(kod);
  await page.locator('#hs-ara').press('Enter');
  await expect(page.locator('#hs-sepet')).toContainText(ad);
}
async function hizliEkle(page, ad) {
  await page.locator('#hs-ara').fill(ad);
  await page.locator('#hs-sonuc .hs-oneri').filter({ hasText: ad }).first().click();
  await expect(page.locator('#hs-sepet')).toContainText(ad);
}
async function kasayaEkle(page, ad) {
  await page.locator('#pos-arama').fill(ad);
  await page.locator('.pos-urun-sec').filter({ hasText: ad }).first().click();
  await expect(page.locator('#sepet-liste')).toContainText(ad);
}
const pencere = (page) => page.locator('[role="alertdialog"]');
const satirlar = (page) => page.locator('#sepet-liste tr.cart-item');

test('F9 ve tam kasa aynı satışı yazar: P2 kutusu, seri, kart, not, müşteri', async ({ page, eczam }) => {
  const birinci = partiliUrun(eczam, 'TASIMA BIR', '8690000077018');
  const ikinci = partiliUrun(eczam, 'TASIMA IKI', '8690000077025');
  const musteri = musteriEkle(eczam, 'Taşıma Deneme');
  await ac(page, eczam);
  for (const [urun, kasada] of [[birinci, false], [ikinci, true]]) {
    await hizliAc(page);
    if (await page.locator('#hs-yeni').isVisible()) await page.locator('#hs-yeni').click();
    await hizliOkut(page, kutu(urun.barkod, 'SR1', 'P2', gun(300)), urun.ad);
    await page.locator('.hs-kullanim').fill('Günde 2x1 tok');
    await page.locator('#hs-musteri').fill('Taşıma');
    await page.locator('#hs-musteri-sonuc [data-m]').click();
    await page.locator('[data-odeme="kredi_karti"]').click();
    if (!kasada) {
      await page.locator('#hs-tamamla').click();
      await expect(page.locator('.hs-bitti')).toBeVisible();
      await page.keyboard.press('Escape');
      continue;
    }
    await page.locator('#hs-kasa').click();
    await expect(satirlar(page)).toHaveCount(1);
    await expect(page.locator('.sepet-kullanim')).toHaveValue('Günde 2x1 tok');
    await expect(page.locator('[data-odeme-sec="kredi_karti"]')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#pos-musteri-ara')).toHaveValue('Taşıma Deneme');
    await expect(page.locator('#pos-karekod-rozet')).toContainText('1');
    await page.locator('#pos-tamamla').click();
    await expect(page.locator('#fis-icerik')).toBeVisible();
  }
  const beklenen = {
    satis: [{ odeme_tipi: 'kredi_karti', toplam_tutar: 100, musteri_id: musteri, adet: 1, kullanim: 'Günde 2x1 tok' }],
    partiler: { P1: 1, P2: 0 },
    seriler: [{ parti_no: 'P2', skt: gun(300) }]
  };
  expect(iz(eczam, birinci)).toEqual(beklenen);
  expect(iz(eczam, ikinci)).toEqual(beklenen);
});

test('adetler taşınır, kasa aldıktan sonra hızlı satış boşalır', async ({ page, eczam }) => {
  duzUrun(eczam, 'TASIMA COKLU', 12.5);
  await ac(page, eczam);
  await hizliAc(page);
  await hizliEkle(page, 'TASIMA COKLU');
  await page.locator('[data-arti="0"]').click();
  await page.locator('[data-arti="0"]').click();
  await page.locator('#hs-kasa').click();
  await expect(page.locator('.sepet-adet')).toHaveValue('3');
  await expect(page.locator('#sepet-toplam')).toContainText('37,50');
  await hizliAc(page);
  await expect(page.locator('#hs-sepet')).toContainText('Sepet boş');
});

test('kasada sepet varken sorulur: "kalsın" iki sepeti de korur, "askıya al" kasadakini saklar', async ({ page, eczam }) => {
  duzUrun(eczam, 'KASADAKI URUN', 30);
  duzUrun(eczam, 'HIZLI URUN', 40);
  await ac(page, eczam, '#satis');
  await kasayaEkle(page, 'KASADAKI URUN');
  // Biri kasa ekranının üstünde (adres değişmez), biri başka sayfadan
  for (const sayfa of ['satis', 'musteriler']) {
    await page.evaluate((h) => { globalThis.location.hash = h; }, sayfa);
    await hizliAc(page);
    if (sayfa === 'satis') await hizliEkle(page, 'HIZLI URUN');
    await expect(page.locator('#hs-sepet')).toContainText('HIZLI URUN');
    await page.locator('#hs-kasa').click();
    await expect(pencere(page)).toContainText('Kasada tamamlanmamış bir sepet var');
    await pencere(page).locator('[data-uyari-vazgec]').click();
    await expect(satirlar(page)).toHaveCount(1);
    await expect(page.locator('#sepet-liste')).toContainText('KASADAKI URUN');
  }
  await hizliAc(page);
  await page.locator('#hs-kasa').click();
  await pencere(page).locator('[data-uyari-onay]').click();
  await expect(page.locator('#sepet-liste')).toContainText('HIZLI URUN');
  await expect(satirlar(page)).toHaveCount(1);
  await expect(page.locator('#pos-bekleyen-sayi')).toHaveText('1');
  await page.locator('#pos-bekleyenler').click();
  await expect(page.locator('.modal')).toContainText('KASADAKI URUN ×1');
  expect(satisSayisi(eczam)).toBe(0);
});

test('kasada okutulmuş kutu hızlı satıştan ikinci kez girmez', async ({ page, eczam }) => {
  const urun = partiliUrun(eczam, 'TASIMA BIR', '8690000077018');
  duzUrun(eczam, 'HIZLI URUN', 40);
  const kod = kutu(urun.barkod, 'SR1', 'P1', gun(60));
  await ac(page, eczam, '#satis');
  await page.locator('#pos-arama').fill(kod);
  await page.locator('#pos-arama').press('Enter');
  await expect(satirlar(page)).toHaveCount(1);
  await hizliAc(page);
  await hizliOkut(page, kod, urun.ad);
  await page.locator('#hs-kasa').click();
  await expect(page.locator('.toast').last()).toContainText('Bu kutu kasadaki sepette zaten var');
  await expect(pencere(page)).toHaveCount(0);
  await expect(page.locator('.sepet-adet')).toHaveValue('1');
  // Başka ürün de varsa yalnız o gelir
  await hizliAc(page);
  await hizliEkle(page, 'HIZLI URUN');
  await page.locator('#hs-kasa').click();
  await pencere(page).locator('[data-uyari-onay]').click();
  await expect(page.locator('#sepet-liste')).toContainText('HIZLI URUN');
  await expect(satirlar(page)).toHaveCount(1);
  await expect(page.locator('#pos-karekod-rozet')).toBeHidden();
});

test('F9’da verilen ciddi uyarı onayı kasaya geçmez, kasa yeniden sorar', async ({ page, eczam }) => {
  const a = duzUrun(eczam, 'ONAYDENEME BIR', 10, 'varfarin sodyum');
  duzUrun(eczam, 'ONAYDENEME IKI', 10, 'ibuprofen 400 mg');
  await ac(page, eczam);
  await hizliAc(page);
  await hizliEkle(page, 'ONAYDENEME BIR');
  await hizliEkle(page, 'ONAYDENEME IKI');
  await expect(page.locator('#hs-toplam')).toContainText('20,00');
  // Onay verilir ama tutar değiştiği için satış yazılmaz: onay F9'da saklı kalır
  eczam.veritabani.prepare('UPDATE ilaclar SET satis_fiyati = 17 WHERE id = ?').run(a.id);
  await page.locator('#hs-tamamla').click();
  await pencere(page).locator('[data-uyari-onay]').click();
  await expect(pencere(page)).toContainText('27,00 TL');
  await pencere(page).locator('[data-uyari-onay]').click();
  await expect(page.locator('#hs-toplam')).toContainText('27,00');
  await page.locator('#hs-kasa').click();
  await expect(satirlar(page)).toHaveCount(2);
  await expect(page.locator('#sepet-toplam')).toContainText('27,00');
  await page.locator('#pos-tamamla').click();
  await expect(pencere(page)).toContainText('ONAYDENEME BIR + ONAYDENEME IKI');
  await pencere(page).locator('[data-uyari-vazgec]').click();
  expect(satisSayisi(eczam)).toBe(0);
});

test('müşteri listesi sağlık notu ve adres almaz; rozet ve düzenleme formu eksiksizdir', async ({ page, eczam }) => {
  const id = Number(eczam.veritabani.prepare(`INSERT INTO musteriler (ad_soyad, telefon, adres, saglik_notu, acik_riza_kapsami, acik_riza_tarihi, riza_kaynagi)
    VALUES ('Listeli Deneme', '05550000001', 'UYDURMA SOKAK 7', 'UYDURMA NOT', '["saglik"]', datetime('now'), 'sozlu')`).run().lastInsertRowid);
  await girisYap(page.request, eczam);
  const listeler = [];
  page.on('response', async (r) => { if (new URL(r.url()).pathname === '/api/musteriler') listeler.push(await r.text()); });
  await page.goto(eczam.base + '/#musteriler');
  await page.locator('#musteri-ara').fill('Listeli Deneme');
  const satir = page.locator('#musteri-tbody tr').filter({ hasText: 'Listeli Deneme' });
  await expect(satir).toContainText('Sağlık Notu');
  await expect(page.locator('#musteri-tbody tr')).toHaveCount(1);
  expect(listeler.length).toBeGreaterThan(0);
  expect(listeler.join()).not.toContain('UYDURMA');
  await menudenTikla(page.locator(`button[data-action="duzenle"][data-id="${id}"]`));
  const form = page.locator('#musteri-form');
  await expect(form.locator('[name=adres]')).toHaveValue('UYDURMA SOKAK 7');
  await expect(form.locator('[name=saglik_notu]')).toHaveValue('UYDURMA NOT');
  await form.locator('[name=telefon]').fill('05550000002');
  await form.getByRole('button', { name: 'Kaydet' }).click();
  await expect(form).toHaveCount(0);
  expect({ ...eczam.veritabani.prepare('SELECT telefon, adres, saglik_notu FROM musteriler WHERE id = ?').get(id) })
    .toEqual({ telefon: '05550000002', adres: 'UYDURMA SOKAK 7', saglik_notu: 'UYDURMA NOT' });
});

test('hızlı satışta renkli reçetede müşterinin TC’si kartından gelir', async ({ page, eczam }) => {
  const u = duzUrun(eczam, 'RENKLI URUN', 40);
  eczam.veritabani.prepare("UPDATE ilaclar SET receteli = 1, recete_turu = 'yesil' WHERE id = ?").run(u.id);
  eczam.veritabani.prepare("INSERT INTO musteriler (ad_soyad, tc_no) VALUES ('Taşıma Deneme', '10000000146')").run();
  await ac(page, eczam);
  await hizliAc(page);
  await hizliEkle(page, 'RENKLI URUN');
  await page.locator('#hs-musteri').fill('Taşıma');
  await page.locator('#hs-musteri-sonuc [data-m]').click();
  await expect(page.locator('[data-r="hasta_tc"]')).toHaveValue('10000000146');
  await page.locator('[data-r="recete_no"]').fill('DNM1');
  await page.locator('[data-r="doktor_adi"]').fill('Dr. Deneme');
  await page.locator('#hs-kasa').click();
  await expect(page.locator('#pos-recete-no')).toHaveValue('DNM1');
  await expect(page.locator('#pos-doktor')).toHaveValue('Dr. Deneme');
  await expect(page.locator('#pos-hasta-tc')).toHaveValue('10000000146');
});

test('yarım sepet varken başka sayfadan gönderilen ürün o sepete girer, sonraki müşterinin sepetine kalmaz', async ({ page, eczam }) => {
  duzUrun(eczam, 'KASADAKI URUN', 30);
  const [ikinci, ucuncu] = [duzUrun(eczam, 'KARTTAN GELEN', 40), duzUrun(eczam, 'KASA USTUNDEN', 50)];
  await ac(page, eczam, '#satis');
  await kasayaEkle(page, 'KASADAKI URUN');
  await page.evaluate(() => { globalThis.location.hash = 'musteriler'; });
  await expect(page.locator('#musteri-ara')).toBeVisible();
  await page.evaluate((id) => globalThis.EczamSecim.sepeteGonder([id]), ikinci.id);
  await expect(page.locator('#sepet-liste')).toContainText('KARTTAN GELEN');
  // Kasa ekrandayken (ürün kartı üstünde açık) adres değişmez
  await page.evaluate((id) => globalThis.EczamSecim.sepeteGonder([id]), ucuncu.id);
  await expect(page.locator('#sepet-liste')).toContainText('KASA USTUNDEN');
  await expect(satirlar(page)).toHaveCount(3);
  expect(await page.evaluate(() => globalThis.EczamSecim.sepetBekleyenleriAl())).toEqual([]);
});

test('yarım sepet varken gelen reçete bekler ve bu yazılır; sepete karışmaz', async ({ page, eczam }) => {
  duzUrun(eczam, 'KASADAKI URUN', 30);
  const recete = duzUrun(eczam, 'RECETE URUNU', 40);
  await ac(page, eczam, '#satis');
  await kasayaEkle(page, 'KASADAKI URUN');
  await page.evaluate(() => { globalThis.location.hash = 'musteriler'; });
  await expect(page.locator('#musteri-ara')).toBeVisible();
  await page.evaluate((id) => globalThis.EczamSecim.receteGonder({ no: 'R1', rows: [{ id, adet: 2, kullanim: '' }] }), recete.id);
  await expect(page.getByText('Reçete, bu sepet bitince ya da askıya alınınca açılacak.')).toBeVisible();
  await expect(satirlar(page)).toHaveCount(1);
  await expect(page.locator('#sepet-liste')).not.toContainText('RECETE URUNU');
});
