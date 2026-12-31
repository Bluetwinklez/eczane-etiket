// Kasiyer musteri TC kimlik numarasini goremez, arayamaz, silemez.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let sunucu;
let eczaci;
let kasiyer;
let id;
const TC = '10000000146';

before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  const r = await eczaci.post('/api/musteriler', { ad_soyad: 'Gizli Tc Deneme', telefon: '05550001122', tc_no: TC });
  assert.equal(r.status, 201);
  assert.equal(r.data.tc_no, TC);
  id = r.data.id;
});
after(() => sunucu.kapat());

test('kasiyer hicbir musteri yanitinda TC gormez; eczaci gorur', async () => {
  for (const yol of ['/api/musteriler', '/api/musteriler?q=Gizli', `/api/musteriler/${id}`, `/api/musteriler/${id}/kullanim-karti`]) {
    const k = await kasiyer.get(yol);
    assert.equal(k.status, 200, yol);
    assert.ok(!JSON.stringify(k.data).includes(TC), `${yol} kasiyere TC donuyor`);
    // Liste kimseye TC taşımaz; eczacı TC'yi kişi açılınca görür
    assert.equal(JSON.stringify((await eczaci.get(yol)).data).includes(TC), yol.includes(String(id)), `${yol} eczaci`);
  }
  const kart = (await kasiyer.get(`/api/musteriler/${id}`)).data;
  assert.equal(kart.tc_no, null);
  assert.equal(kart.tc_kayitli, true);
});

test('kasiyer TC ile arayamaz', async () => {
  assert.equal((await kasiyer.get(`/api/musteriler?q=${TC}`)).data.length, 0);
  assert.equal((await kasiyer.get('/api/musteriler?q=1000000')).data.length, 0);
  assert.equal((await eczaci.get(`/api/musteriler?q=${TC}`)).data.length, 1);
});

test('kasiyer karti duzenleyince kayitli TC silinmez ve degismez', async () => {
  let r = await kasiyer.put(`/api/musteriler/${id}`, { ad_soyad: 'Gizli Tc Deneme', telefon: '05550009999', tc_no: null });
  assert.equal(r.status, 200);
  assert.equal(r.data.tc_no, null);
  r = await kasiyer.put(`/api/musteriler/${id}`, { ad_soyad: 'Gizli Tc Deneme', telefon: '05550009999', tc_no: '10000000078' });
  assert.equal(r.status, 200);
  const kayit = db.prepare('SELECT tc_no, telefon FROM musteriler WHERE id = ?').get(id);
  assert.equal(kayit.tc_no, TC);
  assert.equal(kayit.telefon, '05550009999');
});
