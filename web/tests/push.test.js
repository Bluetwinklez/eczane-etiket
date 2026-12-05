const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { apnsYetki, pushGonder } = require('../server/push');

test('APNs JWT uses ES256 and rotates before expiry', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const a = { keyId: 'ornek', teamId: 'takim', privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }) };
  const jwt = apnsYetki(a, 1000);
  const [header, payload, signature] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString()), { alg: 'ES256', kid: 'ornek' });
  assert.deepEqual(JSON.parse(Buffer.from(payload, 'base64url').toString()), { iss: 'takim', iat: 1000 });
  assert.ok(crypto.verify('sha256', Buffer.from(header + '.' + payload), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
  assert.equal(apnsYetki(a, 1999), jwt);
  assert.notEqual(apnsYetki(a, 4010), jwt);
});

test('push credentials optional, per-role preferences, daily deduplication and invalid token removal', async () => {
  const s = await sunucuBaslat();
  const cihaz = 'ab'.repeat(32);
  const kasiyerCihazi = 'cd'.repeat(32);
  const ayarAnahtarlari = ['ECZAM_APNS_KEY_ID', 'ECZAM_APNS_TEAM_ID', 'ECZAM_APNS_PRIVATE_KEY'];
  const onceki = ayarAnahtarlari.map((k) => process.env[k]);
  try {
    for (const k of ayarAnahtarlari) delete process.env[k];
    const admin = await girisliIstemci(s.base, 'admin');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await admin.get('/api/bildirim-cihazlari')).data.aktif, false);
    assert.equal((await admin.post('/api/bildirim-cihazlari', { platform: 'ios', belirtec: cihaz })).status, 204);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bildirim_cihazlari').get().n, 0);
    assert.equal((await pushGonder('fatura')).gonderilen, 0);

    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    process.env.ECZAM_APNS_KEY_ID = 'ornek';
    process.env.ECZAM_APNS_TEAM_ID = 'takim';
    process.env.ECZAM_APNS_PRIVATE_KEY = privateKey.export({ format: 'pem', type: 'pkcs8' });
    assert.equal((await admin.post('/api/bildirim-cihazlari', { platform: 'ios', belirtec: cihaz })).status, 204);
    assert.equal((await kasiyer.post('/api/bildirim-cihazlari', { platform: 'ios', belirtec: kasiyerCihazi })).status, 204);
    assert.equal((await kasiyer.post('/api/bildirim-cihazlari/kapat', { belirtec: cihaz })).status, 204);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bildirim_cihazlari').get().n, 2);
    assert.equal((await kasiyer.put('/api/bildirim-cihazlari/tercihler', { gun_sonu: true })).data.tercihler.gun_sonu, false);

    const istekler = [];
    const gonderici = async (kayit, icerik) => {
      istekler.push({ belirtec: kayit.belirtec, icerik });
      return 200;
    };
    const gun = '2026-12-05';
    assert.equal((await pushGonder('gun_sonu', { sube: 1, gun, gonderici })).gonderilen, 1);
    assert.equal((await pushGonder('gun_sonu', { sube: 1, gun, gonderici })).gonderilen, 0);
    assert.equal(istekler[0].belirtec, cihaz);
    assert.ok(istekler[0].icerik.aps.alert.title.includes('özeti'));
    await admin.put('/api/bildirim-cihazlari/tercihler', { fatura: false });
    assert.equal((await pushGonder('fatura_hata', { gonderici })).gonderilen, 0);
    assert.equal((await pushGonder('kritik_stok', { sube: 1, gun, gonderici: async () => 410 })).gonderilen, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bildirim_cihazlari').get().n, 0);
    const kayit = db.prepare("SELECT detay FROM islem_kayitlari WHERE yol = '/api/bildirim-cihazlari' LIMIT 1").get();
    assert.equal(kayit.detay, null);
  } finally {
    ayarAnahtarlari.forEach((k, i) => {
      if (onceki[i] === undefined) delete process.env[k];
      else process.env[k] = onceki[i];
    });
    await s.kapat();
  }
});
