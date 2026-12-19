// Capraz satis: yalnizca katalogdaki recetesiz urunler; kacinma kurallari ve etkilesim listesi; recetesiz musteri formu; kurallar.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let sunucu;
let eczaci;
let kasiyer;
const urun = (ad, etken = null, receteli = 0, stok = 5) => {
  const id = Number(db.prepare('INSERT INTO ilaclar (ad, etken_madde, receteli) VALUES (?, ?, ?)').run(ad, etken, receteli).lastInsertRowid);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?)').run(id, stok);
  return id;
};
let probiyotik;
let probiyotikRx;
let denizSuyu;
let psodo;
let pisik;
before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  probiyotik = urun('Reflor Probiyotik 10 Kapsül');
  probiyotikRx = urun('Reçeteli Probiyotik Deneme', null, 1);
  denizSuyu = urun('Sterimar Deniz Suyu Burun Spreyi');
  psodo = urun('Sudafed Psödoefedrin 60 mg', 'psödoefedrin');
  pisik = urun('Bepanthol Pişik Kremi');
});
after(() => sunucu.kapat());

const oneri = async (g, kim = kasiyer) => {
  const r = await kim.post('/api/capraz-satis/oneri', g);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
};

test('antibiyotik recetesinde katalogdaki recetesiz probiyotik onerilir; receteli urun ve recetedeki ilac onerilmez', async () => {
  const augmentin = db.prepare("SELECT id FROM ilaclar WHERE ad LIKE 'Augmentin%'").get().id;
  const d = await oneri({ ilac_idler: [augmentin] });
  const ids = d.oneriler.map((o) => o.urun.id);
  assert.ok(ids.includes(probiyotik), JSON.stringify(d));
  assert.ok(!ids.includes(probiyotikRx), 'receteli urun onerilmez');
  assert.ok(!ids.includes(augmentin));
  const o = d.oneriler.find((x) => x.urun.id === probiyotik);
  assert.match(o.gerekce, /bağırsak florasını/);
  assert.equal(o.dogrulandi, false, 'hazir kural dogrulanmamis');
  assert.equal(o.urun.stok, 5);
  // Hicbir kurala uymayan girdi: oneri yok, uydurma urun yok
  assert.deepEqual((await oneri({ etkenler: ['metoprolol'] })).oneriler, []);
});

test('recetesiz musteri: sikayet, yas grubu ve kronik hastalik; kacinma kurali urunu oneriden ayirir', async () => {
  let d = await oneri({ sikayetler: ['burun'], kronikler: ['hipertansiyon'], yas_grubu: 'yetiskin' });
  assert.ok(d.oneriler.some((o) => o.urun.id === denizSuyu));
  const k = d.kacinilacak.find((x) => x.urun.id === psodo);
  assert.ok(k, JSON.stringify(d.kacinilacak));
  assert.match(k.gerekce, /tansiyonu yükseltebilir/);
  // Pisik kremi yalnizca bebek/cocuk icin
  assert.ok((await oneri({ sikayetler: ['pisik'], yas_grubu: 'bebek' })).oneriler.some((o) => o.urun.id === pisik));
  assert.ok(!(await oneri({ sikayetler: ['pisik'], yas_grubu: 'yasli' })).oneriler.some((o) => o.urun.id === pisik));
  // Mide ulserinde NSAII: katalogdaki Nurofen ve Voltaren kacinilacak listesinde (receteli olsa da gosterilir)
  d = await oneri({ kronikler: ['mide_ulser'] });
  assert.ok(d.kacinilacak.some((x) => /Nurofen/.test(x.urun.ad)));

  // Bozuk girdi
  for (const g of [{ sikayetler: ['yok'] }, { sikayetler: 'burun' }, { kronikler: [{ a: 1 }] }, { yas_grubu: 'genc' }, { cinsiyet: 'X' }, { tanilar: ['XX'] }, { ilac_idler: ['1'] }, { ilac_idler: [-1] }, []])
    assert.equal((await kasiyer.post('/api/capraz-satis/oneri', g)).status, 400, JSON.stringify(g));
  const s = (await kasiyer.get('/api/capraz-satis/secenekler')).data;
  assert.equal(s.sikayetler.burun, 'Burun tıkanıklığı');
  assert.equal(s.kronikler.hipertansiyon, 'Yüksek tansiyon');
});

test('etkilesim listesindeki urun onerilmez, gerekcesiyle kacinilacak listesine duser', async () => {
  // Eczacinin kurali: siprofloksasin recetesinde mide ilaci oner (Talcid = hidrotalsit; siprofloksasinle etkilesir)
  db.prepare('UPDATE ilaclar SET receteli = 0 WHERE ad LIKE ?').run('Talcid%');
  const k = await eczaci.post('/api/capraz-satis/kurallar', { tur: 'oneri', tetik_tur: 'etken', tetik: 'siprofloksasin', urun_anahtar: 'talcid, probiyotik', gerekce: 'Deneme gerekçesi' });
  assert.equal(k.status, 201, JSON.stringify(k.data));
  const d = await oneri({ etkenler: ['siprofloksasin'] });
  const talcid = db.prepare("SELECT id FROM ilaclar WHERE ad LIKE 'Talcid%'").get().id;
  assert.ok(!d.oneriler.some((o) => o.urun.id === talcid), 'etkilesen urun onerilmez');
  const kac = d.kacinilacak.find((x) => x.urun.id === talcid);
  assert.ok(kac, JSON.stringify(d));
  assert.match(kac.gerekce, /^Etkileşim \(orta\)/);
  assert.ok(d.oneriler.some((o) => o.urun.id === probiyotik));
  // Kurali kapatinca uygulanmaz
  assert.equal((await eczaci.put(`/api/capraz-satis/kurallar/${k.data.id}`, { aktif: false })).status, 200);
  assert.ok(!(await oneri({ etkenler: ['siprofloksasin'] })).kacinilacak.some((x) => x.urun.id === talcid));
});

test('kurallar: hazir kurallar dogrulanmamis gelir; eczaci duzeltir, kasiyer degistiremez, hazir kural silinmez', async () => {
  const l = (await kasiyer.get('/api/capraz-satis/kurallar')).data;
  assert.ok(l.filter((x) => x.kaynak === 'baslangic').length >= 16);
  assert.ok(l.filter((x) => x.kaynak === 'baslangic').every((x) => x.dogrulandi === 0));
  const hazir = l.find((x) => x.baslangic_kod === 'bogaz-pastil');
  assert.equal((await kasiyer.put(`/api/capraz-satis/kurallar/${hazir.id}`, { aktif: false })).status, 403);
  const d = await eczaci.put(`/api/capraz-satis/kurallar/${hazir.id}`, { ...hazir, gerekce: 'Eczanemizin notu', dogrulandi: true, aktif: true });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  assert.equal(d.data.dogrulandi, 1);
  assert.ok(d.data.guncelleyen);
  assert.equal((await eczaci.del(`/api/capraz-satis/kurallar/${hazir.id}`)).status, 409);
  for (const b of [
    { tur: 'x', tetik_tur: 'etken', tetik: 'a', urun_anahtar: 'abc', gerekce: 'g' },
    { tur: 'oneri', tetik_tur: 'sikayet', tetik: 'olmayan', urun_anahtar: 'abc', gerekce: 'g' },
    { tur: 'oneri', tetik_tur: 'tani', tetik: '12', urun_anahtar: 'abc', gerekce: 'g' },
    { tur: 'oneri', tetik_tur: 'etken', tetik: 'abc', urun_anahtar: 'ab', gerekce: 'g' },
    { tur: 'oneri', tetik_tur: 'etken', tetik: 'abc', urun_anahtar: 'abc', gerekce: '' },
    { tur: 'oneri', tetik_tur: 'etken', tetik: 'abc', urun_anahtar: 'abc', gerekce: 'g', yas_gruplari: 'genc' },
    { tur: 'oneri', tetik_tur: 'etken', tetik: { a: 1 }, urun_anahtar: 'abc', gerekce: 'g' }
  ])
    assert.equal((await eczaci.post('/api/capraz-satis/kurallar', b)).status, 400, JSON.stringify(b));
  assert.equal((await eczaci.put('/api/capraz-satis/kurallar/999999', { aktif: true })).status, 404);
});
