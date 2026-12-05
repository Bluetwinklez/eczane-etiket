// Kayitli ayar bozuksa guvenli varsayilana donulur; musteri ekrani anahtari her karakterle guvenle karsilastirilir
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { ayarYaz } = require('../server/db');
const { isletmeAyarlari } = require('../server/routes/ayarlar');

let sunucu;
let admin;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
after(() => sunucu.kapat());

test('bozuk kasiyer indirim limiti varsayilana doner', async () => {
  for (const bozuk of ['{"kasiyer_indirim_limiti":500}', '{"kasiyer_indirim_limiti":"100"}', '{"kasiyer_indirim_limiti":-1}', 'null', '[1]', '{bozuk', '{"kasiyer_indirim_limiti":null}']) {
    ayarYaz('isletme_ayarlari', bozuk);
    assert.equal(isletmeAyarlari().kasiyer_indirim_limiti, 10, bozuk);
  }
  assert.equal((await admin.put('/api/ayarlar', { kasiyer_indirim_limiti: 25 })).status, 200);
  assert.equal(isletmeAyarlari().kasiyer_indirim_limiti, 25);
  assert.equal((await admin.put('/api/ayarlar', { kasiyer_indirim_limiti: 0 })).status, 200);
  assert.equal(isletmeAyarlari().kasiyer_indirim_limiti, 0, 'sifir gecerli bir limittir');
  await admin.put('/api/ayarlar', { kasiyer_indirim_limiti: 10 });
});

test('musteri ekrani: ozel karakterli yanlis anahtar 403 doner (500 degil)', async () => {
  const dogru = (await admin.get('/api/musteri-ekrani/anahtar')).data;
  const uzunluk = String(dogru.anahtar || '').length || 24;
  for (const deneme of ['ş'.repeat(uzunluk), 'x'.repeat(uzunluk), '']) {
    const r = await fetch(`${sunucu.base}/api/musteri-ekrani/akis?anahtar=${encodeURIComponent(deneme)}`);
    assert.equal(r.status, 403, deneme);
    await r.arrayBuffer();
  }
});

test('JSON ayar okuma: bozuk kayit bos nesne, yanlis tipteki alan varsayilan', () => {
  const { nesneOku, tipliBirlestir } = require('../server/ayarJson');
  for (const bozuk of ['', null, '{bozuk', 'null', '[1,2]', '"metin"', '5']) assert.deepEqual(nesneOku(bozuk), {}, String(bozuk));
  assert.deepEqual(nesneOku('{"a":1}'), { a: 1 });
  const V = { aktif: false, adres: '', saat: '21:00', sakla: 30, son: null };
  assert.deepEqual(
    tipliBirlestir(V, { aktif: 'evet', adres: 5, saat: '25:99', sakla: Infinity, son: { x: 1 }, ek: 'kalir' }, { saat: (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v) }),
    { ...V, son: { x: 1 }, ek: 'kalir' }
  );
  assert.deepEqual(tipliBirlestir(V, { aktif: true, adres: 'a@b.c', saat: '08:30', sakla: 7 }), { aktif: true, adres: 'a@b.c', saat: '08:30', sakla: 7, son: null });
  assert.equal(Object.hasOwn(tipliBirlestir(V, JSON.parse('{"__proto__":{"x":1}}')), '__proto__'), false);
  assert.deepEqual(tipliBirlestir(V, [1, 2]), V);
});

test('bozuk kayitli ayarlar programi cokertmez, guvenli varsayilana doner', async () => {
  const sadakat = require('../server/sadakat');
  const gunSonu = require('../server/gunSonuOzeti');
  const bulut = require('../server/bulutYedek');
  const eArsiv = require('../server/eArsiv');

  for (const bozuk of ['{bozuk', '{"kazanim_orani":-5,"puan_degeri":0}', '{"kazanim_orani":"1","puan_degeri":99,"aktif":"evet"}', '[]']) {
    ayarYaz('sadakat_ayarlari', bozuk);
    assert.deepEqual(sadakat.ayarlar(), { kazanim_orani: 1, puan_degeri: 0.01, aktif: true }, bozuk);
  }
  ayarYaz('sadakat_ayarlari', '{"kazanim_orani":2,"puan_degeri":0.05,"aktif":false}');
  assert.deepEqual(sadakat.ayarlar(), { kazanim_orani: 2, puan_degeri: 0.05, aktif: false });
  assert.equal((await admin.get('/api/musteriler/sadakat/ayarlar')).status, 200);
  ayarYaz('sadakat_ayarlari', '');

  ayarYaz('gun_sonu_eposta', '{"aktif":"1","saat":"99:99","adres":["x"]}');
  const g = gunSonu.ayarlariOku ? gunSonu.ayarlariOku() : null;
  if (g) assert.deepEqual([g.aktif, g.saat, g.adres], [false, '21:00', '']);
  ayarYaz('gun_sonu_eposta', '');

  ayarYaz('bulut_yedek', '{"aktif":true,"klasor":"C:/x","sakla":-3}');
  assert.equal(bulut.ayarlar().sakla, 30);
  assert.equal(bulut.ayarlar().aktif, true);
  ayarYaz('bulut_yedek', '');

  ayarYaz('okc:1', '{bozuk');
  assert.equal((await admin.get('/api/okc/ayar')).data.mod, 'kapali');
  ayarYaz('okc:1', '{"mod":"baska"}');
  assert.equal((await admin.get('/api/okc/ayar')).data.mod, 'kapali');
  ayarYaz('okc:1', '');

  const eAnahtar = 'e_arsiv';
  const once = eArsiv.ayarlar();
  ayarYaz(eAnahtar, '{"kdv":"bozuk"}');
  assert.deepEqual(eArsiv.ayarlar().kdv, once.kdv);
});

test('bozuk e-Arsiv ayari sonraki testleri etkilemesin diye temizlenir', () => {
  ayarYaz('e_arsiv', '');
  assert.ok(require('../server/eArsiv').ayarlar().kdv);
});
