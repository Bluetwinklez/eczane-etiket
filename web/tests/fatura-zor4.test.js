'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { metindenFaturaCoz, alanKaynaklari } = require('../server/faturaMetinCoz');
const { normalize } = require('../server/faturaOku');
const { kurus } = require('../server/faturaMaliyet');
const bek = require('./fixtures/zor-fatura/zor4-beklenen.json');
const oku = (ad) => fs.readFileSync(path.join(__dirname, 'fixtures/zor-fatura', `zor-${ad}.txt`), 'utf8');
const baslik = 'Urun Adet Fiyat KDV Tutar';

test('zor4 H: iki sayfada 26 kalem, tarihler ve açık KDV toplamı; kaynak sayfası korunur', () => {
  const r = metindenFaturaCoz(oku('H'));
  for (const a of ['fatura_no', 'tarih', 'vade_tarihi', 'kdv_haric', 'kdv', 'toplam']) assert.equal(r.baslik[a], bek.H[a], a);
  assert.equal(r.baslik.tedarikci_vkn, bek.H.vkn);
  assert.equal(r.kalemler.length, 26);
  bek.H.kalem.forEach(([ad, ...sayilar], i) => {
    assert.deepEqual(['miktar', 'birim_fiyat', 'kdv_orani', 'tutar'].map((a) => r.kalemler[i][a]), sayilar);
    if (![20, 21].includes(i)) assert.equal(r.kalemler[i].urun_adi, ad);
  });
  // OCR'ın ad/doz hatası aritmetikle düzeltilmez, özgün metin korunur.
  assert.equal(r.kalemler[20].urun_adi, 'DENEME URUN 21 I 210 MG 20 TB');
  assert.equal(r.kalemler[21].urun_adi, 'DENEME URUN 22 2220 MG 20 TB');
  assert.equal(r.kalemler.reduce((t, k) => t + kurus(k.tutar), 0n), kurus(bek.H.kdv_haric));
  assert.equal(r.kaynak.kalemler[18].satir.sayfa, 2);
  assert.equal(r.kaynak.baslik.kdv.satir.metin, 'KDV Toplami: 1.305,35');
});

for (const ad of ['I', 'I-temiz']) test(`zor4 ${ad}: para simgeleri, üç kalem, belge iskontosu ve AI ile aynı MF`, () => {
  const r = metindenFaturaCoz(oku(ad));
  for (const a of ['fatura_no', 'tarih', 'vade_tarihi', 'kdv_haric', 'kdv']) assert.equal(r.baslik[a], bek.I[a], a);
  assert.equal(r.baslik.tedarikci_vkn, bek.I.vkn);
  assert.equal(r.baslik.odeme_sekli, 'vadeli');
  assert.equal(r.baslik.vade_gunu, 30);
  assert.equal(r.baslik.iskonto, 12.5);
  assert.equal(r.baslik.toplam, ad === 'I' ? null : bek.I.toplam, 'fotoğrafta okunmayan toplam uydurulmaz');
  const kalemler = bek.I.kalem.map(([urun_adi, adet, birim_fiyat, kdv_orani, tutar], i) => ({ urun_adi, miktar: i === 1 ? 0 : adet, mf: i === 1 ? adet : 0, birim_fiyat, kdv_orani, tutar }));
  const ai = normalize({ kalemler });
  assert.equal(r.kalemler.length, 3);
  for (const alan of ['urun_adi', 'miktar', 'mf', 'birim_fiyat', 'kdv_orani', 'tutar']) assert.deepEqual(r.kalemler.map((k) => k[alan]), ai.kalemler.map((k) => k[alan]), alan);
  assert.equal(r.kalemler.reduce((t, k) => t + kurus(k.tutar), 0n) - kurus(r.baslik.iskonto), kurus(r.baslik.kdv_haric));
  assert.ok(alanKaynaklari(r, { yol: 'ocr' }).satirlar.some((s) => s.alan === 'birim_fiyat' && s.kontrol && /OCR harf.rakam/.test(s.gerekce)));
});

for (const simge of ['₺', 'TL', 't', 'Ł', '£', 'ξ', '6', '7']) test(`zor4 para ön eki ${simge}: sağdaki para hücreleri satır hesabıyla doğrulanır`, () => {
  for (const h of [baslik, '']) {
    const r = metindenFaturaCoz(`${h}\nSENTETIK URUN 20 ${simge}76,86 10% ${simge}1.537,20`);
    assert.equal(r.kalemler.length, 1);
    assert.deepEqual(['miktar', 'birim_fiyat', 'tutar'].map((a) => r.kalemler[0][a]), [20, 76.86, 1537.2]);
  }
});

test('zor4: belge para ön eki yalnız net + vergi = toplam eşitliğiyle ayıklanır', () => {
  for (const simge of ['₺', 'TL', 't', 'Ł', '£', 'ξ', '6', '7']) {
    const r = metindenFaturaCoz(`${baslik}\nSENTETIK URUN 5 352,09 10% 1.760,45\nKDV Haric: ${simge}1.760,45\nKDV: ${simge}199,45\nToplam: ${simge}1.959,90`);
    assert.deepEqual(['kdv_haric', 'kdv', 'toplam'].map((a) => r.baslik[a]), [1760.45, 199.45, 1959.9], simge);
  }
  assert.equal(metindenFaturaCoz('KDV Haric: 61.760,45').baslik.kdv_haric, 61760.45);
  const dogru = metindenFaturaCoz('KDV Haric: 6.000,00\nKDV: 600,00\nToplam: 6.600,00');
  assert.deepEqual(['kdv_haric', 'kdv', 'toplam'].map((a) => dogru.baslik[a]), [6000, 600, 6600]);
  const normal = metindenFaturaCoz(`${baslik}\nSENTETIK URUN 1 676,86 10% 676,86`);
  assert.equal(normal.kalemler[0].birim_fiyat, 676.86, 'tutarlı gerçek 6 rakamı silinmez');
  const bozuk = metindenFaturaCoz(`${baslik}\nSENTETIK URUN 20 t76,86 10% t1.538,20`);
  assert.deepEqual(bozuk.kalemler.map((k) => [k.urun_adi, k.birim_fiyat, k.tutar]), [['SENTETIK URUN', null, null]], 'eşitlik tutmuyorsa simge varsayılmaz');
});

test('zor4: özet ve iskonto ürün değildir; yalnız açık sıfır fiyat bedelsiz olur', () => {
  for (const s of ['KDV Haric: 61.760,45', 'Ky Haric: 61.760,45', 'Iskonto -₺12,50']) {
    assert.equal(metindenFaturaCoz(s).kalemler.length, 0, s);
    assert.equal(metindenFaturaCoz(`${baslik}\n${s}`).kalemler.length, 0, s);
  }
  assert.equal(metindenFaturaCoz('Iskonto -₺12,50').baslik.iskonto, 12.5);
  const r = metindenFaturaCoz(`${baslik}\nSENTETIK URUN (BEDELSIZ) 2 ₺1,00 10% ₺2,00`);
  assert.equal(r.kalemler[0].miktar, 2, 'pozitif fiyat MF sayılmaz');
  const yalnizMf = metindenFaturaCoz(`${baslik}\nSENTETIK URUN (BEDELSIZ) 2 ₺0,00 10% ₺0,00`);
  assert.deepEqual([yalnizMf.kalemler[0].miktar, yalnizMf.kalemler[0].mf], [0, 2]);
});

test('zor4: 12 kısa ay Türkçe/ASCII, düzenlenme tarihi ve yıl aşan vade', () => {
  for (const [i, aylar] of [['Oca'], ['Şub', 'Sub'], ['Mar'], ['Nis'], ['May'], ['Haz'], ['Tem'], ['Ağu', 'Agu'], ['Eyl'], ['Eki'], ['Kas'], ['Ara']].entries()) {
    for (const ay of aylar) assert.equal(metindenFaturaCoz(`Düzenlenme: 07 ${ay} 2026`).baslik.tarih, `2026-${String(i + 1).padStart(2, '0')}-07`);
  }
  assert.equal(metindenFaturaCoz('Tarih: 31 Şub 2026').baslik.tarih, null);
  const r = metindenFaturaCoz('Tarih: 07 Ara 2026\nOdeme: 30 gun vadeli');
  assert.equal(r.baslik.vade_tarihi, '2027-01-06');
  const acik = metindenFaturaCoz('Tarih: 07 Ara 2026\nVade Tarihi: 09.01.2027\nOdeme: 30 gun vadeli');
  assert.equal(acik.baslik.vade_tarihi, '2027-01-09', 'açık vade tarihi önceliklidir');
});
