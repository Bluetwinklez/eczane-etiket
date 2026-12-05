const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { db } = require('../server/db');

test('hasta bağlantısı şubeye bağlıdır; takip yanıtı kişisel bilgi içermez', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const hasta = istemci(s.base);
    const baglantiYolu = '/api/istekler/hasta-baglantisi';
    const gonderYolu = '/api/hasta-istek/gonder';
    const durumYolu = '/api/hasta-istek/durum';
    assert.equal((await kasiyer.post(baglantiYolu)).status, 403);
    const olusturulan = await admin.post(baglantiYolu);
    assert.equal(olusturulan.status, 201);
    const baglanti = olusturulan.data.baglanti;
    assert.equal((await hasta.post('/api/hasta-istek/form', { baglanti: 'rastgele' })).status, 404);
    const f = await hasta.post('/api/hasta-istek/form', { baglanti });
    assert.equal(f.status, 200);
    assert.equal(f.headers.get('cache-control'), 'no-store');
    const veri = { form: f.data.form, baglanti, ad: 'Deneme Hasta', telefon: '0555 111 22 33', urun: 'Örnek ürün' };
    assert.equal((await hasta.post(gonderYolu, { ...veri, aydinlatma: f.data.aydinlatma })).status, 400);
    await new Promise((resolve) => setTimeout(resolve, 1250));
    assert.equal((await hasta.post(gonderYolu, { ...veri, adres2: 'dolu', aydinlatma: f.data.aydinlatma })).status, 400);
    assert.equal((await hasta.post(gonderYolu, veri)).status, 400);
    const gelen = await hasta.post(gonderYolu, { ...veri, aydinlatma: f.data.aydinlatma });
    assert.equal(gelen.status, 201);
    assert.equal((await hasta.post(gonderYolu, { ...veri, aydinlatma: f.data.aydinlatma })).status, 400);
    const { takip } = gelen.data;
    assert.match(takip, /^[\w-]{32}$/);
    const liste = (await admin.get('/api/istekler')).data;
    const kayit = liste.find((i) => i.kaynak === 'hasta');
    assert.equal(kayit.urun_adi, 'Örnek ürün');
    assert.equal(kayit.sube_id, 1);
    assert.equal(kayit.musteri_id, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM islem_kayitlari WHERE yol LIKE ?').get('/api/hasta-istek/%').n, 0);
    assert.notEqual(db.prepare('SELECT kod_ozeti FROM hasta_istek_takip WHERE istek_id = ?').get(kayit.id).kod_ozeti, takip);

    assert.deepEqual((await hasta.post(durumYolu, { takip })).data, { durum: 'bekliyor' });
    const onayYolu = '/api/istekler/' + kayit.id + '/hasta-onayla';
    assert.equal((await kasiyer.post(onayYolu)).status, 403);
    assert.equal((await kasiyer.put('/api/istekler/' + kayit.id + '/durum', { durum: 'haber_verildi' })).status, 409);
    db.exec("UPDATE kullanicilar SET sube_id = 2 WHERE kullanici_adi = 'admin'");
    assert.equal((await admin.post(onayYolu)).status, 404);
    db.exec("UPDATE kullanicilar SET sube_id = 1 WHERE kullanici_adi = 'admin'");
    assert.equal((await admin.post(onayYolu)).status, 200);
    assert.deepEqual((await hasta.post(durumYolu, { takip })).data, { durum: 'hazir' });

    assert.equal((await admin.del(baglantiYolu)).status, 204);
    assert.equal((await hasta.post('/api/hasta-istek/form', { baglanti })).status, 404);
    assert.deepEqual((await hasta.post(durumYolu, { takip })).data, { durum: 'hazir' });
    db.prepare("UPDATE istekler SET tarih = datetime('now', '-91 days') WHERE id = ?").run(kayit.id);
    assert.equal((await hasta.post(durumYolu, { takip })).status, 404);
    let asim;
    for (let i = 0; i < 30; i++) asim = await hasta.post(durumYolu, { takip: 'gecersiz' });
    assert.equal(asim.status, 429);
    assert.ok(Number(asim.headers.get('retry-after')) > 0);
  } finally {
    await s.kapat();
  }
});
