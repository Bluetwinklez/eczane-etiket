const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { db, baseDb, dbContext } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const { bitisTahminleri } = require('../server/adayListeleri');
const { sureHesapla, ozetle } = require('../server/kronikTakvim');
const agirIs = require('../server/agirIs');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

let sunucu, admin, kasiyer, sube;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
});
after(async () => { await sunucu.kapat(); await agirIs.kapat(); });

function fikstur(kutuGun = null, izin = 0) {
  const musteri = db.prepare('INSERT INTO musteriler (ad_soyad, telefon, ileti_izni) VALUES (?, ?, ?)').run('Sentetik Takvim Hastası', '05550000000', izin).lastInsertRowid;
  const ilac = db.prepare('INSERT INTO ilaclar (ad, kutu_gun) VALUES (?, ?)').run('Sentetik Takvim Ürünü', kutuGun).lastInsertRowid;
  return { musteri_id: musteri, ilac_id: ilac };
}
function alis(f, gun, adet = 1, subeId = sube) {
  const satis = db.prepare('INSERT INTO satislar (musteri_id, sube_id, tarih) VALUES (?, ?, ?)').run(f.musteri_id, subeId, `${gun} 10:00:00`).lastInsertRowid;
  const kalem = db.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, ?, ?, 0, 0)').run(satis, f.ilac_id, 'Sentetik Takvim Ürünü', adet).lastInsertRowid;
  return { satis, kalem };
}
function iade(alisKaydi, f, adet, subeId = sube) {
  const id = db.prepare("INSERT INTO iadeler (satis_id, sube_id, toplam_tutar, odeme_tipi) VALUES (?, ?, 0, 'nakit')").run(alisKaydi.satis, subeId).lastInsertRowid;
  db.prepare('INSERT INTO iade_kalemleri (iade_id, satis_kalem_id, ilac_id, ilac_adi, adet, tutar) VALUES (?, ?, ?, ?, ?, 0)').run(id, alisKaydi.kalem, f.ilac_id, 'Sentetik Takvim Ürünü', adet);
}
const satir = (f, bugun = yerelGun()) => bitisTahminleri(db, sube, { takvim: true, bugun, musteriId: f.musteri_id, ilacId: f.ilac_id })[0];
const takip = (f, ek) => admin.post('/api/hatirlatmalar/takvim/takip', { ...f, ...ek });

test('doz, kutu günü ve üç alımlı aralık sırası; eksik veriden süre uydurulmaz', () => {
  assert.deepEqual(sureHesapla({ gunluk_birim: 2, kutu_birim: 30, kutu_gun: 40, adet: 2 }), { gun: 30, yontem: 'doz' });
  assert.deepEqual(sureHesapla({ kutu_gun: 20, adet: 2 }), { gun: 40, yontem: 'kutu günü' });
  assert.equal(sureHesapla({ adet: 1, alim_sayisi: 2, ilk_alim: '2026-01-01', son_alim: '2026-02-01' }), null);
  assert.deepEqual(sureHesapla({ adet: 1, alim_sayisi: 3, ilk_alim: '2026-01-01', son_alim: '2026-03-02' }), { gun: 30, yontem: 'alış aralığından tahmin' });
});

test('varsayılan düzenli kapsam tek alış gününü dışlar; iki gün veya kayıtlı doz yeterlidir ve özet aynı kapsamı izler', async () => {
  const f = fikstur(30);
  alis(f, yerelGun(-29));
  const oku = async (q = '') => (await admin.get('/api/hatirlatmalar/takvim' + q)).data;
  let duzenli = await oku();
  const tumu = await oku('?kapsam=tumu');
  assert.equal(duzenli.kapsam, 'duzenli');
  assert.ok(!duzenli.liste.some((r) => r.musteri_id === f.musteri_id));
  assert.equal(tumu.liste.find((r) => r.musteri_id === f.musteri_id).alim_sayisi, 1);
  assert.equal(tumu.ozet.bu_hafta_hasta, duzenli.ozet.bu_hafta_hasta + 1);
  assert.equal(tumu.gunler[1].ilac, duzenli.gunler[1].ilac + 1);
  alis(f, yerelGun(-29));
  assert.ok(!(await oku()).liste.some((r) => r.musteri_id === f.musteri_id), 'aynı gün iki alış düzenli sayılmaz');
  assert.equal((await takip(f, { islem: 'doz', gunluk_birim: 2, kutu_birim: 30 })).status, 200);
  duzenli = await oku();
  assert.ok(duzenli.liste.some((r) => r.musteri_id === f.musteri_id && r.tahmin_yontemi === 'doz'));
  const ikiGun = fikstur(30); alis(ikiGun, yerelGun(-59)); alis(ikiGun, yerelGun(-29));
  duzenli = await oku();
  assert.ok(duzenli.liste.some((r) => r.musteri_id === ikiGun.musteri_id && r.alim_sayisi === 2));
  assert.ok(duzenli.gunler[1].ilac > 0);
});

test('en az üç ayrı net alım gününün aritmetik ortalaması kullanılır; aynı gün tek alımdır', () => {
  const f = fikstur();
  alis(f, '2026-01-01'); alis(f, '2026-01-21');
  assert.equal(satir(f), undefined);
  alis(f, '2026-01-21');
  assert.equal(satir(f), undefined);
  alis(f, '2026-03-02');
  const r = satir(f);
  assert.equal(r.alim_sayisi, 3);
  assert.equal(r.bitis_tarihi, '2026-04-01');
  assert.equal(r.tahmin_yontemi, 'alış aralığından tahmin');
});

test('tam iade ve iptal karşılığı iadeler aralıktan çıkar; kısmi iade net kutuyu azaltır', () => {
  const f = fikstur();
  alis(f, '2026-01-01'); alis(f, '2026-01-21');
  iade(alis(f, '2026-02-10'), f, 1);
  assert.equal(satir(f), undefined, 'tam iade üçüncü alış sayılmaz');
  alis(f, '2026-03-02');
  assert.equal(satir(f).bitis_tarihi, '2026-04-01');
  const kutulu = fikstur(10);
  const a = alis(kutulu, '2026-03-01', 3);
  iade(a, kutulu, 1);
  assert.equal(satir(kutulu).bitis_tarihi, '2026-03-21');
  iade(a, kutulu, 2);
  assert.equal(satir(kutulu), undefined);
});

test('gelmedi sınırı 7 günden fazladır ve yeni alış son tahmini yeniler', async () => {
  const f = fikstur(10);
  alis(f, yerelGun(-48));
  alis(f, yerelGun(-18));
  let data = (await admin.get('/api/hatirlatmalar/takvim')).data;
  assert.equal(data.liste.find((r) => r.musteri_id === f.musteri_id).gelmedi, true);
  assert.equal(satir(f, yerelGun(-1)).kalan_gun, -7);
  alis(f, yerelGun());
  data = (await admin.get('/api/hatirlatmalar/takvim')).data;
  assert.equal(data.liste.find((r) => r.musteri_id === f.musteri_id).gelmedi, false);
});

test('doz açıkça kaydedilir, kutu gününe öncelik verir ve temizlenebilir', async () => {
  const f = fikstur(30);
  alis(f, yerelGun(-10), 2);
  assert.equal((await takip(f, { islem: 'doz', gunluk_birim: 2, kutu_birim: 20 })).status, 200);
  assert.equal(satir(f).kalan_gun, 10);
  assert.equal(satir(f).tahmin_yontemi, 'doz');
  assert.equal((await takip(f, { islem: 'doz', gunluk_birim: null, kutu_birim: null })).status, 200);
  assert.equal(satir(f).tahmin_yontemi, 'kutu günü');
});

test('stok, rapor, tahmin ve takip sadece oturum şubesinden gelir; yönetici de başka şubeyi isteyemez', async () => {
  const f = fikstur(20);
  alis(f, yerelGun(-18));
  const diger = db.prepare('INSERT INTO subeler (ad) VALUES (?)').run('Sentetik Diğer Şube').lastInsertRowid;
  alis(f, yerelGun(-1), 5, diger);
  db.prepare('INSERT INTO ilac_stok (sube_id, ilac_id, stok) VALUES (?, ?, 77)').run(diger, f.ilac_id);
  db.prepare('INSERT INTO hasta_raporlari (sube_id, musteri_id, ilac, bitis) VALUES (?, ?, ?, ?)').run(diger, f.musteri_id, 'Sentetik Takvim Ürünü', yerelGun(100));
  let r = satir(f);
  assert.equal(r.stok, 0); assert.equal(r.kalan_gun, 2); assert.equal(r.rapor_bitisi, null);
  db.prepare('INSERT INTO hasta_raporlari (sube_id, musteri_id, ilac, bitis) VALUES (?, ?, ?, ?)').run(sube, f.musteri_id, 'SENTETİK TAKVİM ÜRÜNÜ', yerelGun(20));
  r = satir(f);
  assert.equal(r.rapor_bitisi, yerelGun(20));
  const yalnizDiger = fikstur(20); alis(yalnizDiger, yerelGun(), 1, diger);
  const yanit = await admin.get(`/api/hatirlatmalar/takvim?sube_id=${diger}`);
  assert.equal(yanit.status, 200); assert.equal(yanit.headers.get('cache-control'), 'no-store');
  assert.ok(!yanit.data.liste.some((v) => v.musteri_id === yalnizDiger.musteri_id));
  assert.equal((await takip(yalnizDiger, { islem: 'birak', sube_id: diger })).status, 404);
  assert.equal((await admin.post('/api/hatirlatmalar/ilac-bitis/gonder', { ...yalnizDiger, kanal: 'sms', takvim: true, sube_id: diger })).status, 404);
});

test('erteleme günü gelince takip geri gelir; bırakma hasta+ilaç+şube için kalıcıdır', async () => {
  const f = fikstur(30); alis(f, yerelGun(-27));
  assert.equal((await takip(f, { islem: 'ertele', gun: 3 })).status, 200);
  assert.equal(satir(f), undefined);
  assert.ok(satir(f, yerelGun(3)));
  assert.equal((await takip(f, { islem: 'birak' })).status, 200);
  alis(f, yerelGun());
  assert.equal(satir(f, yerelGun(10)), undefined);
  const digerIlac = fikstur(20); digerIlac.musteri_id = f.musteri_id;
  alis(digerIlac, yerelGun());
  assert.ok(satir(digerIlac));
});

test('izinsiz SMS ve WhatsApp reddedilir; otomatik kayıt yok; izinli dönem yalnız bir kez işaretlenir', async () => {
  const f = fikstur(30); alis(f, yerelGun(-27));
  for (const kanal of ['sms', 'whatsapp']) assert.equal((await admin.post('/api/hatirlatmalar/ilac-bitis/gonder', { ...f, kanal, takvim: true })).status, 409);
  assert.equal(satir(f).hatirlatildi, null);
  db.prepare('UPDATE musteriler SET ileti_izni = 1 WHERE id = ?').run(f.musteri_id);
  const sonuc = await Promise.all([1, 2].map(() => admin.post('/api/hatirlatmalar/ilac-bitis/gonder', { ...f, kanal: 'whatsapp', takvim: true })));
  assert.deepEqual(sonuc.map((r) => r.status).sort(), [201, 409]);
  assert.ok(satir(f).hatirlatildi);
});

test('oturumsuz erişim ve kasiyerin takip değişikliği reddedilir; bozuk gövdeler kaydedilmez', async () => {
  const f = fikstur(30); alis(f, yerelGun());
  assert.equal((await istemci(sunucu.base).get('/api/hatirlatmalar/takvim')).status, 401);
  assert.equal((await kasiyer.get('/api/hatirlatmalar/takvim')).status, 200);
  assert.equal((await kasiyer.post('/api/hatirlatmalar/takvim/takip', { ...f, islem: 'birak' })).status, 403);
  for (const ek of [{ islem: 'ertele', gun: 0 }, { islem: 'ertele', gun: 366 }, { islem: 'ertele', gun: 1.5 }, { islem: 'doz', gunluk_birim: '2', kutu_birim: 20 }, { islem: 'doz', gunluk_birim: 0, kutu_birim: 20 }, { islem: 'doz', gunluk_birim: 2, kutu_birim: 2.5 }, { islem: 'bilinmeyen' }]) {
    assert.equal((await takip(f, ek)).status, 400);
  }
  assert.equal((await admin.post('/api/hatirlatmalar/takvim/takip', [])).status, 400);
});

test('KPI hasta tekilleştirmesi, 7 günlük pencere ve önceki takvim ayı sınırları doğrudur', () => {
  const liste = [
    { musteri_id: 1, ilac_id: 1, kalan_gun: 0, stok: 0, bitis_tarihi: '2026-03-15' },
    { musteri_id: 1, ilac_id: 2, kalan_gun: 6, stok: 3, bitis_tarihi: '2026-03-21' },
    { musteri_id: 2, ilac_id: 1, kalan_gun: 7, stok: 0, bitis_tarihi: '2026-03-22' },
    { musteri_id: 3, ilac_id: 3, kalan_gun: -20, stok: 2, bitis_tarihi: '2026-02-23' },
    { musteri_id: 3, ilac_id: 4, kalan_gun: -21, stok: 2, bitis_tarihi: '2026-02-22' },
    { musteri_id: 4, ilac_id: 5, kalan_gun: -60, stok: 2, bitis_tarihi: '2026-01-14' }
  ];
  assert.deepEqual(ozetle(liste, '2026-03-15', [{ musteri_id: 1 }, { musteri_id: 1 }]), { bu_hafta_hasta: 1, bu_hafta_ilac: 2, stokta_olmayan: 1, bugun_hatirlatilan: 1, gecen_ay_gelmeyen: 1 });
});

test('hasta adı işlem günlüğüne yazılmaz; takip yedeğe ve KVKK kopyasına girer, anonimleştirmede temizlenir', async () => {
  const f = fikstur(30); alis(f, yerelGun(-27));
  assert.equal((await takip(f, { islem: 'doz', gunluk_birim: 2, kutu_birim: 30, ad_soyad: 'Sentetik Gizli Ad' })).status, 200);
  const kayit = db.prepare("SELECT detay FROM islem_kayitlari WHERE yol = '/api/hatirlatmalar/takvim/takip' ORDER BY id DESC LIMIT 1").get();
  assert.equal(kayit.detay, null);
  const kvkk = require('../server/kvkk');
  const musteri = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(f.musteri_id);
  assert.equal(kvkk.musteriVerisi(musteri).ilac_takipleri.length, 1);
  const yedek = require('../server/yedek').yedekVerisi();
  assert.ok(yedek.tablolar.ilac_takipleri.some((r) => r.musteri_id === f.musteri_id));
  assert.equal(kvkk.anonimlestir([f.musteri_id]), 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ilac_takipleri WHERE sube_id = ? AND musteri_id = ?').get(sube, f.musteri_id).n, 0);
  assert.equal(satir(f), undefined);
});

test('işçi dosya veritabanında aynı sonucu üretir; API okumayı işçiye gönderir, günler stok eksikliğini taşır', async (t) => {
  const f = fikstur(30); alis(f, yerelGun(-59)); alis(f, yerelGun(-29));
  const orijinal = agirIs.calistir;
  const cagrilar = [];
  t.mock.method(agirIs, 'calistir', (...a) => { cagrilar.push(a); return orijinal(...a); });
  const api = await admin.get('/api/hatirlatmalar/takvim');
  assert.ok(cagrilar.some(([ad, veri]) => ad === 'kronikTakvim' && veri.subeId === sube));
  assert.equal(api.data.gunler.length, 7);
  assert.ok(api.data.gunler[1].stoksuz > 0);
  assert.deepEqual(api.data.liste.map((r) => r.bitis_tarihi), api.data.liste.map((r) => r.bitis_tarihi).sort());
  const dizin = mkdtempSync(join(tmpdir(), 'eczam-kronik-'));
  let disk;
  try {
    const yol = join(dizin, 'sentetik.db');
    baseDb.prepare('VACUUM INTO ?').run(yol);
    disk = new DatabaseSync(yol);
    const once = agirIs.durum().isciIsi;
    const sonuc = await dbContext.run(disk, () => agirIs.calistir('kronikTakvim', { subeId: sube, bugun: yerelGun() }));
    assert.equal(agirIs.durum().isciIsi, once + 1);
    assert.deepEqual(sonuc, api.data);
  } finally {
    await agirIs.kapat(); disk?.close();
    rmSync(dizin, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
});

test('eski hatırlatma şeması kayıpsız ve tekrar çalıştırılabilir biçimde şubeye taşınır', () => {
  const vt = new DatabaseSync(':memory:');
  try {
    vt.exec(`CREATE TABLE subeler(id INTEGER PRIMARY KEY); CREATE TABLE musteriler(id INTEGER PRIMARY KEY);
      CREATE TABLE ilaclar(id INTEGER PRIMARY KEY); CREATE TABLE bildirimler(id INTEGER PRIMARY KEY);
      CREATE TABLE kullanicilar(id INTEGER PRIMARY KEY, sube_id INTEGER);
      CREATE TABLE satislar(id INTEGER PRIMARY KEY, sube_id INTEGER, musteri_id INTEGER);
      CREATE TABLE satis_kalemleri(satis_id INTEGER, ilac_id INTEGER);
      CREATE TABLE ilac_hatirlatmalari(id INTEGER PRIMARY KEY, musteri_id INTEGER, ilac_id INTEGER, bitis_tarihi TEXT, bildirim_id INTEGER, kullanici_id INTEGER, tarih TEXT, UNIQUE(musteri_id, ilac_id, bitis_tarihi));
      INSERT INTO subeler VALUES(2), (3); INSERT INTO musteriler VALUES(10), (11); INSERT INTO ilaclar VALUES(20);
      INSERT INTO kullanicilar VALUES(1, 2);
      INSERT INTO ilac_hatirlatmalari VALUES(1, 10, 20, '2026-01-01', NULL, 1, '2025-12-31');
      INSERT INTO ilac_hatirlatmalari VALUES(2, 11, 20, '2026-01-01', NULL, NULL, '2025-12-31');
      BEGIN;`);
    require('../server/kronikTakvimSema').kur(vt); vt.exec('COMMIT');
    require('../server/kronikTakvimSema').kur(vt);
    assert.equal(vt.prepare('SELECT sube_id FROM ilac_hatirlatmalari WHERE id = 1').get().sube_id, 2);
    assert.equal(vt.prepare('SELECT sube_id FROM ilac_hatirlatmalari WHERE id = 2').get().sube_id, null);
    vt.exec("INSERT INTO ilac_hatirlatmalari (sube_id, musteri_id, ilac_id, bitis_tarihi) VALUES (3, 10, 20, '2026-01-01')");
    assert.equal(vt.prepare('SELECT COUNT(*) AS n FROM ilac_hatirlatmalari').get().n, 3);
  } finally { vt.close(); }
});
