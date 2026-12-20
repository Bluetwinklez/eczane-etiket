'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ornekOku, karsilastir } = require('../scripts/yerel-kiyas');
const { kritikFarklar } = require('../server/faturaOgrenme');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');
const { execFileSync } = require('node:child_process');

const cok = ornekOku(path.join(__dirname, 'fixtures', 'a4-tip1-cok.txt'));
const yuvarlama = ornekOku(path.join(__dirname, 'fixtures', 'a4-tip1-yuvarlama.txt'));

for (const ad of ['a4-tip1-tek', 'a4-tip1-cok', 'a4-tip1-yuvarlama', 'a4-tip2', 'a4-tip3']) {
  test(`A4 yerel: ${ad} tüm beklenen alanlar ve öğrenme uyumu`, () => {
    const { metin, beklenen } = ornekOku(path.join(__dirname, 'fixtures', `${ad}.txt`));
    const { yerel, beklenen: tamam, farklar } = karsilastir(metin, beklenen);
    for (const [alan, deger] of Object.entries(beklenen.baslik)) assert.equal(yerel.baslik[alan], deger, alan);
    assert.equal(yerel.kalemler.length, beklenen.kalemler.length);
    assert.ok(yerel.kalemler.every((k) => k.miktar > 0 && k.tutar !== null));
    beklenen.kalemler.forEach((k, i) => {
      for (const [alan, deger] of Object.entries(k)) assert.equal(yerel.kalemler[i][alan], deger, `kalem_${i + 1}.${alan}`);
    });
    assert.deepEqual(kritikFarklar(yerel, tamam), []);
    assert.deepEqual(farklar, []);
  });

  test(`A4 yerel: ${ad} tablo öncesindeki miktarlı satırı kalem saymaz`, () => {
    const { metin, beklenen } = ornekOku(path.join(__dirname, 'fixtures', `${ad}.txt`));
    const sonuc = metindenFaturaCoz(`UST BILGI 2 ADET 10,00 20,00\n${metin}`);
    assert.equal(sonuc.kalemler.length, beklenen.kalemler.length);
    assert.ok(sonuc.kaynak.kalemler.every((k) => !k.satir.metin.includes('UST BILGI')));
  });
}

test('yerel: geçerli kalem varsa tutarlı miktarsız satır kaynaklarıyla birlikte elenir', () => {
  const sonuc = metindenFaturaCoz('DEPOSU Bag-28. Bolge 34212\nORNEK URUN 2 ADET 10,00 20,00');
  assert.equal(sonuc.kalemler.length, 1);
  assert.equal(sonuc.kalemler[0].urun_adi, 'ORNEK URUN');
  assert.equal(sonuc.kalemler[0].miktar, 2);
  assert.equal(sonuc.kalemler[0].tutar, 20);
  assert.equal(sonuc.kaynak.kalemler.length, 1);
  assert.equal(sonuc.kaynak.kalemler[0].satir.metin, 'ORNEK URUN 2 ADET 10,00 20,00');
});

test('A4 tip2: tire sonrası boşluklu tarihler etiketlerinden okunur', () => {
  const { metin } = ornekOku(path.join(__dirname, 'fixtures', 'a4-tip2.txt'));
  const sonuc = metindenFaturaCoz(metin.replace('10 14-12-26', '10 15-12-26'));
  assert.equal(sonuc.baslik.tarih, '2026-12-07');
  assert.equal(sonuc.baslik.vade_tarihi, '2026-12-14');
  assert.match(sonuc.kaynak.baslik.tarih.satir.metin, /^Fatura Tarihi:/);
  assert.match(sonuc.kaynak.baslik.vade_tarihi.satir.metin, /Fatura Vadesi:/);
  const irsaliye = metindenFaturaCoz(metin.replace(/^Fatura Tarihi:[^\n]+/m, ''));
  assert.equal(irsaliye.baslik.tarih, '2026-12-07');
  assert.match(irsaliye.kaynak.baslik.tarih.satir.metin, /^Irsaliye Tarihi:/);
});

test('A4: tam tutar hücresi net fiyat çarpımıyla ezilmez', () => {
  const sonuc = metindenFaturaCoz(cok.metin.replace('10 1.500', '10 1.499,99'));
  assert.equal(sonuc.kalemler[0].tutar, 1499.99);
  assert.equal(sonuc.kalemler[0].birim_fiyat, 300);
});

test('A4: kesik tutar net fiyatla ve kuruş hesabıyla tamamlanır', () => {
  const sonuc = metindenFaturaCoz(cok.metin.replace('300,00 10 1.500', '300,04 10 1.500,'));
  assert.equal(sonuc.kalemler[0].tutar, 1500.20);
});

for (const [ozet, tutar] of [['85.183,65', 85183.65], ['85.183,75', 85183.75], ['85.183,64', 85183.70], ['85.183,76', 85183.70]]) {
  test(`A4: tek kesik tutarda beş kuruş sınırı (${ozet})`, () => {
    const sonuc = metindenFaturaCoz(yuvarlama.metin.replace('85.183,67', ozet));
    assert.equal(sonuc.kalemler[0].tutar, tutar);
    assert.equal(sonuc.kalemler[0].birim_fiyat, 8518.37);
  });
}

test('A4: tam tutar ve özetsiz kesik tutar yuvarlama için değiştirilmez', () => {
  assert.equal(metindenFaturaCoz(yuvarlama.metin.replace('10 85.183,', '10 85.183,70')).kalemler[0].tutar, 85183.70);
  assert.equal(metindenFaturaCoz(yuvarlama.metin.replace(/Toplam 1 kalem[^\n]+/, '')).kalemler[0].tutar, 85183.70);
});

test('A4: tek kesik tutar, tam okunan diğer kalemlerin ardından kalan özete eşitlenir', () => {
  const metin = cok.metin.replace('10 800', '10 800,00').replace('10 200', '10 200,00').replace('2.500,00 TL', '2.499,97 TL');
  assert.deepEqual(metindenFaturaCoz(metin).kalemler.map((k) => k.tutar), [1499.97, 800, 200]);
});

for (const [ozet, tutarlar] of [['2.499,87', [1499.95, 799.96, 199.96]], ['2.500,15', [1500.05, 800.05, 200.05]], ['2.499,85', [1499.95, 799.95, 199.95]], ['2.500,16', [1500, 800, 200]]]) {
  test(`A4: birden çok kesik tutarda toplam toleransı ve kuruş dağıtımı (${ozet})`, () => {
    const sonuc = metindenFaturaCoz(cok.metin.replace('2.500,00 TL', `${ozet} TL`));
    assert.deepEqual(sonuc.kalemler.map((k) => k.tutar), tutarlar);
  });
}

test('A4: tip2 Krm-T yüzdesi ve tip3 Ek Fi PSF sütunundan alınır', () => {
  const tip2 = ornekOku(path.join(__dirname, 'fixtures', 'a4-tip2.txt'));
  const tip3 = ornekOku(path.join(__dirname, 'fixtures', 'a4-tip3.txt'));
  assert.equal(metindenFaturaCoz(tip2.metin).kalemler[0].iskonto_orani, 30);
  assert.equal(metindenFaturaCoz(tip3.metin).kalemler[0].psf, 200);
  assert.equal(tip2.beklenen.kalemler[0].iskonto_orani, 30);
  assert.equal(tip3.beklenen.kalemler[0].psf, 200);
  assert.deepEqual(karsilastir(tip2.metin, { ...tip2.beklenen, kalemler: [{ ...tip2.beklenen.kalemler[0], iskonto_orani: 31 }] }).farklar, ['kalem_1.iskonto_orani']);
  assert.deepEqual(karsilastir(tip3.metin, { ...tip3.beklenen, kalemler: [{ ...tip3.beklenen.kalemler[0], psf: 201 }] }).farklar, ['kalem_1.psf']);
});

test('A4: günler farklıysa en uzun vade, açık ödeme tarihi varsa o tarih alınır', () => {
  const farkli = metindenFaturaCoz(cok.metin);
  assert.equal(farkli.baslik.vade_gunu, 90);
  assert.equal(farkli.baslik.vade_tarihi, '2027-02-08');
  assert.match(farkli.kaynak.uyarilar.join('\n'), /en uzun vade \(90 gün\)/);
  assert.match(farkli.kaynak.baslik.vade_gunu.satir.metin, /^GOZ DAMLASI/);
  const sonuc = metindenFaturaCoz(cok.metin + '\nÖDEME TARIHI: 18/03/2027 ( 2750 TL = KDV :250 + MATRAH :2500)');
  assert.equal(sonuc.baslik.vade_tarihi, '2027-03-18');
});

test('A4: fatura tarihi irsaliye tarihinden önceliklidir', () => {
  const sonuc = metindenFaturaCoz(cok.metin + '\nFatura Tarihi: 11/11/2026');
  assert.equal(sonuc.baslik.tarih, '2026-11-11');
  assert.equal(sonuc.baslik.vade_tarihi, '2027-02-09');
});

test('A4: metinde bulunmayan fatura numarası üretilmez', () => {
  assert.equal(metindenFaturaCoz(yuvarlama.metin.replace('Fatura No : DSD2026000000102', '')).baslik.fatura_no, null);
});

test('yerel kıyas: yalnız farklı alan adlarını yazar', () => {
  const script = path.join(__dirname, '..', 'scripts', 'yerel-kiyas.js');
  const dosya = path.join(__dirname, 'fixtures', 'a4-tip1-tek.txt');
  const { metin, beklenen } = ornekOku(dosya);
  assert.deepEqual(karsilastir(metin.replace('Fatura No : DSD2026000000101', ''), beklenen).farklar, ['fatura_no']);
  assert.equal(execFileSync(process.execPath, [script, dosya], { encoding: 'utf8' }), '');
  const uyumlu = path.join(__dirname, 'fixtures', 'a4-tip2.txt');
  assert.equal(execFileSync(process.execPath, [script, uyumlu], { encoding: 'utf8' }), '');
});
