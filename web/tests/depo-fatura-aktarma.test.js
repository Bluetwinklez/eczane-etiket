const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.NODE_ENV = 'test';
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');

test('depo faturasi denemede yazilmaz; test adaptorunde ETTN subeye gore tekillestirilir', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const xml = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'));
    const url = '/api/faturalar/depo/1';
    const aralik = { baslangic: '2026-10-01', bitis: '2026-10-10' };
    app.locals.depoFaturaAdaptorlari = { ornek: { faturalariGetir: async () => [xml, xml] } };
    assert.equal((await kasiyer.post(url + '/cek', aralik)).status, 403);
    assert.equal((await eczaci.put(url, { mod: 'deneme' })).status, 403);
    assert.equal((await admin.put(url, { mod: 'canli', servis: 'bilinmeyen' })).status, 400);
    assert.equal((await admin.put(url, { mod: 'deneme' })).status, 200);
    assert.equal((await eczaci.post(url + '/cek', aralik)).data.onizleme, true);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n, 0);
    assert.equal((await admin.put(url, { mod: 'canli', servis: 'ornek' })).status, 200);
    const ilk = await eczaci.post(url + '/cek', aralik);
    assert.equal(ilk.status, 200, JSON.stringify(ilk.data));
    assert.equal(ilk.data.eklenen.length, 1);
    assert.equal(ilk.data.zaten_var, 1);
    assert.equal((await eczaci.post(url + '/cek', aralik)).data.zaten_var, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mal_kabulleri').get().n, 0);
    const sube = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('Başka şube')").run().lastInsertRowid);
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(sube);
    assert.equal((await eczaci.post(url + '/cek', aralik)).status, 409);
    assert.equal((await eczaci.get('/api/faturalar/' + ilk.data.eklenen[0])).status, 404);
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'admin'").run(sube);
    await admin.put(url, { mod: 'canli', servis: 'ornek' });
    assert.equal((await eczaci.post(url + '/cek', aralik)).data.eklenen.length, 1);
    app.locals.depoFaturaAdaptorlari.ornek.faturalariGetir = async () => { throw new Error('Hassas bağlantı ayrıntısı'); };
    const hata = await eczaci.post(url + '/cek', aralik);
    assert.equal(hata.status, 502);
    assert.equal(hata.data.error, 'Depodan fatura alınamadı');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n, 2);
  } finally {
    delete app.locals.depoFaturaAdaptorlari;
    await s.kapat();
  }
});
