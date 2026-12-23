// Müşterinin borcu her ekranda aynı: ödeme planı özeti, Veresiye ekranı ve muhasebedeki "Veresiye alacağı".
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const app = require('../server/app');
const { yerelGun } = require('../server/zaman');

let sunucu;
let admin;
let sube;
let sube2;
let no = 0;
const gun = yerelGun();
const kr = (n) => Math.round(n * 100);
const iyi = (r) => { assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.data)}`); return r.data; };

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  sube2 = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme ikinci şube')").run().lastInsertRowid);
});
beforeEach(() => app.locals.apiSinirlayici.sifirla());
after(() => sunucu.kapat());

const musteri = async () => iyi(await admin.post('/api/musteriler', { ad_soyad: `Deneme Borçlu ${++no}` })).id;
const satir = (id, tip, tutar, subeId = sube) =>
  db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, odeme_tipi, aciklama, tarih) VALUES (?, ?, ?, ?, ?, 'Deneme', datetime('now', '-40 days'))")
    .run(id, subeId, tip, tutar, tip === 'tahsilat' ? 'nakit' : null);
async function borclu(tutar) {
  const id = await musteri();
  satir(id, 'borc', tutar);
  return id;
}
async function urun(fiyat) {
  const { id } = iyi(await admin.post('/api/ilaclar', { ad: `Deneme Ürün ${++no}`, satis_fiyati: fiyat }));
  iyi(await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 50 }));
  return id;
}
const veresiyeSat = async (id, fiyat, adet = 1) =>
  iyi(await admin.post('/api/satislar', { musteri_id: id, odeme_tipi: 'veresiye', kalemler: [{ ilac_id: await urun(fiyat), adet }] }));
const iptal = async (satis) => iyi(await admin.post(`/api/iadeler/iptal/${satis.id}`, { neden: 'Yanlış kayıt' }));
const iade = async (satis, adet) => iyi(await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: [{ satis_kalem_id: satis.kalemler[0].id, adet }] }));
const planYap = async (id, ek = {}) => iyi(await admin.post(`/api/veresiye/${id}/plan`, { taksit_sayisi: 3, ilk_vade: gun, ...ek }));
const ode = async (id, tutar) => iyi(await admin.post(`/api/veresiye/${id}/tahsilat`, { tutar, odeme_tipi: 'nakit' }));
const cek = async (id, tutar) => iyi(await admin.post('/api/cek-senet', { tur: 'cek', yon: 'alinan', taraf: 'Deneme', tutar, vade_tarihi: yerelGun(30), musteri_id: id })).id;
const durum = async (id, d) => iyi(await admin.put(`/api/cek-senet/${id}/durum`, { durum: d }));
const alacak = async () => iyi(await admin.get(`/api/muhasebe/ozet?baslangic=${gun}&bitis=${gun}`)).veresiye_alacagi;
// [ödenen, plan kalanı, borç]
async function oku(id) {
  const h = iyi(await admin.get(`/api/veresiye/${id}`));
  return [h.plan.odenen, h.plan.kalan, h.bakiye];
}

test('plandan sonraki veresiye satışın iptali ya da iadesi planı ödenmiş göstermez, geciken taksit kaybolmaz', async () => {
  const id = await borclu(900);
  const plan = await planYap(id);
  db.prepare("UPDATE odeme_plani_taksitleri SET vade = '2020-01-01' WHERE plan_id = ? AND sira = 1").run(plan.id);
  const geciken = async () => {
    const m = iyi(await admin.get('/api/veresiye')).musteriler.find((x) => x.id === id);
    const p = iyi(await admin.get('/api/veresiye/planlar')).planlar.find((x) => x.musteri_id === id);
    assert.deepEqual([m.plan.geciken_tutar, m.plan.kalan], [p.geciken_tutar, p.kalan]);
    return [p.geciken_taksit, p.geciken_tutar];
  };
  const bildirim = async () => iyi(await admin.get('/api/bildirim-merkezi?taze=1')).ogeler.find((o) => o.kod === 'taksit_gecikmis')?.sayi;
  const once = await bildirim();
  await iptal(await veresiyeSat(id, 300));
  assert.deepEqual([await oku(id), await geciken(), await bildirim()], [[0, 900, 900], [1, 300], once]);
  await iade(await veresiyeSat(id, 150, 2), 2);
  assert.deepEqual([await oku(id), await geciken(), await bildirim()], [[0, 900, 900], [1, 300], once]);
  await ode(id, 300);
  assert.deepEqual([await oku(id), await geciken()], [[300, 600, 600], [0, 0]]);
});

test('plandan önce alınan malın kısmi iadesi ve iptali planın kalanını düşürür', async () => {
  const id = await musteri();
  const eski = await veresiyeSat(id, 100, 3);
  const yanlis = await veresiyeSat(id, 200);
  await planYap(id);
  await iade(eski, 1);
  assert.deepEqual(await oku(id), [100, 400, 400]);
  await iptal(yanlis);
  assert.deepEqual(await oku(id), [300, 200, 200]);
  await iade(eski, 2);
  assert.deepEqual(await oku(id), [500, 0, 0]);
});

test('yeniden portföye alınan çek yeni ödeme değildir: plan çekten sonra', async () => {
  const id = await borclu(1000);
  const c = await cek(id, 400);
  await planYap(id);
  assert.deepEqual(await oku(id), [0, 600, 600]);
  for (let i = 0; i < 2; i++) {
    await durum(c, 'karsiliksiz');
    assert.deepEqual(await oku(id), [0, 600, 1000]);
    await durum(c, 'portfoyde');
    assert.deepEqual(await oku(id), [0, 600, 600]);
  }
  await ode(id, 150);
  assert.deepEqual(await oku(id), [150, 450, 450]);
});

test('karşılıksız çekin yerine nakit ödenir; çek sonradan geçerli olursa nakit plana sayılır', async () => {
  const id = await borclu(1000);
  const c = await cek(id, 400);
  await planYap(id);
  await durum(c, 'karsiliksiz');
  await ode(id, 400);
  assert.deepEqual(await oku(id), [0, 600, 600]);
  await durum(c, 'portfoyde');
  assert.deepEqual(await oku(id), [400, 200, 200]);
});

test('plan çek karşılıksızken yapılırsa ya da çek plandan sonra alınırsa çek ödemedir', async () => {
  const id = await borclu(1000);
  const c = await cek(id, 400);
  await durum(c, 'karsiliksiz');
  await planYap(id);
  assert.deepEqual(await oku(id), [0, 1000, 1000]);
  await durum(c, 'portfoyde');
  assert.deepEqual(await oku(id), [400, 600, 600]);
  await durum(c, 'karsiliksiz');
  assert.deepEqual(await oku(id), [0, 1000, 1000]);

  const d = await borclu(300);
  await planYap(d);
  const e = await cek(d, 100);
  for (const [yeni, beklenen] of [['karsiliksiz', [0, 300, 300]], ['portfoyde', [100, 200, 200]], ['karsiliksiz', [0, 300, 300]], ['portfoyde', [100, 200, 200]]]) {
    await durum(e, yeni);
    assert.deepEqual(await oku(d), beklenen);
  }
});

test('plandan önceki yanlış tahsilat geri alınıp doğrusu girilince plan ödenmiş görünmez', async () => {
  const id = await borclu(1000);
  const t = await ode(id, 400);
  await planYap(id);
  iyi(await admin.post(`/api/veresiye/tahsilat/${t.id}/geri-al`, {}));
  assert.deepEqual(await oku(id), [0, 600, 1000]);
  await ode(id, 400);
  assert.deepEqual(await oku(id), [0, 600, 600]);
});

test('yeniden portföye alınan çek bekleme gününü ve 30 gün uyarısını sıfırlamaz', async () => {
  const id = await borclu(1000);
  const c = await cek(id, 400);
  db.prepare("UPDATE cari_hareketler SET tarih = datetime('now', '-35 days') WHERE cek_senet_id = ?").run(c);
  const bekleyen = async () => iyi(await admin.get('/api/veresiye')).musteriler.find((m) => m.id === id).bekleyen_gun;
  const uyari = async () => iyi(await admin.get('/api/bildirim-merkezi?taze=1')).ogeler.find((o) => o.kod === 'veresiye_gecikmis')?.sayi;
  assert.equal(await bekleyen(), 35);
  const once = await uyari();
  await durum(c, 'karsiliksiz');
  await durum(c, 'portfoyde');
  assert.deepEqual([await bekleyen(), await uyari()], [35, once]);
});

test('muhasebedeki veresiye alacağı müşteri müşteri toplanır; bir müşterinin alacağı ötekinin borcunu azaltmaz', async () => {
  const once = await alacak();
  const ekranOnce = iyi(await admin.get('/api/veresiye')).ozet.toplam_alacak;
  assert.equal(once, ekranOnce);
  const a = await borclu(500);
  satir(await musteri(), 'tahsilat', 300);
  assert.equal(kr(await alacak()) - kr(once), 50000);
  const ekran = async () => iyi(await admin.get('/api/veresiye')).ozet.toplam_alacak;
  assert.equal(await alacak(), await ekran());
  await planYap(a);
  assert.equal(kr((await oku(a))[1]), kr(await alacak()) - kr(once));

  // Borç bu şubede açılmış, başka şubede ödenmiş: borç yoktur
  const c = await borclu(250);
  satir(c, 'tahsilat', 100, sube2);
  assert.equal(kr(await alacak()) - kr(once), 65000);
  satir(c, 'tahsilat', 150, sube2);
  assert.equal(kr(await alacak()) - kr(once), 50000);
  assert.equal(await alacak(), await ekran());
  // Yalnız başka şubedeki borç bu şubenin muhasebesine girmez
  satir(await musteri(), 'borc', 70, sube2);
  assert.equal(kr(await alacak()) - kr(once), 50000);
  assert.equal(iyi(await admin.get(`/api/muhasebe/ozet?baslangic=${gun}&bitis=${gun}&sube_id=${sube2}`)).veresiye_alacagi, 70);
});

test('karma satış parça parça iade edilince muhasebe ve kasa kapanışı kuruşu kuruşuna aynı', async () => {
  const kasa = async (g) => {
    const o = iyi(await admin.get(`/api/kasa-kapanislari/ozet?tarih=${g}`));
    const r = iyi(await admin.get(`/api/muhasebe/kasa?baslangic=${g}&bitis=${g}`)).find((x) => x.tarih === g);
    assert.deepEqual([kr(r.beklenen_nakit), kr(r.kart)], [kr(o.nakit), kr(o.kart)]);
    return [kr(o.nakit), kr(o.kart)];
  };
  iyi(await admin.post('/api/satislar', { kalemler: [{ ilac_id: await urun(5), adet: 1 }] }));
  const once = await kasa(gun);
  const satis = iyi(await admin.post('/api/satislar', {
    kalemler: [{ ilac_id: await urun(1.01), adet: 2 }], odeme_tipi: 'karma', odemeler: [{ odeme_tipi: 'nakit', tutar: 1.01 }, { odeme_tipi: 'kredi_karti', tutar: 1.01 }]
  }));
  const ilk = await iade(satis, 1);
  await kasa(gun);
  await iade(satis, 1);
  assert.deepEqual(await kasa(gun), once);
  // İlk iade önceki günde: ikinci günün payı yine öncekinin devamıdır
  db.prepare("UPDATE iadeler SET tarih = datetime(tarih, '-1 day') WHERE id = ?").run(ilk.id);
  await kasa(gun);
  await kasa(yerelGun(-1));
});
