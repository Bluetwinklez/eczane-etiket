'use strict';
// Adet ile birim arasındaki okunamayan mal fazlası, addaki kısaltmalar, düşmüş hücreler, koli birimi, KDV dahil fiyat, düşük çözünürlük.
// Bütün değerler uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-hucre-'));
process.env.ECZANEM_DB_PATH = ':memory:';
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
test.after(() => fs.rmSync(GECICI, { recursive: true, force: true }));

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { metindenFaturaCoz, alanKaynaklari } = require('../server/faturaMetinCoz');
const { faturaCoz } = require('../server/eFatura');
const { gorselBoyutu } = require('../server/jpegGri');

const UST = ['ORNEK ECZA DEPOSU A.S.', 'VKN: 1234567890', 'Fatura No: ABC2026000000123', 'Fatura Tarihi: 03.12.2026'];
const BASLIK = 'Sıra Ürün Adı Barkod Miktar MF Birim Birim Fiyat İsk % KDV % KDV Tutarı Tutar';
const ILK = '1 ORNEK A SURUP 8690000001118 16 2 KUTU 10,00 %0 %10 16,00 160,00';
const oku = (...satirlar) => metindenFaturaCoz([UST, ...satirlar].flat().join('\n'));
const alanlar = (k) => [k.miktar, k.mf, k.birim, k.birim_fiyat, k.kdv_tutari, k.tutar];
const uyari = (r) => r.kaynak.uyarilar.join('\n');

test('adet ile birim arasında okunamayan iz varsa mal fazlası boş kalır ve uyarı çıkar', () => {
  for (const iz of ['i', 'l', 'I', '|', 'T', 'ı', 'j', '•', '?']) {
    const r = oku(BASLIK, ILK, `2 ORNEK B MACUN 75 ML 8690000001149 47 ${iz} KUTU 58,90 %0 %20 553,66 2.768,30`);
    assert.deepEqual(alanlar(r.kalemler[1]), [47, null, 'KUTU', 58.9, 553.66, 2768.3], iz);
    assert.match(uyari(r), /2\. satır \(ORNEK B MACUN 75 ML\): mal fazlası kesin okunamadı/, iz);
    assert.equal(alanKaynaklari(r, { yol: 'ocr' }).satirlar.find((s) => s.alan === 'mf' && s.kalem_sira === 2)?.kontrol, true, iz);
  }
  const sonra = oku('Sıra Ürün Adı Barkod Miktar Birim MF Birim Fiyat İsk % KDV % KDV Tutarı Tutar', '1 ORNEK A SURUP 8690000001118 16 KUTU 2 10,00 %0 %10 16,00 160,00',
    '2 ORNEK B MACUN 8690000001149 47 KUTU i 58,90 %0 %20 553,66 2.768,30');
  assert.deepEqual(sonra.kalemler.map((k) => [k.miktar, k.mf]), [[16, 2], [47, null]]);
  assert.match(uyari(sonra), /2\. satır .*mal fazlası kesin okunamadı/);
});

test('boş mal fazlası hücresi, tire ve tablo çizgisi uyarısız sıfırdır', () => {
  for (const satirlar of [
    [ILK, '2 ORNEK B MACUN 8690000001149 47 KUTU 58,90 %0 %20 553,66 2.768,30'],
    [ILK, '2 ORNEK B MACUN 8690000001149 47 - KUTU 58,90 %0 %20 553,66 2.768,30'],
    ['1 | ORNEK A SURUP | 8690000001118 | 16 | 2 | KUTU | 10,00 | %0 | %10 | 16,00 | 160,00', '2 | ORNEK B MACUN | 8690000001149 | 47 | | KUTU | 58,90 | %0 | %20 | 553,66 | 2.768,30']
  ]) {
    const r = oku(BASLIK, satirlar);
    assert.deepEqual(r.kalemler.map((k) => [k.miktar, k.mf]), [[16, 2], [47, 0]], satirlar[1]);
    assert.equal(uyari(r), '', satirlar[1]);
  }
});

test('adın sonundaki harfler ve sayı adet ya da mal fazlası olmaz', () => {
  for (const son of ['30 TB', 'TOZ', '30 SB', '30 DT', '8 DZ', '30 SS', '30 DB', '30 FORT TB']) for (const adet of [8, 18]) {
    const tutar = (adet * 96.4).toFixed(2), kdv = (adet * 96.4 * 0.2).toFixed(2);
    const r = oku(BASLIK, ILK, `2 ORNEK B ${son} 8690000001125 ${adet} KUTU 96,40 %0 %20 ${kdv.replace('.', ',')} ${tutar.replace('.', ',')}`);
    assert.deepEqual([r.kalemler[1].urun_adi, ...alanlar(r.kalemler[1])], [`ORNEK B ${son}`, adet, 0, 'KUTU', 96.4, Number(kdv), Number(tutar)], `${son} ${adet}`);
    assert.equal(uyari(r), '', son);
  }
  // Addaki sayı adetle aynı olsa da ad kesilmez; barkoddan sonraki "lO" adet hücresidir, "TB" ise okunamamıştır
  const r = oku(BASLIK, ILK, '2 ORNEK B 20 8690000001125 20 KUTU 96,40 %0 %20 385,60 1.928,00', '3 ORNEK C TABLET 8690000001132 lO KUTU 96,40 %0 %20 192,80 964,00',
    '4 ORNEK D TABLET 8690000001156 TB KUTU 96,40 %0 %20 192,80 964,00');
  assert.deepEqual(r.kalemler.slice(1).map((k) => [k.urun_adi, k.miktar, k.birim_fiyat]), [['ORNEK B 20', 20, 96.4], ['ORNEK C TABLET', 10, 96.4], ['ORNEK D TABLET', null, 96.4]]);
  assert.match(uyari(r), /4\. satır \(ORNEK D TABLET\): miktar kesin okunamadı/);
});

test('sayıları okunamayan satır kaybolmaz, KDV tutarı fiyat ya da tutar olmaz', () => {
  const r = oku(BASLIK, ILK,
    '2 ORNEK BALM 4 G 8690000001293 0 KUTU 31,50 %0 %20 88,20 441,00',
    '3 ORNEK TOZ 300 G 8690000001309 3 KUTU %0 %10 183,00 1.830,00',
    '4 ORNEK EFERVESAN 20 TB 8690000001316 9 KUTU 47,25 %5 %10 40,40',
    '5 ORNEK SURUP 100 ML 8690000001323 • KUTU %0 %10 53,20 532,00',
    '6 ORNEK JEL 50 G 8690000001262 • •');
  assert.deepEqual(r.kalemler.slice(1).map((k) => [k.barkod, k.miktar, k.birim_fiyat, k.kdv_tutari, k.tutar]), [
    ['8690000001293', null, 31.5, 88.2, 441],
    ['8690000001309', 3, null, 183, 1830],
    ['8690000001316', 9, 47.25, 40.4, null],
    ['8690000001323', null, null, 53.2, 532],
    ['8690000001262', null, null, null, null]
  ]);
  for (const [sira, alan] of [[2, 'miktar'], [3, 'birim fiyat'], [4, 'tutar'], [5, 'miktar, birim fiyat'], [6, 'miktar, birim fiyat']]) assert.match(uyari(r), new RegExp(`${sira}\\. satır \\([^)]*\\): ${alan}`));
});

test('başlığı iki satıra bölünmüş tabloda da iz ve KDV tutarı ayrılır', () => {
  const r = oku('Sıra Ürün Adı Barkod Miktar MF Birim Birim İsk KDV KDV Tutar', 'Fiyat % % Tutarı', ILK,
    '2 ORNEK B MACUN 8690000001149 47 i KUTU 58,90 %0 %20 553,66 2.768,30', '3 ORNEK TOZ 300 G 8690000001309 3 KUTU %0 %10 183,00 1.830,00');
  assert.deepEqual(r.kalemler.map(alanlar), [[16, 2, 'KUTU', 10, 16, 160], [47, null, 'KUTU', 58.9, 553.66, 2768.3], [3, 0, 'KUTU', null, 183, 1830]]);
  assert.match(uyari(r), /2\. satır .*mal fazlası.*\n.*3\. satır .*birim fiyat/);
});

test('koli ve paket birimdir, mal fazlası korunur; addaki paket sözcüğü birim olmaz', () => {
  for (const birim of ['KOLİ', 'KOLI', 'KARTON', 'PAKET', 'PK']) {
    const r = oku(BASLIK, `1 ORNEK SPREY 20 ML 8690000001255 2 1 ${birim} 1.200,00 %0 %10 240,00 2.400,00`, '2 ORNEK JEL 8690000001262 6 KUTU 55,00 %0 %20 66,00 330,00');
    assert.deepEqual(r.kalemler.map(alanlar), [[2, 1, birim, 1200, 240, 2400], [6, 0, 'KUTU', 55, 66, 330]], birim);
    assert.equal(uyari(r), '', birim);
  }
  const ad = oku(BASLIK, '1 ORNEK EKONOMIK PAKET 8690000001255 2 1 KUTU 1.200,00 %0 %10 240,00 2.400,00').kalemler[0];
  assert.deepEqual([ad.urun_adi, ...alanlar(ad)], ['ORNEK EKONOMIK PAKET', 2, 1, 'KUTU', 1200, 240, 2400]);
});

const DAHIL = 'Sıra Ürün Adı Barkod Miktar MF Birim KDV Dahil Birim Fiyat İsk % KDV % KDV Tutarı ';
const TOPLAM = ['KDV Matrahı 1.320,00 TL', 'Hesaplanan KDV 192,00 TL', 'Ödenecek Tutar 1.512,00 TL'];
const DAHIL_SATIR = ['1 ORNEK TERMOMETRE 8690000001194 4 KUTU 180,00 %0 %20 120,00 720,00', '2 ORNEK KAPSUL 8690000001200 10 KUTU 88,00 %10 %10 72,00 792,00'];
test('KDV dahil fiyat sütunu yalnız belge toplamları kanıtlarsa KDV hariç değere çevrilir', () => {
  const dogru = [[150, 120, 600], [80, 72, 720]];
  const deger = (r) => r.kalemler.map((k) => [k.birim_fiyat, k.kdv_tutari, k.tutar]);
  const r = oku(DAHIL + 'KDV Dahil Tutar', DAHIL_SATIR, TOPLAM);
  assert.deepEqual(deger(r), dogru);
  assert.equal(uyari(r), '');
  assert.match(alanKaynaklari(r, { yol: 'ocr' }).satirlar.find((s) => s.alan === 'birim_fiyat').gerekce, /KDV hariç değere çevrildi \(%20\); belgedeki birim 180,00, tutar 720,00/);
  // Dar sütunda başlık iki satıra bölünür
  const bolunmus = oku('Sira Ürün Adı Barkod Miktar MF Birim KDV Dahil Birim isk KDV KDV KDV Dahil', 'Fiyat % % Tutarı Tutar', DAHIL_SATIR, TOPLAM);
  assert.deepEqual(deger(bolunmus), dogru);
  // Yalnız fiyat KDV'li, tutar sütunu KDV'siz
  const net = oku(DAHIL + 'Tutar', DAHIL_SATIR.map((s) => s.replace('720,00', '600,00').replace('792,00', '720,00')), TOPLAM);
  assert.deepEqual(deger(net), dogru);
  assert.equal(uyari(net), '');
  // Kanıt yoksa ya da toplam tutmuyorsa çevrilmez, uyarılır
  for (const toplam of [[], ['KDV Matrahı 1.420,00 TL', 'Hesaplanan KDV 192,00 TL', 'Ödenecek Tutar 1.612,00 TL']]) {
    const x = oku(DAHIL + 'KDV Dahil Tutar', DAHIL_SATIR, toplam);
    assert.deepEqual(deger(x), [[180, 120, 720], [88, 72, 792]]);
    assert.match(uyari(x), /birim fiyatlar KDV dahil yazılmış, KDV hariç fiyata çevrilemedi/);
  }
  // Başlık olağansa ne çevrilir ne uyarılır
  const olagan = oku(BASLIK, ILK, 'KDV Matrahı 160,00 TL', 'Hesaplanan KDV 16,00 TL', 'Ödenecek Tutar 176,00 TL');
  assert.deepEqual([olagan.kalemler[0].birim_fiyat, uyari(olagan)], [10, '']);
});

test('e-Fatura birim kodları Türkçe adla saklanır, bilinmeyen kod değişmez', () => {
  const birim = (kod) => faturaCoz(`<Invoice><DocumentCurrencyCode>TRY</DocumentCurrencyCode><InvoiceLine><InvoicedQuantity unitCode="${kod}">2</InvoicedQuantity>
    <Price><PriceAmount>10</PriceAmount></Price><Item><Name>Ornek Urun</Name></Item></InvoiceLine></Invoice>`).satirlar[0].birim;
  assert.deepEqual(['BX', 'C62', 'NIU', 'CT', 'XYZ', 'constructor'].map(birim), ['KUTU', 'ADET', 'ADET', 'KOLİ', 'XYZ', 'constructor']);
});

// Yalnız başlığı geçerli JPEG: boyut okunur, görüntü çözülmez
const jpeg = (genislik, yukseklik, dolgu) => {
  const sof = Buffer.from([0xff, 0xc0, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  sof.writeUInt16BE(yukseklik, 5);
  sof.writeUInt16BE(genislik, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, dolgu]), sof, Buffer.alloc(100, dolgu), Buffer.from([0xff, 0xd9])]);
};
test('görüntü boyutu başlıktan okunur', () => {
  assert.deepEqual(gorselBoyutu(jpeg(620, 850, 1)), { genislik: 620, yukseklik: 850 });
  assert.equal(gorselBoyutu(Buffer.alloc(300, 1)), null);
  assert.equal(gorselBoyutu(Buffer.from([0xff, 0xd8])), null);
});

test('otomatik stok: belirsiz mal fazlası, çarpansız koli ve düşük çözünürlüklü fotoğraf bekler; iyi fotoğraf girer', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const a = await girisliIstemci(s.base, 'eczaci');
  const id = Number(db.prepare("INSERT INTO ilaclar(ad,barkod,alis_fiyati,satis_fiyati) VALUES ('ORNEK A SURUP','8690000001118',0,90)").run().lastInsertRowid);
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('ORNEK ECZA DEPOSU', '1234567890')").run();
  const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id=? AND sube_id=1').get(id)?.stok || 0;
  const gonder = async (n, hucre, boyut = [1240, 1700]) => {
    const r = await a.post('/api/faturalar', {
      otomatik_stok: true, okuma: 'yerel', sayfalar: ['data:image/jpeg;base64,' + jpeg(...boyut, n).toString('base64')],
      ocr_metin: ['ORNEK ECZA DEPOSU', 'VKN: 1234567890', `Fatura No: ABC202600000020${n}`, `Fatura Tarihi: 0${n}.12.2026`, BASLIK,
        `1 ORNEK A SURUP 8690000001118 ${hucre} 10,00 %0 %10 16,00 160,00`, 'KDV Matrahı 160,00 TL', 'Hesaplanan KDV 16,00 TL', 'Ödenecek Tutar 176,00 TL'].join('\n')
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return { ...r.data, alan: db.prepare("SELECT alan, kontrol, gerekce FROM fatura_alan_kaynaklari WHERE fatura_id = ? AND alan IN ('fatura_no','tarih')").all(r.data.id) };
  };
  const iz = await gonder(1, '16 i KUTU');
  assert.equal(iz.durum, 'kontrol');
  assert.ok(!iz.stok_adedi && iz.stok_bekleme_nedeni);
  const koli = await gonder(2, '16 2 KOLİ');
  assert.ok(!koli.stok_adedi);
  assert.match(koli.stok_bekleme_nedeni, /birimi "KOLİ".*kaç kutu/);
  const dusuk = await gonder(3, '16 2 KUTU', [620, 850]);
  assert.ok(!dusuk.stok_adedi);
  assert.deepEqual(dusuk.alan.map((x) => [x.kontrol, /çözünürlüğü düşük/.test(x.gerekce)]), [[1, true], [1, true]]);
  assert.equal(stok(), 0);
  // Kenarları kırpılmış dar ve uzun fiş ile iyi fotoğraf beklemez
  for (const [n, boyut] of [[4, [600, 2400]], [5, [1240, 1700]]]) {
    const iyi = await gonder(n, '16 2 KUTU', boyut);
    assert.equal(iyi.stok_adedi, 18, JSON.stringify(iyi));
    assert.deepEqual(iyi.alan.map((x) => x.kontrol), [0, 0]);
  }
  assert.equal(stok(), 36);
});
