// Satış önerileri geri çağrılan partiyi vermez; aynı etken madde yazan ürün eşdeğer sayılmaz. Veriler sentetiktir.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

const YIRMI = yerelGun(20);
const KIRK = yerelGun(40);
const YUZ = yerelGun(100);
let sunucu, eczaci, kasiyer;
let no = 0;

before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
beforeEach(() => require('../server/app').locals.apiSinirlayici.sifirla());
after(() => sunucu.kapat());

// partiler: [parti no, adet, skt]
function urun(partiler, { fiyat = 100, madde = null } = {}) {
  const ad = `Sentetik Öneri ${++no}`;
  const id = Number(db.prepare('INSERT INTO ilaclar (ad, etken_madde, alis_fiyati, satis_fiyati) VALUES (?, ?, 10, ?)').run(ad, madde, fiyat).lastInsertRowid);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?)').run(id, partiler.reduce((t, p) => t + p[1], 0));
  for (const [parti, adet, skt] of partiler) {
    db.prepare('INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, 1, ?, ?, ?, ?)').run(id, parti, skt, adet, adet);
  }
  return { id, ad };
}
const cagir = (u, parti) => Number(db.prepare('INSERT INTO geri_cagirmalar (sube_id, ilac_id, parti_no, gozden_gecirildi) VALUES (1, ?, ?, 1)').run(u.id, parti).lastInsertRowid);
const kapat = (id) => db.prepare("UPDATE geri_cagirmalar SET durum = 'kapandi' WHERE id = ?").run(id);
const kartlar = async (...urunler) => (await kasiyer.post('/api/oneriler/sepet', { ilac_ids: urunler.map((u) => u.id) })).data;
const listede = async (u) => (await eczaci.get('/api/oneriler')).data.skt_indirim.filter((x) => x.ilac_id === u.id).map((x) => x.parti_no);

test('tek satılabilir stok geri çağrılmışsa parti, indirim ve alternatif çıkar, ayırın denir; kayıt kapanınca geri gelir', async () => {
  const tablet = urun([['T1', 5, '2099-01-01']], { madde: 'sentetikmadde' });
  const damla = urun([['PTEST', 30, YIRMI]], { fiyat: 60, madde: 'sentetikmadde' });

  let [kart] = await kartlar(tablet);
  // 20 gün kaldı: %30 indirim, 60 * 0,7 = 42
  assert.deepEqual([kart.alternatif.ilac_id, kart.alternatif.kalan_gun, kart.alternatif.indirimli_fiyat], [damla.id, 20, 42]);

  const kayit = cagir(damla, 'ptest');
  assert.deepEqual(await kartlar(tablet), [], 'geri çağrılan parti alternatif olmaz');
  [kart] = await kartlar(damla);
  assert.deepEqual([kart.once_parti, kart.indirim, kart.gecmis_parti, kart.cagrilan], [null, null, null, { parti_no: 'PTEST' }]);
  assert.deepEqual(await listede(damla), [], 'akıllı öneriler indirim önermez');
  const satis = await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: damla.id, adet: 1 }], odeme_tipi: 'nakit' });
  assert.equal(satis.status, 409, 'satış da aynı kutuyu reddeder');

  kapat(kayit);
  [kart] = await kartlar(damla);
  assert.deepEqual([kart.once_parti.parti_no, kart.indirim.yuzde, kart.cagrilan], ['PTEST', 30, null]);
  assert.deepEqual(await listede(damla), ['PTEST']);
});

test('iki partiden biri geri çağrılmışsa öbür parti önerilir', async () => {
  const u = urun([['KOTU', 4, YIRMI], ['IYI', 3, YUZ]]);
  cagir(u, 'KOTU');
  const [kart] = await kartlar(u);
  assert.deepEqual([kart.once_parti.parti_no, kart.once_parti.kalan_gun, kart.once_parti.miktar, kart.cagrilan], ['IYI', 100, 3, null]);
  // 100 gün kaldı: %10 indirim, fazla yalnız sağlam partinin 3 kutusu
  assert.deepEqual([kart.indirim.yuzde, kart.indirim.fazla], [10, 3]);
  assert.deepEqual(await listede(u), [], '90 günlük listede geri çağrılan parti yok');
});

test('geçmiş parti dışında yalnız geri çağrılan parti kaldıysa ayırın denir; geçmiş parti listede kalır', async () => {
  const u = urun([['ESKI', 2, yerelGun(-1)], ['CGR', 3, KIRK]]);
  cagir(u, 'CGR');
  const [kart] = await kartlar(u);
  assert.deepEqual([kart.once_parti, kart.indirim, kart.cagrilan], [null, null, { parti_no: 'CGR' }]);
  assert.deepEqual(await listede(u), ['ESKI']);
});

test('miat bildirimi, stok analizi ve birlikte önerin listesi geri çağrılan kutuyu satmayı söylemez', async () => {
  const sayi = async () => (await kasiyer.get('/api/bildirim-merkezi?taze=1')).data.ogeler.find((o) => o.kod === 'skt_yakin')?.sayi || 0;
  const once = await sayi();
  const u = urun([['YAKIN', 2, YIRMI]]);
  assert.equal(await sayi(), once + 1);
  cagir(u, 'YAKIN');
  assert.equal(await sayi(), once);

  const analiz = (await eczaci.get('/api/stok-analizi')).data.skt.find((x) => x.ilac_id === u.id);
  assert.equal(analiz.oneri, 'Geri çağrılan parti: ayırın, satmayın');

  const voltaren = db.prepare("SELECT id FROM ilaclar WHERE ad LIKE 'Voltaren%'").get();
  const bandaj = urun([['BND', 5, '2099-01-01']]);
  db.prepare("UPDATE ilaclar SET ad = 'Elastik Bandaj 10cm', arama_metni = 'elastik bandaj 10cm' WHERE id = ?").run(bandaj.id);
  const birlikte = async () => (await kasiyer.post('/api/urun-rehberi/sepet', { ilac_ids: [voltaren.id] })).data[0]
    .oneriler.flatMap((o) => o.urunler.map((x) => x.id));
  assert.ok((await birlikte()).includes(bandaj.id));
  cagir(bandaj, 'BND');
  assert.ok(!(await birlikte()).includes(bandaj.id));
});

test('reçete kontrolünün SKT uyarısı geri çağrılan partiyi "önce bu verilir" diye göstermez', async () => {
  const u = urun([['RKOTU', 4, yerelGun(5)], ['RIYI', 3, YIRMI]]);
  cagir(u, 'RKOTU');
  const uyarilar = async () => (await eczaci.post('/api/recete-kontrol', { kalemler: [{ ilac_id: u.id }] })).data.skt_uyarilari.map((x) => x.parti_no);
  assert.deepEqual(await uyarilar(), ['RIYI']);
  cagir(u, 'RIYI');
  assert.deepEqual(await uyarilar(), []);
});

test('aynı etken madde listesi satılamayan ürünü söyler; satılabilir kutu satışın kuralıyla sayılır', async () => {
  const madde = { madde: 'listemaddesi' };
  const asil = urun([['AS', 1, '2099-01-01']], madde);
  const saglam = urun([['S1', 4, '2099-01-01']], madde);
  // 2 geri çağrılan + 1 geçmiş + 3 sağlam = 6 stok, satılabilir 3
  const karisik = urun([['K1', 2, YUZ], ['K2', 1, yerelGun(-1)], ['K3', 3, YUZ]], madde);
  const cagrilan = urun([['C1', 5, YUZ]], madde);
  const gecmis = urun([['G1', 2, yerelGun(-1)]], madde);
  const bos = urun([], madde);
  cagir(karisik, 'K1');
  cagir(cagrilan, 'C1');

  const liste = (await kasiyer.get(`/api/ilaclar/${asil.id}/muadiller`)).data;
  const gor = (u) => { const x = liste.find((r) => r.id === u.id); return [x.stok, x.satilabilir, x.engel]; };
  assert.deepEqual(gor(saglam), [4, 4, null]);
  assert.deepEqual(gor(karisik), [6, 3, null]);
  assert.deepEqual(gor(cagrilan), [5, 0, 'geri_cagirma']);
  assert.deepEqual(gor(gecmis), [2, 0, 'skt_gecmis']);
  assert.deepEqual(gor(bos), [0, 0, null]);

  const yanit = (await eczaci.post('/api/asistan', { pencere: true, mesajlar: [{ rol: 'kullanici', metin: `${asil.ad} muadili var mı` }] })).data;
  const metin = JSON.stringify(yanit);
  assert.match(metin, /Geri çağrılan parti: ayırın, satmayın/);
  assert.match(metin, /Yalnız tarihi geçmiş kutu var: satmayın/);
  assert.match(metin, /Doz ve biçimi karşılaştırın/);
});
