// Veresiye tahsilatında havale/EFT (kasaya girmez) ve yanlış tahsilatı tek adımda geri alma.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const app = require('../server/app');
const { yerelGun } = require('../server/zaman');
const { kilitAyarla } = require('../server/donemKilidi');

let sunucu;
let admin;
let eczaci;
let kasiyer;
let sube;
let no = 0;
const gun = yerelGun();
const kr = (n) => Math.round(n * 100);
const iyi = (r) => { assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const kasaOzeti = async (tarih = gun) => iyi(await admin.get(`/api/kasa-kapanislari/ozet?tarih=${tarih}`));
const kasaRaporu = async (tarih = gun) => iyi(await admin.get(`/api/muhasebe/kasa?baslangic=${tarih}&bitis=${tarih}`)).find((r) => r.tarih === tarih);
const gunSonu = () => require('../server/gunSonuOzeti').ozetOlustur(sube, gun);
const hesap = async (id) => iyi(await admin.get(`/api/veresiye/${id}`));
const geriAl = (id, istemci = eczaci, govde = {}, basliklar) => istemci.post(`/api/veresiye/tahsilat/${id}/geri-al`, govde, basliklar);
const satirSayisi = () => db.prepare('SELECT COUNT(*) AS n FROM cari_hareketler').get().n;

async function borclu(tutar = 1000) {
  const { id } = iyi(await admin.post('/api/musteriler', { ad_soyad: `Deneme Kişi ${++no}` }));
  db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama, tarih) VALUES (?, ?, 'borc', ?, 'Deneme borcu', datetime('now', '-40 days'))").run(id, sube, tutar);
  return id;
}
const tahsil = async (musteri, tutar, odeme_tipi = 'nakit') => iyi(await eczaci.post(`/api/veresiye/${musteri}/tahsilat`, { tutar, odeme_tipi })).id;
const tariheAl = (id, tarih) => db.prepare('UPDATE cari_hareketler SET tarih = ? WHERE id = ?').run(`${tarih} 09:00:00`, id);

// Kasa kapanışı, muhasebe kasa raporu ve gün sonu özeti aynı tutarları vermeli
async function uyumluKasa() {
  const [o, r, g] = [await kasaOzeti(), await kasaRaporu(), gunSonu()];
  const x = iyi(await admin.get('/api/kasa-kapanislari/x-raporu'));
  assert.deepEqual([kr(r.beklenen_nakit), kr(r.kart), kr(r.tahsilat), kr(r.tahsilat_havale), kr(r.ciro)],
    [kr(o.nakit), kr(o.kart), kr(o.tahsilat), kr(o.tahsilat_havale), kr(o.toplam)]);
  assert.deepEqual([kr(g.kasa.kart), kr(g.kasa.tahsilat), kr(g.kasa.tahsilat_havale)], [kr(o.kart), kr(o.tahsilat), kr(o.tahsilat_havale)]);
  assert.deepEqual([x.nakit, x.kart, x.tahsilat_havale], [o.nakit, o.kart, o.tahsilat_havale]);
  assert.equal(kr(o.tahsilat), kr(o.tahsilat_nakit) + kr(o.tahsilat_kart) + kr(o.tahsilat_havale));
  return o;
}

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  db.prepare('UPDATE kullanicilar SET sube_id = ?').run(sube);
  iyi(await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], odeme_tipi: 'nakit' }));
});
beforeEach(() => app.locals.apiSinirlayici.sifirla());
after(() => sunucu.kapat());

test('havale borcu düşer, kasa nakdine ve karta girmez; kapanış, muhasebe ve gün sonu aynı sonucu verir', async () => {
  const m = await borclu(100);
  const once = await uyumluKasa();
  await tahsil(m, 10.1, 'nakit');
  await tahsil(m, 20.2, 'kredi_karti');
  await tahsil(m, 30.3, 'havale');
  const sonra = await uyumluKasa();
  assert.deepEqual(['nakit', 'kart', 'tahsilat', 'tahsilat_havale', 'toplam'].map((a) => kr(sonra[a]) - kr(once[a])), [1010, 2020, 6060, 3030, 0]);
  assert.equal((await hesap(m)).bakiye, 39.4);
  assert.equal((await eczaci.post(`/api/veresiye/${m}/tahsilat`, { tutar: 1, odeme_tipi: 'cek' })).status, 400);
  const csv = (await admin.get(`/api/muhasebe/kasa?baslangic=${gun}&bitis=${gun}&format=csv`)).data;
  assert.match(csv, /havale\/EFT kısmı/);
  assert.match(require('../server/gunSonuOzeti').epostaIcerigi(gunSonu()).metin, /havale\/EFT 30,30 TL, kasaya girmez/);
  const ekstre = await (await fetch(`${sunucu.base}/api/veresiye/${m}/ekstre?bicim=yazdir`, { headers: { Cookie: admin.cerez() } })).text();
  assert.match(ekstre, /\(havale\/EFT\)/);
});

for (const [odeme, alan] of [['nakit', 'nakit'], ['kredi_karti', 'kart'], ['havale', 'tahsilat_havale']]) {
  test(`geri alma (${odeme}): ters satır yazılır, asıl satır kalır, kasa eski haline döner; ikinci kez olmaz`, async () => {
    const m = await borclu(50);
    const once = await uyumluKasa();
    const id = await tahsil(m, 12.34, odeme);
    assert.equal(kr((await uyumluKasa())[alan]) - kr(once[alan]), 1234);
    const r = await geriAl(id, eczaci, { neden: 'Yanlış tutar' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.deepEqual([r.data.bakiye, r.data.tutar], [50, 12.34]);
    const sonra = await uyumluKasa();
    for (const a of ['nakit', 'kart', 'tahsilat', 'tahsilat_havale', 'toplam']) assert.equal(kr(sonra[a]), kr(once[a]), a);
    const h = (await hesap(m)).hareketler;
    assert.deepEqual(h.map((x) => [x.tip, x.ters_hareket_id, x.bakiye]), [['borc', id, 50], ['tahsilat', null, 37.66], ['borc', null, 50]]);
    assert.equal(h[1].geri_alindi, true);
    assert.equal(h[1].geri_alinabilir, false);
    assert.match(h[0].aciklama, /geri alındı.*Yanlış tutar/);
    const satir = satirSayisi();
    const ikinci = await geriAl(id);
    assert.equal(ikinci.status, 409);
    assert.match(ikinci.data.error, /zaten geri alınmış/);
    assert.equal((await geriAl(h[0].id)).status, 404, 'ters satırın kendisi geri alınmaz');
    assert.equal(satirSayisi(), satir);
    // Ekstrede iki satır da var; dönem borcu şişmez
    const e = iyi(await admin.get(`/api/veresiye/${m}/ekstre`));
    assert.deepEqual([e.hareketler.length, e.toplam_borc, e.toplam_alacak, e.kapanis_bakiyesi], [2, 0, 0, 50]);
    const liste = iyi(await admin.get('/api/veresiye')).musteriler.find((x) => x.id === m);
    assert.equal(liste.son_tahsilat, null);
    assert.ok(liste.bekleyen_gun >= 39, 'gecikme günü ilk borçtan sayılır');
  });
}

test('dünkü tahsilat dünün kasasından düşer, bugünün kasası değişmez', async () => {
  const dun = yerelGun(-1);
  const id = await tahsil(await borclu(), 15);
  tariheAl(id, dun);
  const [dunOnce, bugunOnce] = [await kasaOzeti(dun), await kasaOzeti()];
  iyi(await geriAl(id));
  assert.equal(kr((await kasaOzeti(dun)).nakit), kr(dunOnce.nakit) - 1500);
  assert.equal((await kasaOzeti()).nakit, bugunOnce.nakit);
});

test('kasası kapanmış gün ve kilitli dönem: neden ve ne yapılacağı söylenir, kayıt değişmez', async () => {
  const m = await borclu();
  const gunler = [yerelGun(-3), yerelGun(-6)];
  const [kapali, kilitli] = [await tahsil(m, 5), await tahsil(m, 6)];
  tariheAl(kapali, gunler[0]);
  tariheAl(kilitli, gunler[1]);
  iyi(await admin.post('/api/kasa-kapanislari', { tarih: gunler[0], nakit_sayilan: 5 }));
  const satir = satirSayisi();
  const a = await geriAl(kapali);
  assert.deepEqual([a.status, a.data.kod], [409, 'kasa_kapali']);
  assert.match(a.data.error, /kasası kapatılmış.*muhasebecinizle/);
  kilitAyarla(yerelGun(-5));
  try {
    const b = await geriAl(kilitli, admin);
    assert.deepEqual([b.status, b.data.kod], [409, 'donem_kilidi']);
    assert.match(b.data.error, /dönem kilidini geri alsın/);
  } finally {
    kilitAyarla(null);
  }
  assert.equal(satirSayisi(), satir);
  assert.equal((await geriAl(kilitli, admin)).status, 201, 'kilit açılınca geri alınır');
});

test('ödeme planı: geri alınan tahsilat taksitten çıkar; plandan önceki tahsilatın geri alınması planı bozmaz', async () => {
  const m = await borclu(300);
  const eski = await tahsil(m, 60);
  iyi(await eczaci.post(`/api/veresiye/${m}/plan`, { taksit_sayisi: 3, ilk_vade: gun }));
  const plan = async () => (await hesap(m)).plan;
  const ilk = await tahsil(m, 100, 'havale');
  const son = await tahsil(m, 140);
  assert.equal((await plan()).tamamlandi, true);
  iyi(await geriAl(ilk));
  let p = await plan();
  assert.deepEqual([p.odenen, p.kalan, p.taksitler.map((t) => t.durum)], [140, 100, ['odendi', 'kismi', 'bekliyor']]);
  iyi(await geriAl(eski));
  p = await plan();
  assert.deepEqual([p.odenen, p.kalan], [140, 100]);
  iyi(await geriAl(son));
  assert.deepEqual([(await plan()).odenen, (await hesap(m)).bakiye], [0, 300]);
});

test('şube ve rol: kasiyer geri alamaz, başka şubenin eczacısı kaydı bulamaz, yönetici alır', async () => {
  const id = await tahsil(await borclu(), 20);
  assert.equal((await geriAl(id, kasiyer)).status, 403);
  const diger = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Diğer şube')").run().lastInsertRowid);
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(diger);
  try {
    assert.equal((await geriAl(id)).status, 404);
    const musteri = db.prepare('SELECT musteri_id AS m FROM cari_hareketler WHERE id = ?').get(id).m;
    assert.equal(iyi(await eczaci.get(`/api/veresiye/${musteri}`)).hareketler[0].geri_alinabilir, false);
    // Başka şubede havale bu şubenin raporuna karışmaz
    const once = await kasaOzeti();
    iyi(await eczaci.post(`/api/veresiye/${musteri}/tahsilat`, { tutar: 7, odeme_tipi: 'havale' }));
    assert.deepEqual(await kasaOzeti(), once);
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(sube);
  }
  assert.equal(iyi(await kasiyer.get('/api/veresiye/' + db.prepare('SELECT musteri_id AS m FROM cari_hareketler WHERE id = ?').get(id).m)).hareketler.some((h) => h.geri_alinabilir), false);
  assert.equal((await geriAl(id, admin)).status, 201);
});

test('aynı işlem kimliği iki kez gelirse tek ters satır yazılır; eşzamanlı iki ayrı istekten biri reddedilir', async () => {
  const m = await borclu();
  const id = await tahsil(m, 11);
  const satir = satirSayisi();
  const anahtar = { 'Idempotency-Key': 'geri-al-1' };
  const [a, b] = await Promise.all([geriAl(id, eczaci, {}, anahtar), geriAl(id, eczaci, {}, anahtar)]);
  assert.deepEqual([a.status, b.status], [201, 201]);
  assert.deepEqual(a.data, b.data);
  assert.equal(satirSayisi(), satir + 1);
  const baska = await tahsil(m, 12);
  const c = await Promise.all([geriAl(baska), geriAl(baska)]);
  assert.deepEqual(c.map((r) => r.status).sort(), [201, 409]);
  assert.equal(db.isTransaction, false);
});

test('hatalı istek, olmayan kayıt, borç satırı ve devir bakiyesi geri alınmaz', async () => {
  const m = await borclu();
  const borc = (await hesap(m)).hareketler[0].id;
  assert.equal((await geriAl(borc)).status, 404);
  assert.equal((await geriAl(999999)).status, 404);
  const id = await tahsil(m, 3);
  assert.equal((await geriAl(id, eczaci, [])).status, 400);
  assert.equal((await geriAl(id, eczaci, { neden: 'x'.repeat(201) })).status, 400);
  const devir = Number(db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama) VALUES (?, ?, 'tahsilat', 5, 'Veri taşıma: devir bakiyesi')").run(m, sube).lastInsertRowid);
  try {
    assert.equal((await geriAl(devir)).data.kod, 'devir');
  } finally {
    db.prepare('DELETE FROM cari_hareketler WHERE id = ?').run(devir);
  }
  db.prepare("UPDATE musteriler SET anonimlestirme_tarihi = datetime('now') WHERE id = ?").run(m);
  assert.equal((await geriAl(id)).data.kod, 'anonim');
});

async function ortakHesap(borclar) {
  const g = iyi(await eczaci.post('/api/musteri-gruplari', { ad: `Aile ${++no}`, tur: 'aile' }));
  const uyeler = [];
  for (const b of borclar) {
    const m = await borclu(b);
    iyi(await eczaci.put(`/api/musteri-gruplari/${g.id}/uyeler/${m}`));
    uyeler.push(m);
  }
  return { url: `/api/musteri-gruplari/${g.id}`, uyeler };
}

test('ortak hesap: havale kabul edilir, tek geri alma bütün üyelerin payını açar', async () => {
  const { url, uyeler } = await ortakHesap([30.15, 40.25]);
  const once = await uyumluKasa();
  const t = iyi(await eczaci.post(url + '/tahsilat', { tutar: 50.1, odeme_tipi: 'havale' }));
  assert.equal(t.dagitim.length, 2);
  const ara = await uyumluKasa();
  assert.deepEqual([kr(ara.nakit), kr(ara.tahsilat_havale) - kr(once.tahsilat_havale)], [kr(once.nakit), 5010]);
  const satir = (await hesap(uyeler[1])).hareketler.find((h) => h.tip === 'tahsilat');
  assert.deepEqual(satir.toplu, { adet: 2, tutar: 50.1 });
  const r = iyi(await geriAl(satir.id));
  assert.deepEqual([r.tersler.length, r.tutar], [2, 50.1]);
  assert.equal(iyi(await eczaci.get(url)).bakiye, 70.4);
  assert.deepEqual([(await hesap(uyeler[0])).bakiye, (await hesap(uyeler[1])).bakiye], [30.15, 40.25]);
  assert.equal((await geriAl(t.dagitim[0].id)).status, 409);
  assert.equal(kr((await uyumluKasa()).tahsilat), kr(once.tahsilat));
  // Geri almadan sonra yeni tahsilat yine en eski borçtan başlar
  const yeni = iyi(await eczaci.post(url + '/tahsilat', { tutar: 30.15 }));
  assert.deepEqual(yeni.dagitim.map((d) => [d.musteri_id, d.tutar]), [[uyeler[0], 30.15]]);
});

test('banka: havale tahsilatı aday olur, ortak ödeme tek havaledir; geri alınca eşleşme bekliyora döner', async () => {
  const banka = iyi(await admin.post('/api/banka/hesaplar', { ad: 'Deneme hesabı' }));
  const hareket = (tutar) => Number(db.prepare(
    "INSERT INTO banka_hareketleri (sube_id, hesap_id, tarih, aciklama, tutar, anahtar) VALUES (?, ?, ?, 'Gelen', ?, ?)"
  ).run(sube, banka.id, gun, tutar, `d${++no}`).lastInsertRowid);
  const oku = (id) => db.prepare('SELECT durum, eslesme_tip, eslesme_ref, eslesme_notu FROM banka_hareketleri WHERE id = ?').get(id);

  const m = await borclu(5000);
  const havale = await tahsil(m, 1234.56, 'havale');
  const h1 = hareket(1234.56);
  const aday = iyi(await admin.get(`/api/banka/hareketler/${h1}/adaylar`)).filter((a) => a.tip === 'veresiye_havale');
  assert.deepEqual(aday.map((a) => [a.ref, a.kesin]), [[String(havale), true]]);
  iyi(await admin.post(`/api/banka/hareketler/${h1}/eslestir`, { tip: 'veresiye_havale', ref: String(havale) }));
  assert.doesNotMatch(oku(h1).eslesme_notu, /Deneme Kişi/, 'eşleşme notunda kişi adı kalmaz');
  iyi(await admin.get(`/api/banka/hesaplar/${banka.id}/hareketler`));
  assert.equal(oku(h1).durum, 'eslesti', 'geçerli eşleşme bozulmaz');
  const r = iyi(await geriAl(havale));
  assert.equal(r.cozulen_banka_eslesmesi, 1);
  assert.deepEqual([oku(h1).durum, oku(h1).eslesme_ref], ['bekliyor', null]);
  assert.equal(iyi(await admin.get(`/api/banka/hareketler/${h1}/adaylar`)).filter((a) => a.tip === 'veresiye_havale').length, 0);

  const { url } = await ortakHesap([700.1, 800.2]);
  const t = iyi(await eczaci.post(url + '/tahsilat', { tutar: 1500.3, odeme_tipi: 'havale' }));
  const h2 = hareket(1500.3);
  assert.equal(iyi(await admin.post(`/api/banka/hesaplar/${banka.id}/otomatik`)).eslesen, 1);
  assert.deepEqual([oku(h2).eslesme_tip, oku(h2).eslesme_ref], ['veresiye_havale', String(t.dagitim[0].id)]);
  iyi(await admin.get(`/api/banka/hesaplar/${banka.id}/hareketler`));
  assert.equal(oku(h2).durum, 'eslesti');
  iyi(await geriAl(t.dagitim[1].id));
  assert.equal(oku(h2).durum, 'bekliyor');

  // Kart: günün POS toplamı artık uymuyorsa POS eşleşmesi de çözülür
  const kart = await tahsil(m, 900, 'kredi_karti');
  const h3 = hareket((await kasaRaporu()).kart);
  iyi(await admin.post(`/api/banka/hareketler/${h3}/eslestir`, { tip: 'pos', ref: gun }));
  iyi(await geriAl(kart));
  assert.equal(oku(h3).durum, 'bekliyor');
});

test('JSON yedek ters kaydı ve ortak ödeme numarasını geri getirir', async () => {
  const { url, uyeler } = await ortakHesap([10, 20]);
  const t = iyi(await eczaci.post(url + '/tahsilat', { tutar: 25 }));
  iyi(await geriAl(t.dagitim[0].id));
  const oku = () => db.prepare('SELECT * FROM cari_hareketler ORDER BY id').all().map((r) => ({ ...r }));
  const once = oku();
  assert.ok(once.some((r) => r.ters_hareket_id) && once.some((r) => r.toplu_tahsilat_no));
  const { geriYukle, TABLO_SIRASI } = require('../server/yedek');
  const tablolar = Object.fromEntries(TABLO_SIRASI.map((t) => [t, db.prepare(`SELECT * FROM ${t}`).all()]));
  geriYukle(JSON.parse(JSON.stringify(tablolar)), {});
  assert.deepEqual(oku(), once);
  // KVKK kopyasında iki satır da vardır
  const kisi = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(uyeler[0]);
  assert.deepEqual(require('../server/kvkk').musteriVerisi(kisi).cari_hareketler.map((h) => h.tip), ['borc', 'tahsilat', 'borc']);
});

test('30 sürümündeki veritabanı açılışta yeni sütunları alır, eski tahsilatlar aynen kalır', () => {
  const { execFileSync } = require('node:child_process');
  const { DatabaseSync } = require('node:sqlite');
  const { bosDiskDbOlustur } = require('./hiz-fiksturu');
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-veresiye-sema-');
  const ac = () => execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', "require('./server/db').baseDb.close()"],
    { cwd: require('node:path').join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu } });
  try {
    ac();
    let vt = new DatabaseSync(dbYolu);
    vt.exec(`DROP INDEX idx_cari_ters_hareket; DROP INDEX idx_cari_toplu_tahsilat;
      ALTER TABLE cari_hareketler DROP COLUMN ters_hareket_id; ALTER TABLE cari_hareketler DROP COLUMN toplu_tahsilat_no;
      INSERT INTO musteriler (id, ad_soyad) VALUES (9001, 'Eski Kişi');
      INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, odeme_tipi) VALUES (9001, 1, 'borc', 10, NULL), (9001, 1, 'tahsilat', 4.05, 'nakit');
      PRAGMA user_version = 30`);
    const oku = () => vt.prepare('SELECT id, tip, tutar, odeme_tipi FROM cari_hareketler WHERE musteri_id = 9001 ORDER BY id').all();
    const once = oku();
    vt.close();
    ac();
    vt = new DatabaseSync(dbYolu);
    try {
      assert.equal(vt.prepare('PRAGMA user_version').get().user_version, require('../server/db').SEMA_SURUMU);
      assert.deepEqual(oku(), once);
      assert.deepEqual({ ...vt.prepare('SELECT ters_hareket_id AS t, toplu_tahsilat_no AS n FROM cari_hareketler WHERE musteri_id = 9001 AND tip = ?').get('tahsilat') }, { t: null, n: null });
      assert.ok(vt.prepare("SELECT 1 FROM sqlite_master WHERE name = 'idx_cari_ters_hareket'").get());
    } finally {
      vt.close();
    }
  } finally {
    temizle();
  }
});
