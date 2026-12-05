const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.NODE_ENV = 'test';
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');

test('onizleme kayit uretmez ve kopan cevap ikinci tahsilat yerine sorguyla eslesir', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const satis = (await kasiyer.post('/api/satislar', { odeme_tipi: 'kredi_karti', kalemler: [{ ilac_id: 1, adet: 1 }] })).data;
    const url = '/api/okc/satis/' + satis.id;
    assert.equal((await kasiyer.post(url + '/gonder')).status, 403);
    assert.equal((await eczaci.put('/api/okc/ayar', { mod: 'deneme' })).status, 403);
    assert.equal((await eczaci.post(url + '/gonder')).status, 409);
    assert.equal((await admin.put('/api/okc/ayar', { mod: 'canli', terminal: 'terminal1', servis: 'bilinmiyor' })).status, 400);
    await admin.put('/api/okc/ayar', { mod: 'deneme' });
    const demo = await eczaci.post(url + '/gonder');
    assert.equal(demo.data.onizleme, true);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM okc_islemleri').get().n, 0);
    assert.equal((await admin.get('/api/satislar/' + satis.id)).data.okc_fis_no, null);
    let gonderim = 0;
    let cihazaGiden;
    let sorgu = 0;
    app.locals.okcTestAdaptorlari = { ornek: {
      async satisGonder(istek) {
        gonderim++;
        cihazaGiden = istek;
        throw new Error('Yanıt kayboldu');
      },
      async durumSorgula(terminal, islemId) {
        assert.equal(cihazaGiden.terminal, terminal);
        assert.equal(cihazaGiden.islemId, islemId);
        sorgu++;
        return { terminal: sorgu === 1 ? 'yanlis-terminal' : terminal, islemId, durum: 'onaylandi', fisNo: 'FIS-123', toplamKurus: cihazaGiden.toplamKurus };
      }
    } };
    assert.equal((await admin.put('/api/okc/ayar', { mod: 'canli', terminal: 'terminal1', servis: 'ornek' })).status, 200);
    const ilk = await eczaci.post(url + '/gonder');
    assert.equal(ilk.status, 201);
    assert.equal(ilk.data.durum, 'belirsiz');
    assert.equal((await eczaci.post(url + '/gonder')).data.anahtar, ilk.data.anahtar);
    assert.equal(gonderim, 1);
    assert.equal((await eczaci.post(url + '/sorgula')).data.durum, 'belirsiz');
    assert.equal((await admin.get('/api/satislar/' + satis.id)).data.okc_fis_no, null);
    const tek = await eczaci.post(url + '/sorgula');
    assert.equal(tek.data.durum, 'onaylandi');
    assert.equal((await admin.get('/api/satislar/' + satis.id)).data.okc_fis_no, 'FIS-123');
    const sube = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('Başka şube')").run().lastInsertRowid);
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(sube);
    assert.equal((await eczaci.post(url + '/sorgula')).status, 404);
  } finally {
    delete app.locals.okcTestAdaptorlari;
    await s.kapat();
  }
});
