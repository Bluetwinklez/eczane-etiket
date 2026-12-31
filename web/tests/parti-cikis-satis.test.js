// Okutulan kutunun satışı, iadesi ve iptali kendi partisinde; miadı geçmiş kutunun emaneti onayla. Veriler sentetiktir.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const medula = require('../server/kamu/medula');

const GS = '\x1d';
const GECMIS = '2020-01-01';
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
// partiler: { 'PARTİ': adet }; ilk yazılanın miadı en yakındır (2030, 2031, ...)
async function urun(partiler) {
  const govde = `86990002${String(++no).padStart(4, '0')}`;
  const barkod = govde + (10 - [...govde].reduce((t, r, i) => t + r * (i % 2 ? 3 : 1), 0) % 10) % 10;
  const ad = `Satış Parti Ürünü ${no}`;
  const { id } = iyi(await admin.post('/api/ilaclar', { ad, barkod, alis_fiyati: 10, satis_fiyati: 20 }));
  let yil = 2030;
  for (const [parti_no, adet] of Object.entries(partiler)) iyi(await eczaci.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet, parti_no, skt: `${yil++}-01-01` }), 200);
  return { id, barkod, ad };
}
const kod = (u, parti, yil = 30) => `010${u.barkod}21PS${++seri}${GS}17${yil}0101${GS}10${parti}`;
const cagir = async (u, parti_no) => iyi(await eczaci.post('/api/kalite/geri-cagirmalar', { ilac_id: u.id, parti_no }));
const etkilenen = async (u, parti) => iyi(await eczaci.get(`/api/kalite/geri-cagirma/sorgu?ilac_id=${u.id}&parti_no=${parti}`), 200).satislar.map((s) => [s.satis_id, s.adet, s.okutuldu]);
const sat = (u, adet, karekodlar, ek = {}) => kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: u.id, adet }], odeme_tipi: 'nakit', karekodlar, ...ek });
const iade = async (s, adet, karekodlar, ek = {}) => iyi(await eczaci.post('/api/iadeler', { satis_id: s.id, kalemler: [{ satis_kalem_id: s.kalemler[0].id, adet }], karekodlar, ...ek }));
const iptal = async (id) => iyi(await admin.post(`/api/iadeler/iptal/${id}`, { neden: 'Yanlış satış' }));
const eskit = (u, parti) => db.prepare('UPDATE ilac_partileri SET skt = ? WHERE ilac_id = ? AND parti_no = ?').run(GECMIS, u.id, parti);
// Güncellemeden önceki satış: B kutusu okutulmuş, stok A partisinden düşmüş
function eskiSatis(u, satisId, okutulan, dusen) {
  const kimlik = (p) => db.prepare('SELECT id FROM ilac_partileri WHERE ilac_id = ? AND parti_no = ?').get(u.id, p).id;
  db.prepare('UPDATE ilac_partileri SET miktar = miktar + 1 WHERE id = ?').run(kimlik(okutulan));
  db.prepare('UPDATE ilac_partileri SET miktar = miktar - 1 WHERE id = ?').run(kimlik(dusen));
  assert.equal(db.prepare(`UPDATE satis_kalemi_partileri SET parti_id = ? WHERE parti_id = ? AND adet = 1
    AND satis_kalem_id IN (SELECT id FROM satis_kalemleri WHERE satis_id = ?)`).run(kimlik(dusen), kimlik(okutulan), satisId).changes, 1);
}

// Parti dağılımı; her çağrıda toplamın stoğa eşit olduğu ve eksi parti bulunmadığı da denetlenir
function dagilim(u) {
  const satirlar = db.prepare('SELECT parti_no, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1 ORDER BY id').all(u.id);
  const stok = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(u.id).stok;
  assert.ok(satirlar.every((p) => p.miktar >= 0), JSON.stringify(satirlar));
  assert.equal(satirlar.reduce((t, p) => t + p.miktar, 0), stok, JSON.stringify(satirlar));
  const sonuc = {};
  for (const p of satirlar) sonuc[p.parti_no ?? '-'] = (sonuc[p.parti_no ?? '-'] || 0) + p.miktar;
  return sonuc;
}

test('okutulan kutu satışta kendi partisinden düşer; iade ve iptalde oraya döner', async () => {
  const u = await urun({ A: 5, B: 5 });
  const s = iyi(await sat(u, 1, [kod(u, 'B', 31)]));
  assert.deepEqual(dagilim(u), { A: 5, B: 4 });
  await iptal(s.id);
  assert.deepEqual(dagilim(u), { A: 5, B: 5 });
  // Parti no harf farkı ve başka SKT ile kayıtlı olsa da
  const kutu = kod(u, 'b', 36);
  const t = iyi(await sat(u, 1, [kutu]));
  assert.deepEqual(dagilim(u), { A: 5, B: 4 });
  await iade(t, 1, [kutu]);
  assert.deepEqual(dagilim(u), { A: 5, B: 5 });
});

test('bir kısmı okutulan satır: okutulanlar kendi partisinden, kalan bugünkü sırayla; kısmi iadede her kutu kendi partisine döner', async () => {
  const u = await urun({ A: 5, B: 5, C: 5 });
  const [b, c] = [kod(u, 'B', 31), kod(u, 'C', 32)];
  const s = iyi(await sat(u, 4, [c, b]));
  assert.deepEqual(dagilim(u), { A: 3, B: 4, C: 4 });
  await iade(s, 1, [b]);
  assert.deepEqual(dagilim(u), { A: 3, B: 5, C: 4 });
  await iade(s, 2, [c]);
  assert.deepEqual(dagilim(u), { A: 4, B: 5, C: 5 });
  await iade(s, 1, []);
  assert.deepEqual(dagilim(u), { A: 5, B: 5, C: 5 });
});

test('partisi kayıtta olmayan ya da bitmiş kutu bugünkü sırayla düşer ve düştüğü partiye döner', async () => {
  const u = await urun({ A: 2, B: 1 });
  const s = iyi(await sat(u, 3, [kod(u, 'YOK'), kod(u, 'B', 31), kod(u, 'B', 31)]));
  assert.deepEqual(dagilim(u), { A: 0, B: 0 });
  await iptal(s.id);
  assert.deepEqual(dagilim(u), { A: 2, B: 1 });
  assert.equal((await sat(u, 4, [kod(u, 'B', 31)])).status, 400);
});

test('miadı geçmiş ve geri çağrılan parti: bugünkü retler sürer', async () => {
  const u = await urun({ A: 2, B: 2 });
  eskit(u, 'A');
  assert.equal((await sat(u, 3, [kod(u, 'A', 20)])).status, 400);
  assert.deepEqual(dagilim(u), { A: 2, B: 2 });
  // Miadı geçmiş kutu satılmaz; çevrimdışı verilmişse kendi partisinden düşer, okutulmayan geçmişten düşmez
  assert.equal((await sat(u, 2, [kod(u, 'A', 20)])).data.kod, 'skt_gecmis');
  assert.deepEqual(dagilim(u), { A: 2, B: 2 });
  const s = iyi(await sat(u, 2, [kod(u, 'A', 20)], { yerel_aktarim_id: randomUUID(), cevrimdisi_tutari_kurus: 4000 }));
  assert.deepEqual(dagilim(u), { A: 1, B: 1 });
  await iptal(s.id);
  assert.deepEqual(dagilim(u), { A: 2, B: 2 });
  const v = await urun({ A: 2, B: 2, C: 2 });
  await cagir(v, 'A');
  assert.equal((await sat(v, 1, [kod(v, 'a')])).data.kod, 'geri_cagirma');
  const t = iyi(await sat(v, 2, [kod(v, 'C', 32)]));
  assert.deepEqual(dagilim(v), { A: 2, B: 1, C: 1 });
  await iptal(t.id);
  assert.deepEqual(dagilim(v), { A: 2, B: 2, C: 2 });
});

test('telefon satışı yalnız parti numarası gönderir: kutu o partiden düşer ve iadede oraya döner', async () => {
  const u = await urun({ A: 3, B: 3 });
  const s = iyi(await sat(u, 2, undefined, { okutulan_partiler: [{ ilac_id: u.id, parti_no: ' b' }] }));
  assert.deepEqual(dagilim(u), { A: 2, B: 2 });
  assert.deepEqual(await etkilenen(u, 'B'), [[s.id, 1, false]]);
  await iade(s, 2, undefined);
  assert.deepEqual(dagilim(u), { A: 3, B: 3 });
});

const cevrimdisi = (u, adet, partiler) => sat(u, adet, undefined, { yerel_aktarim_id: randomUUID(), cevrimdisi_tutari_kurus: adet * 2000,
  okutulan_partiler: partiler.map((parti_no) => ({ ilac_id: u.id, parti_no })) });

test('çevrimdışı satış: kutular kendi partisinden düşer; stok eksikse eksi parti oluşmaz, iade toplamı bozmaz', async () => {
  const u = await urun({ A: 2, B: 2 });
  iyi(await cevrimdisi(u, 1, ['B']));
  assert.deepEqual(dagilim(u), { A: 2, B: 1 });
  const v = await urun({ A: 1, B: 1, C: 1 });
  await cagir(v, 'A');
  const s = iyi(await cevrimdisi(v, 2, ['C', 'a']));
  assert.deepEqual(dagilim(v), { A: 0, B: 1, C: 0 });
  await iade(s, 2, undefined);
  assert.deepEqual(dagilim(v), { A: 1, B: 1, C: 1 });
  const t = iyi(await cevrimdisi(v, 5, ['C', 'C', 'C', 'B']));
  assert.deepEqual(dagilim(v), { A: 0, B: 0, C: 0 });
  await iade(t, 5, undefined);
  assert.equal(Object.values(dagilim(v)).reduce((a, b) => a + b, 0), 5);
});

const recete = (u, recete_no, adetler, karekodlar) => {
  const toplam = 20 * adetler.reduce((a, b) => a + b, 0);
  return { receteler: [{ recete_no, recete_tarihi: yerelGun(), alim_tarihi: yerelGun(), recete_turu: 'beyaz', kapsam_turu: 1, toplam, odenecek: toplam,
    katilim_payi: 0, eczane_indirimi: 0, majistral: 0, sorunlar: [], karekodlar,
    ilaclar: adetler.map((adet) => ({ barkod: u.barkod, ad: u.ad, adet, tutar: 20 * adet, raporlu: false })) }], silinen: [] };
};
const mKod = (u, parti_no, skt = '2031-01-01') => ({ gtin: '0' + u.barkod, seri_no: `PM${++seri}`, parti_no, skt });

test('Medula reçetesi: aynı ürün birden çok satırdaysa okutulan kutu bir kez düşer; satır satır iadede partiler tutar', async () => {
  const u = await urun({ A: 4, B: 4 });
  const [b1, b2] = [mKod(u, 'B'), mKod(u, 'B')];
  const { satislar: [satisId] } = medula.aktar(1, null, recete(u, 'PCSENT01', [1, 2, 1], [b1, b2]));
  assert.deepEqual(dagilim(u), { A: 2, B: 2 });
  const kalemler = db.prepare('SELECT id, adet FROM satis_kalemleri WHERE satis_id = ? ORDER BY id').all(satisId);
  const ham = (k) => `01${k.gtin}21${k.seri_no}${GS}17310101${GS}10${k.parti_no}`;
  const don = async (kalem, adet, karekodlar) => iyi(await eczaci.post('/api/iadeler', { satis_id: satisId, kalemler: [{ satis_kalem_id: kalem.id, adet }], karekodlar }));
  await don(kalemler[1], 1, [ham(b1)]);
  assert.deepEqual(dagilim(u), { A: 2, B: 3 });
  await don(kalemler[0], 1, [ham(b2)]);
  assert.deepEqual(dagilim(u), { A: 2, B: 4 });
  await don(kalemler[2], 1, []);
  await don(kalemler[1], 1, []);
  assert.deepEqual(dagilim(u), { A: 4, B: 4 });
  // Geri çağrılan kutu da satır başına yeniden sayılmaz
  await cagir(u, 'B');
  medula.aktar(1, null, recete(u, 'PCSENT02', [1, 1], [mKod(u, 'B')]));
  assert.deepEqual(dagilim(u), { A: 3, B: 3 });
  // Okutulan kutunun partisi, ilk satırdaki okutulmayan kutuya harcanmaz
  const v = await urun({ B: 1, A: 3 });
  medula.aktar(1, null, recete(v, 'PCSENT04', [1, 1], [mKod(v, 'YOK'), mKod(v, 'B', '2030-01-01')]));
  assert.deepEqual(dagilim(v), { B: 0, A: 2 });
});

test('reçeteli kasa satışında okutulan kutu kendi partisinden düşer', async () => {
  const u = await urun({ A: 2, B: 2 });
  iyi(await sat(u, 1, [kod(u, 'B', 31)], { odeme_tipi: 'sgk', sgk_recete: true, recete_no: 'PCSENT03', recete_turu: 'beyaz' }));
  assert.deepEqual(dagilim(u), { A: 2, B: 1 });
});

test('güncellemeden önceki satış: kutu stoktan gerçekten düştüğü partiye döner; parti geri çağrıldıysa kendi partisine', async () => {
  const u = await urun({ A: 3, B: 3 });
  const [b, a] = [kod(u, 'B', 31), kod(u, 'A')];
  const s = iyi(await sat(u, 1, [b]));
  eskiSatis(u, s.id, 'B', 'A');
  assert.deepEqual(dagilim(u), { A: 2, B: 3 });
  await iade(s, 1, [b]);
  assert.deepEqual(dagilim(u), { A: 3, B: 3 });
  const t = iyi(await sat(u, 1, [kod(u, 'B', 31)]));
  eskiSatis(u, t.id, 'B', 'A');
  await iptal(t.id);
  assert.deepEqual(dagilim(u), { A: 3, B: 3 });
  const c = kod(u, 'B', 31);
  const y = iyi(await sat(u, 2, [c, a]));
  eskiSatis(u, y.id, 'B', 'A');
  await cagir(u, 'B');
  await iade(y, 1, [c]);
  assert.deepEqual(dagilim(u), { A: 1, B: 4 });
  await iade(y, 1, [a]);
  assert.deepEqual(dagilim(u), { A: 2, B: 4 });
});

test('geri çağırma sorgusu eski ve yeni satışta kutunun gerçek partisini bulur', async () => {
  const u = await urun({ A: 5, B: 5 });
  const eski = iyi(await sat(u, 1, [kod(u, 'B', 31)]));
  eskiSatis(u, eski.id, 'B', 'A');
  const yeni = iyi(await sat(u, 1, [kod(u, 'B', 31)]));
  // Biri okutulan, biri okutulmayan: ikisi de A partisinden
  const karma = iyi(await sat(u, 2, [kod(u, 'A')]));
  const ayri = iyi(await sat(u, 2, [kod(u, 'B', 31)]));
  assert.deepEqual(dagilim(u), { A: 1, B: 3 });
  assert.deepEqual(await etkilenen(u, 'A'), [[ayri.id, 1, false], [karma.id, 2, true]]);
  assert.deepEqual(await etkilenen(u, 'B'), [[ayri.id, 1, true], [yeni.id, 1, true], [eski.id, 1, true]]);
});

const ver = (u, adet, karekodlar, ek = {}) => eczaci.post('/api/emanetler', { yon: 'verilen', karsi_eczane: 'Komşu', karsi_gln: '8680000000001', ilac_id: u.id, adet, karekodlar, ...ek });
const onayla = { miadi_gecmis_dahil: true };

test('miadı geçmiş kutu emanete onaysız verilmez; okutulmadan verilirken önce sağlam partiler çıkar', async () => {
  const u = await urun({ ESKI: 2, YENI: 3 });
  eskit(u, 'ESKI');
  const e = iyi(await ver(u, 2));
  assert.deepEqual(dagilim(u), { ESKI: 2, YENI: 1 });
  const r = await ver(u, 2);
  assert.equal(r.status, 409);
  assert.deepEqual(r.data, { error: `Miadı geçmemiş stok yetmiyor: ${u.ad} (miadı geçmemiş: 1, istenen: 2)`, kod: 'miadi_gecmis' });
  assert.deepEqual(dagilim(u), { ESKI: 2, YENI: 1 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM emanetler WHERE ilac_id = ?').get(u.id).n, 1);
  const f = iyi(await ver(u, 2, [], onayla));
  assert.deepEqual(dagilim(u), { ESKI: 1, YENI: 0 });
  for (const x of [f, e]) iyi(await eczaci.post(`/api/emanetler/${x.id}/kapat`, { sekil: 'urun_iade' }), 200);
  assert.deepEqual(dagilim(u), { ESKI: 2, YENI: 3 });
  // Stok yetmiyorsa onay sorulmaz
  assert.equal((await ver(u, 6)).status, 400);
});

test('okutulan miadı geçmiş kutu emanete onaysız verilmez; sağlam kutu okutulunca onay sorulmaz', async () => {
  const u = await urun({ ESKI: 2, YENI: 2 });
  eskit(u, 'ESKI');
  const kutu = kod(u, 'ESKI', 20);
  const r = await ver(u, 1, [kutu]);
  assert.equal(r.status, 409);
  assert.equal(r.data.kod, 'miadi_gecmis');
  assert.match(r.data.error, /seri PS\d+ miadı geçmiş$/);
  iyi(await ver(u, 1, [kod(u, 'YENI', 31)]));
  assert.deepEqual(dagilim(u), { ESKI: 2, YENI: 1 });
  iyi(await ver(u, 1, [kutu], onayla));
  assert.deepEqual(dagilim(u), { ESKI: 1, YENI: 1 });
  // Karışık: okutulan sağlam kutu payını alınca okutulmayana yalnız miadı geçmiş kalır
  const karisik = await ver(u, 2, [kod(u, 'YENI', 31)], { karekodsuz_kalan: true });
  assert.equal(karisik.data.kod, 'miadi_gecmis');
  // Deneme kipinde de aynı uyarı çıkar
  iyi(await admin.put('/api/kamu/its/ayar', { mod: 'deneme' }), 200);
  assert.equal((await ver(u, 1, [kod(u, 'ESKI', 20)])).data.kod, 'miadi_gecmis');
  iyi(await admin.put('/api/kamu/its/ayar', { mod: 'kapali' }), 200);
});

test('geri çağrılan parti emanette onayla da çıkmaz; ödünç alınan kutu sahibine onaysız döner', async () => {
  const u = await urun({ CAGRILAN: 2, ESKI: 1 });
  eskit(u, 'ESKI');
  await cagir(u, 'CAGRILAN');
  assert.equal((await ver(u, 1)).data.kod, 'miadi_gecmis');
  assert.equal((await ver(u, 2, [], onayla)).data.kod, 'geri_cagirma');
  iyi(await ver(u, 1, [], onayla));
  assert.deepEqual(dagilim(u), { CAGRILAN: 2, ESKI: 0 });
  const v = await urun({});
  const alinan = iyi(await eczaci.post('/api/emanetler', { yon: 'alinan', karsi_eczane: 'Komşu', ilac_id: v.id, adet: 2 }));
  db.prepare('UPDATE ilac_partileri SET skt = ? WHERE ilac_id = ?').run(GECMIS, v.id);
  iyi(await eczaci.post(`/api/emanetler/${alinan.id}/kapat`, { sekil: 'urun_iade' }), 200);
  assert.deepEqual(dagilim(v), { '-': 0 });
});

test('açılıştaki parti eşitlemesi fazlayı önce geri çağrılmayan partiden düşer', async () => {
  const u = await urun({ A: 3, B: 3 });
  await cagir(u, 'A');
  db.prepare('UPDATE ilac_stok SET stok = 5 WHERE ilac_id = ? AND sube_id = 1').run(u.id);
  require('../server/partiler').partileriEsitle();
  assert.deepEqual(dagilim(u), { A: 3, B: 2 });
});
