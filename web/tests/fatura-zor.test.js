'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { metindenFaturaCoz, alanKaynaklari } = require('../server/faturaMetinCoz');
const { normalize } = require('../server/faturaOku');
const { metindenOdemeSekli, odemeSekliBelirle } = require('../server/odemeSekli');

// Tamamı görev için üretilmiş sentetik belge; gerçek OCR çıktısı hızlı testte tekrar kullanılır.
const kok = path.join(__dirname, 'fixtures', 'zor-fatura');
const duz = fs.readFileSync(path.join(kok, 'duz.txt'), 'utf8');
const yan = fs.readFileSync(path.join(kok, 'yan.txt'), 'utf8');
const beklenen = require('./fixtures/zor-fatura/beklenen.json');
const alanlar = ['urun_adi', 'miktar', 'mf', 'birim_fiyat', 'iskonto_orani', 'kdv_orani', 'tutar', 'psf'];
const baslik = 'Urun Adi | Miktar | MF | Birim Fiyat | Isk.% | KDV% | Net Fiyat | Tutar | PSF';
const satir = 'SENTETIK URUN 10 1 85,40 10 10 76,86 768,60 112,35';
const coz = (s, h = baslik) => metindenFaturaCoz(`${h}\n${s}`);

test('zor düz OCR: beklenen 7 başlık ve 32 kalem alanının tamamı eşleşir', () => {
  const r = metindenFaturaCoz(duz);
  for (const [alan, kaynak] of Object.entries({ fatura_no: 'fatura_no', vkn: 'tedarikci_vkn', tarih: 'tarih', odeme: 'odeme_sekli', kdv_haric: 'kdv_haric', kdv: 'kdv', toplam: 'toplam' })) {
    assert.equal(r.baslik[kaynak], beklenen[alan], alan);
  }
  assert.equal(r.kalemler.length, 4);
  assert.deepEqual(r.kalemler.map((k) => alanlar.map((a) => k[a])), beklenen.kalem);
});

test('zor: Tutar, PSF, MF ve oranlar başlığın değişen sırasından okunur', () => {
  const h = 'Ürün Adı PSF KDV% Miktar Net Fiyat MF İsk.% Tutar Birim Fiyat';
  const r = coz('SENTETIK URUN 112,35 10 10 76,86 1 10 768,60 85,40', h);
  assert.deepEqual(alanlar.slice(1).map((a) => r.kalemler[0][a]), beklenen.kalem[0].slice(1));
});

test('zor: açık sıfır ve OCR tarafından düşürülen boş MF/iskonto ayrı kalır', () => {
  for (const s of ['SENTETIK URUN 2 0 47,15 0 20 47,15 94,30 64,90', 'SENTETIK URUN | 2 | | 47,15 | | 20 | 47,15 | 94,30 | 64,90']) {
    const k = coz(s).kalemler[0];
    assert.equal(k.mf, 0);
    assert.equal(k.iskonto_orani, s.includes('|') ? null : 0);
    assert.equal(k.birim_fiyat, 47.15);
    assert.equal(k.kdv_orani, 20);
    assert.equal(k.tutar, 94.3);
    assert.equal(k.psf, 64.9);
  }
});

test('zor: net birimi önce yuvarlayan belgenin yazılı Tutar hücresi korunur', () => {
  assert.equal(coz('SENTETIK URUN 4 39,99 5 1 37,99 151,96 52,10').kalemler[0].tutar, 151.96);
});

for (const [tutar, degerler] of [['768,58', [10, 85.4, 768.58]], ['768,62', [10, 85.4, 768.62]], ['768,57', [null, null, null]], ['768,63', [null, null, null]]]) {
  test(`zor: tutar doğrulamasının iki kuruş sınırı (${tutar})`, () => {
    const { kalemler } = coz(satir.replace('768,60', tutar));
    assert.deepEqual(kalemler.map((k) => [k.urun_adi, k.miktar, k.birim_fiyat, k.tutar]), [['SENTETIK URUN', ...degerler]]);
  });
}

test('zor: iki satırlı ad sayıları yutmaz ve devam satırı kaynakta korunur', () => {
  const r = metindenFaturaCoz(duz);
  const k = r.kalemler[2];
  assert.equal(k.urun_adi, beklenen.kalem[2][0]);
  assert.equal(r.kaynak.kalemler[2].devam[0].metin, 'ENJEKSIYONLUK COZELTI ICEREN KUTU');
  const kaynak = alanKaynaklari(r, { yol: 'ocr' });
  assert.ok(kaynak.satirlar.some((s) => s.alan === 'kdv_orani' && s.kalem_sira === 3 && /t0/.test(s.gerekce)));
  const ust = coz('SENTETIK UZUN URUN\nDEVAM TABLET 2 0 47,15 20 47,15 94,30 64,90');
  assert.equal(ust.kalemler[0].urun_adi, 'SENTETIK UZUN URUN DEVAM TABLET');
});

test('zor: matrah brüt toplamdan öncelikli, oran KDV satırları kuruşla toplanır', () => {
  const r = metindenFaturaCoz('Mal Hizmet Toplam: 4.000,00 TL\nKDV Matrahi: 3.681,50 TL\nKDV %1: 1,52 TL\nKDV %10: 343,52 TL\nKDV %20: 18,86 TL');
  assert.equal(r.baslik.kdv_haric, 3681.5);
  assert.equal(r.baslik.kdv, 363.9);
  assert.deepEqual(r.baslik.kdv_dilimleri.map((d) => [d.oran, d.kdv]), [[1, 1.52], [10, 343.52], [20, 18.86]]);
  assert.match(r.kaynak.baslik.kdv_haric.satir.metin, /^KDV Matrahi:/);
});

for (const ifade of ['ODEME SEKLI: PESIN', 'ÖDEME ŞEKLİ: PEŞİN', 'ödeme şekli: peşin']) {
  test(`zor: ortak ödeme kuralı yerel ve model sonucu için (${ifade})`, () => {
    assert.equal(metindenOdemeSekli(ifade).odeme_sekli, 'pesin');
    assert.equal(metindenFaturaCoz(ifade).baslik.odeme_sekli, 'pesin');
    assert.equal(odemeSekliBelirle({ metin: ifade }).odeme_sekli, 'pesin');
    assert.equal(normalize({ odeme_sekli: 'belirsiz', odeme_dayanak: ifade }).baslik.odeme_sekli, 'pesin');
  });
}

test('zor: model ödeme değeri Türkçe/ASCII katlanır, koşullu iskonto peşin sayılmaz', () => {
  for (const s of ['PESIN', 'PEŞİN', 'peşin']) assert.equal(normalize({ odeme_sekli: s }).baslik.odeme_sekli, 'pesin');
  assert.equal(normalize({ notlar: 'Peşin ödemede %2 iskonto' }).baslik.odeme_sekli, null);
});

test('zor: para normalizasyonu yarım kuruşu yukarı yuvarlar', () => {
  for (const [ham, sonuc] of [[162.73 * (1 - 10 / 100), 146.46], [146.455, 146.46], [1.005, 1.01], [-1.005, -1.01]]) {
    assert.equal(normalize({ kalemler: [{ urun_adi: 'SENTETIK URUN', miktar: 1, tutar: ham }] }).kalemler[0].tutar, sonuc);
  }
});

test('zor yan OCR: kadraj dışındaki numara, toplamlar, Tutar ve PSF uydurulmaz', () => {
  const r = metindenFaturaCoz(yan);
  for (const a of ['fatura_no', 'tarih', 'kdv_haric', 'kdv', 'toplam']) assert.equal(r.baslik[a], null, a);
  assert.equal(r.baslik.odeme_sekli, 'pesin');
  assert.equal(r.kalemler.length, 4, 'kesik satırlar da adıyla listede kalır');
  assert.ok(r.kalemler.every((k) => k.tutar === null && k.psf === null));
  assert.deepEqual(r.kalemler.slice(0, 2).map((k) => [k.urun_adi, k.miktar, k.birim_fiyat]), [[beklenen.kalem[0][0], null, null], [beklenen.kalem[1][0], null, null]]);
  assert.equal(r.kalemler[3].urun_adi, beklenen.kalem[3][0]);
});

const zor2 = require('./fixtures/zor-fatura/zor2-beklenen.json');
for (const ad of ['B', 'C', 'D']) for (const ek of ['', '-temiz']) {
  test(`zor2 ${ad}${ek}: gerçek sunucu OCR fikstüründeki tüm beklenen alanlar`, () => {
    const r = metindenFaturaCoz(fs.readFileSync(path.join(kok, `zor-${ad}${ek}.txt`), 'utf8'));
    for (const [alan, kaynak] of Object.entries({ fatura_no: 'fatura_no', vkn: 'tedarikci_vkn', tarih: 'tarih', vade_tarihi: 'vade_tarihi', odeme: 'odeme_sekli', kdv_haric: 'kdv_haric', kdv: 'kdv', toplam: 'toplam', tur: 'belge_tipi' })) {
      if (Object.hasOwn(zor2[ad], alan)) assert.equal(r.baslik[kaynak], zor2[ad][alan], alan);
    }
    assert.deepEqual(r.kalemler.map((k) => ['urun_adi', 'miktar', 'mf', 'birim_fiyat', 'kdv_orani', 'tutar'].map((a) => k[a])), zor2[ad].kalem);
    if (ad === 'B') assert.equal(r.baslik.iskonto, 258.27, 'belgede yazılı indirim (görevdeki 258,26 örneğinden farklı)');
    if (ad === 'D') assert.equal(r.baslik.tedarikci_vkn, '1234567890', 'iadede karşı taraf depodur');
    if (ad === 'C' && !ek) {
      const kaynak = alanKaynaklari(r, { yol: 'ocr' });
      assert.ok(kaynak.satirlar.some((s) => s.alan === 'kdv_orani' && /920/.test(s.gerekce)));
      assert.ok(kaynak.satirlar.some((s) => s.alan === 'toplam' && s.kontrol));
      assert.equal(r.kaynak.kalemler[1].devam.length, 2);
    }
  });
}

test('zor2 B: alıcı etiketi ve ayarlardaki kendi VKN/TCKN satıcı olamaz', () => {
  const m = 'Alici VKN: 9876543210\nVergi Dairesi: GUNESLI VKN: 5554443332';
  assert.equal(metindenFaturaCoz(m).baslik.tedarikci_vkn, '5554443332');
  for (const own of ['5554443332', '10000000146']) {
    const metin = m.replace('5554443332', own);
    assert.equal(metindenFaturaCoz(metin, null, { haricVknler: [own] }).baslik.tedarikci_vkn, null);
  }
  assert.equal(metindenFaturaCoz('ALICI\nDENEME ECZANESI\nVergi Dairesi: GUNESLI VKN: 9876543210').baslik.tedarikci_vkn, null);
});

test('zor2 B: iskonto sonrası matrah önceliklidir; iskontosuz özet etiketleri de okunur', () => {
  const m = 'Ara Toplam: 12.913,27\nGenel Iskonto (%2): -258,26\nMatrah: 12.655,01';
  const r = metindenFaturaCoz(m);
  assert.equal(r.baslik.kdv_haric, 12655.01);
  assert.equal(r.baslik.iskonto, 258.26);
  for (const eksik of ['Genel Iskonto %2', 'Genel Iskonto (%2)', 'Genel Iskonto: ??']) assert.equal(metindenFaturaCoz(eksik).baslik.iskonto, null);
  for (const etiket of ['Matrah', 'KDV Matrahi', 'KDV Matrahı', 'Ara Toplam']) assert.equal(metindenFaturaCoz(`${etiket}: 153,72`).baslik.kdv_haric, 153.72, etiket);
});

test('zor2 C: Türkçe ve ASCII ayların tamamı takvim doğrulamasıyla okunur', () => {
  for (const aylar of [['Ocak'], ['Şubat', 'Subat'], ['Mart'], ['Nisan'], ['Mayıs', 'Mayis'], ['Haziran'], ['Temmuz'], ['Ağustos', 'Agustos'], ['Eylül', 'Eylul'], ['Ekim'], ['Kasım', 'Kasim'], ['Aralık', 'Aralik']].entries()) {
    for (const ay of aylar[1]) assert.equal(metindenFaturaCoz(`Tarih: 3 ${ay} 2026`).baslik.tarih, `2026-${String(aylar[0] + 1).padStart(2, '0')}-03`);
  }
  assert.equal(metindenFaturaCoz('Tarih: 31 Şubat 2026').baslik.tarih, null);
});

test('zor2 C: nakit/kart tutarı peşindir; koşullu ödeme ifadesi peşin değildir', () => {
  for (const m of ['NAKIT 518,11', 'NAKİT 518,11', 'KREDI KARTI 518,11', 'KREDİ KARTI: 518,11']) assert.equal(metindenFaturaCoz(m).baslik.odeme_sekli, 'pesin');
  for (const m of ['NAKIT odemede %2 iskonto', 'KREDI KARTI kabul edilmez']) assert.equal(metindenFaturaCoz(m).baslik.odeme_sekli, null);
});

test('zor2 C: eksik/uyumsuz termal satırdan tutar ve oran uydurulmaz', () => {
  for (const [kuyruk, ...degerler] of [['%10 999,00', null, null, 10, null], ['%33 162,60', 3, 54.2, null, 162.6], ['162,60', 3, 54.2, null, 162.6]]) {
    const r = metindenFaturaCoz(`ORNEKCET 10 MG 20 TB\n3 AD x 54,20\n${kuyruk}`);
    assert.deepEqual(r.kalemler.map((k) => [k.urun_adi, k.miktar, k.birim_fiyat, k.kdv_orani, k.tutar]), [['ORNEKCET 10 MG 20 TB', ...degerler]], kuyruk);
    assert.ok(r.kaynak.uyarilar.some((u) => u.includes('ORNEKCET')), kuyruk);
  }
  const m = fs.readFileSync(path.join(kok, 'zor-C.txt'), 'utf8').replace('NAKIT 518,11', 'NAKIT 519,11');
  assert.notEqual(metindenFaturaCoz(m).baslik.toplam, 519.11, 'eşitlik olmadan ödeme toplam yerine alınmaz');
});

test('zor2 D: ilgili belge kendi fatura numarası olamaz; iade etiketleri ayrı okunur', () => {
  const { iadeBilgileri, belgeTipiBul } = require('../server/faturaMetinCoz');
  const m = 'Ilgili Fatura: ODE2026000012345\nIade Nedeni: Miadi yakin urun';
  assert.equal(metindenFaturaCoz(m).baslik.fatura_no, null);
  assert.deepEqual(iadeBilgileri(m), { kaynak_fatura_no: 'ODE2026000012345', iade_nedeni: 'Miadi yakin urun' });
  for (const s of ['IADE FATURASI', 'İADE FATURASI', m]) assert.equal(belgeTipiBul(s), 'iade');
  for (const s of ['Iade Nedeni: Miadi yakin urun', 'Ilgili Fatura: ODE2026000012345']) assert.equal(belgeTipiBul(s), 'alis');
});
