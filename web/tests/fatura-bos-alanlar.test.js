// Boş kalan fatura alanları: bozuk okunmuş "Fatura No" etiketi alıcı bloğuna karışıp maskelenmez, parser etiket
// varyantlarını okur, İrsaliye tarihi yedeği ve vade hesabı, yapay zekâ cevabı boş alanda yerelle tamamlanır.
// Bütün veriler uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../server/faturaKisiselMaske');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');
const { yzBosAlanlariTamamla } = require('../server/faturaOgrenme');
const { normalize } = require('../server/faturaOku');

function kelimeler(metin, x, y) {
  let i = x;
  return metin.split(' ').map((k) => { const b = { metin: k, x: i, y, genislik: k.length * 10, yukseklik: 16 }; i += k.length * 10 + 8; return b; });
}
function satir(y, metin) {
  const k = kelimeler(metin, 20, y);
  const x1 = Math.max(...k.map((w) => w.x + w.genislik));
  return { metin, x: 20, y: y - 2, genislik: x1 - 20, yukseklik: 20, bolge: 1, kelimeler: k };
}
const fis = (noSatiri) => [
  'ORNEK ECZACILAR KOOPERATIFI', 'VKN : 1234567890', 'TUGBA ECZANESI', 'TUGBA PISAT', 'Ataturk Mah. Deneme Sok. No:3 Kat:2',
  'VKN : 9876543210', noSatiri, 'Fatura Tarihi : 12.03.2026'
].map((m, i) => satir(20 + i * 24, m));

test('maske: satıcı VKN kalır, alıcı VKN kapanır; bozuk okunmuş Fatura No numarası maskelenmez', () => {
  for (const no of ['Fatura No : 1234567890', 'Feture No : 1234567890', 'Fatur No 1234567890', 'Fa tura No : 1234567890']) {
    const s = M.sutunlaraBol(fis(no));
    const b = M.satirlariTara(s);
    const tur = (metin) => b[s.findIndex((x) => x.metin === metin)].map((c) => c.tur).join(',');
    assert.equal(tur('VKN : 1234567890'), '', 'satıcı VKN');
    assert.equal(tur('VKN : 9876543210'), 'vkn', 'alıcı VKN');
    assert.equal(tur(no), '', no);
  }
});

test('maske: metin kipinde satıcı üstbilgisi ve alıcı bloğu', () => {
  const { metin } = M.metniMaskele('ORNEK KOOPERATIFI\nVKN : 1234567890\n\nSAYIN\nTUGBA ECZANESI\nTugba Pisat\nAtaturk Mah. Deneme Sok. No:3\nVKN : 9876543210\nFatura No : 1234567890');
  assert.match(metin, /VKN : 1234567890\n/);
  assert.match(metin, /\[VKN\]/);
  assert.match(metin, /Fatura No : 1234567890$/);
  assert.equal(M.metniMaskele('TCKN : 23456789138').metin, 'TCKN : [TC]');
});

test('ayrıştırıcı: etiket ve ayraç varyantları, bozuk Fatura sözcüğü', () => {
  for (const t of ['Fatura No : 1234567890\nFatura Tarihi : 12.03.2026', 'Fatura No 1234567890\nFatura Tarihi 12.03.2026', 'Fatura No:1234567890 Fatura Tarihi:12.03.2026',
    'Feture No : 1234567890\nFature Tarihi : 12.03.2026', 'Fa tura No : 1234567890\nFa tura Tarihi : 12.03.2026', 'Fatura No\n1234567890\nFatura Tarihi\n12.03.2026']) {
    const r = metindenFaturaCoz(`ORNEK KOOPERATIFI\nVKN : 1234567891\n${t}`).baslik;
    assert.deepEqual([r.fatura_no, r.tarih, r.tedarikci_vkn], ['1234567890', '2026-03-12', '1234567891'], JSON.stringify(t));
  }
  assert.equal(metindenFaturaCoz('Fatura No 12.03.2026\nFatura Tarihi : 12.03.2026').baslik.fatura_no, null);
});

test('ayrıştırıcı: yalnız İrsaliye tarihi varsa tarih olur, uyarılır ve vade tarihi hesaplanır', () => {
  const r = metindenFaturaCoz('ORNEK ILAC DEPOSU A.S.\nVKN : 1234567891\nİrsaliye Tarihi : 12.03.2026 10:11:12\nVade: 90 gün\nFatura No : ODP2026000004512');
  assert.equal(r.baslik.tarih, '2026-03-12');
  assert.equal(r.baslik.vade_gunu, 90);
  assert.equal(r.baslik.vade_tarihi, '2026-06-10');
  assert.ok(r.kaynak.uyarilar.some((u) => /İrsaliye tarihi/.test(u)));
  // Fatura tarihi varsa irsaliye tarihi kullanılmaz
  const r2 = metindenFaturaCoz('ORNEK ILAC DEPOSU A.S.\nİrsaliye Tarihi : 01.03.2026\nFatura Tarihi : 12.03.2026');
  assert.equal(r2.baslik.tarih, '2026-03-12');
  assert.ok(!r2.kaynak.uyarilar.some((u) => /İrsaliye tarihi/.test(u)));
});

test('birleştirme: yapay zekâ boş bıraktığı alanı yerelden alır, dolu değeri ezmez, boş yerel değer yazmaz', () => {
  const yz = { fatura_no: null, tarih: '2026-03-12', tedarikci_vkn: '' };
  const doldu = yzBosAlanlariTamamla(yz, { fatura_no: 'ABC2026000001', tarih: '2025-01-01', tedarikci_vkn: '1234567890' });
  assert.deepEqual(doldu.sort(), ['fatura_no', 'tedarikci_vkn']);
  assert.deepEqual(yz, { fatura_no: 'ABC2026000001', tarih: '2026-03-12', tedarikci_vkn: '1234567890' });
  const yz2 = { fatura_no: 'X1', tarih: null, tedarikci_vkn: '1234567890' };
  assert.deepEqual(yzBosAlanlariTamamla(yz2, { fatura_no: null, tarih: null, tedarikci_vkn: null }), []);
  assert.equal(yz2.tarih, null);
  // Yerelden tarih gelince vade günü varsa vade tarihi normalize ile hesaplanır
  const n = normalize({ tarih: '2026-03-12', vade_gunu: 90 });
  assert.equal(n.baslik.vade_tarihi, '2026-06-10');
});
