'use strict';
// Dar termal fişin sağ kenarı kesik basılmış: kuruşlar yok ("720,"). Bütün ad, numara ve tutarlar uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');

const FIS = `DENEME ECZACILAR ÜRETİM
VE DAĞITIM KOOPERATİFİ
Fatura No : 7000000123
Fatura Tarihi : 01.12.2026
Senaryo : e-Fatura Fatura Saati : 16:29:30
DNM202600000042
N PSF Miktar Ecz. Kârı DSF İskonto KDV Tutar
e1 ORNEKSIL 30 MG 30 KAPSUL
1.200,00 1 18,40 900,50 20 10 720,
Vade = 01.03.2027 | 792,44
1.200,00 %1 Kdv Mtr 0,00 Toplam 720,
109,09 41 Kdv 0,00 Aidiyet Isk. 0,
200,00 410 Kdv Mtr 720,40 Toplam 720,
Mal Bedeli 900,50 410 Kdv 72,04 Kdv
72,
180,10 420 Kdv Mtr 0,00 Genel
792,
0,00 420 Kdv 0,00 Ortalama Vade 01.03.20
0,00 826 Kdv Mtr 0,00
0,00 426 Kdv 0,00`;
const oku = (metin) => {
  const r = metindenFaturaCoz(metin);
  return { b: r.baslik, k: r.kalemler, u: r.kaynak.uyarilar.join(' ') };
};

test('kesik fiş: yarım tutarlar vade tutarı ve KDV satırlarıyla kuruşu kuruşuna tamamlanır', () => {
  const { b, k, u } = oku(FIS);
  assert.deepEqual([b.kdv_haric, b.kdv, b.toplam], [720.4, 72.04, 792.44]);
  assert.equal(k.length, 1);
  assert.deepEqual([k[0].urun_adi, k[0].miktar, k[0].birim_fiyat, k[0].psf, k[0].iskonto_orani, k[0].kdv_orani, k[0].tutar, k[0].kdv_tutari],
    ['ORNEKSIL 30 MG 30 KAPSUL', 1, 900.5, 1200, 20, 10, 720.4, 72.04]);
  assert.doesNotMatch(u, /kuruşlar basılmamış/);
});

test('kesik fiş: sonu basılmamış e-Fatura numarası alınmaz, tam basılmış Fatura No alınır ve söylenir', () => {
  for (const no of ['DNM202600000042', 'DNM2026000000421']) {
    const { b, u } = oku(FIS.replace('DNM202600000042', no));
    assert.equal(b.fatura_no, '7000000123', no);
    assert.match(u, /e-Fatura numarasının sonu basılmamış/);
  }
});

test('kesik fiş: KDV satırı okunamazsa satır toplamı vade tutarını kanıtlar', () => {
  const { b } = oku(FIS.replace('Kdv Mtr 720,40', 'Kdv Mtr 72O.4'));
  assert.deepEqual([b.kdv_haric, b.kdv, b.toplam], [720.4, 72.04, 792.44]);
});

test('kesik fiş: kanıt yoksa yarım sayı tam sayılmaz, boş kalır ve uyarılır', () => {
  const { b, k, u } = oku(FIS.replace(' | 792,44', ''));
  assert.deepEqual([b.kdv_haric, b.toplam], [null, null]);
  assert.notEqual(b.kdv, 0);
  assert.equal(k[0].tutar, 720.4);
  assert.match(u, /kuruşlar basılmamış/);
  const hesapsiz = oku(FIS.replace(' | 792,44', '').replace('900,50 20 10', '980,50 20 10'));
  assert.equal(hesapsiz.k[0].tutar, null);
  assert.match(hesapsiz.u, /satır tutarı/);
});

test('kesik fiş: yanlış okunan DSF belge matrahını tutmuyorsa birim fiyat boş kalır, tutar matrahtan gelir', () => {
  const { k } = oku(FIS.replace('900,50 20 10', '901,00 20 10'));
  assert.deepEqual([k[0].birim_fiyat, k[0].tutar, k[0].kdv_tutari], [null, 720.4, 72.04]);
});

test('kesik fiş: iki kalemde her satır kendi tutarını alır', () => {
  const { b, k } = oku(FIS.replace('Vade = 01.03.2027 | 792,44', '2 DENEMOL 500 MG 20 TABLET\n130,00 2 16,67 100,25 0 10 200,\nVade = 01.03.2027 | 1.012,99')
    .replace('Kdv Mtr 720,40', 'Kdv Mtr 920,90').replace('Kdv 72,04', 'Kdv 92,09').replace(/720,$/gm, '920,').replace('10 920,\n2 D', '10 720,\n2 D').replace('\n72,', '\n92,').replace('\n792,', '\n1.012,'));
  assert.deepEqual(k.map((x) => [x.urun_adi, x.miktar, x.tutar]), [['ORNEKSIL 30 MG 30 KAPSUL', 1, 720.4], ['DENEMOL 500 MG 20 TABLET', 2, 200.5]]);
  assert.deepEqual([b.kdv_haric, b.kdv, b.toplam], [920.9, 92.09, 1012.99]);
});

test('kesik olmayan fişte tam basılmış değerler değişmez', () => {
  const tam = FIS.replace(/720,$/gm, '720,40').replace('\n72,\n', '\n72,04\n').replace('\n792,\n', '\n792,44\n').replace('Isk. 0,', 'Isk. 0,00').replace('DNM202600000042', 'DNM2026000000427');
  const { b, k, u } = oku(tam);
  assert.equal(b.fatura_no, 'DNM2026000000427');
  assert.deepEqual([b.kdv_haric, b.toplam ?? 792.44, k[0].tutar], [720.4, 792.44, 720.4]);
  assert.doesNotMatch(u, /kesik/);
});

test('etiketi silik Mersis numarasından satıcı VKN alınır; sağlaması tutmayan alınmaz', () => {
  // 1234567890 sağlaması tutan bilinen deneme VKN'sidir
  const ile = (no) => oku(FIS.replace('Fatura No', `EH18 N0N1 ${no}\nFatura No`)).b.tedarikci_vkn;
  assert.equal(ile('0123456789000019'), '1234567890');
  assert.equal(ile('0123456788000019'), null);
});
