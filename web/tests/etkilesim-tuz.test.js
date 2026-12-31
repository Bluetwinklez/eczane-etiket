const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { kuralUyarilari } = require('../server/hastaGuvenligi');
const { kuralEslesir } = require('../server/receteKontrol');

let sunucu;
let admin;
let kasiyer;
let sira = 0;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

const urun = async (etken) => {
  const r = await admin.post('/api/ilaclar', { ad: `Tuz Deneme ${++sira}`, satis_fiyati: 10, stok: 20, etken_madde: etken });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.id;
};
const kontrol = async (ids, musteri_id) => {
  const r = await kasiyer.post('/api/etkilesimler/kontrol', { ilac_ids: ids, musteri_id });
  assert.equal(r.status, 200);
  return r.data;
};
const musteri = async (ek) => {
  const r = await admin.post('/api/musteriler', { ad_soyad: `Tuz Hasta ${++sira}`, acik_riza_kapsami: ['saglik'], riza_kaynagi: 'yazili', ...ek });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.id;
};

for (const [a, b, seviye] of [
  ['diklofenak sodyum', 'essitalopram oksalat', 'orta'],
  ['varfarin sodyum', 'ibuprofen 400 mg', 'ciddi'],
  ['warfarin sodium', 'ACETYLSALICYLIC ACID', 'ciddi'],
  ['tramadol hidroklorür', 'ESCITALOPRAM', 'ciddi']
]) {
  test(`etkileşim: ${a} + ${b}`, async () => {
    const { etkilesimler } = await kontrol([await urun(a), await urun(b)]);
    assert.equal(etkilesimler.length, 1);
    assert.equal(etkilesimler[0].seviye, seviye);
    const kucuk = (m) => m.toLocaleLowerCase('tr-TR');
    assert.deepEqual([etkilesimler[0].madde_a, etkilesimler[0].madde_b], [kucuk(a), kucuk(b)], 'kayıtlı ad gösterilir');
  });
}

test('mükerrer: aynı maddenin iki tuzu uyarır; farklı mineraller uyarmaz', async () => {
  const r = await kontrol([await urun('diklofenak sodyum'), await urun('diklofenak potasyum 50 mg')]);
  assert.equal(r.mukerrer.length, 1);
  assert.equal(r.mukerrer[0].madde, 'diklofenak sodyum');
  const m = await kontrol([await urun('potasyum klorür'), await urun('sodyum klorür'), await urun('kalsiyum karbonat'), await urun('sodyum bikarbonat')]);
  assert.deepEqual([m.mukerrer, m.etkilesimler], [[], []]);
});

test('satış: müşterinin geçmiş alımındaki tuzlu ad da yakalanır, kullanım kartında görünür', async () => {
  const m = await musteri();
  const varfarin = await urun('varfarin sodyum');
  assert.equal((await kasiyer.post('/api/satislar', { musteri_id: m, kalemler: [{ ilac_id: varfarin, adet: 1 }] })).status, 201);
  const ibuprofen = await urun('ibuprofen 400 mg');
  const r = await kontrol([ibuprofen], m);
  assert.deepEqual(r.etkilesimler.map((e) => [e.seviye, e.kaynak]), [['ciddi', 'gecmis']]);
  assert.equal((await kasiyer.post('/api/satislar', { musteri_id: m, kalemler: [{ ilac_id: ibuprofen, adet: 1 }], ciddi_etkilesim_onayi: true })).status, 201);
  const kart = (await admin.get(`/api/musteriler/${m}/kullanim-karti`)).data;
  assert.equal(kart.etkilesimler.length, 1);
});

test('alerji: tuzlu, dozlu ve İngilizce adlar nottaki maddeyle ve sınıfla eşleşir', async () => {
  const amoksisilin = await urun('amoksisilin trihidrat');
  const benzatin = await urun('benzatin benzilpenisilin');
  const ingilizce = await urun('AMOXICILLIN 1000 mg');
  const diklofenak = await urun('diklofenak sodyum');
  const parasetamol = await urun('parasetamol 500 mg');
  const hepsi = [amoksisilin, benzatin, ingilizce, diklofenak, parasetamol];

  const p = await kontrol(hepsi, await musteri({ saglik_notu: 'Penisilin alerjisi var' }));
  assert.deepEqual(p.alerji.map((a) => [a.madde, a.eslesen]), [
    ['amoksisilin trihidrat', 'penisilin'], ['benzatin benzilpenisilin', 'penisilin'], ['amoxıcıllın 1000 mg', 'penisilin']
  ]);
  const d = await kontrol(hepsi, await musteri({ saglik_notu: "Diclofenac'a döküntü yaptı" }));
  assert.deepEqual(d.alerji.map((a) => [a.madde, a.eslesen]), [['diklofenak sodyum', 'diclofenac']]);
  const n = await kontrol(hepsi, await musteri({ saglik_notu: 'NSAİİ alerjisi' }));
  assert.deepEqual(n.alerji.map((a) => a.madde), ['diklofenak sodyum']);
  const tuz = await kontrol([await urun('potasyum klorür'), diklofenak], await musteri({ saglik_notu: 'sodyum klorür kısıtlı' }));
  assert.deepEqual(tuz.alerji, []);
});

test('kullanıcı kuralı iki yönde aynı eşleşir; eski satırlar değişmez, aynı kural ikinci kez eklenmez', async () => {
  const once = db.prepare('SELECT * FROM etkilesimler ORDER BY id').all();
  const ekle = (madde_a, madde_b) => admin.post('/api/etkilesimler', { madde_a, madde_b, seviye: 'ciddi', aciklama: 'Deneme kuralı' });
  const yeni = await ekle('Metoprolol Süksinat', 'Sertralin HCl');
  assert.equal(yeni.status, 201);
  assert.deepEqual([yeni.data.madde_a, yeni.data.madde_b], ['metoprolol süksinat', 'sertralin hcl'], 'yazıldığı gibi saklanır');
  for (const [a, b] of [['metoprolol', 'sertralin'], ['sertraline 50 mg', 'metoprolol tartrat'], ['metoprolol süksinat', 'sertralin hcl']]) {
    assert.equal((await kontrol([await urun(a), await urun(b)])).etkilesimler.length, 1, `${a} + ${b}`);
  }
  assert.equal((await ekle('sertraline', 'metoprolol')).status, 409);
  assert.equal((await ekle('diklofenak', 'diklofenak sodyum')).status, 400);
  assert.equal((await ekle('500 mg', 'ibuprofen')).status, 400);
  assert.deepEqual(db.prepare('SELECT * FROM etkilesimler WHERE id <> ? ORDER BY id').all(yeni.data.id), once);
});

test('aynı köke düşen eski kurallardan ağır olanı gösterilir; aynı maddenin iki tuzuna yazılmış kural kaybolmaz', async () => {
  const ekle = db.prepare('INSERT INTO etkilesimler (madde_a, madde_b, seviye, aciklama) VALUES (?, ?, ?, ?)');
  ekle.run('digoksin', 'furosemid', 'hafif', 'hafif kural');
  ekle.run('digoksin', 'furosemid sodyum', 'ciddi', 'ağır kural');
  const r = await kontrol([await urun('digoxin'), await urun('furosemid')]);
  assert.deepEqual(r.etkilesimler.map((e) => e.aciklama), ['ağır kural']);
  ekle.run('hidrokortizon asetat', 'hidrokortizon sodyum süksinat', 'orta', 'iki tuz');
  const t = await kontrol([await urun('hidrokortizon asetat'), await urun('hidrokortizon sodyum süksinat')]);
  assert.equal(t.mukerrer.length, 1);
  assert.deepEqual(t.etkilesimler.map((e) => e.aciklama), ['iki tuz']);
});

test('gebelik, yaş ve reçete kuralları İngilizce adla da çalışır', () => {
  const gebe = (etken_madde) => kuralUyarilari({ yas: 30, durum: 'gebe', kilo: null }, { ad: 'X', etken_madde }).map((u) => u.seviye);
  assert.deepEqual(gebe('DICLOFENAC SODIUM'), ['orta']);
  assert.deepEqual(gebe('sodium valproate'), ['ciddi']);
  assert.deepEqual(gebe('sodyum klorür'), []);
  assert.deepEqual(kuralUyarilari({ yas: 10, durum: null, kilo: null }, { ad: 'X', etken_madde: 'ciprofloxacin hydrochloride' }).map((u) => u.tur), ['yas']);
  assert.ok(kuralUyarilari({ yas: 5, durum: null, kilo: null }, { ad: 'X', etken_madde: 'amoxicillin' }).some((u) => u.tur === 'doz'));
  assert.ok(kuralEslesir({ anahtar: 'siprofloksasin' }, { ad: 'X', etken_madde: 'CIPROFLOXACIN' }));
  assert.ok(!kuralEslesir({ anahtar: 'siprofloksasin' }, { ad: 'X', etken_madde: 'levofloxacin' }));
});
