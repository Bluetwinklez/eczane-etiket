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

const tedarikci = () => db.prepare('SELECT id FROM tedarikciler ORDER BY id LIMIT 1').get().id;

test('siparis: kesirli, dev ya da eksi adet ve fiyat, nesne not reddedilir; 500 yok', async () => {
  const t = tedarikci();
  for (const govde of [
    { tedarikci_id: t, kalemler: [{ ilac_id: 1, istenen_adet: 2.5 }] },
    { tedarikci_id: t, kalemler: [{ ilac_id: 1, istenen_adet: 1e300 }] },
    { tedarikci_id: t, kalemler: [{ ilac_id: 1, istenen_adet: 2, tahmini_birim_fiyat: -5 }] },
    { tedarikci_id: t, kalemler: [{ ilac_id: 1, istenen_adet: 2, tahmini_birim_fiyat: 1e12 }] },
    { tedarikci_id: t, kalemler: [{ ilac_id: 1, istenen_adet: 2 }], notlar: { x: 1 } },
    { tedarikci_id: t, kalemler: [{ ilac_id: 1, istenen_adet: 2 }], notlar: 'n'.repeat(501) }
  ]) {
    const r = await admin.post('/api/siparisler', govde);
    assert.equal(r.status, 400, JSON.stringify(govde).slice(0, 80));
  }
  const oneri = await admin.post('/api/siparisler/oneri', { gruplar: [{ tedarikci_id: t, kalemler: [{ ilac_id: 1, istenen_adet: 0.4 }] }] });
  assert.equal(oneri.status, 400, '0,4 adet yuvarlaninca 0 adetlik satir acilmaz');
});

test('siparis: ayni urun iki satirda gelirse tek satirda toplanir, teslimde stok bir kez artar', async () => {
  const once = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = 1 AND sube_id = 1').get().stok;
  const r = await admin.post('/api/siparisler', {
    tedarikci_id: tedarikci(),
    notlar: ' Acil ',
    kalemler: [{ ilac_id: 1, istenen_adet: 3, tahmini_birim_fiyat: 12 }, { ilac_id: 1, istenen_adet: '2' }]
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.notlar, 'Acil');
  assert.equal(r.data.kalemler.length, 1);
  assert.equal(r.data.kalemler[0].istenen_adet, 5);
  assert.equal(r.data.kalemler[0].tahmini_birim_fiyat, 12);
  const t = await admin.put(`/api/siparisler/${r.data.id}/durum`, { durum: 'teslim_alindi' });
  assert.equal(t.status, 200);
  assert.equal(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = 1 AND sube_id = 1').get().stok, once + 5);
});

test('musteri grubu: nesne ad ve dev limit reddedilir', async () => {
  assert.equal((await admin.post('/api/musteri-gruplari', { ad: { x: 1 }, tur: 'aile' })).status, 400);
  assert.equal((await admin.post('/api/musteri-gruplari', { ad: 'Dev Limit', tur: 'kurum', limit: 1e300 })).status, 400);
  const r = await admin.post('/api/musteri-gruplari', { ad: 'Normal Kurum', tur: 'kurum', limit: 5000 });
  assert.equal(r.status, 201);
  assert.equal(r.data.limit, 5000);
});
