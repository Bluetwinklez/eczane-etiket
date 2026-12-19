// Kişi adı beyaz kutusu yalnız alıcı bloğundaki ad satırına düşer; fatura no satırına ve satıcı başlığına düşmez.
// Tüm ad ve numaralar uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../server/faturaKisiselMaske');

const FATURA_NO = 'ODP2026000004512';

function kelimeler(metin, x, y) {
  let imlec = x;
  return metin.split(' ').map((k) => {
    const kutu = { metin: k, x: imlec, y, genislik: k.length * 10, yukseklik: 16 };
    imlec += k.length * 10 + 8;
    return kutu;
  });
}
function satir(y, ...parcalar) {
  const k = parcalar.flatMap(([metin, x]) => kelimeler(metin, x, y));
  const x = Math.min(...k.map((w) => w.x));
  const x1 = Math.max(...k.map((w) => w.x + w.genislik));
  return { metin: k.map((w) => w.metin).join(' '), x, y: y - 2, genislik: x1 - x, yukseklik: 20, bolge: 1, kelimeler: k };
}
const adlar = new Map([['ayse', [['ayse', 'ornek']]], ['mehmet', [['mehmet', 'deneme']]]]);
const adMetni = (s, b) => s.metin.slice(b.bas, b.son);

test('(c) alıcı bloğunda eczane satırı altındaki kişi adı kutu alır', () => {
  const s = [
    satir(20, ['ORNEK ILAC DEPOSU TIC. A.S.', 40]),
    satir(92, ['DENEME ECZANESI', 40]),
    satir(116, ['AYSE ORNEK', 40]),
    satir(140, ['Lale Mah. Gul Sok. No:7 D:3', 40])
  ];
  const r = M.satirlariTara(s, { adlar });
  assert.deepEqual(r[2].filter((b) => b.tur === 'kisi_adi').map((b) => adMetni(s[2], b)), ['AYSE ORNEK']);
});

test('(a) fatura no satırıyla birleşmiş okumada kutu yalnız ad sözcüklerine daralır, belge no kapanmaz', () => {
  const s = [
    satir(92, ['DENEME ECZANESI', 40]),
    satir(116, ['AYSE ORNEK', 40], [`Fatura No : ${FATURA_NO}`, 700]),
    satir(140, ['Lale Mah. Gul Sok. No:7 D:3', 40])
  ];
  const r = M.satirlariTara(s, { adlar });
  const adBulgu = r[1].filter((b) => b.tur === 'kisi_adi');
  assert.equal(adBulgu.length, 1);
  assert.equal(adMetni(s[1], adBulgu[0]), 'AYSE ORNEK');
  const kutular = M.satirKutulari(s[1], adBulgu, 0);
  assert.ok(kutular[0].kutu.cx + kutular[0].kutu.w / 2 < 700);
});

test('(a) yalnız fatura no satırında (kayıtlı ad eşleşse bile) ad kutusu yok', () => {
  const s = [
    satir(92, ['DENEME ECZANESI', 40]),
    satir(116, ['AYSE ORNEK', 40]),
    satir(116, [`Fatura No : ${FATURA_NO}`, 700]),
    satir(300, ['Mehmet Deneme', 700])
  ];
  const r = M.satirlariTara(s, { adlar });
  assert.equal(r[2].some((b) => b.tur === 'kisi_adi'), false);
});

test('(b) satıcı başlığındaki ad benzeri satıra kutu çizilmez', () => {
  const s = [
    satir(20, ['MEHMET DENEME', 40]),
    satir(44, ['ORNEK ILAC DEPOSU TIC. A.S.', 40]),
    satir(300, ['SAYIN', 40]),
    satir(324, ['DENEME ECZANESI', 40]),
    satir(348, ['AYSE ORNEK', 40]),
    satir(372, ['Lale Mah. Gul Sok. No:7', 40])
  ];
  const r = M.satirlariTara(s, { adlar });
  assert.equal(r[0].some((b) => b.tur === 'kisi_adi'), false);
  assert.equal(r[4].some((b) => b.tur === 'kisi_adi'), true);
});
