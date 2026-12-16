const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, ayarOku } = require('../server/db');
const app = require('../server/app');
const { sahte } = require('../server/depolar/sahte');

test('depo adaptörü Eczam siparişine fiyat, gönderim ve durum bağlar', async () => {
  const s = await sunucuBaslat();
  const gizli = randomUUID();
  const onceki = [process.env.ECZAM_DEPO_AYAR_ANAHTARI, process.env.ECZAM_DEPO_KIMLIK_TEST];
  process.env.ECZAM_DEPO_AYAR_ANAHTARI = randomUUID();
  process.env.ECZAM_DEPO_KIMLIK_TEST = gizli;
  let gonderimler = 0;
  app.locals.depoAdaptorlari = {
    sahtetest({ kimlik }) {
      assert.equal(kimlik.api, gizli);
      const a = sahte({ '9900000000021': { fiyat: 22.69, stok: 17 } });
      return { ...a, siparisGonder(...args) { gonderimler++; return a.siparisGonder(...args); } };
    }
  };
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const t = db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Örnek depo')").run().lastInsertRowid;
    const i = db.prepare("INSERT INTO ilaclar (ad,barkod) VALUES ('Örnek ürün','9900000000021')").run().lastInsertRowid;
    const siparis = db.prepare('INSERT INTO siparisler (sube_id,tedarikci_id) VALUES (1,?)').run(t).lastInsertRowid;
    db.prepare("INSERT INTO siparis_kalemleri (siparis_id,ilac_id,ilac_adi,istenen_adet) VALUES (?,?,'Örnek ürün',2)").run(siparis,i);

    const yol = `/api/siparisler/depolar/${t}`;
    assert.equal((await eczaci.post(yol + '/fiyat-stok', { ilac_idler: [i] })).status, 409);
    assert.equal((await eczaci.put(yol + '/ayar', { tur: 'csv' })).status, 403);
    assert.equal((await admin.put(yol + '/ayar', { tur: 'sahtetest', kimlik: { api: gizli } })).status, 400);
    const ayar = await admin.put(yol + '/ayar', { tur: 'sahtetest', kimlik: { api: 'ECZAM_DEPO_KIMLIK_TEST' } });
    assert.equal(ayar.status, 200, JSON.stringify(ayar.data));
    assert.equal(ayar.data.fiyat_stok, true);
    assert.equal(ayar.data.kimlik_var, true);
    assert.doesNotMatch(ayarOku('depo-adaptoru:' + t), /ECZAM_DEPO_KIMLIK_TEST/);
    const yedek = JSON.stringify((await admin.get('/api/yedekleme/export')).data);
    assert.ok(!yedek.includes(ayarOku('depo-adaptoru:' + t)));
    assert.ok(!yedek.includes('ECZAM_DEPO_KIMLIK_TEST'));
    assert.equal((await kasiyer.post(yol + '/fiyat-stok', { ilac_idler: [i] })).status, 403);
    const fiyat = await eczaci.post(yol + '/fiyat-stok', { ilac_idler: [i] });
    assert.deepEqual(fiyat.data, [{ ilac_id: i, barkod:'9900000000021', fiyat:22.69, stok:17 }]);
    const gonder = `/api/siparisler/${siparis}/depo-gonder`;
    const sonuc = await eczaci.post(gonder);
    assert.equal(sonuc.data.durum, 'gonderildi');
    assert.equal((await eczaci.post(gonder)).data.siparis_no, sonuc.data.siparis_no);
    assert.equal(gonderimler, 1);
    assert.equal((await eczaci.get(`/api/siparisler/${siparis}/depo-durum`)).data.durum, 'hazirlaniyor');
  } finally {
    delete app.locals.depoAdaptorlari;
    ['ECZAM_DEPO_AYAR_ANAHTARI','ECZAM_DEPO_KIMLIK_TEST'].forEach((k,i) => {
      if (onceki[i] === undefined) delete process.env[k];
      else process.env[k] = onceki[i];
    });
    await s.kapat();
  }
});
