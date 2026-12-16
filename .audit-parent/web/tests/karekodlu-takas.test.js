const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('karekodlu emanet denemede yazmaz, canlida devir ve kismi iade seri bazinda islenir', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const ilac = (await admin.get('/api/ilaclar/1')).data;
    const kutular = Array.from({ length: 5 }, (_, i) => `(01)${ilac.barkod.padStart(14, '0')}(21)TKS${i}(17)291231(10)P1`);
    const govde = { yon: 'verilen', karsi_eczane: 'Komşu', karsi_gln: '8680000000001', ilac_id: ilac.id, adet: 5, karekodlar: kutular };
    assert.equal((await kasiyer.post('/api/emanetler', govde)).status, 403);
    await admin.put('/api/kamu/its/ayar', { mod: 'deneme' });
    assert.equal((await eczaci.post('/api/emanetler', govde)).data.onizleme, true);
    assert.equal((await admin.get('/api/ilaclar/1')).data.stok, ilac.stok);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM its_bildirimleri').get().n, 0);

    await admin.put('/api/kamu/its/ayar', { mod: 'canli', gln: '8680000000002' });
    const e = await eczaci.post('/api/emanetler', govde);
    assert.equal(e.status, 201, JSON.stringify(e.data));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM its_bildirimleri WHERE tip = 'devir' AND deneme_kaydi = 0").get().n, 5);
    assert.equal((await admin.get('/api/ilaclar/1')).data.stok, ilac.stok - 5);
    assert.equal((await eczaci.post('/api/emanetler', govde)).status, 409);
    const adres = '/api/emanetler/' + e.data.id;
    assert.equal((await eczaci.put(adres + '/kabul', { durum: 'kabul' })).data.kabul_durumu, 'kabul');
    assert.equal((await eczaci.post(adres + '/kapat')).status, 409);
    const iade = await eczaci.post(adres + '/kismi-kapat', { karekodlar: kutular.slice(0, 3) });
    assert.equal(iade.status, 200, JSON.stringify(iade.data));
    assert.equal(iade.data.kalan, 2);
    assert.equal((await eczaci.post(adres + '/kismi-kapat', { karekodlar: kutular.slice(0, 3) })).data.kalan, 2);
    assert.equal((await admin.get('/api/ilaclar/1')).data.stok, ilac.stok - 2);
    assert.equal((await admin.get('/api/emanetler')).data.eczaneler[0].verilen_adet, 2);
    const sube = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('İkinci şube')").run().lastInsertRowid);
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(sube);
    assert.equal((await eczaci.post(adres + '/kismi-kapat', { karekodlar: kutular.slice(3) })).status, 404);
    assert.equal((await admin.post(adres + '/kismi-kapat', { karekodlar: kutular.slice(3) })).data.durum, 'kapandi');
    assert.equal((await admin.get('/api/ilaclar/1')).data.stok, ilac.stok);
  } finally {
    await s.kapat();
  }
});
