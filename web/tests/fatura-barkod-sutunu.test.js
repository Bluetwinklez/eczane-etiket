'use strict';
// Barkod sütunu, sayı + birimle biten ürün adı ve hücresinde alt satıra sarılan ürün adı. Metin ve kutular sunucudaki
// OCR'ın sentetik fotoğraflardan ürettiği çıktılardır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.ECZANEM_DB_PATH = ':memory:';
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');
const { kontrolEt } = require('../server/faturaOku');
const { kutuMetni } = require('../server/faturaSayfaOcr');
const { faturaUret, BARKODLU } = require('./fixtures/satir-okuma/uret');

const KOK = path.join(__dirname, 'fixtures', 'satir-okuma');
const json = (ad) => JSON.parse(fs.readFileSync(path.join(KOK, ad), 'utf8'));
const BEKLENEN = json('barkodlu-beklenen.json');
const KUTULAR = json('sarilan-kutular.json');
const kutu = ([x, y, w, h, aci, metin]) => ({ x, y, w, h, aci, metin });
const satir = (k) => [k.urun_adi, k.miktar, k.birim_fiyat, k.kdv_orani, k.tutar, k.barkod, k.psf, k.mf || 0];
const uyarilar = (r) => [...r.kaynak.uyarilar, ...kontrolEt(r)];

for (const [ad, b] of Object.entries(BEKLENEN)) test(`barkod sütunu ${ad}: ad, barkod, PSF ve sayılar doğru, uyarı yok`, () => {
  const metin = KUTULAR[ad] ? kutuMetni(KUTULAR[ad].map(kutu)) : fs.readFileSync(path.join(KOK, `${ad}.txt`), 'utf8');
  const r = metindenFaturaCoz(metin);
  for (const a of ['kdv_haric', 'kdv', 'toplam']) assert.equal(r.baslik[a], b[a], a);
  assert.deepEqual(r.kalemler.map(satir), b.kalemler);
  assert.deepEqual(uyarilar(r), []);
});

test('barkod sütunu: üretilen dizilişlerde 1-60 satır ad, barkod ve hesaplı sayılar doğru; yalnız okunamayan PSF/MF boş ve işaretli', () => {
  for (const [oran, enAz] of [[0, 1], [0.02, 0.6]]) {
    const say = { belge: 0, tam: 0, sessiz: [] };
    for (const [di, d] of BARKODLU.entries()) for (const [i, n] of [1, 2, 3, 5, 9, 17, 28, 60].entries()) {
      const f = faturaUret({ duzen: d.ad, satir: n, tohum: 500 * di + i, oran });
      const r = metindenFaturaCoz(f.metin);
      const beklenen = f.kalemler.map((k, j) => [k[0], k[1], k[3], k[5], k[6], f.ekler[j].barkod, f.ekler[j].psf, k[2]]);
      say.belge++;
      const okunan = r.kalemler.map(satir);
      // PSF ve mal fazlası hiçbir hesaba girmez: harfli okunan değer doğrulanamaz, boş kalır
      const uyar = okunan.length === n && okunan.every((x, j) => x.every((v, m) => v === beklenen[j][m] || (oran && (m === 6 ? v === null : m === 7 && r.kalemler[j].mf === null))));
      if (JSON.stringify(okunan) === JSON.stringify(beklenen)) say.tam++;
      else if (uyar && uyarilar(r).length) continue;
      else say.sessiz.push(`${d.ad}/${n}: ${JSON.stringify(r.kalemler.map(satir).find((k, j) => JSON.stringify(k) !== JSON.stringify(beklenen[j])))}`);
    }
    assert.deepEqual(say.sessiz, []);
    assert.ok(say.tam >= say.belge * enAz, `oran ${oran}: ${say.tam}/${say.belge}`);
  }
});

const belge = (baslik, kalem) => `VKN: 4445556667\n${baslik}\n${kalem}\nKDV Matrahı: 20,00\nHesaplanan KDV: 2,00\nÖdenecek Tutar: 22,00 TL`;
test('barkod sütunu: kontrol hanesi tutmayan barkod addan çıkar ama kaydedilmez', () => {
  const [k] = metindenFaturaCoz(belge('Barkod Ürün Açıklaması Adet Fiyat İsk % Tutar KDV %', '8691000000003 3M DENEME BANT 2 10,00 0 20,00 10')).kalemler;
  assert.equal(k.urun_adi, '3M DENEME BANT');
  assert.notEqual(k.barkod, '8691000000002', 'barkod uydurulmaz');
});
test('barkod sütunu yokken adın başındaki uzun sayı korunur', () => {
  const [k] = metindenFaturaCoz(belge('Ürün Adı Miktar Birim Fiyat KDV % Tutar', '12345678 DENEME BANT 2 10,00 10 20,00')).kalemler;
  assert.equal(k.urun_adi, '12345678 DENEME BANT');
});

// Kutu düzeni: ad sütunu solda, sayılar sağda. y: satır merkezi
const k = (x, y, w, metin) => ({ x, y: y - 10, w, h: 20, aci: 0, metin });
const sayilar = (y, m = '2') => [k(400, y, 12, m), k(480, y, 60, '10,00'), k(580, y, 60, '20,00')];
test('satır dizme: üç satıra sarılan ad sayı satırında okuma sırasıyla birleşir', () => {
  const m = kutuMetni([k(20, 78, 110, 'BIRINCI AD'), k(20, 100, 120, '28 IKINCI'), ...sayilar(100), k(20, 122, 60, 'UCUNCU'), k(20, 156, 130, 'BASKA URUN'), ...sayilar(156, '3')]);
  assert.equal(m, 'BIRINCI AD 28 IKINCI UCUNCU 2 10,00 20,00\nBASKA URUN 3 10,00 20,00');
});
test('satır dizme: sayılar ilk satır hizasındaysa alttaki parça üstteki ada eklenir', () => {
  const m = kutuMetni([k(20, 100, 120, 'BIRINCI AD'), ...sayilar(100), k(20, 122, 90, '14 SASE'), k(20, 156, 130, 'BASKA URUN'), ...sayilar(156, '3')]);
  assert.equal(m, 'BIRINCI AD 14 SASE 2 10,00 20,00\nBASKA URUN 3 10,00 20,00');
});
test('satır dizme: parti satırı, eşit uzaklıktaki yazı ve iki satırlı fiş düzeni birleştirilmez', () => {
  const parti = kutuMetni([k(20, 100, 120, 'BIRINCI AD'), ...sayilar(100), k(20, 122, 150, 'Parti: A12 SKT: 05/2028')]);
  assert.equal(parti.split('\n').length, 2);
  const arada = kutuMetni([k(20, 100, 120, 'BIRINCI AD'), ...sayilar(100), k(20, 125, 90, 'ARADAKI'), k(20, 150, 130, 'BASKA URUN'), ...sayilar(150, '3')]);
  assert.equal(arada.split('\n').length, 3);
  const fis = kutuMetni([k(20, 100, 220, 'DENEME KREM'), k(20, 125, 60, '3 AD x'), k(90, 125, 60, '10,00'), k(300, 125, 60, '30,00')]);
  assert.equal(fis.split('\n').length, 2);
});
