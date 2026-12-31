// Bekleyen sepetler arasında geçiş: her sepet yalnız kendi müşterisini, reçetesini, çekini ve ödemesini taşır.
// Veriler sentetik, sonuçlar elle hesaplanmıştır.
const { test, expect, girisYap } = require('./yardimcilar');

test.use({ reducedMotion: 'reduce', viewport: { width: 1366, height: 860 } });

const CEK = 'HC-TEST-0030';

function kur({ veritabani: db }) {
  const urun = (ad, fiyat) => {
    const id = Number(db.prepare('INSERT INTO ilaclar (ad, alis_fiyati, satis_fiyati, receteli) VALUES (?, 5, ?, 1)').run(ad, fiyat).lastInsertRowid);
    db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 20)').run(id);
    return id;
  };
  const musteri = (ad) => Number(db.prepare('INSERT INTO musteriler (ad_soyad) VALUES (?)').run(ad).lastInsertRowid);
  db.prepare("INSERT INTO hediye_cekleri (sube_id, kod, tutar, bakiye, odeme_tipi) VALUES (1, ?, 30, 30, 'nakit')").run(CEK);
  return { a: urun('SEPETDENEME BIR', 100), b: urun('SEPETDENEME IKI', 75), birinci: musteri('Sentetik Birinci'), ikinci: musteri('Sentetik İkinci') };
}
const bakiye = ({ veritabani: db }) => db.prepare('SELECT bakiye FROM hediye_cekleri WHERE kod = ?').get(CEK).bakiye;
const cari = ({ veritabani: db }) => db.prepare('SELECT musteri_id, tip, tutar FROM cari_hareketler ORDER BY id').all().map((r) => ({ ...r }));
const satisi = ({ veritabani: db }, ilacId) => {
  const s = db.prepare(`SELECT s.toplam_tutar, s.odeme_tipi, s.hediye_ceki_tutari, s.musteri_id, s.recete_no, s.doktor_adi, s.recete_tarihi
    FROM satislar s JOIN satis_kalemleri k ON k.satis_id = s.id WHERE k.ilac_id = ?`).all(ilacId);
  expect(s).toHaveLength(1);
  return { ...s[0], hediye_ceki_tutari: s[0].hediye_ceki_tutari || 0 };
};

async function kasaAc(page, eczam) {
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#satis');
  await expect(page.locator('#pos-arama')).toBeVisible();
}
async function ekle(page, ad) {
  await page.locator('#pos-arama').fill(ad);
  await page.locator('.pos-urun-sec').filter({ hasText: ad }).first().click();
  await expect(page.locator('#sepet-liste')).toContainText(ad);
}
async function recete(page, no, doktor, tarih) {
  await page.locator('#pos-recete-no').fill(no);
  await page.locator('#pos-doktor').fill(doktor);
  await page.locator('#pos-recete-tarihi').fill(tarih);
}
async function musteriSec(page, ad) {
  await page.locator('#pos-musteri-ara').fill(ad);
  await page.locator('.urun-secici-sonuclar [data-i]').filter({ hasText: ad }).click();
  await expect(page.locator('#pos-musteri')).not.toHaveValue('');
}
async function cekUygula(page) {
  await page.locator('#pos-cek summary').click();
  await page.locator('#pos-cek-kod').fill(CEK);
  await page.locator('#pos-cek-uygula').click();
  await expect(page.locator('#pos-cek-bilgi')).toContainText('30,00');
  await page.locator('#pos-cek summary').click(); // bölüm kapalıyken de tutar görünmeli
}
async function beklet(page) {
  await page.locator('#pos-beklet').click();
  await page.locator('[role="alertdialog"] [data-uyari-onay]').click();
  await expect(page.locator('#sepet-liste')).toContainText('Sepet boş');
}
async function geriAl(page, ad, { uzerine = false } = {}) {
  await page.locator('#pos-bekleyenler').click();
  await page.locator('.modal tr').filter({ hasText: ad }).locator('[data-geri]').click();
  if (uzerine) await page.locator('[role="alertdialog"] [data-uyari-onay]').click();
  await expect(page.locator('#sepet-liste')).toContainText(ad);
}
async function sat(page) {
  await page.locator('#pos-tamamla').click();
  await expect(page.locator('#fis-icerik')).toBeVisible();
  await page.locator('.modal [data-action="kapat"]').click();
  await expect(page.locator('#sepet-liste')).toContainText('Sepet boş');
}
const BOS = ['#pos-recete-no', '#pos-doktor', '#pos-recete-tarihi', '#pos-hasta-tc', '#pos-cek-kod', '#pos-nakit-alinan', '#pos-arama', '#pos-musteri', '#pos-musteri-ara'];
async function alanlarBos(page) {
  for (const secici of BOS) await expect(page.locator(secici), secici).toHaveValue('');
  await expect(page.locator('#pos-indirim')).toHaveValue('0');
  await expect(page.locator('#pos-odeme')).toHaveValue('nakit');
  await expect(page.locator('#pos-recete-turu')).toHaveValue('beyaz');
  await expect(page.locator('#pos-recete')).not.toBeChecked();
  await expect(page.locator('#pos-cek-satiri')).toBeHidden();
  await expect(page.locator('#pos-para-ustu')).toHaveText('');
}
// Bir sepetin dolabilecek her alanı
async function hepsiniDoldur(page) {
  await musteriSec(page, 'Sentetik İkinci');
  await recete(page, 'TEST2', 'Sentetik Doktor 2', '2026-12-31');
  await page.locator('#pos-recete-turu').selectOption('mor');
  await page.locator('#pos-hasta-tc').fill('10000000146');
  await page.locator('#pos-recete').check();
  await page.locator('#pos-indirim').fill('10');
  await cekUygula(page);
  await page.locator('#pos-nakit-alinan').fill('200');
}

test('çeksiz ilk sepet 100 TL nakit satılır, ikinci sepetin çeki ve nakdi ona geçmez', async ({ page, eczam }) => {
  const u = kur(eczam);
  await kasaAc(page, eczam);
  await ekle(page, 'SEPETDENEME BIR');
  await recete(page, 'TEST1', 'Sentetik Doktor 1', '2026-12-30');
  await beklet(page);

  await ekle(page, 'SEPETDENEME IKI');
  await recete(page, 'TEST2', 'Sentetik Doktor 2', '2026-12-31');
  await cekUygula(page);
  await page.locator('#pos-nakit-alinan').fill('200');
  await geriAl(page, 'SEPETDENEME BIR', { uzerine: true });

  await expect(page.locator('#sepet-toplam')).toContainText('100,00');
  for (const secici of ['#pos-nakit-alinan', '#pos-arama', '#pos-cek-kod']) await expect(page.locator(secici)).toHaveValue('');
  await expect(page.locator('#pos-para-ustu')).toHaveText('');
  await sat(page);
  expect(satisi(eczam, u.a)).toEqual({
    toplam_tutar: 100, odeme_tipi: 'nakit', hediye_ceki_tutari: 0, musteri_id: null, recete_no: 'TEST1', doktor_adi: 'Sentetik Doktor 1', recete_tarihi: '2026-12-30'
  });
  expect(bakiye(eczam)).toBe(30);
  expect(cari(eczam)).toEqual([]);
});

test('iki sepet ileri geri: müşteri, ödeme, indirim, reçete ve çek kendi sepetiyle döner', async ({ page, eczam }) => {
  const u = kur(eczam);
  await kasaAc(page, eczam);
  await ekle(page, 'SEPETDENEME BIR');
  await musteriSec(page, 'Sentetik Birinci');
  await page.locator('[data-odeme-sec="veresiye"]').click();
  await page.locator('#pos-indirim').fill('10');
  await recete(page, 'TEST1', 'Sentetik Doktor 1', '2026-12-30');
  await beklet(page);

  await ekle(page, 'SEPETDENEME IKI');
  await musteriSec(page, 'Sentetik İkinci');
  await page.locator('[data-odeme-sec="kredi_karti"]').click();
  await recete(page, 'TEST2', 'Sentetik Doktor 2', '2026-12-31');
  await cekUygula(page);
  await expect(page.locator('#pos-cek-satiri')).toBeVisible();
  await expect(page.locator('#pos-cek-tutari')).toHaveText('-30,00 TL');
  await beklet(page);

  await geriAl(page, 'SEPETDENEME BIR');
  await expect(page.locator('#sepet-toplam')).toContainText('90,00');
  await expect(page.locator('#pos-cek-satiri')).toBeHidden();
  await expect(page.locator('#pos-doktor')).toHaveValue('Sentetik Doktor 1');
  await beklet(page);

  await geriAl(page, 'SEPETDENEME IKI');
  await expect(page.locator('#pos-cek-tutari')).toHaveText('-30,00 TL');
  await expect(page.locator('#sepet-toplam')).toContainText('45,00');
  await sat(page);
  await geriAl(page, 'SEPETDENEME BIR');
  await sat(page);

  expect(satisi(eczam, u.b)).toEqual({
    toplam_tutar: 75, odeme_tipi: 'kredi_karti', hediye_ceki_tutari: 30, musteri_id: u.ikinci, recete_no: 'TEST2', doktor_adi: 'Sentetik Doktor 2', recete_tarihi: '2026-12-31'
  });
  expect(satisi(eczam, u.a)).toEqual({
    toplam_tutar: 90, odeme_tipi: 'veresiye', hediye_ceki_tutari: 0, musteri_id: u.birinci, recete_no: 'TEST1', doktor_adi: 'Sentetik Doktor 1', recete_tarihi: '2026-12-30'
  });
  expect(bakiye(eczam)).toBe(0);
  expect(cari(eczam)).toEqual([{ musteri_id: u.birinci, tip: 'borc', tutar: 90 }]);
});

test('bekleyen sepetin çeki açılırken yeniden denetlenir', async ({ page, eczam }) => {
  const u = kur(eczam);
  await kasaAc(page, eczam);
  await ekle(page, 'SEPETDENEME IKI');
  await cekUygula(page);
  await beklet(page);
  // Çek sorulamazsa sepet açılmaz ve silinmez
  await page.route('**/api/hediye-cekleri/kod/**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Deneme hatası"}' }));
  await page.locator('#pos-bekleyenler').click();
  await page.locator('.modal [data-geri]').click();
  await expect(page.locator('.toast.error')).toContainText('Deneme hatası');
  await page.locator('.modal [data-action="kapat"]').click();
  await page.unroute('**/api/hediye-cekleri/kod/**');
  expect(eczam.veritabani.prepare('SELECT COUNT(*) AS n FROM bekleyen_sepetler').get().n).toBe(1);

  eczam.veritabani.prepare("UPDATE hediye_cekleri SET durum = 'iptal' WHERE kod = ?").run(CEK);
  await geriAl(page, 'SEPETDENEME IKI');
  await expect(page.locator('.toast').filter({ hasText: 'Çek bu sepete uygulanmadı' })).toContainText('Hediye çeki iptal edilmiş');
  await expect(page.locator('#pos-cek-satiri')).toBeHidden();
  await expect(page.locator('#sepet-toplam')).toContainText('75,00');
  await sat(page);
  expect(satisi(eczam, u.b)).toMatchObject({ toplam_tutar: 75, hediye_ceki_tutari: 0 });
});

test('eski sürümde bekletilen sepet açılır, olmayan alanlar boş kalır', async ({ page, eczam }) => {
  const u = kur(eczam);
  eczam.veritabani.prepare('INSERT INTO bekleyen_sepetler (sube_id, veri) VALUES (1, ?)').run(JSON.stringify({
    sepet: [{ ilac_id: u.a, ad: 'SEPETDENEME BIR', satis_fiyati: 100, adet: 1, mevcutStok: 20, receteli: 1, recete_turu: null, urun_tipi: 'ilac', kullanim: '' }]
  }));
  await kasaAc(page, eczam);
  await ekle(page, 'SEPETDENEME IKI');
  await hepsiniDoldur(page);
  await geriAl(page, 'SEPETDENEME BIR', { uzerine: true });
  await alanlarBos(page);
  await expect(page.locator('#sepet-toplam')).toContainText('100,00');
});

test('iptal ve tamamlanan satış sonraki sepete alan bırakmaz', async ({ page, eczam }) => {
  kur(eczam);
  await kasaAc(page, eczam);
  await ekle(page, 'SEPETDENEME IKI');
  await hepsiniDoldur(page);
  await page.locator('#pos-iptal').click();
  await page.locator('[role="alertdialog"] [data-uyari-onay]').click();
  await expect(page.locator('#sepet-liste')).toContainText('Sepet boş');
  await alanlarBos(page);
  expect(bakiye(eczam)).toBe(30);

  await ekle(page, 'SEPETDENEME IKI');
  await hepsiniDoldur(page);
  await page.locator('#pos-recete').uncheck(); // SGK işleminde hediye çeki kullanılamaz
  await sat(page);
  await alanlarBos(page);
});

test('F9: kasaya geçen ve boşaltılan sepetin müşterisi sonraki satışa kalmaz', async ({ page, eczam }) => {
  const u = kur(eczam);
  await girisYap(page.request, eczam);
  await page.goto(eczam.base + '/#anasayfa');
  const hizliAc = async () => {
    await expect(page.locator('.hs-perde')).toHaveCount(0);
    await expect(async () => {
      if (!(await page.locator('#hs-ara').isVisible())) await page.keyboard.press('F9');
      await expect(page.locator('#hs-ara')).toBeVisible({ timeout: 1000 });
    }).toPass();
  };
  const hizliEkle = async (ad) => {
    await page.locator('#hs-ara').fill(ad);
    await page.locator('#hs-sonuc .hs-oneri').filter({ hasText: ad }).first().click();
  };
  const veresiyeSec = async () => {
    await page.locator('#hs-musteri').fill('Sentetik Birinci');
    await page.locator('#hs-musteri-sonuc [data-m]').click();
    await page.locator('[data-odeme="veresiye"]').click();
  };
  const temiz = async () => {
    await expect(page.locator('#hs-musteri-secili')).toBeEmpty();
    await expect(page.locator('[data-odeme="nakit"]')).toHaveAttribute('aria-pressed', 'true');
  };
  await hizliAc();
  await hizliEkle('SEPETDENEME BIR');
  await veresiyeSec();
  await page.locator('#hs-kasa').click();
  await expect(page.locator('#sepet-liste')).toContainText('SEPETDENEME BIR');
  await sat(page);

  await hizliAc();
  await temiz();
  await hizliEkle('SEPETDENEME IKI');
  await veresiyeSec();
  await page.locator('#hs-bosalt').click();
  await temiz();
  await veresiyeSec(); // ürün eklenmeden kapatılır
  await page.locator('.hs-kapat').click();
  await hizliAc();
  await temiz();
  await hizliEkle('SEPETDENEME IKI');
  await page.locator('#hs-tamamla').click();
  await expect(page.locator('.hs-bitti')).toBeVisible();

  expect(satisi(eczam, u.a)).toMatchObject({ toplam_tutar: 100, odeme_tipi: 'veresiye', musteri_id: u.birinci });
  expect(satisi(eczam, u.b)).toMatchObject({ toplam_tutar: 75, odeme_tipi: 'nakit', musteri_id: null });
  expect(cari(eczam)).toEqual([{ musteri_id: u.birinci, tip: 'borc', tutar: 100 }]);
});
