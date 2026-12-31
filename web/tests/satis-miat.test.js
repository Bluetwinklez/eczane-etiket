// Miadı geçmiş kutu satılmaz ve önerilmez; telefonun gönderdiği karekodlar kutuyu iki kez saydırmaz. Veriler sentetiktir.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

const GS = '\x1d';
const DUN = yerelGun(-1);
const BUGUN = yerelGun();
const IKI_AY = yerelGun(60);
let sunucu, admin, eczaci, kasiyer;
let no = 0;
let seri = 0;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
beforeEach(() => require('../server/app').locals.apiSinirlayici.sifirla());
after(() => sunucu.kapat());

const iyi = (r, kod = 201) => {
  assert.equal(r.status, kod, JSON.stringify(r.data));
  return r.data;
};
// partiler: [parti no, adet, skt]
async function urun(partiler) {
  const govde = `86990003${String(++no).padStart(4, '0')}`;
  const barkod = govde + (10 - [...govde].reduce((t, r, i) => t + r * (i % 2 ? 3 : 1), 0) % 10) % 10;
  const ad = `Miat Ürünü ${no}`;
  const { id } = iyi(await admin.post('/api/ilaclar', { ad, barkod, alis_fiyati: 10, satis_fiyati: 20 }));
  for (const [parti_no, adet, skt] of partiler) {
    iyi(await eczaci.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet, parti_no, skt: '2099-01-01' }), 200);
    db.prepare("UPDATE ilac_partileri SET skt = ? WHERE ilac_id = ? AND parti_no = ? AND skt = '2099-01-01'").run(skt, id, parti_no);
  }
  return { id, barkod, ad };
}
const kod = (u, parti, skt) => `010${u.barkod}21MS${++seri}${GS}17${skt.slice(2).replaceAll('-', '')}10${parti}`;
const govde = (u, adet, ek = {}) => ({ kalemler: [{ ilac_id: u.id, adet }], odeme_tipi: 'nakit', ...ek });
const sat = (u, adet, ek = {}, c = kasiyer) => c.post('/api/satislar', govde(u, adet, ek));
const cevrimdisi = (u, adet, ek = {}) => sat(u, adet, { yerel_aktarim_id: randomUUID(), cevrimdisi_tutari_kurus: adet * 2000, ...ek });
const stok = (u) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(u.id).stok;
const partiler = (u) => Object.fromEntries(db.prepare('SELECT parti_no, SUM(miktar) AS n FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1 GROUP BY parti_no').all(u.id).map((p) => [p.parti_no, p.n]));
const satisSayisi = () => db.prepare('SELECT COUNT(*) AS n FROM satislar').get().n;
const seriler = (u) => db.prepare('SELECT tip FROM karekod_hareketleri WHERE ilac_id = ? ORDER BY id').all(u.id).map((r) => r.tip);
const gorevler = (u, baslik) => db.prepare('SELECT aciklama FROM gorevler WHERE baslik = ?').all(`${baslik}: ${u.ad}`);
const oneri = async (u) => iyi(await kasiyer.post('/api/oneriler/sepet', { ilac_ids: [u.id] }), 200)[0];

test('öneri miadı geçmiş partiyi vermez; yalnız geçmiş parti kaldıysa bunu söyler', async () => {
  const u = await urun([['A', 5, DUN], ['B', 3, IKI_AY]]);
  const k = await oneri(u);
  assert.deepEqual([k.once_parti.parti_no, k.once_parti.kalan_gun, k.once_parti.miktar, k.gecmis_parti], ['B', 60, 3, null]);
  const yalniz = await oneri(await urun([['A', 5, DUN]]));
  assert.equal(yalniz.once_parti, null);
  assert.deepEqual(yalniz.gecmis_parti, { parti_no: 'A', skt: DUN, miktar: 5 });
  const sonGun = await oneri(await urun([['S', 2, BUGUN]]));
  assert.deepEqual([sonGun.once_parti.parti_no, sonGun.once_parti.kalan_gun], ['S', 0]);
});

test('miadı geçmiş kutunun karekodu hiçbir yetkiyle satılmaz; stok ve satış değişmez', async () => {
  const u = await urun([['A', 5, DUN], ['B', 3, IKI_AY]]);
  const once = satisSayisi();
  for (const c of [kasiyer, eczaci, admin]) {
    const r = await sat(u, 1, { karekodlar: [kod(u, 'A', DUN)] }, c);
    assert.deepEqual([r.status, r.data.kod], [409, 'skt_gecmis'], JSON.stringify(r.data));
    assert.ok(r.data.error.includes(DUN.split('-').reverse().join('.')), r.data.error);
  }
  // Eski telefon yalnız parti numarası gönderir; seri numarası olmayan kutunun tarihi parti satırında gelir
  assert.equal((await sat(u, 1, { okutulan_partiler: [{ ilac_id: u.id, parti_no: 'a' }] })).data.kod, 'skt_gecmis');
  assert.equal((await sat(u, 1, { okutulan_partiler: [{ ilac_id: u.id, parti_no: '', skt: DUN }] })).data.kod, 'skt_gecmis');
  // Kutunun tarihi geçerli ama kayıttaki partisi geçmiş
  assert.equal((await sat(u, 1, { karekodlar: [kod(u, 'A', IKI_AY)] })).data.kod, 'skt_gecmis');
  assert.equal(satisSayisi(), once);
  assert.equal(stok(u), 8);
  assert.deepEqual(partiler(u), { A: 5, B: 3 });
  assert.deepEqual(seriler(u), []);
  // Düz barkod geçerli partiden satılmaya devam eder
  iyi(await sat(u, 1));
  assert.deepEqual(partiler(u), { A: 5, B: 2 });
});

test('miadı bugün dolan kutu satılır', async () => {
  const u = await urun([['S', 2, BUGUN]]);
  iyi(await sat(u, 1, { karekodlar: [kod(u, 'S', BUGUN)] }));
  assert.deepEqual(partiler(u), { S: 1 });
});

test('aynı parti numarası iki tarihle kayıtlıysa geçerli olandan düşer', async () => {
  const u = await urun([['A', 5, DUN], ['A', 2, IKI_AY]]);
  iyi(await sat(u, 1, { okutulan_partiler: [{ ilac_id: u.id, parti_no: 'A' }] }));
  assert.deepEqual(db.prepare('SELECT miktar FROM ilac_partileri WHERE ilac_id = ? ORDER BY skt').all(u.id).map((p) => p.miktar), [5, 1]);
});

test('çevrimdışı satılmış miadı geçmiş kutu kaydedilir, kendi partisinden düşer, uyarı ve görev bırakır', async () => {
  const u = await urun([['A', 5, DUN], ['B', 3, IKI_AY]]);
  const s = iyi(await cevrimdisi(u, 1, { karekodlar: [kod(u, 'A', DUN)], okutulan_partiler: [{ ilac_id: u.id, parti_no: 'A' }] }));
  assert.equal(stok(u), 7);
  assert.deepEqual(partiler(u), { A: 4, B: 3 });
  assert.deepEqual(s.uyarilar.map((x) => x.tur), ['miat_gecmis']);
  assert.equal(gorevler(u, 'Tarihi geçmiş kutu satılmış').length, 1);
});

test('çevrimdışı düz barkod satışı stokta yalnız geçmiş parti kalsa da kaybolmaz', async () => {
  const u = await urun([['A', 5, DUN]]);
  assert.equal((await sat(u, 1)).status, 400);
  const s = iyi(await cevrimdisi(u, 2));
  assert.deepEqual([stok(u), partiler(u)], [3, { A: 3 }]);
  assert.deepEqual(s.uyarilar.map((x) => x.tur), ['miat_gecmis']);
  // Partisiz stok geçerlidir: geçmiş partiye dokunulmaz
  const p = await urun([['A', 2, DUN]]);
  iyi(await eczaci.post(`/api/ilaclar/${p.id}/stok`, { tip: 'giris', adet: 1 }), 200);
  assert.deepEqual(iyi(await cevrimdisi(p, 1)).uyarilar, []);
  assert.equal(partiler(p).A, 2);
});

test('son gününde satılıp ertesi gün gönderilen çevrimdışı satış uyarı bırakmaz', async () => {
  const u = await urun([['A', 5, DUN]]);
  const s = iyi(await cevrimdisi(u, 1, { karekodlar: [kod(u, 'A', DUN)], cevrimdisi_gunu: DUN }));
  assert.deepEqual(s.uyarilar, []);
  assert.deepEqual(partiler(u), { A: 4 });
  // Gelecek gün geçersizdir: bugüne göre bakılır
  assert.equal(iyi(await cevrimdisi(u, 1, { karekodlar: [kod(u, 'A', DUN)], cevrimdisi_gunu: yerelGun(1) })).uyarilar.length, 1);
});

test('karekodlar ile okutulan_partiler birlikte gelince kutu stokta, partide ve defterde bir kez sayılır', async () => {
  const u = await urun([['ERKEN', 5, IKI_AY], ['GEC', 5, yerelGun(90)]]);
  // 2 kutu: biri okutuldu (GEC), öbürü okutulmadı ve miadı en yakın partiden düşer
  iyi(await sat(u, 2, { karekodlar: [kod(u, 'GEC', yerelGun(90))], okutulan_partiler: [{ ilac_id: u.id, parti_no: 'GEC' }] }));
  assert.deepEqual([stok(u), partiler(u), seriler(u)], [8, { ERKEN: 4, GEC: 4 }, ['satis']]);
  // Aynı partiden biri karekodlu biri serisiz iki kutu: ikisi de GEC partisinden
  iyi(await sat(u, 3, { karekodlar: [kod(u, 'GEC', yerelGun(90))], okutulan_partiler: [{ ilac_id: u.id, parti_no: 'GEC' }, { ilac_id: u.id, parti_no: 'gec ' }] }));
  assert.deepEqual([stok(u), partiler(u), seriler(u)], [5, { ERKEN: 3, GEC: 2 }, ['satis', 'satis']]);
  // Eski sürümün kuyruğu: karekod yok, yalnız parti
  iyi(await cevrimdisi(u, 1, { okutulan_partiler: [{ ilac_id: u.id, parti_no: 'GEC' }] }));
  assert.deepEqual([partiler(u), seriler(u).length], [{ ERKEN: 3, GEC: 1 }, 2]);
});

test('telefondan satılan seri ikinci kez satılmaz; iade ve iptal sonrası yeniden satılır', async () => {
  const u = await urun([['B', 3, IKI_AY]]);
  const k = kod(u, 'B', IKI_AY);
  const ek = { karekodlar: [k], okutulan_partiler: [{ ilac_id: u.id, parti_no: 'B' }] };
  const ilk = iyi(await sat(u, 1, ek));
  assert.equal((await sat(u, 1, ek)).status, 409);
  const iade = (karekodlar) => eczaci.post('/api/iadeler', { satis_id: ilk.id, kalemler: [{ satis_kalem_id: ilk.kalemler[0].id, adet: 1 }], karekodlar });
  assert.equal((await iade([])).data.karekod_gerekli, true);
  iyi(await iade([k]));
  const ikinci = iyi(await sat(u, 1, ek));
  iyi(await admin.post(`/api/iadeler/iptal/${ikinci.id}`, { neden: 'Yanlış satış' }));
  iyi(await sat(u, 1, ek));
  assert.deepEqual([stok(u), partiler(u), seriler(u)], [2, { B: 2 }, ['satis', 'iade', 'satis', 'iade', 'satis']]);
});

test('çevrimdışı satışta daha önce satılmış ya da ürünle eşleşmeyen seri satışı düşürmez; deftere ikinci kez yazılmaz', async () => {
  const u = await urun([['B', 4, IKI_AY]]);
  const baska = await urun([['B', 1, IKI_AY]]);
  const k = kod(u, 'B', IKI_AY);
  iyi(await sat(u, 1, { karekodlar: [k] }));
  const s = iyi(await cevrimdisi(u, 2, { karekodlar: [k, kod(baska, 'B', IKI_AY)] }));
  assert.deepEqual(s.uyarilar.map((x) => x.tur), ['karekod', 'karekod']);
  assert.deepEqual([stok(u), partiler(u), seriler(u)], [1, { B: 1 }, ['satis']]);
  assert.equal(gorevler(u, 'Satılan kutunun karekodunu kontrol edin').length, 1);
});
