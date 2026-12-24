'use strict';
// Bilerek küçültülmüş ve bulanıklaştırılmış sentetik faturada bugünkü alan doğruluğu tabandır.
// OCR metinleri fixtures/fatura-kiyas/bozuk/uret.js ile üretilip saklanmıştır; model burada çalışmaz.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');
const { jpegGri } = require('../server/jpegGri');
require('../public/mobil/fatura-gorsel-kalitesi.js');

const DIZIN = path.join(__dirname, 'fixtures', 'fatura-kiyas', 'bozuk');
const ZOR = path.join(__dirname, 'fixtures', 'zor-fatura');
const { SURUMLER, surumUret, kucultGri } = require('./fixtures/fatura-kiyas/bozuk/uret');
const TABAN = JSON.parse(fs.readFileSync(path.join(DIZIN, 'baseline.json'), 'utf8'));
const BEKLENEN = JSON.parse(fs.readFileSync(path.join(ZOR, 'beklenen.json'), 'utf8'));
const BASLIK = { fatura_no: 'fatura_no', vkn: 'tedarikci_vkn', tarih: 'tarih', odeme: 'odeme_sekli', kdv_haric: 'kdv_haric', kdv: 'kdv', toplam: 'toplam' };
const KALEM = ['urun_adi', 'miktar', 'mf', 'birim_fiyat', 'iskonto_orani', 'kdv_orani', 'tutar', 'psf'];
const ALAN_SAYISI = Object.keys(BASLIK).length + BEKLENEN.kalem.length * KALEM.length;

// zor-fatura/kiyas.js ile aynı ölçüt: 7 başlık + 4 kalemde 8 alan
function yanlisAlanlar(metin) {
  const r = metindenFaturaCoz(metin);
  const yanlis = Object.entries(BASLIK).filter(([alan, kaynak]) => r.baslik[kaynak] !== BEKLENEN[alan]).map(([alan]) => alan);
  BEKLENEN.kalem.forEach((satir, i) => {
    const k = r.kalemler.find((x) => x.urun_adi.split(' ')[0] === satir[0].split(' ')[0]);
    KALEM.forEach((alan, j) => { if (!k || k[alan] !== satir[j]) yanlis.push(`kalem_${i + 1}.${alan}`); });
  });
  return { yanlis, ...yanlisDolular(r) };
}

// Boş alan ile yanlış dolu alan ayrı sayılır: boş alan elle girilir, yanlış dolu alan fark edilmeyebilir.
// Adı bozuk okunan satır, adı en çok benzeyen ürünle eşlenir; hiçbirine benzemeyen satır sahte kalemdir.
function yanlisDolular(r) {
  const yanlis_dolu = Object.entries(BASLIK)
    .filter(([alan, kaynak]) => (r.baslik[kaynak] ?? null) !== null && r.baslik[kaynak] !== BEKLENEN[alan]).map(([alan]) => alan);
  const bos = new Set(BEKLENEN.kalem.keys());
  const sahte = [];
  for (const k of r.kalemler) {
    const [en] = [...bos].map((i) => ({ i, puan: benzerlik(k.urun_adi, BEKLENEN.kalem[i][0]) })).sort((a, b) => b.puan - a.puan);
    if (!en || en.puan < 0.4) { sahte.push(k.urun_adi); continue; }
    bos.delete(en.i);
    KALEM.forEach((alan, j) => { if (k[alan] !== null && k[alan] !== BEKLENEN.kalem[en.i][j]) yanlis_dolu.push(`kalem_${en.i + 1}.${alan}`); });
  }
  return { yanlis_dolu, sahte };
}
// İki adın ortak harf çiftlerinin oranı (Dice)
function benzerlik(a, b) {
  const ciftler = (s) => [...s.replace(/\s/g, '')].map((h, i, d) => h + (d[i + 1] || '')).slice(0, -1);
  const [x, y] = [ciftler(a), ciftler(b)];
  const kalan = [...y];
  const ortak = x.filter((c) => { const i = kalan.indexOf(c); if (i >= 0) kalan.splice(i, 1); return i >= 0; }).length;
  return (2 * ortak) / Math.max(1, x.length + y.length);
}

// Ekrandaki ölçümle aynı yapı: 256 px örnek ve ortadan 512 px parça
function uyarilar(g) {
  const rgba = ({ genislik, yukseklik, gri }) => {
    const veri = new Uint8ClampedArray(genislik * yukseklik * 4);
    gri.forEach((v, i) => veri.set([v, v, v, 255], i * 4));
    return { genislik, yukseklik, veri };
  };
  const w = Math.min(512, g.genislik);
  const h = Math.min(512, g.yukseklik);
  const orta = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const bas = (y + ((g.yukseklik - h) >> 1)) * g.genislik + ((g.genislik - w) >> 1);
    orta.set(g.gri.subarray(bas, bas + w), y * w);
  }
  return globalThis.FaturaGorselKalitesi.analiz(rgba(kucultGri(g, Math.min(1, 256 / Math.max(g.genislik, g.yukseklik)))), {
    kaynakGenislik: g.genislik, kaynakYukseklik: g.yukseklik, detay: rgba({ genislik: w, yukseklik: h, gri: orta })
  }).uyarilar.filter((k) => k === 'bulanik' || k === 'dusuk-cozunurluk');
}

test('bozuk sürüm tabanı bütün sürümleri ve özgün görseli kapsar', () => {
  assert.deepEqual(Object.keys(TABAN.surumler).sort(), ['ozgun', ...SURUMLER.map((s) => s.ad)].sort());
  assert.equal(TABAN.alan_sayisi, ALAN_SAYISI);
  for (const [ad, t] of Object.entries(TABAN.surumler)) {
    assert.equal(t.dogru, ALAN_SAYISI - t.yanlis.length, ad);
    assert.deepEqual(t.yanlis_dolu.filter((a) => a.endsWith('.miktar')), [], ad);
  }
});

const kaynak = jpegGri(fs.readFileSync(path.join(ZOR, 'zor-duz.jpg')));
for (const surum of [{ ad: 'ozgun' }, ...SURUMLER]) {
  test(`${surum.ad}: alan doğruluğu tabanın altına düşmez`, (t) => {
    const dosya = surum.ad === 'ozgun' ? path.join(ZOR, 'duz.txt') : path.join(DIZIN, `${surum.ad}.txt`);
    const { yanlis, yanlis_dolu, sahte } = yanlisAlanlar(fs.readFileSync(dosya, 'utf8'));
    const taban = TABAN.surumler[surum.ad];
    t.diagnostic(`${surum.ad}: ${ALAN_SAYISI - yanlis.length}/${ALAN_SAYISI}; taban ${ALAN_SAYISI - taban.yanlis.length}/${ALAN_SAYISI}`);
    // Bugün doğru olan hiçbir alan yanlışa dönemez
    assert.deepEqual(yanlis.filter((a) => !taban.yanlis.includes(a)), []);
    // Yanlış dolu alan ve sahte kalem tabandan çok olamaz; yanlış dolu miktar hiçbir sürümde kabul edilmez
    assert.deepEqual(yanlis_dolu.filter((a) => !taban.yanlis_dolu.includes(a)), []);
    assert.deepEqual(yanlis_dolu.filter((a) => a.endsWith('.miktar')), []);
    assert.deepEqual(sahte, []);
  });

  test(`${surum.ad}: yükleme öncesi netlik uyarısı tabandaki gibi`, () => {
    assert.deepEqual(uyarilar(surumUret(surum, kaynak)), TABAN.surumler[surum.ad].uyarilar);
  });
}
