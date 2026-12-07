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
  // Bos birakilan alan limiti sifirlamaz
  for (const bos of ['', '  ', null, [5], true, { a: 1 }]) {
    assert.equal((await admin.put('/api/ayarlar', { kasiyer_indirim_limiti: bos })).status, 400, JSON.stringify(bos));
  }
  assert.equal(isletmeAyarlari().kasiyer_indirim_limiti, 10);
  assert.equal((await admin.put('/api/ayarlar', { kasiyer_indirim_limiti: '15' })).status, 200, 'sayi yazisi kabul edilir');
  await admin.put('/api/ayarlar', { kasiyer_indirim_limiti: 10 });
});

test('gorev guncelleme: yanlis oncelik, uzun metin ve baska subedeki kisi reddedilir', async () => {
  const { db } = require('../server/db');
  const gorev = (await admin.post('/api/gorevler', { baslik: 'Raf duzeni', aciklama: 'Ilk hali' })).data;
  const baskaSube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Gorev Deneme Subesi')").run().lastInsertRowid);
  const yabanci = Number(db.prepare("INSERT INTO kullanicilar (kullanici_adi, sifre_hash, sifre_salt, ad_soyad, rol, sube_id) VALUES ('gorev-yabanci', 'x', 'x', 'Yabanci Calisan', 'kasiyer', ?)").run(baskaSube).lastInsertRowid);
  const bozuklar = [{ oncelik: 'acil' }, { oncelik: { a: 1 } }, { baslik: 'y'.repeat(201) }, { aciklama: 'z'.repeat(2001) }, { aciklama: { a: 1 } }, { atanan_kullanici_id: 999999 }, { atanan_kullanici_id: { a: 1 } }, { atanan_kullanici_id: yabanci }];
  for (const bozuk of bozuklar) {
    assert.equal((await admin.put(`/api/gorevler/${gorev.id}`, bozuk)).status, 400, JSON.stringify(bozuk).slice(0, 50));
  }
  assert.equal((await admin.post('/api/gorevler', { baslik: 'Yeni', atanan_kullanici_id: yabanci })).status, 400);
  assert.equal((await admin.post('/api/gorevler', { baslik: 'Yeni', atanan_kullanici_id: 999999 })).status, 400);
  const sonra = db.prepare('SELECT * FROM gorevler WHERE id = ?').get(gorev.id);
  assert.deepEqual([sonra.baslik, sonra.aciklama, sonra.oncelik, sonra.atanan_kullanici_id], ['Raf duzeni', 'Ilk hali', 'orta', null]);

  const ben = db.prepare("SELECT id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().id;
  const iyi = await admin.put(`/api/gorevler/${gorev.id}`, { oncelik: 'yuksek', atanan_kullanici_id: String(ben), aciklama: 'Yeni hali' });
  assert.equal(iyi.status, 200);
  assert.deepEqual([iyi.data.oncelik, iyi.data.atanan_kullanici_id, iyi.data.aciklama], ['yuksek', ben, 'Yeni hali']);
  assert.equal((await admin.put(`/api/gorevler/${gorev.id}`, { atanan_kullanici_id: '' })).data.atanan_kullanici_id, null, 'bos deger atamayi kaldirir');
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

test('gecerli kayitli rapor saati korunur, gecersizi varsayilana doner', () => {
  const gunSonu = require('../server/gunSonuOzeti');
  const aylik = require('../server/aylikRapor');
  for (const saat of ['00:00', '07:05', '19:30', '23:59']) {
    ayarYaz('gun_sonu_eposta', JSON.stringify({ aktif: true, adres: 'a@b.c', saat }));
    assert.equal(gunSonu.ayarlariOku().saat, saat);
    ayarYaz('aylik_yonetici_raporu:1', JSON.stringify({ aktif: true, adres: 'a@b.c', saat }));
    assert.equal(aylik.ayarGetir(1).saat, saat);
  }
  for (const saat of ['24:00', '7:5', '12:60', 'dd:dd', '1d:3d', 930]) {
    ayarYaz('gun_sonu_eposta', JSON.stringify({ saat }));
    assert.equal(gunSonu.ayarlariOku().saat, '21:00', String(saat));
    ayarYaz('aylik_yonetici_raporu:1', JSON.stringify({ saat }));
    assert.equal(aylik.ayarGetir(1).saat, '08:00', String(saat));
  }
  ayarYaz('gun_sonu_eposta', '{}');
  ayarYaz('aylik_yonetici_raporu:1', '{}');
});

test('bozuk Medula ve ITS kaydi istege yazilmaz, baglanti kapali sayilir', () => {
  const medula = require('../server/kamu/medula');
  const its = require('../server/kamu/its');
  for (const bozuk of ['{bozuk', '[1]', '"x"', '5', '{"mod":"acik","eczane_kodu":"<a>","otomatik":"evet"}', '{"mod":{},"eczane_kodu":{"x":1}}']) {
    ayarYaz('kamu:medula:1', bozuk);
    assert.deepEqual(medula.ayarlar(1), { mod: 'kapali', eczane_kodu: '', otomatik: false }, bozuk);
  }
  ayarYaz('kamu:medula:1', '{"mod":"test","eczane_kodu":12345,"otomatik":true}');
  assert.deepEqual(medula.ayarlar(1), { mod: 'test', eczane_kodu: '12345', otomatik: true }, 'sayi olarak kayitli kod metne cevrilir');

  ayarYaz('kamu:its:1', '{"mod":"canli","gln":"<FR>1</FR>","elden_gln":8680000000000,"adresler":{"satis":{"x":1},"alim":5},"bildirimler":"hepsi"}');
  const a = its.ayarlar(1);
  assert.equal(a.gln, '');
  assert.equal(a.elden_gln, '');
  assert.ok(Object.values(a.adresler).every((v) => v === ''), JSON.stringify(a.adresler));
  assert.deepEqual(a.bildirimler, { alim: true, satis: true, satis_iptal: true });
  ayarYaz('kamu:its:1', '{"mod":"deneme","gln":"8680000000001","elden_gln":"8680000000002","bildirimler":{"satis":false,"alim":0}}');
  const b = its.ayarlar(1);
  assert.equal(b.gln, '8680000000001');
  assert.equal(b.elden_gln, '8680000000002');
  assert.deepEqual(b.bildirimler, { alim: true, satis: false, satis_iptal: true });
  for (const bozuk of ['{bozuk', 'null', '[]']) {
    ayarYaz('kamu:its:1', bozuk);
    assert.equal(its.ayarlar(1).mod, 'kapali', bozuk);
  }
  ayarYaz('kamu:medula:1', '{}');
  ayarYaz('kamu:its:1', '{}');
});

test('ileri tarihli ya da bozuk son yedek zamani otomatik yedegi durdurmaz', () => {
  const yedek = require('../server/yedek');
  for (const bozuk of [String(Date.now() + 365 * 86400000), 'abc', '-5', 'Infinity']) {
    ayarYaz('son_otomatik_yedek', bozuk);
    assert.equal(yedek.otomatikYedekAl().alindi, true, bozuk);
  }
  assert.equal(yedek.otomatikYedekAl().alindi, false, 'az once alindiysa yeniden alinmaz');
});
