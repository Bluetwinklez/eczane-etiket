const test = require('node:test');
const assert = require('node:assert/strict');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');

const EK_GURULTU = `s-Fatura Fatura Tarihi : 18.12 2026
30a Fatura Saati 17:37:47
57 PSF Miktar Eoz. Kârı OSP İskonto KDV Tutar
1 BURUN SPREYI 400 IU 20 ML ORAL SPRE
300,00 1 16,67 250,00 1 I 247,50
Vade = 1.8.03.2027 | 267,30
Brit Jutar 300,00 *1 Kdv Ntr 247,50 Toplam 247,50
Kev Dúşümü 2,50 41 Kdv 2,48 Aidiyet Isk. 0,00`;

test('termal fiş: 57 başlığı, bozuk tarih ayraçları ve harfli KDV hücresi okunur', () => {
  for (const kdv of ['I', 'l', '|']) {
    const r = metindenFaturaCoz(EK_GURULTU.replace('1 I 247,50', `1 ${kdv} 247,50`));
    assert.equal(r.baslik.tarih, '2026-12-18');
    assert.equal(r.baslik.vade_tarihi, '2027-03-18');
    assert.equal(r.kalemler.length, 1);
    const [k] = r.kalemler;
    assert.equal(k.urun_adi, 'BURUN SPREYI 400 IU 20 ML ORAL SPRE');
    assert.deepEqual([k.miktar, k.tutar, k.kdv_orani], [1, 247.5, 1]);
    assert.equal(r.kaynak.kalemler[0].satir.metin, '1 BURUN SPREYI 400 IU 20 ML ORAL SPRE');
    assert.ok(r.kaynak.kalemler[0].meta.duzeltilen.some((d) => d.alan === 'kdv_orani' && d.ham === kdv));
  }
});

test('termal fiş: tarih onarımı takvimde geçersiz gün ve ay üretmez', () => {
  for (const tarih of ['31.02 2026', '18.13 2026', '29.02 2026']) {
    assert.equal(metindenFaturaCoz(EK_GURULTU.replace('18.12 2026', tarih)).baslik.tarih, null, tarih);
  }
  for (const vade of ['3.2.03.2027', '1.8.13.2027', '2.9.02.2027', '3.1.04.2027']) {
    assert.equal(metindenFaturaCoz(EK_GURULTU.replace('1.8.03.2027', vade)).baslik.vade_tarihi, null, vade);
  }
  assert.equal(metindenFaturaCoz(EK_GURULTU.replace('18.12 2026', '29.02 2024')).baslik.tarih, '2024-02-29');
  assert.equal(metindenFaturaCoz(EK_GURULTU.replace('1.8.03.2027', '2.8.02.2027')).baslik.vade_tarihi, '2027-02-28');
});

test('termal fiş: harfli hücreler KDV sütunu dışında rakama çevrilmez', () => {
  for (const hucreler of ['300,00 I 16,67 250,00 1 1 247,50', '300,00 1 16,67 I 1 1 247,50', '300,00 1 16,67 250,00 I 1 247,50']) {
    const r = metindenFaturaCoz(EK_GURULTU.replace('300,00 1 16,67 250,00 1 I 247,50', hucreler));
    assert.ok(!r.kalemler.some((k) => k.miktar === 1 && k.tutar === 247.5 && k.kdv_orani === 1));
  }
});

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

const KESIK_PSF = `SF PSF Miktar Ecz. Kârı OSF Ískonto KDV Tutar
1 GOZ ICI ENJEKSIYON 40 MG/ML 1 FLAKON
10.000,5 5 12,02 8.000,00 41 10 23.600,00
Vade = 18.03.2027 25.960,00
Brit Jutar 50.002,50 81 Kdv Mtr 0,00 Toplam 23.600,00
K Düşümú 4.545,68 81 Kdv 0,00 Aidiyet Isk. 0,00
Eczac: Kâri 5.461,00 %10 Kdv Mtr 23.600,00 Toplam 23.600,00
Me. Bedeli 40.000,00 810 Kdv 2.360,00 Kdv 2.360,00
Kum fek 16.400,00 *20 Kdv Mtr 0,00 Genel 25.960,00
Dicar: Isk 0,00 $20 Kdv 0,00 Ortalama Vade 18.03.2027`;

test('termal fiş: kesik PSF ve işaretsiz iskonto kalemi kaybettirmez', () => {
  const { baslik, kalemler } = metindenFaturaCoz(KESIK_PSF);
  assert.equal(kalemler.length, 1);
  const [k] = kalemler;
  assert.equal(k.urun_adi, 'GOZ ICI ENJEKSIYON 40 MG/ML 1 FLAKON');
  assert.equal(k.miktar, 5);
  assert.equal(k.tutar, 23600);
  assert.equal(k.kdv_orani, 10);
  assert.equal(k.birim_fiyat, 8000);
  assert.equal(k.psf, null);
  assert.equal(baslik.kdv_haric, 23600);
  assert.equal(baslik.kdv, 2360);
  assert.equal(baslik.toplam, 25960);
  assert.equal(baslik.vade_tarihi, '2027-03-18');
});

test('termal fiş: ortalama vade yokken ayraçsız vade satırı okunur', () => {
  const { baslik } = metindenFaturaCoz(KESIK_PSF.split('Dicar:')[0]);
  assert.equal(baslik.vade_tarihi, '2027-03-18');
});

const SUNUCU_OCR = `St PSF Miktar Ecz. Kârı OSF İskonto KDV Tutar
1 GOZ ICI ENJEKSIYON 40 MG/ML 1 FLAKO
10.000,=5 5 12,02 8 .000,00 41 10 23.600,00
Vade = 18.03.2027 | 25.960,00
Brlt Jutar 50.002,50 *1 Kdv Mtr 0,00 Toplam 23.600,00
Ke Dügünu 4.545,68 §1 Kdv 0,00 Aidiyet Isk. 0,00
Ecuac: Kâri 5.461,00 *10 Kdv Mtr 23.600,00 Toplam 23.600,00
He. Bedeli 40.000,00 410 Kdv 2.360,00 Kdv 2.360,00
Kum Iek 16.400,00 *20 Kdv Mtr 0.00 Genel 25.960,00
Picar: Isk 0,00 420 Kdv 0,00 Ortalama Vade 16.03.2027`;

test('termal fiş: sunucu OCR gürültüsünde St başlığı ve kalem korunur, bozuk PSF boş kalır', () => {
  for (const psf of ['10.000,=5', '10.000,=50']) {
    const r = metindenFaturaCoz(`UST BILGI 999,00\n${SUNUCU_OCR.replace('10.000,=5', psf)}`);
    assert.equal(r.kalemler.length, 1);
    const [k] = r.kalemler;
    assert.equal(k.urun_adi, 'GOZ ICI ENJEKSIYON 40 MG/ML 1 FLAKO');
    assert.equal(k.miktar, 5);
    assert.equal(k.birim_fiyat, 8000);
    assert.equal(k.tutar, 23600);
    assert.equal(k.kdv_orani, 10);
    assert.equal(k.psf, null);
    assert.deepEqual([r.baslik.kdv_haric, r.baslik.kdv, r.baslik.toplam], [23600, 2360, 25960]);
    assert.equal(r.kaynak.kalemler[0].satir.metin, '1 GOZ ICI ENJEKSIYON 40 MG/ML 1 FLAKO');
  }
});

test('termal fiş: açık Vade satırı farklı Ortalama Vade tarihinden önceliklidir', () => {
  for (const etiket of ['Ortalama', 'Ortalana']) {
    const metin = SUNUCU_OCR.replace('Ortalama', etiket);
    assert.equal(metindenFaturaCoz(metin).baslik.vade_tarihi, '2027-03-18');
    const satirlar = metin.split('\n');
    satirlar.splice(3, 0, satirlar.pop());
    assert.equal(metindenFaturaCoz(satirlar.join('\n')).baslik.vade_tarihi, '2027-03-18');
  }
});

test('termal fiş: tablo başlığının üzerindeki üst bilgiler kalem olmaz', () => {
  const r = metindenFaturaCoz(`Istanbul GELİR İDARESİ
b BAŞANLIĞI 0
120263 P
Teslimat: T1 Eczane : abc 19287 Fatura No : 6188500000
ABC2026000000123
${KESIK_PSF}`);
  assert.equal(r.kalemler.length, 1);
  assert.equal(r.kalemler[0].urun_adi, 'GOZ ICI ENJEKSIYON 40 MG/ML 1 FLAKON');
  assert.equal(r.kalemler[0].miktar, 5);
  assert.equal(r.kalemler[0].tutar, 23600);
  assert.equal(r.kaynak.kalemler[0].satir.metin, '1 GOZ ICI ENJEKSIYON 40 MG/ML 1 FLAKON');
});

test('termal fiş: PSF, Miktar ve Tutar başlığı üstteki tutarlı satırı da dışarıda bırakır', () => {
  const metin = `UST BILGI 999,00\n${KESIK_PSF.replace('SF PSF Miktar Ecz. Kârı OSF Ískonto KDV Tutar', 'PSF Miktar Tutar')}`;
  const r = metindenFaturaCoz(metin);
  assert.equal(r.kalemler.length, 1);
  assert.equal(r.kalemler[0].tutar, 23600);
});

test('termal fiş: geçerli kalem varken miktarsız ve sıfır/boş tutarlı satır elenir', () => {
  for (const satir of ['b BAŞANLIĞI 0', 'ORNEK URUN 8690000000000 ???']) {
    const metin = KESIK_PSF.replace('\n1 GOZ', `\n${satir}\n1 GOZ`);
    const r = metindenFaturaCoz(metin);
    assert.equal(r.kalemler.length, 1);
    assert.equal(r.kalemler[0].tutar, 23600);
    assert.equal(r.kaynak.kalemler.length, 1);
    assert.equal(r.kaynak.kalemler[0].satir.metin, '1 GOZ ICI ENJEKSIYON 40 MG/ML 1 FLAKON');
    assert.equal(metindenFaturaCoz(satir).kalemler.length, 1, 'başka geçerli kalem yoksa satır korunur');
  }
});

test('termal fiş: miktarı bulunan sıfır tutarlı kalem korunur', () => {
  const metin = KESIK_PSF.replace('\n1 GOZ', '\nBEDELSIZ URUN 2 ADET 0,00\n1 GOZ');
  const r = metindenFaturaCoz(metin);
  assert.equal(r.kalemler.length, 2);
  assert.equal(r.kalemler[0].miktar, 2);
  assert.equal(r.kalemler[0].tutar, 0);
  const bedelsiz = metindenFaturaCoz('b BAŞANLIĞI 0\nBEDELSIZ URUN 2 ADET 0,00');
  assert.equal(bedelsiz.kalemler.length, 1);
  assert.equal(bedelsiz.kalemler[0].urun_adi, 'BEDELSIZ URUN');
});
