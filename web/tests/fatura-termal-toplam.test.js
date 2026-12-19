const test = require('node:test');
const assert = require('node:assert/strict');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');

const COK = `SN PSF Miktar Ecz. Kârı DSF İskonto KDV Tutar
2 PARASETAMOL 500 MG 20 TABLET
1.250,00 3 13,64 980,50 28+5 10 2.941,50
Vade = 08.12.2026 | 3.235,65
Arit Cutar 3.750,00 §1 Kdv Mtr 0,00 Toplam 2.941,50
İdv Düşümü 340,91 *1 Kdv 0,00 Aidiyet Isk. 0,00
Eczac: Kârı 464,77 *10 Kdv Mtr 2.941,50 Toplam 2.941,50
Mal Bedeli 2.945,00 *10 Kdv €94,15 Kdv 294,15
turum İsk 0,00 820 Kdv Mtr 0,00 Genel 3.235,65
icar: tsk 0,00 *20 Kdv 0,00 Ortalama Vade 08.12.2026
Ödene Isk 3,50 *26 Kdv Mtr 0,00
Diğer fsk 0,00 826 Kdv 0,00`;

const TEK = `SN PSF Miktar Ecz. Kârı DSF İskonto KDV Tutar
1 NUROFEN 200 MG 20 TABLET
289,50 1 16,67 238,86 1 1 236,47
Vade = 08.12.2026 | 260,12
Brüt Tutar 289,50 *1 Kdv Mtr 0,00 Toplam 236,47
Mal Bedeli 238,86 *10 Kdv Mtr 236,47 Toplam 236,47
Diğer Isk 2,39 *10 Kdv 23,65 Kdv 23,65
Özel Isk 0,00 820 Kdv Mtr 0,00 Genel 260,12
Kurum İsk 0,00 *20 Kdv 0,00 Ortalama Vade 08.12.2026`;

test('termal fiş: çok kalemli özet sağ sütundan okunur, özet satırları kalem olmaz', () => {
  const r = metindenFaturaCoz(COK);
  assert.equal(r.baslik.kdv_haric, 2941.5);
  assert.equal(r.baslik.kdv, 294.15);
  assert.equal(r.baslik.toplam, 3235.65);
  assert.equal(r.baslik.vade_tarihi, '2026-12-08');
  assert.equal(r.baslik.para_birimi, 'TRY');
  assert.equal(r.kalemler.length, 1);
  const k = r.kalemler[0];
  assert.equal(k.urun_adi, 'PARASETAMOL 500 MG 20 TABLET');
  assert.equal(k.miktar, 3);
  assert.equal(k.birim_fiyat, 980.5);
  assert.equal(k.tutar, 2941.5);
  assert.equal(k.psf, 1250);
  assert.equal(k.iskonto_orani, 31.6);
});

test('termal fiş: tek kalemli varyant', () => {
  const r = metindenFaturaCoz(TEK);
  assert.equal(r.baslik.kdv_haric, 236.47);
  assert.equal(r.baslik.kdv, 23.65);
  assert.equal(r.baslik.toplam, 260.12);
  assert.equal(r.kalemler.length, 1);
  const k = r.kalemler[0];
  assert.equal(k.miktar, 1);
  assert.equal(k.birim_fiyat, 238.86);
  assert.equal(k.tutar, 236.47);
  assert.equal(k.psf, 289.5);
  assert.equal(k.iskonto_orani, 1);
});
