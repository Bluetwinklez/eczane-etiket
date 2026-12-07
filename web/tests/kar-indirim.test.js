// Kar raporlari satis geneline uygulanan yuzde indirimi, puanla odenen kismi ve iadeleri hesaba katar
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let sunucu;
let admin;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  db.exec('DELETE FROM giderler');
});
after(() => sunucu.kapat());

const gun = yerelGun();
const yakin = (a, b, mesaj) => assert.ok(Math.abs(a - b) < 0.011, `${mesaj}: ${a} != ${b}`);

test('yuzde indirimli satis kar raporlarinda zarar gorunur; tam iadede kar sifirlanir', async () => {
  const satis = (await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 2 }], indirim_yuzdesi: 50 })).data;
  const maliyet = satis.kalemler[0].alis_fiyati * 2;
  const beklenen = satis.toplam_tutar - maliyet;
  assert.ok(beklenen < 0, 'senaryo zararina satis olmali');
  const q = `?baslangic=${gun}&bitis=${gun}`;
  const kz = (await admin.get('/api/raporlar/kar-zarar' + q)).data[0];
  yakin(kz.toplam_satis, satis.toplam_tutar, 'kar-zarar cirosu tahsil edilen tutardir');
  yakin(kz.kar, beklenen, 'kar-zarar kari');
  const uk = (await admin.get('/api/raporlar/urun-kar' + q)).data.find((r) => r.ilac_id === 1);
  yakin(uk.kar, beklenen, 'urun kari');
  assert.equal(uk.durum, 'ZARAR');
  assert.equal(uk.zararina_adet, 2);
  const pp = (await admin.get('/api/raporlar/personel-performans' + q)).data;
  yakin(pp.reduce((t, r) => t + (r.brut_kar || 0), 0), beklenen, 'personel brut kari');
  const ut = (await admin.get('/api/raporlar/urun-tipi' + q)).data;
  yakin(ut.reduce((t, r) => t + r.brut_kar, 0), beklenen, 'urun tipi brut kari');
  const ecs = (await admin.get('/api/raporlar/en-cok-satan' + q)).data;
  yakin(ecs.reduce((t, r) => t + r.toplam_ciro, 0), satis.toplam_tutar, 'en cok satan cirosu');

  // Tamami stoga iade edilirse ciro ve maliyet geri doner: kar sifir
  const iade = await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: [{ satis_kalem_id: satis.kalemler[0].id, adet: 2 }] });
  assert.equal(iade.status, 201, JSON.stringify(iade.data));
  yakin((await admin.get('/api/raporlar/kar-zarar' + q)).data[0].kar, 0, 'iade sonrasi kar-zarar');
  const uk2 = (await admin.get('/api/raporlar/urun-kar' + q)).data.find((r) => r.ilac_id === 1);
  yakin(uk2.kar, 0, 'iade sonrasi urun kari');
  yakin(uk2.iade, satis.toplam_tutar, 'urun karinda iade tutari');
});

test('indirimsiz satista kar raporlari degismez', async () => {
  const satis = (await admin.post('/api/satislar', { kalemler: [{ ilac_id: 2, adet: 1 }] })).data;
  const beklenen = satis.toplam_tutar - satis.kalemler[0].alis_fiyati;
  const uk = (await admin.get(`/api/raporlar/urun-kar?baslangic=${gun}&bitis=${gun}`)).data.find((r) => r.ilac_id === 2);
  yakin(uk.ciro, satis.toplam_tutar, 'ciro');
  yakin(uk.kar, beklenen, 'kar');
});
