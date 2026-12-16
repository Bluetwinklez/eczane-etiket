// Recete Kontrol: recete rengi kataloga bagli ilaclardan gelir; stoktaki partisi 30 gun icinde dolan ilac uyarilir.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let sunucu;
let eczaci;
before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
});
after(() => sunucu.kapat());

test('recete rengi: kirmizi > mor > turuncu > yesil; katalog disi ilacta normal', async () => {
  db.prepare("UPDATE ilaclar SET recete_turu = 'yesil' WHERE id = 1").run();
  db.prepare("UPDATE ilaclar SET recete_turu = 'kirmizi' WHERE id = 2").run();
  const iki = (await eczaci.post('/api/recete-kontrol', { kalemler: [{ ilac_id: 1 }, { ilac_id: 2 }] })).data;
  assert.equal(iki.recete_turu, 'kirmizi');
  const yesil = (await eczaci.post('/api/recete-kontrol', { kalemler: [{ ilac_id: 1 }] })).data;
  assert.equal(yesil.recete_turu, 'yesil');
  const elle = (await eczaci.post('/api/recete-kontrol', { kalemler: [{ ad: 'KATALOGDA OLMAYAN' }] })).data;
  assert.equal(elle.recete_turu, 'normal');
  const liste = (await eczaci.get('/api/recete-kontrol')).data.liste;
  assert.equal(liste.find((r) => r.id === iki.id).recete_turu, 'kirmizi');
});

test('SKT uyarisi: stoktaki partisi 30 gun icinde dolan ilac listelenir, uzak partide uyari yok', async () => {
  db.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (3, 1, 'YAKIN-P', date('now', '+10 days'), 4, 4)").run();
  db.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (4, 1, 'UZAK-P', date('now', '+400 days'), 4, 4)").run();
  const r = (await eczaci.post('/api/recete-kontrol', { kalemler: [{ ilac_id: 3 }, { ilac_id: 4 }] })).data;
  assert.equal(r.skt_uyarilari.length, 1);
  assert.equal(r.skt_uyarilari[0].ilac_id, 3);
  assert.equal(r.skt_uyarilari[0].parti_no, 'YAKIN-P');
  assert.equal(r.skt_uyarilari[0].gecmis, false);
});
