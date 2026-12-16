// Guvenlik denetiminde bulunan sorunlarin geri gelmemesi icin testler.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { toCsv } = require('../server/export');
const { xmlAgac } = require('../server/eFatura');

let sunucu;
let admin;
let eczaci;
let kasiyer;
let digerSube;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  digerSube = (await admin.post('/api/subeler', { ad: 'Öteki Şube', adres: 'x', telefon: '1' })).data.id;
});
after(() => sunucu.kapat());

test('baska subenin hasta raporu okunamaz ve degistirilemez', async () => {
  const musteri = (await admin.post('/api/musteriler', { ad_soyad: 'Rapor Hastası' })).data.id;
  const id = db
    .prepare("INSERT INTO hasta_raporlari (musteri_id, sube_id, rapor_no, tani, bitis) VALUES (?, ?, 'R1', 'Gizli tanı', '2030-01-01')")
    .run(musteri, digerSube).lastInsertRowid;
  const r = await eczaci.put(`/api/takip/raporlar/${id}`, {});
  assert.equal(r.status, 404);
  assert.equal((await eczaci.put(`/api/takip/raporlar/${id}`, { tani: 'değişti' })).status, 404);
  assert.equal(db.prepare('SELECT tani FROM hasta_raporlari WHERE id = ?').get(id).tani, 'Gizli tanı');
  assert.equal((await admin.put(`/api/takip/raporlar/${id}`, {})).status, 200);
});

test('baska subenin siparis formu indirilemez', async () => {
  const tedarikci = db.prepare('SELECT id FROM tedarikciler LIMIT 1').get()
    || { id: db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Deneme Depo')").run().lastInsertRowid };
  const id = db.prepare('INSERT INTO siparisler (tedarikci_id, sube_id) VALUES (?, ?)').run(tedarikci.id, digerSube).lastInsertRowid;
  assert.equal((await eczaci.get(`/api/siparisler/${id}/form`)).status, 404);
  assert.equal((await admin.get(`/api/siparisler/${id}/form`)).status, 200);
});

test('musteri satis gecmisi: kasiyer hasta TC ve recete bilgisini, baska subeyi gormez', async () => {
  const musteri = (await admin.post('/api/musteriler', { ad_soyad: 'Geçmiş Hastası' })).data.id;
  const s = await eczaci.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], odeme_tipi: 'nakit', musteri_id: musteri, hasta_tc: '12345678950' });
  assert.equal(s.status, 201);
  db.prepare("INSERT INTO satislar (musteri_id, sube_id, hasta_tc) VALUES (?, ?, '99999999990')").run(musteri, digerSube);

  const k = (await kasiyer.get(`/api/musteriler/${musteri}/satislar`)).data;
  assert.equal(k.length, 1);
  assert.ok(!('hasta_tc' in k[0]) && !('recete_no' in k[0]));
  const e = (await eczaci.get(`/api/musteriler/${musteri}/satislar`)).data;
  assert.equal(e.length, 1);
  assert.equal(e[0].hasta_tc, '12345678950');
  assert.equal((await admin.get(`/api/musteriler/${musteri}/satislar`)).data.length, 2);
});

test('serbest metinli ileti: izin yoksa gitmez, uzun mesaj reddedilir', async () => {
  const izinsiz = (await admin.post('/api/musteriler', { ad_soyad: 'İzinsiz', telefon: '05550000011' })).data.id;
  const izinli = (await admin.post('/api/musteriler', { ad_soyad: 'İzinli', telefon: '05550000012', ileti_izni: true })).data.id;
  assert.equal((await kasiyer.post('/api/bildirimler', { musteri_id: izinsiz, kanal: 'sms', mesaj: 'merhaba' })).status, 409);
  assert.equal((await kasiyer.post('/api/bildirimler', { musteri_id: izinli, kanal: 'sms', mesaj: 'x'.repeat(460) })).status, 400);
  assert.equal((await kasiyer.post('/api/bildirimler', { musteri_id: izinli, kanal: 'sms', mesaj: ['x'] })).status, 400);
  assert.equal((await kasiyer.post('/api/bildirimler', { musteri_id: izinli, kanal: 'sms', mesaj: 'merhaba' })).status, 201);
});

test('giris: metin olmayan ya da cok uzun girdi var olan ve olmayan kullanicida ayni yaniti verir', async () => {
  const c = require('./helpers').istemci ? require('./helpers').istemci(sunucu.base) : kasiyer;
  for (const kullanici_adi of ['admin', 'boyle-biri-yok']) {
    assert.equal((await c.post('/api/auth/login', { kullanici_adi, sifre: 1 })).status, 400);
    assert.equal((await c.post('/api/auth/login', { kullanici_adi, sifre: { a: 1 } })).status, 400);
  }
  assert.equal((await c.post('/api/auth/login', { kullanici_adi: 'a'.repeat(5000), sifre: 'x' })).status, 400);
  const enUzun = db.prepare('SELECT MAX(LENGTH(kullanici_adi)) AS n FROM islem_kayitlari').get().n;
  assert.ok(enUzun <= 100, `islem kaydinda kullanici adi ${enUzun} karakter`);
});

test('urun SKT alani yalnizca tarih kabul eder', async () => {
  const kotu = await eczaci.post('/api/ilaclar', { ad: 'SKT Deneme', satis_fiyati: 10, stok: 1, skt: '2030-01-01<b>x</b>' });
  assert.equal(kotu.status, 400);
  const iyi = await eczaci.post('/api/ilaclar', { ad: 'SKT Deneme', satis_fiyati: 10, stok: 1, skt: '2030-01-01' });
  assert.equal(iyi.status, 201);
  assert.equal((await eczaci.put(`/api/ilaclar/${iyi.data.id}`, { ad: 'SKT Deneme', satis_fiyati: 10, skt: '"><s>' })).status, 400);
});

test('CSV: tirnakla baslayan formul de etkisizlestirilir', () => {
  const satir = (deger) => toCsv([{ a: deger }], [{ alan: 'a', baslik: 'A' }]).split('\n')[1];
  assert.equal(satir('"=1+1"'), '"\'""=1+1"""');
  assert.equal(satir(' =1+1'), "' =1+1");
  assert.equal(satir('=1+1'), "'=1+1");
  assert.equal(satir('Parol'), 'Parol');
  assert.equal(satir('-12,50'), '-12,50');
  assert.equal(satir(-5), '-5');
});

test('kapanmayan bolum iceren XML hemen reddedilir (sunucu donmaz)', () => {
  for (const parca of ['<?', '<!--', '<![CDATA[']) {
    const basla = Date.now();
    assert.throws(() => xmlAgac('<a>' + parca.repeat(200000)), /Bozuk XML/);
    assert.ok(Date.now() - basla < 2000, `${parca} cok yavas`);
  }
  assert.equal(xmlAgac('<?xml version="1.0"?><a><!-- not --><b>x</b></a>').cocuk[0].cocuk[0].metin, 'x');
});

// En sonda: ekrani kilitler
test('ekran kilidi sunucuda da gecerlidir; sifreyle acilir', async () => {
  assert.equal((await kasiyer.get('/api/ilaclar')).status, 200);
  assert.equal((await kasiyer.post('/api/auth/kilitle')).status, 200);
  const kilitli = await kasiyer.get('/api/ilaclar');
  assert.equal(kilitli.status, 423);
  assert.equal(kilitli.data.kod, 'EKRAN_KILITLI');
  assert.equal((await kasiyer.get('/api/auth/me')).data.user.kilitli, true);
  assert.equal((await kasiyer.post('/api/auth/kilit-ac', { sifre: 'yanlis' })).status, 400);
  assert.equal((await kasiyer.get('/api/ilaclar')).status, 423);
});
