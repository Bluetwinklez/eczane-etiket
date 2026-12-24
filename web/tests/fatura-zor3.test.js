'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { metindenFaturaCoz, alanKaynaklari } = require('../server/faturaMetinCoz');
const { normalize } = require('../server/faturaOku');
const { satirMaliyeti, kurus } = require('../server/faturaMaliyet');
const kok = path.join(__dirname, 'fixtures/zor-fatura');
const oku = (ad) => fs.readFileSync(path.join(kok, `zor-${ad}.txt`), 'utf8');
const bek = require('./fixtures/zor-fatura/zor3-beklenen.json');
const baslikAlanlari = { fatura_no: 'fatura_no', vkn: 'tedarikci_vkn', tarih: 'tarih', vade_tarihi: 'vade_tarihi', odeme: 'odeme_sekli', tur: 'belge_tipi', kdv_haric: 'kdv_haric', kdv: 'kdv', toplam: 'toplam' };

for (const ad of ['E', 'F', 'F-temiz', 'G-temiz']) {
  test(`zor3 ${ad}: başlık, kalem ve KDV hariç fiyat sözleşmesi`, () => {
    const r = metindenFaturaCoz(oku(ad));
    const b = bek[ad[0]];
    for (const [alan, hedef] of Object.entries(baslikAlanlari)) if (Object.hasOwn(b, alan)) assert.equal(r.baslik[hedef], b[alan], alan);
    assert.equal(r.kalemler.length, b.kalem.length);
    for (const [i, k] of r.kalemler.entries()) {
      const [ad, miktar, oran, tutar] = b.kalem[i];
      assert.deepEqual([k.urun_adi, k.miktar, k.kdv_orani], [ad, miktar, oran]);
      const bekTutar = ad === bek.E.kalem[i]?.[0] ? [360, 491, 330][i] : tutar;
      assert.equal(k.tutar, bekTutar);
    }
  });
}

test('zor3 E: AI şemasıyla aynı birim, satır, stok maliyeti; sıfır KDV korunur', () => {
  const r = metindenFaturaCoz(oku('E'));
  const ai = normalize({ ...r.baslik, kalemler: bek.E.kalem.map(([urun_adi, miktar, kdv_orani], i) => ({ urun_adi, miktar, kdv_orani, birim_fiyat: [60, 245.5, 110][i], tutar: [360, 491, 330][i] })) });
  for (const [i, k] of r.kalemler.entries()) {
    assert.equal(k.birim_fiyat, ai.kalemler[i].birim_fiyat);
    assert.equal(satirMaliyeti(k).birim_maliyet_dahil, satirMaliyeti(ai.kalemler[i]).birim_maliyet_dahil);
  }
  assert.equal(r.kalemler.reduce((t, k) => t + kurus(k.tutar), 0n), 118100n);
  assert.equal(r.kalemler[1].kdv_tutari, 0);
  assert.ok(alanKaynaklari(r, { yol: 'ocr' }).satirlar.some((s) => s.alan === 'birim_fiyat' && /KDV dahil sütun/.test(s.gerekce)));
});

test('zor3 E temiz: OCR adedi düşürdüyse değer uydurulmaz, diğer kalemler korunur', () => {
  const r = metindenFaturaCoz(oku('E-temiz'));
  assert.deepEqual(r.kalemler.map((k) => [k.miktar, k.birim_fiyat, k.tutar]), [[6, 60, 360], [null, null, null], [3, 110, 330]]);
  assert.equal(r.kalemler[1].urun_adi, 'TEST BEBEK MAMASI 2 400 G');
  assert.equal(r.baslik.kdv_haric, 1181);
});

test('zor3: KDV dahil dönüşümü yalnız açık başlıkla; eski/yeni fiyat farkı doğrulanır', () => {
  const normal = metindenFaturaCoz('Ürün Adı Miktar Birim Fiyat KDV% Tutar\nSENTETIK URUN 6 66,00 %10 396,00');
  assert.equal(normal.kalemler[0].birim_fiyat, 66);
  assert.equal(normal.kalemler[0].tutar, 396);
  for (const [m, ad] of [[oku('F').replace('48,00', '49,00'), 'ORNEKPRIL 10 MG 28 TB'], [oku('E').replace('66,00', '67,00'), 'ORNEKAMOL 500 MG 30 TB']]) {
    const [k] = metindenFaturaCoz(m).kalemler;
    assert.deepEqual([k.urun_adi, k.miktar, k.birim_fiyat, k.tutar], [ad, null, null, null], 'hesabı tutmayan satır değersiz kalır');
  }
});

test('zor3 G: özetler kalem olamaz; kolon ve ürün adındaki x, yüzde korunur', () => {
  const r = metindenFaturaCoz(oku('G-temiz'));
  assert.equal(r.baslik.para_birimi, 'TRY', 'oran yerindeki $10 döviz değildir');
  for (const s of ['Tarih/Saat : 30-11-2026 / 17:05', 'Mal Bedeli 318,65', 'KDV 33,10', 'Genel Toplam 351,75', 'Ortalama Vade 14.01.2027']) {
    assert.equal(metindenFaturaCoz(`${s}\n2 x 45,60 %10 91,20`).kalemler.length, 0, s);
  }
  for (const [bozuk, ...degerler] of [['2 x 45,60 %10 99,00', null, null, 10, null], ['2 x 45,60 %33 91,20', 2, 45.6, null, 91.2], ['2 x ?? %10 91,20', 2, null, 10, 91.2]]) {
    assert.deepEqual(metindenFaturaCoz(`1 SENTETIK SURUP 100 ML\n${bozuk}`).kalemler.map((k) => [k.urun_adi, k.miktar, k.birim_fiyat, k.kdv_orani, k.tutar]), [['SENTETIK SURUP 100 ML', ...degerler]], bozuk);
  }
  assert.equal(r.kaynak.kalemler[0].devam.length, 1);
});

test('zor3 G fotoğraf: belirsiz 420/410 oranı boş ve kontrol gerekli; tutar korunur', () => {
  const r = metindenFaturaCoz(oku('G'));
  assert.equal(r.kalemler.length, 4);
  assert.deepEqual(r.kalemler.map((k) => [k.miktar, k.birim_fiyat, k.kdv_orani, k.tutar]), [[2, 45.6, null, 91.2], [1, 99.9, 10, 99.9], [3, 38.4, null, 115.2], [1, 12.35, null, 12.35]]);
  assert.equal(r.baslik.tedarikci_vkn, null, 'VEN şeklinde bozulmuş etiket tahmin edilmez');
  assert.equal(alanKaynaklari(r, { yol: 'ocr' }).satirlar.filter((s) => s.alan === 'kdv_orani' && s.kontrol).length, 4);
});

test('zor3: Türkçe fatura öneki yalnız açık Fatura No etiketiyle kabul edilir', () => {
  assert.equal(metindenFaturaCoz('Fatura No : ÖRK2026000001234').baslik.fatura_no, 'ÖRK2026000001234');
  assert.equal(metindenFaturaCoz('ÖRK2026000001234').baslik.fatura_no, null);
  assert.equal(metindenFaturaCoz('V.D. ÖRNEK VKN:3334445556').baslik.tedarikci_vkn, '3334445556');
});
