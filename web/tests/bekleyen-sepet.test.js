const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

let sunucu;
let kasiyer;
let eczaci;

before(async () => {
  sunucu = await sunucuBaslat();
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
});
after(() => sunucu.kapat());

test('sepet bekletilir, ayni subede baska kasada gorunur ve geri alininca silinir', async () => {
  const veri = { sepet: [{ ilac_id: 1, ad: 'Parol', adet: 2, satis_fiyati: 24.9, mevcutStok: 100 }], musteri_id: 1, odeme_tipi: 'nakit' };
  const r = await kasiyer.post('/api/satislar/bekleyen', { etiket: 'Ahmet bey', veri });
  assert.equal(r.status, 201);

  const liste = (await eczaci.get('/api/satislar/bekleyen')).data;
  assert.equal(liste.length, 1);
  assert.equal(liste[0].etiket, 'Ahmet bey');
  assert.equal(liste[0].veri.sepet[0].adet, 2);

  const geri = await eczaci.post(`/api/satislar/bekleyen/${r.data.id}/geri-al`, {});
  assert.deepEqual(geri.data, veri);
  assert.equal((await kasiyer.get('/api/satislar/bekleyen')).data.length, 0);
  assert.equal((await kasiyer.post(`/api/satislar/bekleyen/${r.data.id}/geri-al`, {})).status, 404);
});

test('bos sepet bekletilemez; silinebilir', async () => {
  assert.equal((await kasiyer.post('/api/satislar/bekleyen', { veri: { sepet: [] } })).status, 400);
  const r = await kasiyer.post('/api/satislar/bekleyen', { veri: { sepet: [{ ilac_id: 1, adet: 1 }] } });
  assert.equal((await kasiyer.del(`/api/satislar/bekleyen/${r.data.id}`)).status, 204);
});

test('müşteri anonimleşince bekleyen sepette reçete, doktor, çek ve sigorta bilgisi kalmaz', async () => {
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const musteri = await admin.post('/api/musteriler', { ad_soyad: 'Bekleyen Deneme' });
  assert.equal(musteri.status, 201, JSON.stringify(musteri.data));
  const sepet = [{ ilac_id: 1, ad: 'Parol', adet: 1 }];
  const b = await kasiyer.post('/api/satislar/bekleyen', { etiket: 'Bekleyen Deneme', veri: {
    sepet, odeme_tipi: 'nakit', musteri_id: String(musteri.data.id), recete_no: 'TEST1', doktor_adi: 'Sentetik Doktor', recete_tarihi: '2026-12-30',
    hediye_ceki_kodu: 'HC-TEST-0030', sigorta: { kurum_id: '1', tutar: '5', provizyon: 'P1' }
  } });
  assert.equal(b.status, 201);
  const r = await admin.post(`/api/musteriler/kvkk/${musteri.data.id}/anonimlestir`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual((await kasiyer.post(`/api/satislar/bekleyen/${b.data.id}/geri-al`, {})).data, { sepet, odeme_tipi: 'nakit' });
});
