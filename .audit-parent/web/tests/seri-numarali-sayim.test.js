const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('seri numarali sayim tekrar okunan kutuyu saymaz ve ITS farklarini bildirimsiz listeler', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const ilac = (await admin.get('/api/ilaclar/1')).data;
    const gtin = ilac.barkod.padStart(14, '0');
    const sayim = await eczaci.post('/api/sayimlar', { tur: 'karekod' });
    assert.equal(sayim.status, 201);
    const url = '/api/sayimlar/' + sayim.data.id;
    const karekod = (seri) => `(01)${gtin}(21)${seri}(17)290101(10)P1`;
    assert.equal((await kasiyer.put(url + '/karekod', { karekodlar: [karekod('ILK')] })).status, 403);
    assert.equal((await eczaci.put(url + '/karekod', { karekodlar: [ilac.barkod] })).status, 400);
    const raf = await eczaci.put(url + '/karekod', { karekodlar: [karekod('0001'), karekod('0002'), karekod('0001')] });
    assert.equal(raf.status, 200, JSON.stringify(raf.data));
    assert.equal(raf.data.eklenen, 2);
    assert.equal(raf.data.zaten_sayildi, 1);
    assert.equal(raf.data.sonuclar.at(-1).sayilan, 2);
    assert.equal((await eczaci.put(url + '/karekod', { karekodlar: [karekod('0002')] })).data.zaten_sayildi, 1);
    assert.equal((await eczaci.put(url + '/kalemler', { ilac_id: ilac.id, sayilan: 0 })).status, 409);
    const yanlis = await eczaci.post(url + '/its-karsilastir', { metin: 'GTIN;Adet\n' + gtin + ';1' });
    assert.equal(yanlis.status, 400);
    const fark = await eczaci.post(url + '/its-karsilastir', { metin: `GTIN;Seri No\n${ilac.barkod};0001\n${gtin};0003\n${gtin};0003` });
    assert.equal(fark.status, 200, JSON.stringify(fark.data));
    assert.deepEqual(fark.data.eslesen.map((k) => k.seri_no), ['0001']);
    assert.deepEqual(fark.data.rafta_var.map((k) => k.seri_no), ['0002']);
    assert.deepEqual(fark.data.its_var.map((k) => k.seri_no), ['0003']);
    assert.equal((await admin.get('/api/ilaclar/1')).data.stok, ilac.stok);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM its_bildirimleri').get().n, 0);
    const csv = await fetch(s.base + url + '/its-karsilastir?format=csv', { headers: { Cookie: eczaci.cerez() } });
    assert.match(await csv.text(), /0003/);
    const ikinci = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('İkinci şube')").run().lastInsertRowid);
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(ikinci);
    assert.equal((await eczaci.get(url + '/its-karsilastir')).status, 404);
    assert.equal((await eczaci.put(url + '/karekod', { karekodlar: [karekod('0003')] })).status, 404);
    assert.equal((await admin.post(url + '/tamamla')).status, 200);
    assert.equal((await admin.put(url + '/karekod', { karekodlar: [karekod('0003')] })).status, 409);
    assert.equal((await admin.get('/api/ilaclar/1')).data.stok, 2);
  } finally {
    await s.kapat();
  }
});
