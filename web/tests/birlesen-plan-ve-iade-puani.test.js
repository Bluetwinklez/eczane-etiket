// Kart birleştirildikten sonra eski tahsilat geri alınınca ödeme planı; ürünün reçete durumu değişince iadede puan
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let s;
let admin;
before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
});
after(() => s.kapat());

const hesap = async (id) => (await admin.get(`/api/veresiye/${id}`)).data;
const plan = async (id) => {
  const { plan: p } = await hesap(id);
  return { odenen: p.odenen, kalan: p.kalan, taksit: p.taksitler.map((t) => t.kalan) };
};
async function musteri(ad, borc = 0) {
  const id = (await admin.post('/api/musteriler', { ad_soyad: ad })).data.id;
  if (borc) db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, 1, 'borc', ?, 'Deneme borcu')").run(id, borc);
  return id;
}
async function tahsil(id, tutar) {
  const r = await admin.post(`/api/veresiye/${id}/tahsilat`, { tutar, odeme_tipi: 'nakit' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.id;
}
const geriAl = async (id) => assert.equal((await admin.post(`/api/veresiye/tahsilat/${id}/geri-al`, {})).status, 201);
const planYap = async (id, taksit_sayisi) => assert.equal((await admin.post(`/api/veresiye/${id}/plan`, { taksit_sayisi, ilk_vade: yerelGun() })).status, 201);
const birlestir = async (hedef, kaynak) => assert.equal((await admin.post(`/api/musteriler/${hedef}/birlestir`, { kaynak_id: kaynak })).status, 200);
async function veresiyeSatis(musteri_id, adet) {
  const r = await admin.post('/api/satislar', { musteri_id, odeme_tipi: 'veresiye', kalemler: [{ ilac_id: 9, adet }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}
const iadeEt = async (satis, ilac, adet) => {
  const r = await admin.post('/api/iadeler', { satis_id: satis.id, neden: 'Deneme iadesi', kalemler: [{ satis_kalem_id: satis.kalemler.find((k) => k.ilac_id === ilac).id, adet }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
};

for (const yon of ['planlı kart kalır', 'planlı kart taşınır']) {
  test(`birleştirmeden önceki tahsilat geri alınınca plan o kadar açılır (${yon})`, async () => {
    const planli = await musteri('Planlı Geri', 300);
    const diger = await musteri('Öbür Geri', 200);
    await planYap(planli, 3);
    const ilk = await tahsil(planli, 100);
    const kismi = await tahsil(planli, 50);
    const oburu = await tahsil(diger, 80);
    const [hedef, kaynak] = yon === 'planlı kart kalır' ? [planli, diger] : [diger, planli];
    await birlestir(hedef, kaynak);
    assert.equal((await plan(hedef)).kalan, 150);
    await geriAl(oburu);
    assert.equal((await plan(hedef)).kalan, 150, 'öbür kartın tahsilatı planı açmaz');
    await geriAl(ilk);
    assert.deepEqual(await plan(hedef), { odenen: 50, kalan: 250, taksit: [50, 100, 100] });
    await geriAl(kismi);
    assert.deepEqual(await plan(hedef), { odenen: 0, kalan: 300, taksit: [100, 100, 100] });
    assert.equal((await hesap(hedef)).bakiye, 500);
    await tahsil(hedef, 120);
    assert.deepEqual(await plan(hedef), { odenen: 120, kalan: 180, taksit: [0, 80, 100] }, 'birleştirmeden sonraki ödeme sayılır');
  });
}

test('art arda birleştirmede her kartın eski ödemesi dışarıda kalır, planın kendi tahsilatı geri alınabilir', async () => {
  const a = await musteri('Zincir A', 300);
  const b = await musteri('Zincir B', 200);
  const c = await musteri('Zincir C', 200);
  await planYap(a, 3);
  const kendi = await tahsil(a, 100);
  await tahsil(b, 40);
  await tahsil(c, 70);
  await birlestir(b, a);
  const sonraki = await tahsil(b, 30);
  await birlestir(c, b);
  assert.deepEqual(await plan(c), { odenen: 130, kalan: 170, taksit: [0, 70, 100] });
  await geriAl(sonraki);
  await geriAl(kendi);
  assert.deepEqual(await plan(c), { odenen: 0, kalan: 300, taksit: [100, 100, 100] });
});

test('bitmiş plan birleştirmeden sonra tahsilatı geri alınınca yeniden açılır; öbür kartın ödemesi yerini doldurmaz', async () => {
  for (const planliKalir of [true, false]) {
    const planli = await musteri('Bitmiş Planlı', 100);
    const diger = await musteri('Plansız Ödemeli', 200);
    await planYap(planli, 2);
    const odeme = await tahsil(planli, 100);
    await tahsil(diger, 90);
    const [hedef, kaynak] = planliKalir ? [planli, diger] : [diger, planli];
    await birlestir(hedef, kaynak);
    await geriAl(odeme);
    assert.deepEqual(await plan(hedef), { odenen: 0, kalan: 100, taksit: [50, 50] });
  }
});

test('öbür kartın bitmiş planı, açık planın kendi ödemesini üstüne almaz', async () => {
  const eski = await musteri('Bitmiş Eski', 100);
  const acik = await musteri('Açık Yeni', 200);
  await planYap(eski, 2);
  await planYap(acik, 2);
  const kendi = await tahsil(acik, 60);
  const oburu = await tahsil(eski, 100);
  await birlestir(eski, acik);
  assert.deepEqual(await plan(eski), { odenen: 60, kalan: 140, taksit: [40, 100] });
  await geriAl(oburu);
  assert.deepEqual(await plan(eski), { odenen: 60, kalan: 140, taksit: [40, 100] });
  await geriAl(kendi);
  assert.deepEqual(await plan(eski), { odenen: 0, kalan: 200, taksit: [100, 100] });
});

test('birleştirmeden sonra öbür kartın ve plandan sonraki satışın iadesi yalnız kendi borcunu kapatır', async () => {
  const a = await musteri('İadeli Planlı');
  const b = await musteri('İadeli Öbür');
  const planliSatis = await veresiyeSatis(a, 2); // 62 TL
  await planYap(a, 2);
  const sonraki = await veresiyeSatis(a, 1);
  const oburu = await veresiyeSatis(b, 2);
  await tahsil(b, 10);
  await birlestir(a, b);
  await iadeEt(sonraki, 9, 1);
  await iadeEt(oburu, 9, 1);
  assert.deepEqual(await plan(a), { odenen: 0, kalan: 62, taksit: [31, 31] });
  await iadeEt(planliSatis, 9, 1);
  assert.deepEqual(await plan(a), { odenen: 31, kalan: 31, taksit: [0, 31] });
});

test('öbür kartın birleştirmeden önceki çeki karşılıksız çıkıp yeniden portföye alınınca plan ödenmiş sayılmaz', async () => {
  const a = await musteri('Çekli Planlı', 300);
  const b = await musteri('Çekli Öbür', 200);
  await planYap(a, 3);
  const cek = await admin.post('/api/cek-senet', { tur: 'cek', yon: 'alinan', tutar: 80, vade_tarihi: yerelGun(30), taraf: 'Deneme Keşideci', musteri_id: b });
  assert.equal(cek.status, 201, JSON.stringify(cek.data));
  await birlestir(a, b);
  for (const durum of ['karsiliksiz', 'portfoyde']) {
    const r = await admin.put(`/api/cek-senet/${cek.data.id}/durum`, { durum });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  assert.equal((await hesap(a)).bakiye, 420);
  assert.deepEqual(await plan(a), { odenen: 0, kalan: 300, taksit: [100, 100, 100] });
});

test('plan ve plana sayılmayan hareketler yedekten aynen döner', async () => {
  const Y = require('../server/yedek');
  const a = await musteri('Yedekli Planlı', 300);
  const b = await musteri('Yedekli Öbür', 200);
  await planYap(a, 3);
  const kendi = await tahsil(a, 100);
  await tahsil(b, 80);
  await birlestir(a, b);
  const { tablolar, ayarlar } = JSON.parse(JSON.stringify(Y.yedekVerisi()));
  assert.ok(tablolar.odeme_plani_disi_hareketler.length);
  Y.geriYukle(tablolar, ayarlar);
  admin = await girisliIstemci(s.base, 'admin');
  assert.deepEqual(await plan(a), { odenen: 100, kalan: 200, taksit: [0, 100, 100] });
  await geriAl(kendi);
  assert.deepEqual(await plan(a), { odenen: 0, kalan: 300, taksit: [100, 100, 100] });
});

// ---- İadede puan: satış anındaki reçete durumu ----
const receteli = (ilac, deger) => db.prepare('UPDATE ilaclar SET receteli = ? WHERE id = ?').run(deger, ilac);
const puan = async (m) => (await admin.get(`/api/musteriler/${m}`)).data.puan;
// Talcid (9, reçetesiz) 31 TL x 3 = 93 puan; Augmentin (3, reçeteli) x 2 puan kazandırmaz
async function puanliSatis(ad) {
  const m = await musteri(ad);
  const satis = (await admin.post('/api/satislar', { musteri_id: m, kalemler: [{ ilac_id: 9, adet: 3 }, { ilac_id: 3, adet: 2 }] })).data;
  assert.equal(satis.kazanilan_puan, 93);
  return { m, satis };
}
async function iadeSirasi({ m, satis }, sira, degistir = () => {}) {
  const kalan = [];
  for (const [i, k] of sira.entries()) {
    degistir(i);
    await iadeEt(satis, k, 1);
    kalan.push(await puan(m));
  }
  return kalan;
}
const eskiHaline = () => { receteli(9, 0); receteli(3, 1); };

test('satıştan sonra reçete durumu değişen ürünün iadesi, satışta kazandırdığı puanı geri alır', async (t) => {
  t.after(eskiHaline);
  const ikisi = await puanliSatis('Puan İkisi Değişti');
  const yalniz3 = await puanliSatis('Puan Reçetesiz Oldu');
  const yalniz9 = await puanliSatis('Puan Reçeteli Oldu');
  receteli(3, 0);
  assert.deepEqual(await iadeSirasi(yalniz3, [3, 9, 3, 9, 9]), [93, 62, 62, 31, 0]);
  receteli(9, 1);
  assert.deepEqual(await iadeSirasi(ikisi, [3, 9, 3, 9, 9]), [93, 62, 62, 31, 0]);
  receteli(3, 1);
  assert.deepEqual(await iadeSirasi(yalniz9, [3, 9, 3, 9, 9]), [93, 62, 62, 31, 0]);
});

test('satış anındaki reçete durumu satırda saklanır; satış iptali kazanılan puanın tamamını alır', async (t) => {
  t.after(eskiHaline);
  const { m, satis } = await puanliSatis('Puan İptal');
  assert.deepEqual(db.prepare('SELECT ilac_id, satista_receteli AS r FROM satis_kalemleri WHERE satis_id = ? ORDER BY id').all(satis.id).map((k) => [k.ilac_id, k.r]), [[9, 0], [3, 1]]);
  receteli(9, 1);
  receteli(3, 0);
  const r = await admin.post(`/api/iadeler/iptal/${satis.id}`, { neden: 'Yanlış satış' });
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.data));
  assert.equal(await puan(m), 0);
});

test('reçete durumu saklanmamış eski satışta ürünün bugünkü durumu kullanılır; toplam kazanılanı aşmaz, tam iade hepsini alır', async (t) => {
  t.after(eskiHaline);
  const eskit = (x) => { db.prepare('UPDATE satis_kalemleri SET satista_receteli = NULL WHERE satis_id = ?').run(x.satis.id); return x; };
  assert.deepEqual(await iadeSirasi(eskit(await puanliSatis('Eski Satış')), [3, 9, 3, 9, 9]), [93, 62, 62, 31, 0]);
  const kalan = await iadeSirasi(eskit(await puanliSatis('Eski Satış Değişen')), [9, 3, 9, 3, 9], (i) => { receteli(9, i % 2); receteli(3, (i + 1) % 2); });
  assert.ok(kalan.every((p, i) => p >= 0 && p <= (kalan[i - 1] ?? 93)), String(kalan));
  assert.equal(kalan.at(-1), 0);
});
