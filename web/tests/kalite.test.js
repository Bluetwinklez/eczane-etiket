const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { TABLO_SIRASI } = require('../server/yedek');

let sunucu;
let admin;
let kasiyer;
const stok = (ilacId) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(ilacId).stok;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

test('yedek tüm veri tablolarını kapsar (oturum, ayar, işlem kaydı ve yeniden indirilebilen TİTCK listesi hariç)', () => {
  const tablolar = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
  // ilac_arama_fts: ilaclar.arama_metni'nden tetikleyicilerle üretilen arama dizini; geri yüklemede yeniden dolar.
  // satis_ozet_*: ham defterden türetilen gölge özet; geri yüklemede yeniden kurulur
  const eksik = tablolar.filter((t) => !TABLO_SIRASI.includes(t) && !['ayarlar', 'oturumlar', 'islem_kayitlari', 'titck_ilaclar'].includes(t) &&
    !t.startsWith('sgk_') && !t.startsWith('satis_ozet_') && t !== 'ilac_arama_fts' && !t.startsWith('ilac_arama_fts_'));
  assert.deepEqual(eksik, []);
});

test('İTS sabah ayarı, koşusu ve farkı yedekten ilişkileriyle geri yüklenir', () => {
  const { yedekVerisi, geriYukle } = require('../server/yedek');
  const sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  db.prepare('INSERT INTO its_sabah_ayar (sube_id, acik, saat, liste, liste_tarihi) VALUES (?, 1, ?, ?, ?)')
    .run(sube, '08:15', '[["9900000000001",2]]', '2026-12-01T07:00:00.000Z');
  const id = Number(db.prepare(`INSERT INTO its_sabah_kosular (sube_id, gun, baslama, durum, yeni, toplam)
    VALUES (?, '2026-12-01', '2026-12-01T08:15:00.000Z', 'tamam', 1, 1)`).run(sube).lastInsertRowid);
  db.prepare(`INSERT INTO its_sabah_farklar (kosu_id, sube_id, gtin, ilac_adi, kontrollu, its_adet, sistem_adet, fark, durum, ilk_gun, yas, neden, link)
    VALUES (?, ?, '9900000000001', 'Sentetik yedek ürünü', 0, 2, 1, 1, 'yeni', '2026-12-01', 0, 'Neden bulunamadı', '#its?sekme=esitleme')`).run(id, sube);
  const yedek = yedekVerisi();
  db.prepare('DELETE FROM its_sabah_farklar WHERE sube_id = ?').run(sube);
  db.prepare('DELETE FROM its_sabah_kosular WHERE sube_id = ?').run(sube);
  db.prepare('DELETE FROM its_sabah_ayar WHERE sube_id = ?').run(sube);
  geriYukle(yedek.tablolar, yedek.ayarlar);
  for (const tablo of ['its_sabah_ayar', 'its_sabah_kosular', 'its_sabah_farklar']) {
    assert.deepEqual(db.prepare(`SELECT * FROM ${tablo} WHERE sube_id = ?`).all(sube), yedek.tablolar[tablo].filter((r) => r.sube_id === sube));
  }
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('soğuk zincir: aralık dışı ölçüm işaretlenir ve bildirim merkezine düşer', async () => {
  assert.equal((await kasiyer.post('/api/kalite/sicaklik', { sicaklik: 'abc' })).status, 400);
  assert.equal((await kasiyer.post('/api/kalite/sicaklik', { sicaklik: '' })).status, 400);
  const normal = (await kasiyer.post('/api/kalite/sicaklik', { sicaklik: 4.5 })).data;
  assert.equal(normal.aralik_disi, 0);
  const sicak = (await kasiyer.post('/api/kalite/sicaklik', { sicaklik: 11, dolap: 'Aşı dolabı' })).data;
  assert.equal(sicak.aralik_disi, 1);
  const r = (await kasiyer.get('/api/kalite/sicaklik')).data;
  assert.equal(r.ozet.olcum, 2);
  assert.equal(r.ozet.aralik_disi, 1);
  assert.equal(r.ozet.en_yuksek, 11);
  const zil = (await kasiyer.get('/api/bildirim-merkezi')).data;
  const ogeler = zil.ogeler || zil;
  assert.ok(ogeler.some((o) => o.kod === 'sicaklik_aralik_disi'));
});

test('geri çağırma: partiden kime satıldığını bulur, kalan stoğu çeker', async () => {
  const ilac = (await admin.post('/api/ilaclar', { ad: 'Test Şurup', satis_fiyati: 50, stok: 10, parti_no: 'GC-1' })).data;
  const musteri = (await admin.post('/api/musteriler', { ad_soyad: 'Ali Veli', telefon: '05550000000' })).data;
  await kasiyer.post('/api/satislar', { musteri_id: musteri.id, kalemler: [{ ilac_id: ilac.id, adet: 3 }] });
  assert.equal((await kasiyer.get(`/api/kalite/geri-cagirma/sorgu?ilac_id=${ilac.id}&parti_no=GC-1`)).status, 403);

  const sorgu = (await admin.get(`/api/kalite/geri-cagirma/sorgu?ilac_id=${ilac.id}&parti_no=GC-1`)).data;
  assert.equal(sorgu.satislar.length, 1);
  assert.equal(sorgu.satislar[0].musteri_adi, 'Ali Veli');
  assert.equal(sorgu.satislar[0].adet, 3);
  assert.equal(sorgu.partiler[0].miktar, 7);

  assert.equal((await admin.post('/api/kalite/geri-cagirmalar', { ilac_id: ilac.id, parti_no: 'YOK' })).status, 404);
  // Aciklama yazi olmali ve 500 karakteri asmamali: bozuk girdi "beklenmeyen hata" vermez, kayit ve stok degismez
  for (const aciklama of [{ a: 1 }, ['x'], 5, 'y'.repeat(501)]) {
    const r = await admin.post('/api/kalite/geri-cagirmalar', { ilac_id: ilac.id, parti_no: 'GC-1', stoktan_cek: true, aciklama });
    assert.equal(r.status, 400, JSON.stringify(aciklama).slice(0, 30));
  }
  assert.equal(stok(ilac.id), 7);
  assert.equal((await admin.get('/api/kalite/geri-cagirmalar')).data.length, 0);
  const g = (await admin.post('/api/kalite/geri-cagirmalar', { ilac_id: ilac.id, parti_no: 'GC-1', stoktan_cek: true, aciklama: 'TİTCK' })).data;
  assert.equal(g.stoktan_cekilen, 7);
  assert.equal(g.etkilenen_satis, 1);
  assert.equal(stok(ilac.id), 0);
  assert.equal((await admin.get('/api/kalite/geri-cagirmalar')).data.length, 1);
});

test('imha: seçilen partiden stok düşer, tutanak PDF üretilir', async () => {
  const ilac = (await admin.post('/api/ilaclar', { ad: 'Miadı Geçmiş Krem', satis_fiyati: 40, alis_fiyati: 25, stok: 6, parti_no: 'IM-1', skt: '2020-01-01' })).data;
  const aday = (await admin.get('/api/kalite/imha-adaylari')).data.find((a) => a.ilac_id === ilac.id);
  assert.equal(aday.skt_gecmis, 1);
  assert.equal((await admin.post('/api/kalite/imhalar', { kalemler: [{ parti_id: aday.parti_id, adet: 99 }], yontem: 'lisansli_firma' })).status, 400);
  assert.equal((await admin.post('/api/kalite/imhalar', { kalemler: [{ parti_id: aday.parti_id, adet: 1 }], yontem: 'yak' })).status, 400);
  const im = (await admin.post('/api/kalite/imhalar', { kalemler: [{ parti_id: aday.parti_id, adet: 4 }], yontem: 'lisansli_firma', tanik: 'Ayşe Demir' })).data;
  assert.equal(im.toplam_adet, 4);
  assert.equal(im.toplam_maliyet, 100);
  assert.equal(stok(ilac.id), 2);
  const tut = (await admin.get(`/api/kalite/imhalar/${im.id}/tutanak`)).data;
  assert.equal(tut.kalemler[0].parti_no, 'IM-1');
  const pdf = await fetch(sunucu.base + `/api/kalite/imhalar/${im.id}/tutanak?format=pdf`, { headers: { Cookie: admin.cerez() } });
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
});

test('sensör belirteci, tekrar güvenliği, günlük özet ve eşik bildirimi', async () => {
  const app = require('../server/app');
  const { db } = require('../server/db');
  const push = [];
  app.locals.sogukZincirPush = async (tur, secenek) => push.push({ tur, ...secenek });
  const yol = '/api/kalite/sensorler';
  try {
    assert.equal((await kasiyer.post(yol, { ad: 'Soğuk dolap' })).status, 403);
    assert.equal((await admin.post(yol, { ad: 'Soğuk dolap', alt_esik: 9, ust_esik: 2 })).status, 400);
    const cihaz = await admin.post(yol, { ad: 'Soğuk dolap', alt_esik: 2, ust_esik: 8 });
    assert.equal(cihaz.status, 201);
    assert.equal(cihaz.headers.get('cache-control'), 'no-store');
    const { id, belirtec } = cihaz.data;
    assert.ok(belirtec.length > 40);
    const gonder = (veri, token = belirtec) => fetch(sunucu.base + '/api/kalite/sensor', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(veri)
    });
    const simdi = Date.now();
    const veri = (sicaklik, saniye = 3) => ({ cihaz: id, sicaklik, nem: 36, zaman: new Date(simdi - saniye * 1000).toISOString() });
    assert.equal((await gonder(veri(5), 'gecersiz')).status, 401);
    assert.equal((await gonder({ ...veri(5), cihaz: id + 1 })).status, 401);
    assert.equal((await gonder({ ...veri(5), nem: 110 })).status, 400);
    assert.equal((await gonder(veri(5))).status, 201);
    assert.equal((await gonder(veri(10, 2))).status, 201);
    assert.equal((await gonder(veri(11, 1))).status, 201);
    assert.equal((await (await gonder(veri(11, 1))).json()).tekrar, true);
    assert.equal((await gonder(veri(8, 1))).status, 409);
    assert.deepEqual(push, [{ tur: 'sicaklik', sube: 1 }]);
    const { data: olcum } = await admin.get('/api/kalite/sicaklik?gun=14&limit=1');
    assert.equal(olcum.kayitlar.length, 1);
    const kayitlar = (await admin.get('/api/kalite/sicaklik?gun=14')).data.kayitlar;
    assert.equal(kayitlar.find((k) => k.sensor_id === id && k.sicaklik === 11).nem, 36);
    assert.ok(olcum.gunler.some((g) => g.max === 11));
    const csv = await admin.get('/api/kalite/sicaklik?format=csv');
    assert.match(csv.data, /Soğuk dolap.*Sensör/);
    assert.match(csv.headers.get('content-type'), /text\/csv/);
    assert.equal((await admin.get(yol)).data[0].belirtec_ozeti, undefined);
    assert.notEqual(db.prepare('SELECT belirtec_ozeti FROM sicaklik_sensorleri WHERE id = ?').get(id).belirtec_ozeti, belirtec);

    db.exec("UPDATE kullanicilar SET sube_id = 2 WHERE kullanici_adi = 'admin'");
    assert.equal((await admin.del(yol + '/' + id)).status, 404);
    db.exec("UPDATE kullanicilar SET sube_id = 1 WHERE kullanici_adi = 'admin'");
    assert.equal((await admin.del(yol + '/' + id)).status, 204);
    assert.equal((await gonder(veri(5, 0))).status, 401);
  } finally {
    delete app.locals.sogukZincirPush;
  }
});
