const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let sunucu;
let admin;
let kasiyer;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

test('yogunluk haritasi: yerel saate (UTC+3) gore gun x saat', async () => {
  const s = (await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }] })).data;
  // 2026-09-28 Pazartesi 07:30 UTC = 10:30 Turkiye
  db.prepare("UPDATE satislar SET tarih = '2026-09-28 07:30:00' WHERE id = ?").run(s.id);
  const r = (await admin.get('/api/raporlar/yogunluk?gun=365')).data;
  assert.equal(r.matris.length, 7);
  assert.equal(r.matris[0].length, 24);
  assert.equal(r.matris[0][10].adet, 1, 'Pazartesi 10:00');
  assert.equal(r.matris[0][10].ciro, 24.9);
  assert.deepEqual(r.en_yogun, { gun: 0, saat: 10, adet: 1 });
  assert.equal((await kasiyer.get('/api/raporlar/yogunluk')).status, 403);
});

test('aylik hedef: gerceklesen satis - iade, yuzde ve gunluk gereken', async () => {
  const bos = (await kasiyer.get('/api/hedefler/aktif')).data;
  assert.equal(bos.hedef, null);

  assert.equal((await kasiyer.put('/api/hedefler', { ay: bos.ay, hedef_tutar: 1000 })).status, 403);
  assert.equal((await admin.put('/api/hedefler', { ay: '2026-13', hedef_tutar: 1000 })).status, 400);
  const h = (await admin.put('/api/hedefler', { ay: bos.ay, hedef_tutar: 1000 })).data;
  assert.equal(h.hedef, 1000);

  const s = (await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 4 }] })).data; // 99.60
  await admin.post('/api/iadeler', { satis_id: s.id, kalemler: [{ satis_kalem_id: s.kalemler[0].id, adet: 1 }] }); // -24.90
  const a = (await kasiyer.get('/api/hedefler/aktif')).data;
  assert.ok(Math.abs(a.gerceklesen - 74.7) < 0.001, 'bu ayki net ciro');
  assert.equal(a.yuzde, 7.5);
  assert.ok(a.kalan_gun >= 1);
  assert.ok(Math.abs(a.gunluk_gereken - Math.round(((1000 - 74.7) / a.kalan_gun) * 100) / 100) < 0.011);

  const gecmis = (await kasiyer.get('/api/hedefler')).data;
  assert.equal(gecmis.length, 12);
  assert.equal(gecmis[0].ay, a.ay);

  const sil = (await admin.put('/api/hedefler', { ay: bos.ay, hedef_tutar: null })).data;
  assert.equal(sil.hedef, null);
});

test('aylik hedef: sonsuz ya da 1 milyar TL ustu tutar reddedilir', async () => {
  const ay = (await admin.get('/api/hedefler/aktif')).data.ay;
  for (const hedef_tutar of ['Infinity', 1e300, 2e9]) {
    assert.equal((await admin.put('/api/hedefler', { ay, hedef_tutar })).status, 400, String(hedef_tutar));
  }
  assert.equal((await admin.put('/api/hedefler', { ay, hedef_tutar: 1e9 })).status, 200);
  await admin.put('/api/hedefler', { ay, hedef_tutar: null });
});

test('aylik hedef: iptal edilen satis sayilmaz, satis raporuyla ayni kalir', async () => {
  const { ay } = (await admin.get('/api/hedefler/aktif')).data;
  const net = async (hangi) => {
    const sonGun = new Date(Date.UTC(Number(hangi.slice(0, 4)), Number(hangi.slice(5)), 0)).getUTCDate();
    const aralik = `baslangic=${hangi}-01&bitis=${hangi}-${sonGun}`;
    const topla = (liste, alan) => liste.reduce((t, r) => t + r[alan], 0);
    const satis = topla((await admin.get(`/api/raporlar/satis?${aralik}`)).data, 'toplam_ciro');
    const gunler = (await admin.get(`/api/raporlar/kar-zarar?${aralik}`)).data;
    // Satış raporunun cirosu da iadeler düşülmüş tutardır
    assert.ok(Math.abs(satis - (topla(gunler, 'toplam_satis') - topla(gunler, 'toplam_iade'))) < 0.01);
    return Math.round(satis * 100) / 100;
  };
  const hedefte = async (hangi) => (await admin.get('/api/hedefler')).data.find((h) => h.ay === hangi).gerceklesen;
  const once = (await admin.get('/api/hedefler/aktif')).data.gerceklesen;
  const sat = async (adet) => (await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet }] })).data;

  // Aynı ay içinde iptal ve yalnız iptal işareti taşıyan (ters kaydı olmayan) eski satış.
  const a = await sat(2);
  assert.equal((await admin.post(`/api/iadeler/iptal/${a.id}`, { neden: 'Yanlış ürün' })).status, 201);
  const b = await sat(3);
  db.prepare("UPDATE satislar SET iptal_tarihi = datetime('now'), iptal_nedeni = 'Deneme' WHERE id = ?").run(b.id);
  const simdi = (await kasiyer.get('/api/hedefler/aktif')).data;
  assert.equal(simdi.gerceklesen, once, 'iptal edilen satislar bu ayin cirosunu degistirmez');
  assert.equal(simdi.gerceklesen, await net(ay));

  // Geçen ayın satışı bu ay iptal edilirse ne geçen ayda kalır ne bu aydan ikinci kez düşülür.
  const [yil, no] = ay.split('-').map(Number);
  const gecen = new Date(Date.UTC(yil, no - 2, 15)).toISOString().slice(0, 7);
  const gecenOnce = await hedefte(gecen);
  const c = await sat(4);
  assert.equal((await admin.post(`/api/iadeler/iptal/${c.id}`, { neden: 'Yanlış ürün' })).status, 201);
  db.prepare('UPDATE satislar SET tarih = ? WHERE id = ?').run(`${gecen}-15 09:00:00`, c.id);
  assert.equal(await hedefte(gecen), gecenOnce);
  assert.equal(await hedefte(gecen), await net(gecen));
  assert.equal(await hedefte(ay), once);

  // Olağan iade düşülmeye devam eder.
  const d = await sat(4);
  await admin.post('/api/iadeler', { satis_id: d.id, kalemler: [{ satis_kalem_id: d.kalemler[0].id, adet: 1 }] });
  assert.ok(Math.abs(await hedefte(ay) - once - 74.7) < 0.001);
  assert.equal(await hedefte(ay), await net(ay));
});
