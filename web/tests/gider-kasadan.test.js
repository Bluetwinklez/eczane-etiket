// Nakit gider "Kasadan ödendi" ile yazılınca kasa çıkışı giderle birlikte ve bir kez yazılır; düzeltme ve silme
// ikisini birlikte değiştirir, kapanmış günün kasası değişmez.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let sunucu, admin, eczaci;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
});
after(() => sunucu.kapat());

const tamam = (r, durum = 200) => { assert.equal(r.status, durum, JSON.stringify(r.data)); return r.data; };
const bagli = (id) => db.prepare('SELECT * FROM kasa_hareketleri WHERE gider_id = ?').all(id);
const satirSayisi = () => ({ ...db.prepare('SELECT (SELECT COUNT(*) FROM giderler) AS g, (SELECT COUNT(*) FROM kasa_hareketleri) AS k').get() });
const ozet = async () => tamam(await admin.get('/api/kasa-kapanislari/ozet'));
const gider = (ek = {}) => ({ kategori: 'diger', alt_kategori: 'kargo', aciklama: 'Kargo ödemesi', tutar: 25.5, tarih: yerelGun(), kasadan: true, ...ek });
const kapat = async () => tamam(await eczaci.post('/api/kasa-kapanislari', { nakit_sayilan: 0 }), 201);
const ac = () => db.exec('DELETE FROM kasa_kapanislari');
const rapor = async () => tamam(await admin.get(`/api/muhasebe/ozet?baslangic=${yerelGun()}&bitis=${yerelGun()}`));

test('beklenen nakit tutar kadar bir kez düşer, gider kâra bir kez yazılır', async () => {
  const [once, karOnce] = [await ozet(), await rapor()];
  const g = tamam(await eczaci.post('/api/giderler', gider()), 201);
  const [sonra, karSonra] = [await ozet(), await rapor()];
  assert.equal(Math.round((once.beklenen_nakit - sonra.beklenen_nakit) * 100), 2550);
  assert.equal(Math.round((sonra.kasa_cikis - once.kasa_cikis) * 100), 2550);
  assert.equal(Math.round((karSonra.isletme_giderleri - karOnce.isletme_giderleri) * 100), 2550);
  assert.equal(Math.round((karOnce.net_kar - karSonra.net_kar) * 100), 2550);
  const [h, ...fazla] = bagli(g.id);
  assert.deepEqual([h.tip, h.tutar, h.aciklama, fazla.length], ['cikis', 25.5, 'Gider: Kargo ödemesi', 0]);
  assert.equal(tamam(await eczaci.get('/api/giderler')).find((x) => x.id === g.id).kasadan, 1);
});

test('işaretlenmeyen gider kasaya dokunmaz', async () => {
  const once = satirSayisi();
  for (const kasadan of [false, undefined]) tamam(await eczaci.post('/api/giderler', gider({ kasadan })), 201);
  assert.deepEqual(satirSayisi(), { g: once.g + 2, k: once.k });
  assert.equal((await eczaci.post('/api/giderler', gider({ kasadan: 'evet' }))).status, 400);
});

test('aynı işlem kimliğiyle iki kez gönderilen gider bir gider, bir çıkış yazar', async () => {
  const once = satirSayisi();
  const govde = gider();
  const gonder = () => eczaci.post('/api/giderler', govde, { 'Idempotency-Key': 'gider-cift-1' });
  const [a, b] = [await gonder(), await gonder()];
  assert.deepEqual([a.status, b.status, b.data.id], [201, 201, a.data.id]);
  assert.deepEqual(satirSayisi(), { g: once.g + 1, k: once.k + 1 });
});

test('düzeltme kasa çıkışını birlikte değiştirir; işaret kaldırılınca çıkış silinir', async () => {
  const g = tamam(await eczaci.post('/api/giderler', gider()), 201);
  const [{ id: hareketId }] = bagli(g.id);
  tamam(await eczaci.put(`/api/giderler/${g.id}`, gider({ tutar: 40, kasadan: undefined })));
  assert.deepEqual(bagli(g.id).map((h) => [h.id, h.tutar]), [[hareketId, 40]]);
  // Tarih değişirse çıkış eski günde kalırdı
  const red = await eczaci.put(`/api/giderler/${g.id}`, gider({ tarih: yerelGun(-1) }));
  assert.equal(red.status, 409);
  assert.equal(db.prepare('SELECT tarih FROM giderler WHERE id = ?').get(g.id).tarih, yerelGun());
  tamam(await eczaci.put(`/api/giderler/${g.id}`, gider({ kasadan: false })));
  assert.equal(bagli(g.id).length, 0);
  tamam(await eczaci.put(`/api/giderler/${g.id}`, gider({ tutar: 12 })));
  assert.deepEqual(bagli(g.id).map((h) => h.tutar), [12]);
});

test('silinen giderin kasa çıkışı da silinir; çıkış kasa ekranından tek başına silinemez', async () => {
  const g = tamam(await eczaci.post('/api/giderler', gider()), 201);
  const [h] = bagli(g.id);
  const red = await admin.del(`/api/kasa-kapanislari/hareketler/${h.id}`);
  assert.equal(red.status, 409);
  assert.match(red.data.error, /Giderler/);
  const once = satirSayisi();
  tamam(await eczaci.del(`/api/giderler/${g.id}`), 204);
  assert.deepEqual(satirSayisi(), { g: once.g - 1, k: once.k - 1 });
});

test('bugün olmayan gider kasaya yazılmaz; kapanmış günün kasası değişmez', async () => {
  const eski = satirSayisi();
  assert.equal((await eczaci.post('/api/giderler', gider({ tarih: yerelGun(-1) }))).status, 400);
  assert.deepEqual(satirSayisi(), eski);
  const g = tamam(await eczaci.post('/api/giderler', gider()), 201);
  const kasasiz = tamam(await eczaci.post('/api/giderler', gider({ kasadan: false })), 201);
  await kapat();
  try {
    const once = satirSayisi();
    for (const r of [
      await eczaci.post('/api/giderler', gider()),
      await eczaci.put(`/api/giderler/${g.id}`, gider({ tutar: 99 })),
      await eczaci.put(`/api/giderler/${g.id}`, gider({ kasadan: false })),
      await eczaci.put(`/api/giderler/${kasasiz.id}`, gider()),
      await eczaci.del(`/api/giderler/${g.id}`)
    ]) assert.equal(r.status, 409, JSON.stringify(r.data));
    assert.deepEqual(satirSayisi(), once);
    assert.deepEqual(bagli(g.id).map((h) => h.tutar), [25.5]);
    // Parayı etkilemeyen düzeltme serbesttir
    tamam(await eczaci.put(`/api/giderler/${g.id}`, gider({ aciklama: 'Kargo (düzeltildi)' })));
  } finally {
    ac();
  }
});

test('kasiyerin günlük kasa çıkış sınırı giderden yazılan çıkışta da geçerlidir', () => {
  const { servis } = require('../server/routes/giderler');
  const user = db.prepare("SELECT * FROM kullanicilar WHERE rol = 'kasiyer' LIMIT 1").get();
  const limit = require('../server/routes/ayarlar').isletmeAyarlari().kasiyer_kasa_cikis_limiti;
  const once = satirSayisi();
  const red = servis.giderKaydet(user, gider({ tutar: limit + 1 }));
  assert.equal(red.kod, 403, JSON.stringify(red));
  assert.deepEqual(satirSayisi(), once);
  assert.equal(servis.giderKaydet(user, gider({ tutar: limit })).kod, 201);
  assert.equal(servis.giderKaydet(user, gider({ tutar: 1 })).kod, 403);
});

test('banka hareketinden gelen gider kasadan ödenmiş yazılamaz', async () => {
  const g = tamam(await eczaci.post('/api/giderler', gider({ kasadan: false })), 201);
  db.prepare("UPDATE giderler SET kaynak_ref = 'banka:999999' WHERE id = ?").run(g.id);
  const once = satirSayisi();
  assert.equal((await eczaci.put(`/api/giderler/${g.id}`, gider())).status, 409);
  assert.deepEqual(satirSayisi(), once);
});
