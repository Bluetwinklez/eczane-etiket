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

const BOZUK_A = `5A PSF Miktar Eoz. Kârı OSF İskonto KDV Tutar
1
VITAMIN D DAMLA 20 ML
300,00 1 16,67 250,00 1 1 247,50
Vade = 1.8.03.2027 | 250,00
Brit Putar 300,00 81 Kdv Mtr 247,50 Toplam 247,50
Ker Düşümú 2,48 81 Kdv 2,48 Aidiyet Isk. 0,00
Eczac: Kári 28,00 810 Kdv Mtr 0,00 Toplam 247,50
Me. Bedeli 249,98 810 Kdv 0,00 Kdv 2,48
Ktrum Isk 0,30 820 Kdv Mtr 0,00 Genel 249,98
Dicar: Igk 0,30 *20 Kdv 0,00 Ortalama Vade 18.03.2027
Öceme Isk 0,00 826 Kdv Mtr 0,00
Diger Iek 2,39 826 Kdv 0,00
Özel sk 0,00`;

const BOZUK_B = `a PSF Miktar Ecz. Kåra Iskonto KOV Tutar
1 ENJEKTABL TOZ 20MG
2.900, 1 14,66 2 26,32 10 2.250,00
Vade - 18 03.2027 | 2.475,00
2.900,00 41 Kdv NEE zo Toplam 2.250,00
265, ER Kdv 00 Aldiyet Isk 0.00
FARE 389,86 430 F HeR 2.7 32 Toplam 2.250,00
eC
1 Bodel 2.250,00 430 KdP 28 73 Adv 225,00
a 208 0,0 620 Kdr Htr D. Genel 2.475,00
er In 0, 420 Kd b 00 Ortalana Vade 18.03.2027
lek 0. 50 526 Kd He 00
n
Zok 0,20 426 Kd 2 00
Ce 0,50`;

test('termal fiş: etiketleri bozuk özet (OSF, Brit Putar, Me. Bedeli) yine de okunur', () => {
  const r = metindenFaturaCoz(BOZUK_A);
  assert.equal(r.baslik.kdv_haric, 247.5);
  assert.equal(r.baslik.kdv, 2.48);
  assert.equal(r.baslik.toplam, 249.98);
  assert.equal(r.baslik.vade_tarihi, '2027-03-18', 'bozuk "Vade =" yerine Ortalama Vade');
  assert.equal(r.kalemler.length, 1);
  assert.deepEqual([r.kalemler[0].miktar, r.kalemler[0].tutar, r.kalemler[0].psf], [1, 247.5, 300]);
});

test('termal fiş: çok gürültülü özette KDV etiketi bozuksa tutarlılıktan okunur', () => {
  const r = metindenFaturaCoz(BOZUK_B);
  assert.equal(r.baslik.kdv_haric, 2250);
  assert.equal(r.baslik.kdv, 225);
  assert.equal(r.baslik.toplam, 2475);
  assert.equal(r.baslik.vade_tarihi, '2027-03-18');
  assert.equal(r.kalemler.length, 1);
  assert.deepEqual([r.kalemler[0].miktar, r.kalemler[0].tutar], [1, 2250]);
  // KDV etiketi hiç okunmasa da toplam - KDV hariç ile bulunur
  const r2 = metindenFaturaCoz(BOZUK_B.replace('Adv 225,00', 'Xyz 225,00'));
  assert.equal(r2.baslik.kdv, 225);
});
