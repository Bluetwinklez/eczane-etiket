const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('çevrimdışı katalog artımları fiyat ve şube stoğunu, silmeyi ve liste sınırını kapsar', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const olustur = await admin.post('/api/ilaclar', { ad: 'Çevrimdışı katalog ürünü', satis_fiyati: 32, alis_fiyati: 17, stok: 4, barkod: '9999900000015' });
    assert.equal(olustur.status, 201);
    const id = olustur.data.id;
    const ilk = (await kasiyer.get('/api/ilaclar/degisenler?tam=1&limit=1')).data;
    assert.equal(ilk.urunler.length, 1);
    assert.ok(ilk.devam);
    const tam = (await kasiyer.get('/api/ilaclar/degisenler?tam=1&limit=800')).data;
    const urun = tam.urunler.find((u) => u.id === id);
    assert.equal(urun.stok, 4);
    assert.equal(urun.alis_fiyati, undefined);
    assert.ok(urun.guncelleme);
    const degisenYolu = (r) => `/api/ilaclar/degisenler?sonra=${r.sonra}&seri=${r.seri}`;
    db.prepare('UPDATE ilaclar SET satis_fiyati = ? WHERE id = ?').run(38, id);
    db.prepare('UPDATE ilac_stok SET stok = 7 WHERE ilac_id = ? AND sube_id = 1').run(id);
    db.prepare('UPDATE ilac_stok SET stok = 33 WHERE ilac_id = ? AND sube_id = 2').run(id);
    const degisen = (await kasiyer.get(degisenYolu(tam))).data;
    assert.equal(degisen.urunler.find((u) => u.id === id).stok, 7);
    assert.equal(degisen.urunler.find((u) => u.id === id).satis_fiyati, 38);
    db.prepare('UPDATE ilac_stok SET stok = 31 WHERE ilac_id = ? AND sube_id = 2').run(id);
    const baskaSube = (await kasiyer.get(degisenYolu(degisen))).data;
    assert.deepEqual(baskaSube.urunler, []);
    db.prepare('DELETE FROM ilaclar WHERE id = ?').run(id);
    const silinen = (await kasiyer.get(degisenYolu(baskaSube))).data;
    assert.deepEqual(silinen.silinenler, [id]);
    assert.equal((await kasiyer.get(degisenYolu(silinen) + '-eski')).data.yenile, true);

    const pay = { yerel_aktarim_id: randomUUID(), odeme_tipi: 'nakit', cevrimdisi_tutari_kurus: 1,
      kalemler: [{ ilac_id: 1, adet: 1 }] };
    assert.equal((await kasiyer.post('/api/satislar', pay)).status, 409);
    const fiyat = db.prepare('SELECT satis_fiyati FROM ilaclar WHERE id = 1').get().satis_fiyati;
    const gecerli = { ...pay, cevrimdisi_tutari_kurus: Math.round(fiyat * 100) };
    const yeniSatis = await kasiyer.post('/api/satislar', gecerli);
    assert.equal(yeniSatis.status, 201);
    const tekrar = await kasiyer.post('/api/satislar', gecerli);
    assert.equal(tekrar.status, 200);
    assert.equal(tekrar.data.id, yeniSatis.data.id);
    assert.equal((await kasiyer.post('/api/satislar', { ...gecerli, kalemler: [{ ilac_id: 1, adet: 2 }] })).status, 409);
    assert.equal(db.prepare('SELECT count(*) AS n FROM satislar WHERE yerel_aktarim_id=?').get(pay.yerel_aktarim_id).n, 1);
  } finally {
    await s.kapat();
  }
});
