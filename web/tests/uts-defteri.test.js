// ÜTS bildirim defteri: medikal urun satislari bekleyen olarak listelenir (iade edilen adet duser), TC maskelenir,
// bildirildi icin lot/seri zorunlu, gerekmez ve geri alma; CSV tam TC ile alinir; kasiyer erisemez.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('UTS defteri: bekleyen, isaretleme, iade ve CSV', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await kasiyer.get('/api/uts')).status, 403);
    const medikal = db.prepare("SELECT i.id FROM ilaclar i JOIN ilac_stok st ON st.ilac_id = i.id WHERE st.stok >= 3 AND i.receteli = 0 AND i.recete_turu IS NULL AND i.id != 1 LIMIT 1").get();
    assert.ok(medikal, 'stoklu urun var');
    db.prepare("UPDATE ilaclar SET urun_tipi = 'medikal' WHERE id = ?").run(medikal.id);
    const once = (await admin.get('/api/uts')).data.bekleyen;

    const satis = (await admin.post('/api/satislar', { kalemler: [{ ilac_id: medikal.id, adet: 2 }, { ilac_id: 1, adet: 1 }], odeme_tipi: 'nakit', hasta_tc: '10000000146' })).data;
    assert.ok(satis.id, JSON.stringify(satis));
    let d = (await admin.get('/api/uts')).data;
    assert.equal(d.bekleyen, once + 1, 'yalniz medikal kalem listelenir');
    const satir = d.satirlar.find((r) => r.satis_id === satis.id);
    assert.equal(satir.net_adet, 2);
    assert.equal(satir.tc, '100*****146');

    const csv = await fetch(`${s.base}/api/uts/csv`, { headers: { cookie: admin.cerez() } });
    assert.match(await csv.text(), /10000000146/);

    assert.equal((await admin.put(`/api/uts/${satir.kalem_id}`, { durum: 'bildirildi' })).status, 400, 'lot/seri zorunlu');
    assert.equal((await admin.put(`/api/uts/${satir.kalem_id}`, { durum: 'xx' })).status, 400);
    const kalemIlac1 = db.prepare('SELECT id FROM satis_kalemleri WHERE satis_id = ? AND ilac_id = 1').get(satis.id);
    assert.equal((await admin.put(`/api/uts/${kalemIlac1.id}`, { durum: 'gerekmez' })).status, 404, 'medikal olmayan satir isaretlenmez');
    const isaret = (await admin.put(`/api/uts/${satir.kalem_id}`, { durum: 'bildirildi', lot: 'LOT42', uts_no: 'B-1' })).data;
    assert.equal(isaret.durum, 'bildirildi');
    assert.ok(isaret.bildirim_tarihi);
    d = (await admin.get('/api/uts')).data;
    assert.equal(d.bekleyen, once);
    assert.ok((await admin.get('/api/uts?durum=bildirildi')).data.satirlar.some((r) => r.lot === 'LOT42'));

    // Geri al ve iade: tamami iade edilen satir bekleyenden duser
    await admin.put(`/api/uts/${satir.kalem_id}`, { durum: 'bekliyor' });
    assert.equal((await admin.get('/api/uts')).data.bekleyen, once + 1);
    const detay = (await admin.get(`/api/iadeler/satis/${satis.id}`)).data;
    const k = detay.kalemler.find((x) => x.id === satir.kalem_id);
    const iade = (await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: [{ satis_kalem_id: k.id, adet: 2 }], stoga_al: true })).data;
    assert.ok(iade.id, JSON.stringify(iade));
    assert.equal((await admin.get('/api/uts')).data.bekleyen, once);
  } finally {
    await s.kapat();
  }
});
