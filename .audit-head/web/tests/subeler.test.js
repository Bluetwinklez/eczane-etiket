const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let sunucu;
let admin;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
after(() => sunucu.kapat());

test('sube: nesne ya da dev metin reddedilir; yeni subede her urunun stok satiri acilir', async () => {
  for (const govde of [{ ad: 'X', adres: { a: 1 } }, { ad: 'X', telefon: ['1'] }, { ad: 'y'.repeat(101) }, { ad: 'X', adres: 'a'.repeat(301) }]) {
    assert.equal((await admin.post('/api/subeler', govde)).status, 400, JSON.stringify(govde).slice(0, 60));
  }
  const r = await admin.post('/api/subeler', { ad: ' Yeni Şube ', adres: ' Merkez ', telefon: '' });
  assert.equal(r.status, 201);
  assert.equal(r.data.ad, 'Yeni Şube');
  assert.equal(r.data.adres, 'Merkez');
  assert.equal(r.data.telefon, null);
  const urun = db.prepare('SELECT COUNT(*) AS n FROM ilaclar').get().n;
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ilac_stok WHERE sube_id = ?').get(r.data.id).n, urun);
  assert.equal((await admin.put(`/api/subeler/${r.data.id}`, { ad: 'Yeni', adres: { x: 1 } })).status, 400);
});

test('sube: eksi stoklu urun baska urunun stogunu gizleyip subeyi sildirmez', async () => {
  const sube = (await admin.post('/api/subeler', { ad: 'Silinecek Şube' })).data.id;
  const [a, b] = db.prepare('SELECT ilac_id FROM ilac_stok WHERE sube_id = ? ORDER BY ilac_id LIMIT 2').all(sube).map((x) => x.ilac_id);
  db.prepare('UPDATE ilac_stok SET stok = 5 WHERE sube_id = ? AND ilac_id = ?').run(sube, a);
  db.prepare('UPDATE ilac_stok SET stok = -5 WHERE sube_id = ? AND ilac_id = ?').run(sube, b);
  const r = await admin.del(`/api/subeler/${sube}`);
  assert.equal(r.status, 409);
  assert.match(r.data.error, /5 adet stok/);
  db.prepare('UPDATE ilac_stok SET stok = 0 WHERE sube_id = ?').run(sube);
  assert.equal((await admin.del(`/api/subeler/${sube}`)).status, 204);
});
