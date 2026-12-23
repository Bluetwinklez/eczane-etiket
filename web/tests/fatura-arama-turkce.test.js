// Faturada ve tedarikçide arama: büyük/küçük ya da Türkçesiz yazılan harfler aynı kaydı bulmalı, % ve _ düz karakterdir.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let sunucu;
let eczaci;
test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  const ekle = db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, sayfa_sayisi, tedarikci_ad, fatura_no, tarih, notlar) VALUES (1, 'foto', 'okundu', 0, ?, ?, '2026-11-03', ?)");
  const f1 = Number(ekle.run('ŞİFA ÇİĞDEM ECZA DEPOSU', 'SFC-1', '%5 iskonto').lastInsertRowid);
  ekle.run('Zümrüt Ecza', 'ZMR-1', null);
  ekle.run('Işık Ecza', 'ISK_9', null);
  ekle.run('Hedef Ecza', 'HDF-1', null);
  db.prepare("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar) VALUES (?, 1, 'ASPIRIN 100 MG ÖKSÜRÜK', 1)").run(f1);
  for (const ad of ['Zambak Ecza', 'Şifa Ecza', 'Çınar Ecza', 'Cemre Ecza']) db.prepare('INSERT INTO tedarikciler (firma_adi) VALUES (?)').run(ad);
});
test.after(() => sunucu.kapat());

const nolar = async (q) => {
  const r = await eczaci.get(`/api/faturalar?q=${encodeURIComponent(q)}`);
  assert.equal(r.status, 200);
  return r.data.map((f) => f.fatura_no).sort();
};

test('fatura listesi araması büyük/küçük ve Türkçesiz yazımda aynı faturayı bulur', async () => {
  for (const q of ['şifa çiğdem', 'ŞİFA', 'Şifa', 'sifa cigdem', 'aspirin', 'ASPİRİN', 'öksürük', 'oksuruk', 'sfc-1']) assert.deepEqual(await nolar(q), ['SFC-1'], q);
  assert.deepEqual(await nolar('ışık'), ['ISK_9']);
  assert.deepEqual(await nolar('IŞIK'), ['ISK_9']);
});

test('arşiv araması ve alan süzgeçleri de Türkçesiz yazımda aynı faturayı bulur', async () => {
  const arsiv = async (alan, q) => {
    const r = await eczaci.get(`/api/faturalar/arsiv?${alan}=${encodeURIComponent(q)}`);
    assert.equal(r.status, 200);
    return (r.data.kayitlar || r.data.faturalar || r.data.satirlar).map((f) => f.fatura_no);
  };
  for (const q of ['sifa cigdem', 'ŞİFA', 'şifa', 'oksuruk', 'ASPIRIN']) assert.deepEqual(await arsiv('q', q), ['SFC-1'], q);
  assert.deepEqual(await arsiv('tedarikci', 'isik'), ['ISK_9']);
  assert.deepEqual(await arsiv('urun', 'oksuruk'), ['SFC-1']);
  assert.deepEqual(await arsiv('q', '%5'), ['SFC-1']);
});

test('aramada %, _, * ve [ düz karakterdir', async () => {
  assert.deepEqual(await nolar('%5'), ['SFC-1']);
  assert.deepEqual(await nolar('_'), ['ISK_9']);
  assert.deepEqual(await nolar('*'), []);
  assert.deepEqual(await nolar('['), []);
});

test('tedarikçiye göre sıralama Türk alfabesine uyar ve sayfalama kayıt atlamaz', async () => {
  const r = await eczaci.get('/api/faturalar?sirala=tedarikci&yon=artan');
  assert.deepEqual(r.data.map((f) => f.tedarikci_ad), ['Hedef Ecza', 'Işık Ecza', 'ŞİFA ÇİĞDEM ECZA DEPOSU', 'Zümrüt Ecza']);
  const adlar = [];
  let imlec = '';
  do {
    const s = await eczaci.get(`/api/faturalar?sayfali=1&limit=1&sirala=tedarikci&yon=artan${imlec ? `&imlec=${imlec}` : ''}`);
    assert.equal(s.status, 200);
    const satirlar = s.data.faturalar || s.data.satirlar || s.data.kayitlar;
    adlar.push(...satirlar.map((f) => f.tedarikci_ad));
    imlec = s.data.sonraki_imlec || s.data.imlec || '';
  } while (imlec && adlar.length < 10);
  assert.deepEqual(adlar, ['Hedef Ecza', 'Işık Ecza', 'ŞİFA ÇİĞDEM ECZA DEPOSU', 'Zümrüt Ecza']);
});

test('tedarikçi araması ve listesi Türkçe harflere uyar', async () => {
  for (const q of ['şifa', 'ŞİFA', 'sifa']) {
    const r = await eczaci.get(`/api/tedarikciler?q=${encodeURIComponent(q)}`);
    assert.deepEqual(r.data.map((t) => t.firma_adi), ['Şifa Ecza'], q);
  }
  const tumu = (await eczaci.get('/api/tedarikciler')).data.map((t) => t.firma_adi).filter((ad) => ['Zambak Ecza', 'Şifa Ecza', 'Çınar Ecza', 'Cemre Ecza'].includes(ad));
  assert.deepEqual(tumu, ['Cemre Ecza', 'Çınar Ecza', 'Şifa Ecza', 'Zambak Ecza']);
});

test('fatura arşivinde I/İ ayrımı aramayı bozmaz', async () => {
  for (const q of ['aspirin', 'ASPIRIN', 'şifa']) {
    const r = await eczaci.get(`/api/faturalar/arsiv?q=${encodeURIComponent(q)}`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.kayitlar.map((f) => f.fatura_no), ['SFC-1'], q);
  }
});
