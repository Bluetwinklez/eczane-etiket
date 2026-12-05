const assert = require('node:assert/strict');
const test = require('node:test');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { partiGiris } = require('../server/partiler');
const { yerelGun } = require('../server/zaman');

test('stok dengeleme önerisi ihtiyaç, yoldaki stok, şube yetkisi ve FEFO ile çalışır', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const hedef = db.prepare("INSERT INTO subeler (ad) VALUES ('İhtiyacı olan şube')").run().lastInsertRowid;
    const ilac = db.prepare("INSERT INTO ilaclar (ad,barkod,kritik_stok) VALUES ('Örnek ürün','9900000020001',3)").run().lastInsertRowid;
    db.prepare('INSERT INTO ilac_stok (ilac_id,sube_id,stok) VALUES (?,1,30),(?,?,1)').run(ilac,ilac,hedef);
    partiGiris(ilac, 1, 10, { parti_no:'gecmis', skt:yerelGun(-1) });
    partiGiris(ilac, 1, 6, { parti_no:'yakin', skt:yerelGun(20) });
    partiGiris(ilac, 1, 14, { parti_no:'uzak', skt:yerelGun(90) });
    partiGiris(ilac, hedef, 1, { parti_no:'hedef', skt:yerelGun(90) });
    const satis = db.prepare('INSERT INTO satislar (sube_id,toplam_tutar) VALUES (?,30)').run(hedef).lastInsertRowid;
    db.prepare("INSERT INTO satis_kalemleri (satis_id,ilac_id,ilac_adi,adet,birim_fiyat,ara_toplam) VALUES (?,?,'Örnek ürün',30,1,30)").run(satis,ilac);
    const yol = '/api/transferler/oneri';
    assert.equal((await kasiyer.get(yol)).status,403);
    const oneriler = (await eczaci.get(yol)).data;
    const grup = oneriler.find((r) => r.kaynak_sube_id === 1 && r.hedef_sube_id === hedef);
    const oneri = grup.kalemler.find((k) => k.ilac_id === ilac);
    assert.equal(oneri.adet,13);
    assert.equal(oneri.hedef_gun,1);
    assert.equal(oneri.en_yakin_skt,yerelGun(20));
    assert.equal(oneri.alis_fiyati,undefined);
    assert.equal(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id=? AND sube_id=1').get(ilac).stok,30);
    const transfer = await admin.post('/api/transferler', { kaynak_sube_id:1, hedef_sube_id:hedef, oneri:true, kalemler:[{ilac_id:ilac,adet:oneri.adet}] });
    assert.equal(transfer.status,201,JSON.stringify(transfer.data));
    assert.deepEqual(Object.fromEntries(transfer.data.kalemler.map((k) => [k.parti_no,k.adet])),{ yakin:6, uzak:7 });
    assert.equal(db.prepare("SELECT miktar FROM ilac_partileri WHERE ilac_id=? AND parti_no='gecmis'").get(ilac).miktar,10);
    const tekrar = (await admin.get(yol)).data;
    assert.ok(!tekrar.flatMap((g) => g.kalemler).some((k) => k.ilac_id === ilac));
  } finally {
    await s.kapat();
  }
});
