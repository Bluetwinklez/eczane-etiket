'use strict';

// Yalnız sentetik kooperatif fişi; OCR modeli, ağ ve canlı veri kullanılmaz.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ornekOku, karsilastir } = require('../scripts/yerel-kiyas');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');

const { metin, beklenen } = ornekOku(path.join(__dirname, 'fixtures', 'termal-bolunmus.txt'));
const BASLIK = 'SN PSF Miktar Ecz. Kari DSF Iskonto KDV Tutar';
const coz = (sayilar, devam = '') => metindenFaturaCoz(`${BASLIK}\n1 SENTETIK URUN 4 MG\n${sayilar}\n${devam}`);

test('termal bölünmüş: iç numara yerine başlıktaki GİB numarası seçilir', () => {
  const r = metindenFaturaCoz(metin);
  assert.equal(r.baslik.fatura_no, beklenen.baslik.fatura_no);
  assert.equal(r.kaynak.baslik.fatura_no.satir.metin, 'ABC2026000123456');
});

test('termal bölünmüş: iki kalemin miktar, tutar, KDV ve iskontosu okunur', () => {
  const r = metindenFaturaCoz(metin);
  assert.equal(r.kalemler.length, 2);
  assert.deepEqual(r.kalemler.map((k) => [k.miktar, k.mf, k.tutar, k.kdv_orani, k.iskonto_orani]), [
    [6, null, 228, 10, 0], [3, null, 216, 10, 10]
  ]);
  assert.deepEqual(r.kalemler.map((k) => k.birim_fiyat), [38, 80]);
  assert.deepEqual(r.kaynak.kalemler[0].devam.map((s) => s.metin), ['50,00 6 12,00 38,00 10', '228,00']);
  assert.equal(r.kaynak.kalemler[0].meta.atama_belirsiz, undefined);
});

test('termal bölünmüş: sentetik beklentinin tüm alanları ve öğrenme kıyası tutar', () => {
  assert.equal(beklenen.kalemler[0].iskonto_orani, 0, 'isk kısa alanı da kıyasa katılır');
  assert.deepEqual(karsilastir(metin, beklenen).farklar, []);
});

test('termal başlık: GİB numarası etiketin önünde, arkasında veya uzak başlıkta bulunur', () => {
  const satirlar = metin.split(BASLIK);
  const ust = satirlar[0].replace(/ABC2026000123456\r?\n/, '');
  for (const baslik of [`ABC2026000123456\n${ust}`, `${ust}ABC2026000123456\n`, `${ust}${'SENTETIK UST BILGI\n'.repeat(30)}ABC2026000123456\n`]) {
    assert.equal(metindenFaturaCoz(`${baslik}${BASLIK}${satirlar[1]}`).baslik.fatura_no, 'ABC2026000123456');
  }
});

test('termal başlık: GİB numarası yoksa etiketli iç numara korunur', () => {
  assert.equal(metindenFaturaCoz(metin.replace(/ABC2026000123456\r?\n/, '')).baslik.fatura_no, '7300112233');
});

test('termal başlık: harf ve rakam karışık GİB öneki seçilir', () => {
  for (const onek of ['A1B', '1AB', 'AB1']) {
    assert.equal(metindenFaturaCoz(metin.replace('ABC2026', `${onek}2026`)).baslik.fatura_no, `${onek}2026000123456`);
  }
});

test('termal bölünmüş: yüzdelik iskonto ve KDV ardından tek tutar birleştirilir', () => {
  const r = coz('100,00 3 12,00 80,00 10 10', '216,00');
  assert.deepEqual([r.kalemler[0].miktar, r.kalemler[0].birim_fiyat, r.kalemler[0].iskonto_orani, r.kalemler[0].kdv_orani, r.kalemler[0].tutar], [3, 80, 10, 10, 216]);
  assert.equal(r.kaynak.kalemler[0].devam.length, 2);
});

test('termal bölünmüş: tutar cinsinden iskonto da kuruş hesabıyla doğrulanır', () => {
  const r = coz('100,00 3 12,00 80,00 30,00 10', '210,00');
  assert.deepEqual([r.kalemler[0].iskonto_orani, r.kalemler[0].tutar, r.kalemler[0].kdv_orani], [12.5, 210, 10]);
});

test('termal bölünmüş: sıfır iskonto sütunu açıkça yazılmışsa korunur', () => {
  const r = coz('50,00 6 12,00 38,00 0 10', '228,00');
  assert.deepEqual([r.kalemler[0].tutar, r.kalemler[0].iskonto_orani, r.kalemler[0].kdv_orani], [228, 0, 10]);
});

test('termal satır: iskonto hücresi boşken aynı satırdaki tutar doğrulanır', () => {
  const r = coz('50,00 6 12,00 38,00 10 228,00');
  assert.deepEqual([r.kalemler[0].birim_fiyat, r.kalemler[0].tutar, r.kalemler[0].iskonto_orani, r.kalemler[0].kdv_orani], [38, 228, 0, 10]);
});

for (const tutar of ['227,98', '227,99', '228,00', '228,01', '228,02']) {
  test(`termal bölünmüş: iki kuruş toleransı içinde yazılı ${tutar} korunur`, () => {
    const r = coz('50,00 6 12,00 38,00 10', tutar);
    assert.equal(r.kalemler[0].tutar, Number(tutar.replace(',', '.')));
    assert.equal(r.kalemler[0].kdv_orani, 10);
  });
}

test('termal bölünmüş: tutarsız, etiketli veya birden çok tutarlı devam birleştirilmez', () => {
  const sayilar = '50,00 6 12,00 38,00 10';
  const once = coz(sayilar).kalemler;
  for (const devam of ['227,97', '228,03', '999,00', 'Genel 228,00', '228,00 10', '--- SAYFA 2 ---\n228,00', '\n228,00']) {
    const r = coz(sayilar, devam);
    assert.deepEqual(r.kalemler, once, devam);
    assert.equal(r.kaynak.kalemler[0].devam.length, 1, devam);
  }
});

test('termal satır: tutarlı mevcut tutar sonraki tek tutarla değiştirilmez', () => {
  for (const sayilar of ['50,00 6 12,00 38,00 0 10 228,00', '50,00 6 12,00 38,00 10 228,00']) {
    const r = coz(sayilar, '999,00');
    assert.equal(r.kalemler[0].tutar, 228);
    assert.equal(r.kalemler[0].kdv_orani, 10);
    assert.equal(r.kaynak.kalemler[0].devam.length, 1);
  }
});

test('termal satır: tutar KDV oranıyla aynı küçük sayı olsa da korunur', () => {
  const r = coz('10,00 2 12,00 5,00 10 10,00', '999,00');
  assert.deepEqual([r.kalemler[0].miktar, r.kalemler[0].tutar, r.kalemler[0].kdv_orani], [2, 10, 10]);
});

test('termal bölünmüş: kuruş altı birim fiyat son çarpımdan sonra yuvarlanır', () => {
  const r = coz('1,00 3 12,00 0,335 10', '1,01');
  assert.deepEqual([r.kalemler[0].tutar, r.kalemler[0].kdv_orani], [1.01, 10]);
  assert.equal(r.kaynak.kalemler[0].meta.atama_belirsiz, undefined);
});
