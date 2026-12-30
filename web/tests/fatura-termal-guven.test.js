'use strict';
// Dar termal fişte yanlış okunan sayı sessizce kabul edilmez: fişin kendi hesabı kanıtlıyorsa doldurulur, yoksa boş kalır ve
// uyarılır. Bütün ad, numara ve tutarlar uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const { metindenFaturaCoz, alanKaynaklari } = require('../server/faturaMetinCoz');

const BASLIK = 'SN PSF Miktar Ecz. Kârı DSF İskonto KDV Tutar';
const GIB = 'ABC2026000123456';
const IC_NO = '7300112233';
const DUZGUN = '100,00 3 12,00 80,00 10 10 216,00';
const DIGER = '50,00 6 12,00 38,00 10 228,00';
function oku(satir = DUZGUN, { baslik = BASLIK, no = GIB, vade = ['Vade = 05.02.2027 | 488,40'], ozet = ['Mal Bedeli 444,00', 'Kdv 44,40', 'Genel 488,40'], qr = null } = {}) {
  const r = metindenFaturaCoz(['UYDURMA ECZACILAR KOOPERATIFI', 'V.D.: Ornek VKN: 1234567890', `Fatura No : ${IC_NO}`, 'Fatura Tarihi : 07.12.2026', no, baslik,
    '1 ORNEKSIN 500 MG 20 TABLET', satir, '2 DENEMOL KREM 30 G', DIGER, ...vade, ...ozet].join('\n'), qr);
  return { r, b: r.baslik, k: r.kalemler[0], k2: r.kalemler[1], u: r.kaynak.uyarilar.join('\n'), uyarilar: r.kaynak.uyarilar };
}
const kontrol = (r, alan, sira = null) => alanKaynaklari(r, { yol: 'ocr' }).satirlar.find((s) => s.alan === alan && s.kalem_sira === sira);
const sayilar = (k) => [k.miktar, k.mf, k.birim_fiyat, k.iskonto_orani, k.tutar];

test('hesabı tutan fiş olduğu gibi okunur, uyarı çıkmaz', () => {
  const { b, k, k2, uyarilar } = oku();
  assert.deepEqual(uyarilar, []);
  assert.deepEqual([b.fatura_no, b.vade_tarihi, b.kdv_haric, b.kdv, b.toplam], [GIB, '2027-02-05', 444, 44.4, 488.4]);
  assert.deepEqual([sayilar(k), sayilar(k2)], [[3, null, 80, 10, 216], [6, null, 38, 0, 228]]);
});

test('miktar: hesabı tutmayan satırda yanlış olan yalnız miktar olabiliyorsa uyarıyla hesaplanır', () => {
  // 72: başka hiçbir hücrenin tek hanesi hesabı tutturmaz. 8 ve 7: DSF'yi Ecz. Kârı (tutar ya da yüzde) doğrular.
  for (const [satir, adet, okunan, fiyat] of [
    ['100,00 72 12,00 80,00 10 10 864,00', 12, '72', 80],
    ['100,00 8 20,00 80,00 10 10 216,00', 3, '8', 80],
    ['100,00 7 20,00 80,00 10 240,00', 3, '7', 80],
    ['300,00 8 16,67 250,00 10 10 675,00', 3, '8', 250]
  ]) {
    const { r, k, u } = oku(satir);
    assert.deepEqual([k.miktar, k.birim_fiyat], [adet, fiyat], satir);
    assert.match(u, new RegExp(`net birim fiyattan hesaplandı.*1\\. satır \\(ORNEKSIN.*\\): ${adet} \\(okunan "${okunan}"`), satir);
    assert.equal(kontrol(r, 'miktar', 1).kontrol, true, satir);
  }
});

test('miktar: hangi hücrenin yanlış olduğu bilinmiyorsa boş kalır ve uyarılır', () => {
  for (const [satir, neden] of [
    ['100,00 8 12,00 80,00 10 10 216,00', '3 × 80,00 da 8 × 30,00 da tutar'],
    ['50,00 6 10,50 48,00 10 240,00', '5 × 48,00 da 6 × 40,00 da tutar'],
    ['50,00 6 10,00 40,00 10 200,00', '5 × 40,00 da tutar 240,00 da olabilir'],
    ['100,00 5 20,00 80,00 10 320,00', 'iskonto hücresi (%20) okunmamış olabilir'],
    ['100,00 8 12,00 80,00 10 10 217,00', 'tam sayı çıkmıyor'],
    ['100,00 8 12,00 80,00 10 216,00', 'tam sayı çıkmıyor']
  ]) {
    const { r, k, k2, u } = oku(satir);
    assert.deepEqual([k.miktar, k.birim_fiyat], [null, null], neden);
    assert.match(u, /1\. satır \(ORNEKSIN 500 MG 20 TABLET\): miktar, birim fiyat kesin okunamadı/, neden);
    assert.equal(kontrol(r, 'miktar', 1).kontrol, true, neden);
    assert.equal(k2.miktar, 6);
  }
});

test('miktar: tutarı okunmayan satırda KDV oranı tutar yerine geçmez', () => {
  const { k, u } = oku('50,00 6 12,00 38,00 10');
  assert.deepEqual([k.miktar, k.tutar], [null, null]);
  assert.match(u, /1\. satır .*miktar, birim fiyat, tutar kesin okunamadı/);
});

test('PSF kuruşu ayrı düşünce kuruş miktar sanılmaz', () => {
  const { k, uyarilar } = oku('102, 75 3 12,00 80,00 10 10 216,00');
  assert.deepEqual([k.psf, ...sayilar(k)], [102.75, 3, null, 80, 10, 216]);
  assert.deepEqual(uyarilar, []);
  assert.equal(oku('102, 75 3 12,00 80,00 10 10 219,00').k.miktar, null);
});

test('mal fazlası: ayrı ya da artılı yazılan MF, hesap ödenen miktarı kanıtlayınca okunur', () => {
  for (const mf of ['10 2', '10+2', '10 + 2', '10 +2']) for (const [isk, tutar] of [['', '800,00'], ['10 ', '720,00']]) {
    const { k, uyarilar } = oku(`100,00 ${mf} 12,00 80,00 ${isk}10 ${tutar}`);
    assert.deepEqual(sayilar(k), [10, 2, 80, isk ? 10 : 0, Number(tutar.replace(',', '.'))], mf);
    assert.deepEqual(uyarilar, [], mf);
  }
  // Tutar alt satıra düşse de
  assert.deepEqual(sayilar(oku('100,00 10 2 12,00 80,00 10\n800,00').k), [10, 2, 80, 0, 800]);
  // MF sütunu olan başlık
  const { k, uyarilar } = oku('100,00 10 2 80,00 10 10 720,00', { baslik: 'SN PSF Miktar MF DSF İskonto KDV Tutar' });
  assert.deepEqual([k.miktar, k.mf, uyarilar], [10, 2, []]);
});

test('mal fazlası: kanıtlanamayan MF sessizce kaybolmaz', () => {
  const mfUyari = /1\. satır \(ORNEKSIN 500 MG 20 TABLET\): [^:]*mal fazlası[^:]* kesin okunamadı/;
  for (const [satir, miktar] of [
    ['100,00 2 10 12,00 80,00 10 800,00', 10], // ödenen ikinci sayı: ilkinin ne olduğu bilinmez
    ['100,00 10 2 12,00 80,00 10 790,00', null],
    ['100,00 10+2 12,00 80,00 10 790,00', null],
    ['100,00 18 2 12,00 80,00 10 800,00', 10],
    ['100,00 102 20,00 80,00 10 800,00', 10], // "10+2"nin artısı okunmamış olabilir
    ['100,00 10 2 80,00 10 800,00', 10] // Ecz. Kârı hücresi düşmüş
  ]) {
    const { r, k, u } = oku(satir);
    assert.deepEqual([k.miktar, k.mf], [miktar, null], satir);
    assert.match(u, mfUyari, satir);
    assert.equal(kontrol(r, 'mf', 1).kontrol, true, satir);
  }
});

test('mal fazlası: zincir iskonto ve kuruşsuz Ecz. Kârı mal fazlası sayılmaz', () => {
  const zincir = oku('100,00 10 12,00 80,00 10+5 10 684,00');
  assert.deepEqual(sayilar(zincir.k), [10, null, 80, 14.5, 684]);
  assert.deepEqual(zincir.uyarilar, []);
  const metin = [BASLIK, '1 ORNEKSIN 500 MG 20 TABLET', '100,00 10 20 80,00 10 800,00'].join('\n');
  const r = metindenFaturaCoz(metin);
  assert.deepEqual(sayilar(r.kalemler[0]), [10, null, 80, 0, 800]);
  assert.doesNotMatch(r.kaynak.uyarilar.join(), /mal fazlası/);
});

test('özet: "Genel Toplam" KDV hariç toplam sayılmaz', () => {
  for (const son of ['Genel Toplam 488,40', 'GENEL TOPLAM 488,40', 'Genel 488,40']) {
    const { b, uyarilar } = oku(DUZGUN, { ozet: ['Mal Bedeli 444,00', 'Kdv 44,40', son] });
    assert.deepEqual([b.kdv_haric, b.kdv, b.toplam], [444, 44.4, 488.4], son);
    assert.deepEqual(uyarilar, [], son);
  }
  // Yalın "Toplam" KDV hariç toplam olarak kalır
  const { b } = oku(DUZGUN, { ozet: ['Toplam 444,00', 'Kdv 44,40', 'Genel Toplam 488,40'] });
  assert.deepEqual([b.kdv_haric, b.toplam], [444, 488.4]);
});

test('vade: tek okunuşu olan bozuk yazım tamamlanır ve söylenir', () => {
  for (const ham of ['05022027', '05.02.27', '05-02-27', '05/02/27', 'O5.O2.2O27']) {
    const { r, b, u } = oku(DUZGUN, { vade: [`Vade = ${ham} | 488,40`] });
    assert.equal(b.vade_tarihi, '2027-02-05', ham);
    assert.ok(u.includes(`"${ham}"`), ham);
    assert.equal(kontrol(r, 'vade_tarihi').kontrol, true, ham);
  }
});

test('vade: okunamayan tarih boş kalır ve uyarılır', () => {
  for (const ham of ['0502207', '45.02.2027', '0?.02.2027', '05.02.20', '27-02-28', '']) {
    const { b, u } = oku(DUZGUN, { vade: [`Vade = ${ham} | 488,40`] });
    assert.equal(b.vade_tarihi, null, ham);
    assert.match(u, /Vade tarihi okunamadı/, ham);
  }
  // Vade hiç yazmıyorsa, gün olarak yazıyorsa ya da "Ortalama Vade" okunuyorsa uyarı yok
  assert.deepEqual(oku(DUZGUN, { vade: [] }).uyarilar, []);
  const gun = oku(DUZGUN, { vade: ['Vade: 60 gün'] });
  assert.equal(gun.b.vade_gunu, 60);
  assert.doesNotMatch(gun.u, /okunamadı/);
  const ortalama = oku(DUZGUN, { vade: ['Vade = 0?.02.2027 | 488,40'], ozet: ['Mal Bedeli 444,00', 'Kdv 44,40', 'Genel 488,40', 'Ortalama Vade 05.02.2027'] });
  assert.equal(ortalama.b.vade_tarihi, '2027-02-05');
  assert.doesNotMatch(ortalama.u, /okunamadı/);
});

test('taksit: ödeme şekli tespiti en erken günü en geçiyle değiştirmez', () => {
  const { odemeSekliBelirle } = require('../server/odemeSekli');
  const metin = 'Vade = 15.02.2027 | 400,00\nVade = 15.03.2027 | 210,80';
  const ortak = { metin, tarih: '2026-12-01', toplam: 610.8 };
  const s = odemeSekliBelirle({ ...ortak, belge_vadesi: '2027-02-15' });
  assert.deepEqual([s.odeme_sekli, s.vade_tarihi, s.vade_belgede], ['vadeli', '2027-02-15', true]);
  assert.match(s.dayanak, /en erkeni alındı/);
  assert.equal(odemeSekliBelirle({ ...ortak, belge_vadesi: '2027-02-15', kullanici_vadesi: '2027-03-01' }).vade_tarihi, '2027-03-01');
  assert.equal(odemeSekliBelirle(ortak).vade_tarihi, '2027-03-15');
  assert.equal(odemeSekliBelirle({ ...ortak, belge_vadesi: '2027-01-20' }).vade_tarihi, '2027-03-15');
});

test('taksit: en erken tarih yazılır, uyarı bütün tarih ve tutarları sayar', () => {
  const [a, c] = ['Vade = 05.02.2027 | 300,00', 'Vade = 05.03.2027 | 188,40'];
  for (const vade of [[a, c], [c, a], ['Vade = 05022027 | 300,00', c]]) {
    const { b, uyarilar } = oku(DUZGUN, { vade });
    assert.equal(b.vade_tarihi, '2027-02-05');
    assert.equal(uyarilar.length, 1);
    for (const parca of ['05.02.2027 – 300,00', '05.03.2027 – 188,40']) assert.ok(uyarilar[0].includes(parca), parca);
  }
  // İlk taksidin tarihi okunamadıysa sonraki tarih onun yerine geçmez; taksit tutarları eşit olsa da
  for (const vade of [['Vade = 0?.02.2027 | 300,00', c], ['Vade = 0?.02.2027 | 244,20', 'Vade = 05.03.2027 | 244,20']]) {
    const { b, u } = oku(DUZGUN, { vade });
    assert.equal(b.vade_tarihi, null);
    assert.match(u, /2 taksit var: tarihi okunamadı.*05\.03\.2027/);
  }
  // Her sayfada yinelenen aynı satır taksit değildir
  for (const ikinci of ['05.02.2027', '0?.02.2027']) {
    const { b, uyarilar } = oku(DUZGUN, { vade: ['Vade = 05.02.2027 | 488,40', `Vade = ${ikinci} | 488,40`] });
    assert.equal(b.vade_tarihi, '2027-02-05');
    assert.deepEqual(uyarilar, []);
  }
});

test('fatura no: O harfi ve boşlukla bozulan e-Fatura numarası onarılır ve söylenir', () => {
  for (const no of ['ABC202600O123456', 'ABC2O26000123456', 'ABC 2026 000123456', 'ABC2026 000 123 456', 'Fatura No: ABC202600O123456']) {
    const { r, b, u } = oku(DUZGUN, { no });
    assert.equal(b.fatura_no, GIB, no);
    assert.match(u, /olarak düzeltildi, belgeyle kontrol edin/, no);
    assert.equal(kontrol(r, 'fatura_no').kontrol, true, no);
  }
});

test('fatura no: onarılamayan e-Fatura numarası tamamlanmaz, iç numara alındığı söylenir', () => {
  for (const no of ['ABC202600012345', 'ABC20260001234567', 'ABC2026000S23456']) {
    const { r, b, u } = oku(DUZGUN, { no });
    assert.equal(b.fatura_no, IC_NO, no);
    assert.ok(u.includes(`e-Fatura numarası okunamadı ("${no}")`), no);
    assert.match(u, /ikinci kez stoğa almayın/);
    assert.equal(kontrol(r, 'fatura_no').kontrol, true, no);
  }
  // İrsaliye, sipariş, Mersis ve başka satırlar e-Fatura numarası sayılmaz; karekod numarayı zaten verir
  for (const no of ['', 'Irsaliye No: ABC202600O123456', 'Siparis No 2026000123', 'Mersis: 0123456789000019', 'Belge No 2026000123']) {
    const { b, uyarilar } = oku(DUZGUN, { no });
    assert.equal(b.fatura_no, IC_NO, no);
    assert.deepEqual(uyarilar, [], no);
  }
  const qrli = oku(DUZGUN, { no: 'ABC202600012345', qr: { fatura_no: GIB } });
  assert.equal(qrli.b.fatura_no, GIB);
  assert.doesNotMatch(qrli.u, /e-Fatura numarası/);
});

test('bitişik okunan tablo başlığı tanınır', () => {
  const beklenen = oku().r.kalemler;
  for (const baslik of ['SN PSFMiktar Ecz. Kâri DSFiskonto KDV Tutar', 'SN PSF Miktar Ecz.KârıDSF İskontoKDVTutar', 'SNPSFMiktar Ecz. Kârı DSFİskonto KDVTutarı']) {
    const { r, uyarilar } = oku(DUZGUN, { baslik });
    assert.deepEqual(r.kalemler, beklenen, baslik);
    assert.deepEqual(uyarilar, [], baslik);
  }
});
