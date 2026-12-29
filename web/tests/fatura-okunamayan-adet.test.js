'use strict';
// Okunamayan hücreli satır kaybolmaz; bozuk tarih, eksik fatura no, raf kodu, dozdaki O harfi ve satıcı adı. Bütün değerler uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.ECZANEM_DB_PATH = ':memory:';
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { metindenFaturaCoz, alanKaynaklari } = require('../server/faturaMetinCoz');
const { kontrolEt } = require('../server/faturaOku');
const { faturaTedarikcisi } = require('../server/odemeSekliServis');
const { adetiHesapla } = require('../server/faturaSatirHesap');

const GENIS = ["Isim Miktar MF PSF Depocu Krm- Tcr Web Prim Anlş. Birim Kdv'siz Kdv Vade", 'Fiyatı % % CP% Fiyatı Top. Tutar %'];
const SADE = 'Urun Adi Miktar Birim Fiyat KDV% Tutar';
const MFLI = 'Urun Adi Miktar MF Birim Fiyat Isk.% KDV% Net Fiyat Tutar PSF';
const FIS = 'PSF Miktar Ecz.Kari DSF Iskonto KDV Tutar';
const UST = ['ORNEK ECZA DEPOSU A.S.', 'VKN: 4445556667', 'Fatura No: ABC2026000000123', 'Fatura Tarihi: 03.12.2026', 'SAYIN', 'DENEME ECZANESI'];
const oku = (...satirlar) => metindenFaturaCoz(satirlar.flat().join('\n'));
const uyari = (r) => [...r.kaynak.uyarilar, ...kontrolEt(r)].join('\n');
const kisa = (k) => [k.urun_adi, k.miktar, k.mf, k.birim_fiyat, k.tutar];
const HESAP = /Miktar okunamadı, satır tutarı ÷ net birim fiyattan hesaplandı/;

test('geniş depo tablosu: okunamayan adet yalnız tek tam sayı kanıtlanırsa uyarıyla hesaplanır', () => {
  const satir = (adet, tutar = '270,00') => `ORNEKDEX 28 TABLET ${adet} 125,00 100,00 10 90,00 ${tutar} 10 14-12-26`.replace(/ {2,}/g, ' ');
  const tek = oku(UST, GENIS, 'ORNEKDEX 0.7 MG IMPLANT ↑ 20.000.00 16.000,00 31 9 10.046,40 10.046,40 10 14-12-26');
  assert.deepEqual(tek.kalemler.map(kisa), [['ORNEKDEX 0.7 MG IMPLANT', 1, null, 10046.4, 10046.4]]);
  assert.equal(tek.baslik.vade_tarihi, '2026-12-14');
  assert.match(uyari(tek), HESAP);
  assert.match(uyari(tek), /mal fazlası kesin okunamadı/);
  assert.doesNotMatch(uyari(tek), /Hiç ürün/);
  assert.match(alanKaynaklari(tek, { yol: 'ocr' }).satirlar.find((s) => s.alan === 'miktar').gerekce, /hesaplandı/);
  for (const [adet, beklenen, hesap] of [['↑', [3, null], true], ['', [3, null], true], ['↑ 2', [3, 2], true], ['3 ↑', [3, null], false], ['3 1', [3, 1], false], ['3', [3, 0], false]]) {
    const r = oku(UST, GENIS, satir(adet).replace('28 TABLET', 'TABLET'));
    assert.deepEqual(r.kalemler.map(kisa), [['ORNEKDEX TABLET', ...beklenen, 90, 270]], adet);
    assert.equal(HESAP.test(uyari(r)), hesap, adet);
  }
  // Bölüm tam sayı değilse ya da okunan rakama uymuyorsa adet boş kalır, satır kalır
  for (const r of [oku(UST, GENIS, satir('↑', '280,00')), oku(UST, GENIS, satir('2?'))]) {
    assert.deepEqual(r.kalemler.map((k) => [k.urun_adi, k.miktar, k.birim_fiyat]), [['ORNEKDEX 28 TABLET', null, null]]);
    assert.match(uyari(r), /1\. satır \(ORNEKDEX 28 TABLET\): miktar, birim fiyat/);
  }
});

test('diğer tablolarda da adedi okunamayan satır kaybolmaz', () => {
  const cok = ['DENEMOL KREM 2 10,00 20 20,00', 'TESTA KREM 4 10,00 20 40,00'];
  for (const [ad, satirlar, beklenen] of [
    ['sade', [SADE, 'ORNEKSIN TABLET ↑ 20,00 10 60,00', ...cok], [3, 20, 60]],
    ['sade, hücre düşmüş', [SADE, 'ORNEKSIN TABLET 20,00 10 60,00', ...cok], [3, 20, 60]],
    ['sade, bölünmüyor', [SADE, 'ORNEKSIN TABLET ↑ 20,00 10 65,00', ...cok], [null, null, 65]],
    ['başlıksız', ['ORNEKSIN TABLET ↑ 20,00 10 60,00', ...cok], [3, 20, 60]],
    ['MF sütunlu', [MFLI, 'ORNEKSIN TABLET ↑ 85,40 10 10 76,86 768,60 112,35'], [10, 85.4, 768.6]],
    ['iki satırlı fiş', [FIS, 'ORNEKSIN TABLET', '112,35 ↑ 25 85,40 10 10 768,60'], [10, 85.4, 768.6]],
    ['iki satırlı fiş, bozuk', [FIS, 'ORNEKSIN TABLET', '112,35 ~x 25 85,40 0 10 854,00'], [null, null, null]],
    ['termal', ['ORNEKSIN TABLET', '↑ AD x 20,00', '%10 60,00'], [3, 20, 60]],
    ['A4 günlü', ['URUN ADI MIKTAR D.FIYATI ISK VADE NET FYT KDV TUTAR', 'ORNEKSIN TABLET ↑ 100,00 10 30 90,00 10 270,00'], [3, 90, 270]],
    ['bütün hücreler karışık', [SADE, 'ORNEKSIN TABLET ↑ 20,00 xx 60,00', ...cok], [null, null, null]]
  ]) {
    const r = oku(UST, satirlar);
    const k = r.kalemler[0];
    assert.deepEqual([k?.urun_adi, k?.miktar, k?.birim_fiyat, k?.tutar], ['ORNEKSIN TABLET', ...beklenen], ad);
    assert.equal(r.kalemler.length, satirlar.filter((s) => /^(?:ORNEKSIN|DENEMOL|TESTA) /.test(s)).length, ad);
    assert.match(uyari(r), beklenen[0] ? HESAP : /miktar.*kesin okunamadı/, ad);
  }
});

test('yüzde KDV mi iskonto mu belli değilse adet hesaplanmaz', () => {
  const r = oku(UST, 'Urun Adi Miktar Birim Fiyat Isk.% KDV% Tutar', 'ORNEKSIN TABLET ↑ 20,00 10 180,00');
  assert.deepEqual(r.kalemler.map((k) => [k.urun_adi, k.miktar]), [['ORNEKSIN TABLET', null]]);
});

test('adet yalnız tek yüzde iskonto sayılınca bulunuyorsa tutmayan satır dönmez', () => {
  const sutunlar = ['miktar', 'birim_fiyat', 'iskonto_orani', 'kdv_orani', 'tutar'];
  const coz = (...hucre) => adetiHesapla(['ORNEKSIN', ...hucre], sutunlar, () => null);
  assert.equal(coz('↑', '100,00', '10', '450,00'), null);
  assert.equal(coz('↑', '100,00', '10', '10', '450,00').miktar, 5);
});

test('okunamayan adedin ardındaki birim sözcüğü satırı bozmaz', () => {
  for (const [ust, satir, digeri] of [
    ['Urun Adi Miktar Birim Fiyat Tutar', 'ORNEKSIN TABLET ↑ KUTU 20,00 60,00', 'DENEMOL KREM 2 KUTU 10,00 20,00'],
    [SADE, 'ORNEKSIN TABLET ↑ KUTU 20,00 10 60,00', 'DENEMOL KREM 2 KUTU 10,00 10 20,00']
  ]) {
    const r = oku(UST, ust, satir, digeri);
    assert.deepEqual([r.kalemler[0].birim, ...kisa(r.kalemler[0])], ['KUTU', 'ORNEKSIN TABLET', 3, 0, 20, 60]);
    assert.match(uyari(r), HESAP);
  }
});

test('herhangi bir hücresi silinen ya da işarete dönen satır kalır, dolu yazılan sayı yanlış olmaz', () => {
  const tablolar = [
    [GENIS, 'ORNEKDEX TABLET', ['3', '1', '125,00', '100,00', '31', '9', '62,79', '188,37', '10', '14-12-26'], { miktar: 3, mf: 1, psf: 125, birim_fiyat: 62.79, kdv_orani: 10, tutar: 188.37 }],
    [[MFLI], 'ORNEKDEX TABLET', ['10', '1', '85,40', '10', '20', '76,86', '768,60', '112,35'], { miktar: 10, mf: 1, psf: 112.35, birim_fiyat: 85.4, iskonto_orani: 10, kdv_orani: 20, tutar: 768.6 }],
    [[SADE], 'ORNEKDEX TABLET', ['7', '21,35', '10', '149,45'], { miktar: 7, birim_fiyat: 21.35, kdv_orani: 10, tutar: 149.45 }]
  ];
  for (const [bas, ad, hucreler, dogru] of tablolar) for (let i = 0; i < hucreler.length; i++) for (const iz of ['↑', '?', '']) {
    const satir = [ad, ...hucreler.map((h, j) => (j === i ? iz : h))].filter(Boolean).join(' ');
    const r = oku(UST, bas, satir);
    assert.equal(r.kalemler.length, 1, satir);
    const k = r.kalemler[0];
    assert.equal(k.urun_adi, ad, satir);
    for (const [alan, deger] of Object.entries(dogru)) {
      // MF hücresi hiç okunmadıysa satırda ayrı bir iz kalmaz; boş MF sütunu gibi 0 okunur
      if (alan === 'mf' && i === 1 && iz === '') continue;
      if (k[alan] !== null) assert.equal(k[alan], deger, `${satir}: ${alan}`);
    }
  }
});

test('tablo içindeki toplam, not ve adres satırları ürün olmaz', () => {
  for (const s of ['Ara Toplam ↑ 20,00 60,00', 'MF isk. Top. 0,00 Net Toplam: 60,00TL', 'Tel 0212 555 01 02', 'Devreden 20,00 60,00', 'Banka hesabi 20,00 60,00', 'KDV Matrahi 60,00 6,00']) {
    const urun = 'DENEMOL KREM 2 125,00 100,00 10 90,00 180,00 10 14-12-26';
    for (const [bas, dolu] of [[GENIS, urun], [[SADE], 'DENEMOL KREM 2 10,00 20 20,00']]) {
      assert.deepEqual(oku(UST, bas, dolu, s).kalemler.map((k) => k.urun_adi), ['DENEMOL KREM'], s);
      assert.deepEqual(oku(UST, bas, s, dolu).kalemler.map((k) => k.urun_adi), ['DENEMOL KREM'], s);
    }
  }
});

test('satırın vadesi bozuk başlık vadesinin yerine geçer; ayracı düşen tarih yalnız etiketinin yanında, uyarıyla okunur', () => {
  const satir = 'ORNEKDEX TABLET ↑ 125,00 100,00 10 90,00 270,00 10 24-12-26';
  const r = oku(UST, 'Fatura Vades1412-2026', GENIS, satir);
  assert.equal(r.baslik.vade_tarihi, '2026-12-24');
  assert.doesNotMatch(uyari(r), /eksik ayraç/);
  for (const [s, vade] of [['Fatura Vades1412-2026', '2026-12-14'], ['Fatura Vadesi: 1412-2026', '2026-12-14'], ['Vade Tarihi 14-122026', '2026-12-14'], ['Vade Tarihi: 1412-206', null], ['Vade Tarihi: 3913-2026', null], ['Vade Tarihi: 112-2026', null], ['Siparis 1412-2026', null]]) {
    const v = oku(UST, s);
    assert.equal(v.baslik.vade_tarihi, vade, s);
    assert.equal(/Vade tarihi eksik ayraçla okundu/.test(uyari(v)), Boolean(vade), s);
  }
  const tarih = (s) => oku('ORNEK ECZA DEPOSU A.S.', s).baslik.tarih;
  assert.equal(tarih('Fatura Tarihi: 0712-2026'), '2026-12-07');
  assert.equal(tarih('Fatura Tarihi: 0712-206'), null);
  assert.equal(oku('Fatura Tarihi: 0712-2026', 'Belge Tarihi: 08.12.2026').baslik.tarih, '2026-12-08', 'temiz tarih önce gelir');
});

test('eksik ya da bozuk resmî fatura numarası boş kalır, okunan yazı uyarıda görünür', () => {
  const no = (...s) => oku('ORNEK ECZA DEPOSU A.S.', ...s);
  for (const [s, ham] of [['Fatura No: SN2026007502604', 'SN2026007502604'], ['Fatura No: SN2026 007502604', 'SN2026007502604'], ['E-Arsiv No: SN2026007502604', 'SN2026007502604'], ['Fatura No: ABC20260075026041', 'ABC20260075026041']]) {
    const r = no(s, 'Belge No: 7788990011');
    assert.equal(r.baslik.fatura_no, null, s);
    assert.ok(uyari(r).includes(`"${ham}"`), s);
    assert.match(alanKaynaklari(r, { yol: 'ocr' }).satirlar.find((x) => x.alan === 'fatura_no').gerekce, new RegExp(ham));
  }
  for (const [s, deger] of [['Fatura No: ABC2026007502604', 'ABC2026007502604'], ['Fatura No: A-12', 'A-12'], ['Fatura No: 1234567890', '1234567890']]) {
    const r = no(s);
    assert.equal(r.baslik.fatura_no, deger);
    assert.doesNotMatch(uyari(r), /bozuk okundu/);
  }
  assert.equal(no('Fatura No: SN2026007502604', 'x ABC2026007502604').baslik.fatura_no, 'ABC2026007502604');
});

test('raf kodu yalnız başlıkta Yeri sütunu varken addan ayrılır', () => {
  const satirlar = ['4DG- ORNEKSOL %0.5 5 ML GOZ DAMLASI', '3M DENEME BANT', '0,1 DENEKORT KREM', '7 GUN KREM', 'B12 DENEME AMPUL'].map((ad) => `${ad} 3 20,00 10 60,00`);
  const adlar = (bas) => oku(UST, bas, satirlar).kalemler.map((k) => k.urun_adi);
  const digerleri = ['3M DENEME BANT', '0,1 DENEKORT KREM', '7 GUN KREM', 'B12 DENEME AMPUL'];
  assert.deepEqual(adlar(`Yeri ${SADE}`), ['ORNEKSOL %0.5 5 ML GOZ DAMLASI', ...digerleri]);
  assert.deepEqual(adlar(SADE), ['4DG- ORNEKSOL %0.5 5 ML GOZ DAMLASI', ...digerleri]);
});

test('dozdaki O harfi yalnız rakam ile ölçü birimi arasında sıfır olur', () => {
  for (const [ad, beklenen] of [['ORNEK 2OMG TABLET', 'ORNEK 20MG TABLET'], ['ORNEK 1O ML SURUP', 'ORNEK 10 ML SURUP'], ['ORNEK 5OO MG TABLET', 'ORNEK 500 MG TABLET'],
    ['SOLO MG KREM', 'SOLO MG KREM'], ['OMEGA 3 OMG KREM', 'OMEGA 3 OMG KREM'], ['ORNEK 2O TABLET', 'ORNEK 2O TABLET'], ['CO2OMG KREM', 'CO2OMG KREM']]) {
    assert.deepEqual(oku(UST, SADE, `${ad} 3 20,00 10 60,00`).kalemler.map((k) => [k.urun_adi, k.miktar]), [[beklenen, 3]]);
  }
});

test('kart yoksa satıcı adı vergi numarasına yakın şirket unvanından gelir, baştaki kırıntı atılır', () => {
  const ad = (...s) => oku(...s).baslik.tedarikci_ad;
  assert.equal(ad('fe 1TAOLECAR RE 1STANBUL ORNEK ECZACILAR UREM', 'Merkez Mah. No 3', 'ie ORNEK ECZACILAR URETIM KOOP.', 'Vergi No: 4445556667', 'SAYIN', 'DENEME LTD'), 'ORNEK ECZACILAR URETIM KOOP.');
  assert.equal(ad('fe TAOLECAR ECZACILAR UREM', 'VKN: 4445556667'), 'TAOLECAR ECZACILAR UREM');
  assert.equal(ad('GE DENEME ECZA DEPOSU LTD', 'VKN: 4445556667'), 'GE DENEME ECZA DEPOSU LTD');
  // Kooperatif unvanının alta taşan, bozuk okunan devamı vergi numarasına daha yakın olsa da adın yerine geçmez
  assert.equal(ad('i ORNEK ECZACILAR URETIM', 'Merkez Mah.', 'DGTMXERKEM KOOPERATIES', 'VKN: 4445556667'), 'ORNEK ECZACILAR URETIM');
  assert.equal(ad('DENEME DAGITIM KOOPERATIFI', 'VKN: 4445556667'), 'DENEME DAGITIM KOOPERATIFI');
});

test('vergi numarası tek karta uyuyorsa kartın adı yazılır; yanlış okunan ad başka kartı seçemez', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'eczaci');
  const ekle = (ad, vkn) => Number(db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run(ad, vkn).lastInsertRowid);
  const dogru = ekle('Örnek Kart Deposu', '4445556667');
  ekle('YANLIS ECZA DEPOSU A.S.', '9998887776');
  const vknsiz = ekle('NUMARASIZ ECZA DEPOSU', null);
  const gonder = async (n, vkn) => {
    const r = await e.post('/api/faturalar', {
      sayfalar: ['data:image/jpeg;base64,' + Buffer.from([255, 216, 255, 224, n, 255, 217]).toString('base64')], okuma: 'yerel',
      ocr_metin: ['YANLIS ECZA DEPOSU A.S.', `VKN: ${vkn}`, `Fatura No: ABC202600000080${n}`, 'Fatura Tarihi: 03.12.2026', SADE, 'ORNEKSIN TABLET 3 20,00 10 60,00', 'Genel Toplam: 66,00 TL'].join('\n')
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return e.get(`/api/faturalar/${r.data.id}`);
  };
  const f = await gonder(1, '4445556667');
  assert.equal(f.data.tedarikci_ad, 'Örnek Kart Deposu');
  assert.equal(faturaTedarikcisi(f.data).id, dogru);
  // Kartı olmayan vergi numarası: okunan ad kalır ama aynı adlı, başka numaralı kart seçilmez
  const g = await gonder(2, '1112223334');
  assert.equal(g.data.tedarikci_ad, 'YANLIS ECZA DEPOSU A.S.');
  assert.equal(faturaTedarikcisi(g.data), null);
  assert.equal(faturaTedarikcisi({ tedarikci_vkn: '1112223334', tedarikci_ad: 'NUMARASIZ ECZA DEPOSU' }).id, vknsiz);
});
