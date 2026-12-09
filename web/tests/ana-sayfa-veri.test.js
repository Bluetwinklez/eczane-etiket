// Ana sayfa (banko tahtasi) satis listesini ?limit=6 ile ister ve her satirda kalem sayisini okur.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

let sunucu;
let kasiyer;

before(async () => {
  sunucu = await sunucuBaslat();
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

test('satis listesi: limit uygulanir, her satirda kalem sayisi ve satan kullanici vardir', async () => {
  const olusan = [];
  for (let i = 0; i < 8; i++) {
    const kalemler = i % 2 ? [{ ilac_id: 1, adet: 1 }, { ilac_id: 2, adet: 1 }] : [{ ilac_id: 1, adet: 1 }];
    olusan.push((await kasiyer.post('/api/satislar', { kalemler })).data);
  }
  const alti = (await kasiyer.get('/api/satislar?limit=6')).data;
  assert.equal(alti.length, 6);
  // En yeni satis basta; ayni saniyede kaydedilenler kimlige gore siralanir
  assert.equal(alti[0].id, olusan[7].id);
  assert.equal(alti[0].kalem_sayisi, 2);
  assert.equal(alti[1].kalem_sayisi, 1);
  assert.equal(typeof alti[0].toplam_tutar, 'number');
  assert.equal(alti[0].odeme_tipi, 'nakit');
  assert.ok(alti[0].satan_kullanici);
  assert.match(alti[0].tarih, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
});

test('satis listesi: gecersiz ya da tekrarlanan limit varsayilan (500) sayilir, hata vermez', async () => {
  for (const sorgu of ['limit=abc', 'limit=0', 'limit=-1', 'limit=99999', 'limit=2&limit=3']) {
    const r = await kasiyer.get('/api/satislar?' + sorgu);
    assert.equal(r.status, 200, sorgu);
    assert.ok(r.data.length >= 8, sorgu);
  }
  assert.equal((await kasiyer.get('/api/satislar?limit=1')).data.length, 1);
});
