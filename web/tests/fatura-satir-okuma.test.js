'use strict';
// Fotoğraftan okunan satırların hesapla çözülmesi. Metinler sunucudaki OCR'ın sentetik fotoğraflardan ürettiği çıktılardır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.ECZANEM_DB_PATH = ':memory:';
const { metindenFaturaCoz, alanKaynaklari } = require('../server/faturaMetinCoz');
const { kontrolEt } = require('../server/faturaOku');
const { kritikFarklar } = require('../server/faturaOgrenme');
const { faturaUret, DUZENLER } = require('./fixtures/satir-okuma/uret');

const KOK = path.join(__dirname, 'fixtures', 'satir-okuma');
const BEKLENEN = JSON.parse(fs.readFileSync(path.join(KOK, 'beklenen.json'), 'utf8'));
const oku = (ad) => fs.readFileSync(path.join(KOK, `${ad}.txt`), 'utf8');
const ALANLAR = ['urun_adi', 'miktar', 'mf', 'birim_fiyat', 'iskonto_orani', 'kdv_orani', 'tutar'];
// Belgede sütunu olmayan iskonto ve mal fazlası sıfır sayılır; okunamayan mal fazlası boş kalır
const satirlar = (r) => r.kalemler.map((k, i) => ALANLAR.map((a) => {
  if (k[a] !== null) return k[a];
  return a === 'iskonto_orani' || a === 'mf' ? (r.kaynak.kalemler[i].meta.belirsiz.includes(a) ? null : 0) : null;
}));
const uyarilar = (r) => [...r.kaynak.uyarilar, ...kontrolEt(r)];

for (const [ad, b] of Object.entries(BEKLENEN)) test(`satır okuma ${ad}: her satırın her alanı doğru, uyarı yok`, () => {
  const r = metindenFaturaCoz(oku(ad));
  for (const a of ['fatura_no', 'tarih', 'vade_tarihi', 'kdv_haric', 'kdv', 'toplam']) assert.equal(r.baslik[a], b[a], a);
  assert.deepEqual(satirlar(r), b.kalemler);
  assert.deepEqual(uyarilar(r), []);
  const dogru = { baslik: { ...r.baslik }, kalemler: b.kalemler.map((k) => Object.fromEntries(ALANLAR.map((a, i) => [a, k[i]]))) };
  assert.deepEqual(kritikFarklar(r, dogru), [], 'öğrenme kıyası da fark görmez');
});

test('satır okuma: düzeltilen hücre kaynağında özgün okumasıyla görünür', () => {
  const kaynak = (ad) => alanKaynaklari(metindenFaturaCoz(oku(ad)), { yol: 'ocr' }).satirlar;
  assert.match(kaynak('los').find((s) => s.alan === 'miktar' && s.kalem_sira === 1).gerekce, /"TO" → 10/);
  assert.match(kaynak('termal').find((s) => s.alan === 'kdv_orani' && s.kalem_sira === 2).gerekce, /"420" → %20/);
});

// Üretilmiş belgeler: her diziliş × farklı satır sayısı. Sonuç ya bütünüyle doğrudur ya da uyarı taşır.
const SATIRLAR = [1, 2, 3, 5, 8, 12, 28, 60];
function olc(secenek) {
  const say = { belge: 0, tam: 0, isaretli: 0, sessiz: [], yanlis: [] };
  DUZENLER.forEach((d, di) => SATIRLAR.forEach((satir, i) => {
    const f = faturaUret({ duzen: d.ad, satir, tohum: 1000 * di + i, ...secenek(i) });
    const r = metindenFaturaCoz(f.metin);
    const g = satirlar(r);
    const ad = `${d.ad}/${satir}`;
    say.belge++;
    if (JSON.stringify(g) === JSON.stringify(f.kalemler)) say.tam++;
    else if (uyarilar(r).length) say.isaretli++;
    else say.sessiz.push(ad);
    // Satır kaybolmaz; harf karışmasında dolu gelen hiçbir hücre yanlış değildir
    if (g.length !== satir) say.yanlis.push(`${ad}: ${g.length} satır`);
    else f.kalemler.forEach((k, j) => k.forEach((x, m) => { if (g[j][m] !== null && g[j][m] !== x) say.yanlis.push(`${ad} ${j + 1}. ${ALANLAR[m]}: ${g[j][m]} <> ${x}`); }));
  }));
  return say;
}

test('satır okuma: temiz metin bütün dizilişlerde ve 1-60 satırda eksiksiz okunur', () => {
  const s = olc(() => ({ oran: 0 }));
  assert.equal(s.belge, 104);
  assert.deepEqual([s.sessiz, s.yanlis], [[], []]);
  assert.equal(s.tam, s.belge);
});

test('satır okuma: sayı sütunlarında %1-3 harf karışması ya doğru çözülür ya işaretlenir', (t) => {
  const s = olc((i) => ({ oran: 0.01 * (1 + (i % 3)) }));
  t.diagnostic(`belge ${s.belge}, tam ${s.tam}, işaretli ${s.isaretli}, sessiz ${s.sessiz.length}`);
  assert.deepEqual([s.sessiz, s.yanlis], [[], []]);
  assert.ok(s.tam >= s.belge * 0.85, `tam okunan ${s.tam}/${s.belge}`);
});

test('satır okuma: rakam başka rakam okunursa sonuç sessizce yanlış olmaz', (t) => {
  const s = olc(() => ({ oran: 0.01, tur: 'rakam' }));
  t.diagnostic(`belge ${s.belge}, tam ${s.tam}, işaretli ${s.isaretli}, sessiz ${s.sessiz.length}`);
  assert.deepEqual(s.sessiz, []);
});

const BASLIK = 'Sıra Ürün Adı Miktar Birim Fiyat İsk. % KDV % Tutar';
const belge = (satir, alt = '') => metindenFaturaCoz([BASLIK, ...satir, alt].join('\n'));

test('sıra numarası yalnız gerçekten artan sayıysa atılır; sayıyla başlayan ürün adı korunur', () => {
  const adlar = (metin) => metindenFaturaCoz(metin).kalemler.map((k) => k.urun_adi);
  const s = (ad) => `${ad} 2 10,00 0 10 20,00`;
  const basliksizSira = BASLIK.replace('Sıra ', '');
  assert.deepEqual(adlar([BASLIK, s('1 3 M DENEME BANT'), s('2 ORNEK KREM'), s('3 5 HTP DENEME')].join('\n')), ['3 M DENEME BANT', 'ORNEK KREM', '5 HTP DENEME']);
  assert.deepEqual(adlar([basliksizSira, s('3 M DENEME BANT'), s('ORNEK KREM'), s('5 HTP DENEME')].join('\n')), ['3 M DENEME BANT', 'ORNEK KREM', '5 HTP DENEME']);
  assert.deepEqual(adlar([basliksizSira, s('3 M DENEME BANT')].join('\n')), ['3 M DENEME BANT']);
  // Bozuk okunan sıra başlığı ve bozuk okunan sıra numarası
  assert.deepEqual(adlar([BASLIK.replace('Sıra', 'Siıra'), s('1 ORNEK KREM'), s('Z DENEME JEL'), s('3 TEST SURUP')].join('\n')), ['ORNEK KREM', 'DENEME JEL', 'TEST SURUP']);
});

test('KDV oranı düzeltmesi belge KDV toplamı doğrulamazsa yazılmaz', () => {
  const s = ['1 ORNEK KREM 2 10,00 0 2O 20,00'];
  assert.equal(belge(s, 'KDV Matrahı: 20,00\nHesaplanan KDV: 4,00').kalemler[0].kdv_orani, 20);
  for (const alt of ['', 'KDV Matrahı: 20,00\nHesaplanan KDV: 2,00']) {
    const r = belge(s, alt);
    assert.equal(r.kalemler[0].kdv_orani, null);
    assert.ok(r.kaynak.uyarilar.some((u) => /KDV oranı/.test(u)));
  }
});

test('hesabı tutmayan satır düşmez: belge toplamı yoksa tutmayan hücrelerin hepsi boş kalır', () => {
  const s = ['1 ORNEK KREM 2 10,00 0 10 20,00', '2 DENEME JEL 3 1?,00 0 10 36,00'];
  const r = belge(s, 'KDV Matrahı: 56,00\nHesaplanan KDV: 5,60');
  assert.deepEqual(r.kalemler.map((k) => [k.urun_adi, k.miktar, k.birim_fiyat, k.tutar]), [['ORNEK KREM', 2, 10, 20], ['DENEME JEL', 3, null, 36]]);
  assert.ok(r.kaynak.uyarilar.some((u) => /2\. satır \(DENEME JEL\): birim fiyat/.test(u)));
  assert.ok(belge(s).kaynak.uyarilar.some((u) => u.includes('DENEME JEL')));
  const termal = metindenFaturaCoz('ORNEKCET 10 MG 20 TB\n3 AD x 54,20\n%10 999,00');
  assert.deepEqual(termal.kalemler.map((k) => [k.urun_adi, k.miktar, k.birim_fiyat, k.tutar]), [['ORNEKCET 10 MG 20 TB', null, null, null]]);
  assert.ok(termal.kaynak.uyarilar.some((u) => u.includes('ORNEKCET')));
});

test('belge toplamı adet × fiyatı doğruluyorsa yanlış okunan hücre tutardır; boş bırakılır', () => {
  const r = belge(['1 ORNEK KREM 2 10,00 0 10 20,00', '2 DENEME JEL 3 12,00 0 10 26,00'], 'KDV Matrahı: 56,00\nHesaplanan KDV: 5,60');
  assert.deepEqual([r.kalemler[1].miktar, r.kalemler[1].birim_fiyat, r.kalemler[1].tutar], [3, 12, null]);
});

test('ürün adındaki sayılar adet ya da fiyat sanılmaz', () => {
  for (const ad of ['TESTAMIN B12 5 AMPUL', 'ORNEKVIT D3 50.000 IU', 'TESTODERM 0,1 KREM', 'ORNEKSIN 500 MG 28 TABLET', 'DENEVIT C 1000']) {
    for (const bas of [BASLIK, '']) {
      const r = metindenFaturaCoz(`${bas}\n1 ${ad} 3 47,69 5 10 135,92\n2 ORNEK KREM 2 10,00 0 10 20,00\nKDV Matrahı: 155,92\nHesaplanan KDV: 15,59`);
      assert.deepEqual(satirlar(r)[0], [ad, 3, 0, 47.69, 5, 10, 135.92], `${ad} ${bas ? 'başlıklı' : 'başlıksız'}`);
    }
  }
});
