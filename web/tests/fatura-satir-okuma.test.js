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

// Bütün belgede satır hatası arayan örnekler: [ad, miktar, birim fiyat, iskonto, KDV oranı, KDV tutarı, tutar]
const sayilar = (r) => r.kalemler.map((k) => [k.urun_adi, k.miktar, k.birim_fiyat, k.iskonto_orani, k.kdv_orani, k.kdv_tutari, k.tutar]);
const topla = (haric, kdv) => [`Ara Toplam ${haric}`, `KDV ${kdv}`];
const cozumle = (...s) => metindenFaturaCoz(['ORNEK ECZA DEPOSU A.S.', 'Fatura No: ABC2026000000123', 'Fatura Tarihi: 10.12.2026', ...s].join('\n'));
const SADE = 'Ürün Adı Miktar Birim Fiyat KDV Tutar';
const ISKONTOLU = 'Ürün Adı Miktar Birim Fiyat İskonto KDV Tutar';

test('zincir iskonto yuvarlanmadan hesaba girer; satır sonraki denetimlerde de tutar', () => {
  const ikinci = 'DENEMOL TABLET 5 100,00 0 10 500,00';
  for (const [ad, ust, satir, beklenen, kdvHaric, kdv] of [
    ['üç adım', ISKONTOLU, 'ORNEKOL TABLET 10 100,00 10+5+5 10 812,25', [10, 100, 18.775, 10, 81.23, 812.25], '1.312,25', '131,23'],
    ['büyük tutar', ISKONTOLU, 'ORNEKOL TABLET 10 1.000,00 10+5+5 10 8.122,50', [10, 1000, 18.775, 10, 812.25, 8122.5], '8.622,50', '862,25'],
    ['kesirli oranlar', ISKONTOLU, 'ORNEKOL TABLET 100 1.000,00 12,5+7,5+2,5 10 78.914,06', [100, 1000, 21.0859, 10, 7891.41, 78914.06], '79.414,06', '7.941,41'],
    ['yüzdeli', 'Ürün Adı Miktar Birim Fiyat İsk.% KDV% Tutar', 'ORNEKOL TABLET 10 1.000,00 %10+5+5 10 8.122,50', [10, 1000, 18.775, 10, 812.25, 8122.5], '8.622,50', '862,25']
  ]) {
    const r = cozumle(ust, satir, ikinci, ...topla(kdvHaric, kdv));
    assert.deepEqual(sayilar(r)[0], ['ORNEKOL TABLET', ...beklenen], ad);
    assert.deepEqual(uyarilar(r), [], ad);
  }
  const depo = cozumle('PSF Miktar Ecz.Karı DSF İsk KDV Tutar', 'ORNEKOL TABLET', '1.500,00 10 25 1.000,00 10+5+5 10 8.122,50', ...topla('8.122,50', '812,25'));
  assert.deepEqual(sayilar(depo), [['ORNEKOL TABLET', 10, 1000, 18.775, 10, 812.25, 8122.5]]);
});

test('"KDV Tutarı" başlığı KDV oranı ve tutar sütunu sanılmaz', () => {
  const ust = 'Ürün Adı Miktar Birim Fiyat Tutar KDV Tutarı';
  const r = cozumle(ust, 'ORNEKOL TABLET 2 50,00 100,00 10,00', 'DENEMOL TABLET 5 100,00 500,00 100,00', ...topla('600,00', '110,00'));
  assert.deepEqual(sayilar(r), [['ORNEKOL TABLET', 2, 50, null, 10, 10, 100], ['DENEMOL TABLET', 5, 100, null, 20, 100, 500]]);
  assert.deepEqual(uyarilar(r), []);
  // Hiçbir yasal orana uymayan KDV tutarı yazılmaz
  const bozuk = cozumle(ust, 'ORNEKOL TABLET 2 50,00 100,00 13,00', 'DENEMOL TABLET 5 100,00 500,00 50,00', ...topla('600,00', '60,00'));
  assert.deepEqual(sayilar(bozuk)[0], ['ORNEKOL TABLET', 2, 50, null, null, null, 100]);
  assert.ok(uyarilar(bozuk).some((u) => /1\. satır.*KDV/.test(u)));
  // Satır tutarı sütunu yoksa sondaki KDV tutarı satır tutarı olmaz; iki ayrı sütunsa ("KDV" ve "Tutarı") hesap bunu gösterir
  const tutarsiz = 'Ürün Adı Miktar Birim Fiyat KDV Tutarı';
  const yok = cozumle(tutarsiz, 'ORNEKOL TABLET 2 50,00 10,00', 'DENEMOL TABLET 5 100,00 50,00', ...topla('600,00', '60,00'));
  assert.deepEqual(sayilar(yok).map((k) => [k[1], k[2], k[6]]), [[2, 50, null], [5, 100, null]]);
  assert.ok(uyarilar(yok).some((u) => /1\. satır.*tutar.*boş bırakıldı/.test(u)));
  const iki = cozumle(tutarsiz, 'ORNEKOL TABLET 2 50,00 10 100,00', 'DENEMOL TABLET 5 100,00 10 500,00', ...topla('600,00', '60,00'));
  assert.deepEqual(sayilar(iki).map((k) => [k[1], k[2], k[4], k[6]]), [[2, 50, 10, 100], [5, 100, 10, 500]]);
});

test('noktalı ya da parantezli sıra numarası atılır, "3. DERECE" gibi ad başı kalır', () => {
  const adlar = (ust, ...ad) => cozumle(ust, ...ad.map((a) => `${a} 2 10,00 10 20,00`)).kalemler.map((k) => k.urun_adi);
  assert.deepEqual(adlar(SADE, '1. ORNEKOL TABLET', '2. DENEMOL TABLET', '3. SAHTEOL TABLET'), ['ORNEKOL TABLET', 'DENEMOL TABLET', 'SAHTEOL TABLET']);
  assert.deepEqual(adlar(SADE, '1) ORNEKOL TABLET', '2) DENEMOL TABLET'), ['ORNEKOL TABLET', 'DENEMOL TABLET']);
  // İlk satırı okunamayan listede de noktalı sayılar birer artıyorsa sıradır
  assert.deepEqual(adlar(SADE, '2. ORNEKOL TABLET', '3. DENEMOL TABLET'), ['ORNEKOL TABLET', 'DENEMOL TABLET']);
  assert.deepEqual(adlar(SADE, 'ORNEKOL TABLET', 'DENEMOL TABLET', '3. DERECE ORNEK KREM'), ['ORNEKOL TABLET', 'DENEMOL TABLET', '3. DERECE ORNEK KREM']);
  assert.deepEqual(adlar(`Sıra ${SADE}`, '1 ORNEKOL TABLET', 'B. DENEK SERINGE', '3 SAHTEOL TABLET'), ['ORNEKOL TABLET', 'B. DENEK SERINGE', 'SAHTEOL TABLET']);
});

test('eksi mal fazlası ve PSF alınmaz, uyarıyla boş kalır', () => {
  const mf = cozumle('Ürün Adı Miktar MF Birim Fiyat Tutar', 'ORNEKOL TABLET 5 -5 100,00 500,00', 'DENEMOL TABLET 5 1 100,00 500,00', ...topla('1.000,00', '100,00'));
  assert.deepEqual(mf.kalemler.map((k) => k.mf), [null, 1]);
  assert.ok(uyarilar(mf).some((u) => /1\. satır.*mal fazlası/.test(u)));
  const psf = cozumle('Ürün Adı Miktar Birim Fiyat Tutar PSF', 'ORNEKOL TABLET 5 100,00 500,00 -120,00', 'DENEMOL TABLET 5 100,00 500,00 120,00', ...topla('1.000,00', '100,00'));
  assert.deepEqual(psf.kalemler.map((k) => k.psf), [null, 120]);
  assert.ok(uyarilar(psf).some((u) => /1\. satır.*PSF/.test(u)));
});

test('sıfır tutar harfli okunan adedi doğrulamaz', () => {
  for (const [ust, satir] of [[ISKONTOLU, 'ORNEKOL TABLET l0 50,00 100 10 0,00'], [SADE, 'ORNEKOL TABLET l0 0,00 10 0,00']]) {
    const r = cozumle(ust, satir, ust === SADE ? 'DENEMOL TABLET 5 100,00 10 500,00' : 'DENEMOL TABLET 5 100,00 0 10 500,00', ...topla('500,00', '50,00'));
    assert.deepEqual([r.kalemler[0].urun_adi, r.kalemler[0].miktar, r.kalemler[0].tutar], ['ORNEKOL TABLET', null, 0]);
    assert.ok(uyarilar(r).some((u) => /1\. satır.*miktar/.test(u)));
  }
  // Açık rakam sıfır tutarlı satırda da olduğu gibi kalır
  assert.equal(cozumle(ISKONTOLU, 'ORNEKOL TABLET 10 50,00 100 10 0,00', 'DENEMOL TABLET 5 100,00 0 10 500,00').kalemler[0].miktar, 10);
});

test('hücresi eksik satırda adet ve birimi ürün adına karışmaz', () => {
  const adlar = (satir) => cozumle(SADE, satir, 'DENEMOL TABLET 5 KUTU 100,00 10 500,00', ...topla('1.000,00', '100,00')).kalemler[0].urun_adi;
  assert.equal(adlar('ORNEKOL 5 KUTU 100,00 499,00'), 'ORNEKOL');
  assert.equal(adlar('ORNEKOL 20 AMPUL 100,00 499,00'), 'ORNEKOL 20 AMPUL');
});

test('tutarı yazılmayan fiş kaleminde açık okunan fiyat çelişkili sayılmaz', () => {
  const r = cozumle('ORNEKOL TABLET', '3 AD x 54,20', 'DENEMOL TABLET', '2 AD x 10,00', '%10 20,00');
  assert.deepEqual(sayilar(r)[0], ['ORNEKOL TABLET', 3, 54.2, null, null, null, null]);
  assert.ok(uyarilar(r).some((u) => /1\. satır.*KDV oranı, tutar/.test(u)));
});

test('iki türlü okunabilen KDV oranında yazılı KDV tutarını veren aday kullanılır', () => {
  const r = cozumle('ORNEKOL TABLET 2 50,00 10 t0,00 0,00 90,00', 'DENEMOL TABLET 5 100,00 20 10 40,00 400,00', ...topla('490,00', '40,00'));
  assert.deepEqual(sayilar(r).map((k) => [k[0], k[1], k[2], k[3], k[4], k[6]]), [['ORNEKOL TABLET', 2, 50, 10, 0, 90], ['DENEMOL TABLET', 5, 100, 20, 10, 400]]);
  // Sütun dizilişi iki türlü olsa da ikisi aynı oranı veriyorsa okunan sıfır oran kaybolmaz
  const sifir = cozumle('ORNEKOL TABLET 2 50,00 t0,00 0,00 100,00', 'DENEMOL TABLET 5 100,00 0,00 0,00 500,00', ...topla('600,00', '0,00'));
  assert.deepEqual(sifir.kalemler.map((k) => k.kdv_orani), [0, 0]);
});
