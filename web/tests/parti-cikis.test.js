// Kutu hangi partiden çıktıysa kayıtta da o partiden düşer: okutulan emanet, sayım eksiği, partisiz çıkışlar. Veriler sentetiktir.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const GS = '\x1d';
const GLN = '8680000000001';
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

const iyi = (r, kod = 200) => {
  assert.equal(r.status, kod, JSON.stringify(r.data));
  return r.data;
};
// partiler: { 'PARTİ': adet }; ilk yazılanın miadı en yakındır
async function urun(partiler) {
  const govde = `86990001${String(++no).padStart(4, '0')}`;
  const barkod = govde + (10 - [...govde].reduce((t, r, i) => t + r * (i % 2 ? 3 : 1), 0) % 10) % 10;
  const { id } = iyi(await admin.post('/api/ilaclar', { ad: `Parti Ürünü ${no}`, barkod, alis_fiyati: 10, satis_fiyati: 20 }), 201);
  let yil = 2030;
  for (const [parti_no, adet] of Object.entries(partiler)) iyi(await eczaci.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet, parti_no, skt: `${yil++}-01-01` }));
  return { id, barkod };
}
const kod = (u, parti, yil = 30) => `010${u.barkod}21PC${++seri}${GS}17${yil}0101${GS}10${parti}`;
const kodlar = (u, parti, adet) => Array.from({ length: adet }, () => kod(u, parti));
const cagir = async (u, parti_no) => iyi(await eczaci.post('/api/kalite/geri-cagirmalar', { ilac_id: u.id, parti_no }), 201);
const ver = (u, karekodlar, ek = {}) => eczaci.post('/api/emanetler', {
  yon: 'verilen', karsi_eczane: 'Komşu Eczane', karsi_gln: GLN, ilac_id: u.id, adet: karekodlar.length, karekodlar, ...ek
});
const don = async (e, govde) => iyi(await eczaci.post(`/api/emanetler/${e.id}/kismi-kapat`, govde));
const partiyiGuncelle = (u, parti, kume) => db.prepare(`UPDATE ilac_partileri SET ${kume} WHERE ilac_id = ? AND parti_no = ?`).run(u.id, parti);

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

async function say(u, { karekodlar, adet, sonra }) {
  const { id } = iyi(await admin.post('/api/sayimlar', {}), 201);
  if (adet !== undefined) iyi(await admin.put(`/api/sayimlar/${id}/kalemler`, { ilac_id: u.id, sayilan: adet }));
  if (karekodlar) iyi(await admin.put(`/api/sayimlar/${id}/karekod`, { karekodlar }));
  if (sonra) await sonra();
  iyi(await admin.post(`/api/sayimlar/${id}/tamamla`, { skt_incelendi: true }));
  return id;
}

test('okutulan emanet kutusu kendi partisinden düşer ve oraya döner; kısmi iadede de dağılım kaymaz', async () => {
  const u = await urun({ A: 5, B: 5 });
  const kutular = [kod(u, 'B', 31), kod(u, 'B', 31), kod(u, 'A')];
  const e = iyi(await ver(u, kutular), 201);
  assert.deepEqual(dagilim(u), { A: 4, B: 3 });
  assert.equal((await don(e, { karekodlar: [kutular[1]] })).kalan, 2);
  assert.deepEqual(dagilim(u), { A: 4, B: 4 });
  // Aynı kutu yeniden okutulursa stok değişmez
  await don(e, { karekodlar: [kutular[1]] });
  assert.deepEqual(dagilim(u), { A: 4, B: 4 });
  assert.equal((await don(e, { karekodlar: [kutular[0], kutular[2]] })).durum, 'kapandi');
  assert.deepEqual(dagilim(u), { A: 5, B: 5 });
  assert.deepEqual(db.prepare('SELECT giris_miktari AS g FROM ilac_partileri WHERE ilac_id = ? ORDER BY id').all(u.id).map((p) => p.g), [5, 5]);
});

test('parti no harf farkıyla ya da başka SKT ile kayıtlıysa kutu yine o partiden çıkar ve ona döner', async () => {
  const u = await urun({ A: 2, B1: 2 });
  const kutu = kod(u, 'b1', 35);
  const e = iyi(await ver(u, [kutu]), 201);
  assert.deepEqual(dagilim(u), { A: 2, B1: 1 });
  await don(e, { karekodlar: [kutu] });
  assert.deepEqual(dagilim(u), { A: 2, B1: 2 });
});

test('karışık emanet: okutulan kutu kendi partisinden, okutulmayan miadı en yakın partiden çıkar; ikisi de geri döner', async () => {
  const u = await urun({ A: 3, B: 3 });
  const kutu = kod(u, 'B', 31);
  const e = iyi(await ver(u, [kutu], { adet: 3, karekodsuz_kalan: true }), 201);
  assert.deepEqual(dagilim(u), { A: 1, B: 2 });
  await don(e, { adet: 1 });
  assert.deepEqual(dagilim(u), { A: 2, B: 2 });
  await don(e, { karekodlar: [kutu], adet: 1 });
  assert.deepEqual(dagilim(u), { A: 3, B: 3 });
});

test('partisi kayıtta olmayan kutu bugünkü gibi miadı en yakın partiden düşer; başka kutunun partisini tüketmez', async () => {
  const u = await urun({ A: 1, B: 2 });
  const kutular = [kod(u, 'YOK'), kod(u, 'A')];
  const e = iyi(await ver(u, kutular), 201);
  assert.deepEqual(dagilim(u), { A: 0, B: 1 });
  await don(e, { karekodlar: kutular });
  assert.deepEqual(dagilim(u), { A: 1, B: 1, YOK: 1 });
});

test('emanetteyken biten partiye kutu döner; adı değişen ya da silinen parti yeniden açılır, toplam stoğa eşit kalır', async () => {
  const u = await urun({ A: 1, B: 2 });
  const kutular = kodlar(u, 'B', 2);
  const e = iyi(await ver(u, kutular), 201);
  assert.deepEqual(dagilim(u), { A: 1, B: 0 });
  await don(e, { karekodlar: [kutular[0]] });
  assert.deepEqual(dagilim(u), { A: 1, B: 1 });
  partiyiGuncelle(u, 'B', "parti_no = 'YENI'");
  await don(e, { karekodlar: [kutular[1]] });
  assert.deepEqual(dagilim(u), { A: 1, YENI: 1, B: 1 });

  const v = await urun({ A: 1, B: 1 });
  const kutu = kod(v, 'B', 31);
  const f = iyi(await ver(v, [kutu]), 201);
  db.prepare("DELETE FROM ilac_partileri WHERE ilac_id = ? AND parti_no = 'B'").run(v.id);
  await don(f, { karekodlar: [kutu] });
  assert.deepEqual(dagilim(v), { A: 1, B: 1 });
});

test('güncellemeden önce başka partiden düşülmüş emanet: iade ve yeni çıkışlarda toplam tutar, parti eksiye düşmez', async () => {
  const u = await urun({ A: 1, B: 1 });
  const kutu = kod(u, 'B', 31);
  const e = iyi(await ver(u, [kutu]), 201);
  // Eski sürümün yazdığı durum: B'den verilen kutu A'dan düşülmüş
  partiyiGuncelle(u, 'A', 'miktar = 0');
  partiyiGuncelle(u, 'B', 'miktar = 1');
  await don(e, { karekodlar: [kutu] });
  assert.deepEqual(dagilim(u), { A: 0, B: 2 });
  assert.equal(db.prepare("SELECT giris_miktari AS g FROM ilac_partileri WHERE ilac_id = ? AND parti_no = 'B'").get(u.id).g, 2);
  // Raftaki A kutusunun kaydı bitmiş: okutulunca eldeki partiden düşer
  const f = iyi(await ver(u, [kod(u, 'A'), kutu]), 201);
  assert.deepEqual(dagilim(u), { A: 0, B: 0 });
  await don(f, { karekodlar: [kutu] });
  assert.deepEqual(dagilim(u), { A: 0, B: 1 });
});

test('okutulan kutu geri çağrılan partidense yine reddedilir; sağlam partiden okutulan yalnız kendi partisini düşer', async () => {
  const u = await urun({ A: 3, B: 2, C: 2 });
  await cagir(u, 'A');
  assert.equal((await ver(u, [kod(u, 'a')])).data.kod, 'geri_cagirma');
  assert.deepEqual(dagilim(u), { A: 3, B: 2, C: 2 });
  iyi(await ver(u, [kod(u, 'C', 32)]), 201);
  assert.deepEqual(dagilim(u), { A: 3, B: 2, C: 1 });
  iyi(await ver(u, [kod(u, 'YOK')]), 201);
  assert.deepEqual(dagilim(u), { A: 3, B: 1, C: 1 });
});

test('sayım eksiği önce geri çağrılmamış partilerden, onlar bitince geri çağrılandan düşer', async () => {
  const u = await urun({ A: 5, B: 5 });
  await cagir(u, 'A');
  const id = await say(u, { adet: 9 });
  assert.deepEqual(dagilim(u), { A: 5, B: 4 });
  assert.equal((await admin.post(`/api/sayimlar/${id}/iptal`, { gerekce: 'Yanlış sayıldı' })).status, 409);
  assert.deepEqual(dagilim(u), { A: 5, B: 4 });
  await say(u, { adet: 3 });
  assert.deepEqual(dagilim(u), { A: 3, B: 0 });
  // Geri çağırma yokken sıra değişmez
  const v = await urun({ A: 5, B: 5 });
  await say(v, { adet: 9 });
  assert.deepEqual(dagilim(v), { A: 4, B: 5 });
});

test('kutuların tamamı okutularak sayıldıysa eksik çıkan parti düşer', async () => {
  const u = await urun({ A: 3, B: 2 });
  await cagir(u, 'A');
  await say(u, { karekodlar: [...kodlar(u, 'a', 2), ...kodlar(u, 'B', 2)] });
  assert.deepEqual(dagilim(u), { A: 2, B: 2 });

  // Geri çağırma olmadan da: miadı yakın A tam, B eksik; sayımdan sonra satılan kutu ayrıca düşer
  const v = await urun({ A: 3, B: 3 });
  await say(v, {
    karekodlar: [...kodlar(v, 'A', 3), ...kodlar(v, 'B', 2)],
    sonra: async () => iyi(await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: v.id, adet: 1 }], odeme_tipi: 'nakit' }), 201)
  });
  assert.deepEqual(dagilim(v), { A: 2, B: 2 });

  // Kayıtta olmayan parti partisiz stoktan sayılır
  const y = await urun({ A: 2, B: 2 });
  partiyiGuncelle(y, 'A', 'parti_no = NULL');
  await say(y, { karekodlar: [kod(y, 'BASKA'), kod(y, 'BASKA'), kod(y, 'B')] });
  assert.deepEqual(dagilim(y), { '-': 2, B: 1 });
});

test('sayım sürerken giren yeni parti eksik sayılmaz: eksik, okutulan partiden düşer', async () => {
  const u = await urun({ A: 2, B: 2 });
  await cagir(u, 'A');
  await say(u, {
    karekodlar: [kod(u, 'A'), ...kodlar(u, 'B', 2)],
    sonra: async () => iyi(await eczaci.post(`/api/ilaclar/${u.id}/stok`, { tip: 'giris', adet: 2, parti_no: 'N', skt: '2029-01-01' }))
  });
  assert.deepEqual(dagilim(u), { A: 1, B: 2, N: 2 });
});

test('kutuların bir kısmı okutulmadan sayıldıysa parti bilinmez: genel sıra uygulanır', async () => {
  const u = await urun({ A: 3, B: 3 });
  await cagir(u, 'A');
  await say(u, { adet: 3, karekodlar: kodlar(u, 'B', 2) });
  assert.deepEqual(dagilim(u), { A: 3, B: 2 });
});

test('elle stok çıkışı: parti seçilmediyse geri çağrılan parti en sona kalır, seçildiyse o partiden düşer', async () => {
  const u = await urun({ A: 2, B: 2 });
  await cagir(u, 'A');
  const cik = async (adet, ek) => iyi(await eczaci.post(`/api/ilaclar/${u.id}/stok`, { tip: 'cikis', adet, ...ek }));
  await cik(1);
  assert.deepEqual(dagilim(u), { A: 2, B: 1 });
  await cik(1, { parti_id: db.prepare("SELECT id FROM ilac_partileri WHERE ilac_id = ? AND parti_no = 'A'").get(u.id).id });
  assert.deepEqual(dagilim(u), { A: 1, B: 1 });
  await cik(2);
  assert.deepEqual(dagilim(u), { A: 0, B: 0 });
});

test('mal kabul geri alınırken partisi satılmış kutular geri çağrılmayan partiden düşer', async () => {
  const u = await urun({ A: 3, C: 3 });
  await cagir(u, 'A');
  const kabul = iyi(await eczaci.post('/api/mal-kabul', { kalemler: [{ ilac_id: u.id, adet: 2, alis_fiyati: 10, parti_no: 'G', skt: '2029-01-01' }] }), 201);
  iyi(await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: u.id, adet: 1 }], odeme_tipi: 'nakit' }), 201);
  assert.deepEqual(dagilim(u), { A: 3, C: 3, G: 1 });
  iyi(await eczaci.post(`/api/mal-kabul/${kabul.id}/geri-al`, { neden: 'Yanlış teslim' }));
  assert.deepEqual(dagilim(u), { A: 3, C: 2, G: 0 });
});

test('partisiz stok aktarımı stoğu azaltırsa önce geri çağrılmayan parti düşer; aktarım geri alınınca kutular aynı partiye döner', async () => {
  const u = await urun({ A: 3, B: 3 });
  await cagir(u, 'A');
  const r = await fetch(`${sunucu.base}/api/veri-tasima/analiz?ad=stok.csv`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() },
    body: `Barkod;Ürün Adı;Stok\n${u.barkod};Parti Ürünü ${no};5` });
  const { token } = await r.json();
  const s = iyi(await admin.post('/api/veri-tasima/aktar', { token, stok_uzerine_yaz: true, yine_de_aktar: true, islemler: [{ id: 0, tur: 'urun', eslestirme: { 0: 'barkod', 1: 'ad', 2: 'stok' } }] }));
  assert.equal(s.sonuclar[0].hata, undefined);
  assert.deepEqual(dagilim(u), { A: 3, B: 2 });
  const { id } = db.prepare('SELECT id FROM veri_aktarimlari ORDER BY id DESC LIMIT 1').get();
  require('../server/veriTasima').aktarimiGeriAl(id, 1);
  assert.deepEqual(dagilim(u), { A: 3, B: 3 });
});

test('şubeler arası transfer ve okutulmadan satış geri çağrılan partiyi atlar; çıkan kutular geri alınınca aynı partiye döner', async () => {
  const u = await urun({ A: 3, B: 3, C: 3 });
  await cagir(u, 'A');
  const t = iyi(await admin.post('/api/transferler', { hedef_sube_id: 2, kalemler: [{ ilac_id: u.id, adet: 4 }] }), 201);
  assert.deepEqual(dagilim(u), { A: 3, B: 0, C: 2 });
  iyi(await admin.post(`/api/transferler/${t.id}/iptal`, {}));
  assert.deepEqual(dagilim(u), { A: 3, B: 3, C: 3 });
  const satis = iyi(await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: u.id, adet: 4 }], odeme_tipi: 'nakit' }), 201);
  assert.deepEqual(dagilim(u), { A: 3, B: 0, C: 2 });
  iyi(await admin.post(`/api/iadeler/iptal/${satis.id}`, { neden: 'Yanlış satış' }), 201);
  assert.deepEqual(dagilim(u), { A: 3, B: 3, C: 3 });
});
