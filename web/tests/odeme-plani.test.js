const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const OP = require('../server/odemePlani');

let sunucu;
let admin;
let eczaci;
let kasiyer;
let musteriId;
let borc;

const yakin = (a, b) => Math.abs(a - b) < 0.006;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  const m = await kasiyer.post('/api/musteriler', { ad_soyad: 'Taksit Test' });
  musteriId = m.data.id;
  const satis = await kasiyer.post('/api/satislar', { musteri_id: musteriId, odeme_tipi: 'veresiye', kalemler: [{ ilac_id: 1, adet: 3 }] });
  assert.equal(satis.status, 201);
  borc = satis.data.toplam_tutar;
});
after(() => sunucu.kapat());

test('ayEkle ay sonunu korur, taksitleriBol kurus farkini son taksite verir', () => {
  assert.equal(OP.ayEkle('2026-01-31', 1), '2026-02-28');
  assert.equal(OP.ayEkle('2028-01-31', 1), '2028-02-29');
  assert.equal(OP.ayEkle('2026-11-15', 2), '2027-01-15');
  const t = OP.taksitleriBol(100, 3, '2026-12-10');
  assert.deepEqual(t.map((x) => x.tutar), [33.33, 33.33, 33.34]);
  assert.deepEqual(t.map((x) => x.vade), ['2026-12-10', '2027-01-10', '2027-02-10']);
  assert.equal(t.reduce((s, x) => s + Math.round(x.tutar * 100), 0), 10000);
});

test('plan kurma yetkisi ve dogrulamalar', async () => {
  const govde = { taksit_sayisi: 3, ilk_vade: yerelGun() };
  assert.equal((await kasiyer.post(`/api/veresiye/${musteriId}/plan`, govde)).status, 403);
  assert.equal((await eczaci.post(`/api/veresiye/${musteriId}/plan`, { ...govde, taksit_sayisi: 1 })).status, 400);
  assert.equal((await eczaci.post(`/api/veresiye/${musteriId}/plan`, { ...govde, taksit_sayisi: 25 })).status, 400);
  assert.equal((await eczaci.post(`/api/veresiye/${musteriId}/plan`, { ...govde, ilk_vade: '2020-01-01' })).status, 400);
  assert.equal((await eczaci.post(`/api/veresiye/${musteriId}/plan`, { ...govde, ilk_vade: '2026-02-30' })).status, 400);
  const fazla = await eczaci.post(`/api/veresiye/${musteriId}/plan`, { ...govde, toplam: borc + 1 });
  assert.equal(fazla.status, 400);
  assert.match(fazla.data.error, /borçtan fazla/);
  assert.equal((await eczaci.post('/api/veresiye/999999/plan', govde)).status, 404);

  const borcsuz = (await kasiyer.post('/api/musteriler', { ad_soyad: 'Borcsuz Taksit' })).data.id;
  assert.equal((await eczaci.post(`/api/veresiye/${borcsuz}/plan`, govde)).status, 400);
});

test('plan kurulur, tahsilat en eski taksitten duser, gecikme hesaplanir', async () => {
  const r = await eczaci.post(`/api/veresiye/${musteriId}/plan`, { taksit_sayisi: 3, ilk_vade: yerelGun(), notlar: 'Maas gunu' });
  assert.equal(r.status, 201);
  const plan = r.data;
  assert.equal(plan.taksitler.length, 3);
  assert.ok(yakin(plan.toplam, borc));
  assert.equal(plan.odenen, 0);
  assert.equal(plan.taksitler[0].vade, yerelGun());
  assert.equal(plan.geciken_taksit, 0, 'bugun vadeli taksit henuz gecikmis sayilmaz');

  // Ikinci plan kurulamaz
  assert.equal((await admin.post(`/api/veresiye/${musteriId}/plan`, { taksit_sayisi: 2, ilk_vade: yerelGun() })).status, 409);

  // Plan oncesi hareketler sayilmaz; ilk taksitten biraz fazla tahsilat
  const ilk = plan.taksitler[0].tutar;
  const t = await kasiyer.post(`/api/veresiye/${musteriId}/tahsilat`, { tutar: ilk + 1, odeme_tipi: 'nakit' });
  assert.equal(t.status, 201);
  let d = (await kasiyer.get(`/api/veresiye/${musteriId}`)).data;
  assert.equal(d.plan.taksitler[0].durum, 'odendi');
  assert.equal(d.plan.taksitler[1].durum, 'kismi');
  assert.ok(yakin(d.plan.taksitler[1].odenen, 1));
  assert.ok(yakin(d.plan.odenen, ilk + 1));
  assert.ok(yakin(d.plan.kalan, plan.toplam - ilk - 1));

  // Ikinci taksitin vadesini gecmise cek: gecikmis sayilmali
  db.prepare('UPDATE odeme_plani_taksitleri SET vade = ? WHERE plan_id = ? AND sira = 2').run('2020-01-01', plan.id);
  d = (await kasiyer.get(`/api/veresiye/${musteriId}`)).data;
  assert.equal(d.plan.taksitler[1].durum, 'gecikti');
  assert.equal(d.plan.geciken_taksit, 1);
  assert.ok(yakin(d.plan.geciken_tutar, d.plan.taksitler[1].tutar - 1));

  const liste = (await kasiyer.get('/api/veresiye')).data;
  const kayit = liste.musteriler.find((m) => m.id === musteriId);
  assert.equal(kayit.plan.geciken_taksit, 1);
  assert.ok(liste.ozet.geciken_taksitli >= 1);

  const planlar = (await kasiyer.get('/api/veresiye/planlar')).data;
  const p = planlar.planlar.find((x) => x.id === plan.id);
  assert.ok(p);
  assert.equal(p.ad_soyad, 'Taksit Test');
  assert.ok(planlar.ozet.geciken_plan >= 1);

  const bildirim = (await kasiyer.get('/api/bildirim-merkezi')).data;
  const oge = (Array.isArray(bildirim) ? bildirim : bildirim.ogeler || []).find((o) => o.kod === 'taksit_gecikmis');
  assert.ok(oge, 'geciken taksit bildirim merkezinde gorunmeli');
  assert.ok(oge.sayi >= 1);
});

test('borc kapaninca plan tamamlanir ve listeden duser; yeni plan eskisinin yerini alir', async () => {
  const bakiye = (await kasiyer.get(`/api/veresiye/${musteriId}`)).data.bakiye;
  assert.equal((await kasiyer.post(`/api/veresiye/${musteriId}/tahsilat`, { tutar: bakiye, odeme_tipi: 'kredi_karti' })).status, 201);
  const d = (await kasiyer.get(`/api/veresiye/${musteriId}`)).data;
  assert.equal(d.plan.tamamlandi, true);
  assert.ok(d.plan.taksitler.every((t) => t.durum === 'odendi'));
  const planlar = (await kasiyer.get('/api/veresiye/planlar')).data.planlar;
  assert.ok(!planlar.some((x) => x.musteri_id === musteriId));

  // Yeni borc, yeni plan: tamamlanan plan otomatik kapanir
  const satis = await kasiyer.post('/api/satislar', { musteri_id: musteriId, odeme_tipi: 'veresiye', kalemler: [{ ilac_id: 1, adet: 2 }] });
  assert.equal(satis.status, 201);
  const yeni = await admin.post(`/api/veresiye/${musteriId}/plan`, { taksit_sayisi: 2, ilk_vade: yerelGun() });
  assert.equal(yeni.status, 201);
  assert.equal(yeni.data.odenen, 0, 'eski tahsilatlar yeni plana sayilmaz');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM odeme_planlari WHERE musteri_id = ? AND durum = 'aktif'").get(musteriId).n, 1);

  // Iptal: kasiyer yapamaz, eczaci yapar; borc degismez
  assert.equal((await kasiyer.del(`/api/veresiye/plan/${yeni.data.id}`)).status, 403);
  const onceki = (await kasiyer.get(`/api/veresiye/${musteriId}`)).data.bakiye;
  assert.equal((await eczaci.del(`/api/veresiye/plan/${yeni.data.id}`)).status, 200);
  assert.equal((await eczaci.del(`/api/veresiye/plan/${yeni.data.id}`)).status, 409);
  assert.equal((await eczaci.del('/api/veresiye/plan/999999')).status, 404);
  const sonra = (await kasiyer.get(`/api/veresiye/${musteriId}`)).data;
  assert.equal(sonra.plan, null);
  assert.equal(sonra.bakiye, onceki);
});
