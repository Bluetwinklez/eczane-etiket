const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { sunucuBaslat, istemci, girisliIstemci } = require('./helpers');
const { db, dbContext } = require('../server/db');
const { hesapla, secenekler, agirIs, degisenler } = require('../server/zamGunu');
const { yerelGun, yerelGunUtcBaslangic } = require('../server/zaman');
const agir = require('../server/agirIs');

// Yalnız sentetik ürünler ve tutarlar; gerçek ürün/fiyat bilgisi değildir.
function hazirla() {
  const b = new DatabaseSync(':memory:');
  b.exec(`CREATE TABLE ilaclar(id INTEGER PRIMARY KEY, ad TEXT, barkod TEXT, kategori TEXT, receteli INTEGER, alis_fiyati REAL, satis_fiyati REAL, raf_konumu TEXT);
    CREATE TABLE ilac_stok(ilac_id INTEGER, sube_id INTEGER, stok INTEGER);
    CREATE TABLE satislar(id INTEGER PRIMARY KEY, sube_id INTEGER, tarih TEXT);
    CREATE TABLE satis_kalemleri(satis_id INTEGER, ilac_id INTEGER, adet INTEGER);
    CREATE TABLE iadeler(id INTEGER PRIMARY KEY, sube_id INTEGER, tarih TEXT, stoga_alindi INTEGER);
    CREATE TABLE iade_kalemleri(iade_id INTEGER, ilac_id INTEGER, adet INTEGER);
    CREATE TABLE siparisler(id INTEGER PRIMARY KEY, sube_id INTEGER, durum TEXT);
    CREATE TABLE siparis_kalemleri(siparis_id INTEGER, ilac_id INTEGER, istenen_adet INTEGER, teslim_alinan INTEGER);
    CREATE TABLE ilac_partileri(ilac_id INTEGER, sube_id INTEGER, miktar INTEGER, skt TEXT);
    CREATE TABLE fiyat_gecmisi(ilac_id INTEGER, tarih TEXT, eski_fiyat REAL, yeni_fiyat REAL);
    INSERT INTO ilaclar VALUES(1,'Sentetik <ürün>','9900000000001','Deneme',1,10.01,20.03,NULL),
      (2,'Sentetik ikinci','9900000000002','Diğer',0,3.33,5.11,NULL),
      (3,'Satılmayan','9900000000003','Deneme',1,1,2,NULL),
      (4,'Diğer şube','9900000000004','Gizli kategori',1,999,1000,NULL),
      (5,'Maliyet eksik','9900000000005','Deneme',0,0,2,NULL);
    INSERT INTO ilac_stok VALUES(1,1,2),(2,1,0),(3,1,5),(4,2,100),(5,1,3),(1,2,1000);
    INSERT INTO satislar VALUES(1,1,'2026-12-20 12:00:00'),(2,2,'2026-12-20 12:00:00'),(3,1,'2026-09-27 20:59:59'),(4,1,'2026-12-21 21:00:00');
    INSERT INTO satis_kalemleri VALUES(1,1,24),(1,2,12),(1,5,12),(2,1,1000),(2,4,1000),(3,1,100),(4,1,100);
    INSERT INTO iadeler VALUES(1,1,'2026-12-20 12:00:00',1),(2,2,'2026-12-20 12:00:00',1),(3,1,'2026-12-20 12:00:00',0);
    INSERT INTO iade_kalemleri VALUES(1,1,12),(2,1,500),(3,1,5);
    INSERT INTO siparisler VALUES(1,1,'kismi_teslim'),(2,2,'beklemede'),(3,1,'iptal'),(4,1,'teslim_alindi');
    INSERT INTO siparis_kalemleri VALUES(1,1,4,2),(2,1,100,0),(3,1,100,0),(4,1,100,0);
    INSERT INTO ilac_partileri VALUES(1,1,2,'2026-12-25'),(1,1,8,'2027-12-25'),(1,2,100,'2026-12-21');
    INSERT INTO fiyat_gecmisi VALUES(1,'2026-12-19 20:59:59',19,19.5),(1,'2026-12-20 08:00:00',19.5,20.03),
      (1,'2026-12-21 08:00:00',20.03,21),(4,'2026-12-21 08:00:00',990,1000),(3,'2026-12-21 08:00:00',2,2);`);
  return b;
}
const q = { tarih: '2026-12-20', oran: '10', hafta: '6', kapsam: 'tumu' };
function sonuc(b, ek = {}) { return hesapla(b, 1, secenekler({ ...q, ...ek }), '2026-12-21'); }

test('12 haftalık net satış, stok ve yalnız açık siparişin kalanı düşülür', () => {
  const b = hazirla();
  try {
    const v = sonuc(b);
    const u = v.oneriler.find((r) => r.ilac_id === 1);
    assert.equal(v.satis_baslangic, '2026-09-29');
    assert.equal(u.net_satis, 12);
    assert.equal(u.haftalik, 1);
    assert.equal(u.acik_siparis, 2);
    assert.equal(u.onerilen_adet, 2);
    assert.equal(v.oneriler.find((r) => r.ilac_id === 2).onerilen_adet, 6);
    assert.equal(v.oneriler.some((r) => [3, 4, 5].includes(r.ilac_id)), false);
  } finally { b.close(); }
});

test('stok değeri ve artışlar kuruş tamsayısıyla toplanır; eksik fiyat bildirilir', () => {
  const b = hazirla();
  try {
    const { ozet: o } = sonuc(b);
    assert.equal(o.maliyet_kurus, 2502);
    assert.equal(o.sonra_maliyet_kurus, 2752);
    assert.equal(o.maliyet_fark_kurus, 250);
    assert.equal(o.satis_kurus, 5606);
    assert.equal(o.eksik_maliyet, 1);
    assert.ok(Object.values(o).every(Number.isSafeInteger));
  } finally { b.close(); }
});

test('reçeteli ve mevcut kategori kapsamı şube dışını içermez', () => {
  const b = hazirla();
  try {
    assert.deepEqual(sonuc(b, { kapsam: 'receteli' }).oneriler.map((u) => u.ilac_id), [1]);
    assert.deepEqual(sonuc(b, { kapsam: 'kategori', kategori: 'Diğer' }).oneriler.map((u) => u.ilac_id), [2]);
    assert.deepEqual(agirIs(b, { subeId: 1, tur: 'kategoriler' }), ['Deneme', 'Diğer']);
  } finally { b.close(); }
});

test('nakit sınırı TL başına yüksek avantajı önce seçer, tam kutuya indirir', () => {
  const b = hazirla();
  try {
    // Sentetik yuvarlama: ikinci ürünün TL başına avantajı daha yüksektir.
    b.exec('UPDATE ilaclar SET alis_fiyati = 0.05 WHERE id = 2');
    const v = sonuc(b, { nakit: '10,20' });
    assert.equal(v.oneriler[0].ilac_id, 2);
    assert.equal(v.oneriler[0].onerilen_adet, 6);
    assert.equal(v.oneriler[1].onerilen_adet, 0);
    assert.equal(v.ozet.alis_kurus, 30);
    assert.ok(v.ozet.alis_kurus <= 1020);
    assert.equal(sonuc(b, { nakit: '0' }).ozet.alis_kurus, 0);
  } finally { b.close(); }
});

test('kullanıcının karşılama haftası uygulanır; en erken şube SKT uyarısı verilir', () => {
  const b = hazirla();
  try {
    const u = sonuc(b, { hafta: '8' }).oneriler.find((r) => r.ilac_id === 1);
    assert.equal(u.onerilen_adet, 4);
    assert.equal(u.skt, '2026-12-25');
    assert.equal(u.skt_uyari, true);
    assert.equal(u.skt_kapasite, 0);
    assert.equal(sonuc(b).oneriler.find((r) => r.ilac_id === 2).skt, null);
  } finally { b.close(); }
});

test('fiyat değişiklikleri yerel gün sınırı, kapsam ve şube ile süzülür', () => {
  const b = hazirla();
  try {
    const liste = degisenler(b, 1, secenekler(q, false));
    assert.deepEqual(liste.map((r) => r.id), [1]);
    assert.equal(liste[0].ilk_degisim, '2026-12-20 08:00:00');
    assert.equal(liste[0].son_degisim, '2026-12-21 08:00:00');
  } finally { b.close(); }
});

test('hesap, taslak önizlemesi ve dışa aktarım salt okunur bağlantıda çalışır', () => {
  const b = hazirla();
  try {
    b.exec('PRAGMA query_only = ON');
    const once = b.prepare('SELECT total_changes() AS n').get().n;
    for (const tur of ['hesap', 'taslak', 'degisenler', 'csv', 'xlsx']) {
      const v = agirIs(b, { subeId: 1, tur, q });
      if (tur === 'xlsx') assert.equal(Buffer.from(v).subarray(0, 2).toString(), 'PK');
      if (tur === 'csv') {
        assert.match(Buffer.from(v).toString('utf8'), /Tahmini maliyet avantajı/);
        assert.doesNotMatch(Buffer.from(v).toString('utf8'), /Diğer şube/);
      }
    }
    assert.equal(b.prepare('SELECT total_changes() AS n').get().n, once);
  } finally { b.close(); }
});

test('liste ve değişiklikler sayfalanır; dışa aktarım bütün önerileri kapsar', () => {
  const b = hazirla();
  try {
    for (let id = 10; id < 70; id++) {
      b.prepare('INSERT INTO ilaclar VALUES(?, ?, NULL, ?, 0, 1, 2, NULL)').run(id, 'Sentetik ' + id, 'Deneme');
      b.prepare('INSERT INTO ilac_stok VALUES(?,1,0)').run(id);
      b.prepare('INSERT INTO satis_kalemleri VALUES(1,?,12)').run(id);
      b.prepare("INSERT INTO fiyat_gecmisi VALUES(?,'2026-12-20 10:00:00',1,2)").run(id);
    }
    const v = agirIs(b, { subeId: 1, tur: 'degisenler', q: { ...q, sayfa: '2' } });
    assert.equal(v.toplam, 61);
    assert.equal(v.satirlar.length, 11);
    assert.equal(v.sayfa, 2);
    b.prepare('UPDATE satislar SET tarih = ? WHERE id = 1').run(yerelGunUtcBaslangic(yerelGun()));
    const ilk = agirIs(b, { subeId: 1, tur: 'hesap', q });
    const son = agirIs(b, { subeId: 1, tur: 'hesap', q: { ...q, sayfa: '2' } });
    assert.equal(ilk.oneriler.satirlar.length, 50);
    assert.equal(son.oneriler.satirlar.length, 12);
    const csv = agirIs(b, { subeId: 1, tur: 'csv', q }).toString('utf8');
    assert.equal(csv.trim().split(/\r?\n/).length, 63);
    assert.match(csv, /Sentetik 69/);
  } finally { b.close(); }
});

for (const [ad, ek] of [
  ['boş oran', { oran: '' }], ['negatif oran', { oran: '-1' }], ['sıfır oran', { oran: '0' }],
  ['taşan oran', { oran: '10001' }], ['dizi', { oran: ['10'] }], ['gerçek olmayan gün', { tarih: '2026-02-30' }],
  ['kategorisiz kapsam', { kapsam: 'kategori' }], ['geçersiz kapsam', { kapsam: 'yeni' }],
  ['kesirli hafta', { hafta: '1.5' }], ['negatif nakit', { nakit: '-1' }], ['hassas nakit', { nakit: '1.001' }],
  ['geçersiz sayfa', { sayfa: 'NaN' }]
]) test('girdi reddi: ' + ad, () => assert.throws(() => secenekler({ ...q, ...ek })));

let sunucu, admin, kasiyer;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(async () => { await sunucu?.kapat(); await agir.kapat(); });

test('bütün yeni uçlar oturum ve eczacı/yönetici yetkisi ister', async () => {
  const misafir = istemci(sunucu.base);
  for (const yol of ['', '/kategoriler', '/degisenler', '/taslak', '/csv', '/xlsx']) {
    assert.equal((await misafir.get('/api/zam-gunu' + yol)).status, 401);
    assert.equal((await kasiyer.get('/api/zam-gunu' + yol)).status, 403);
  }
  assert.equal((await admin.get('/api/zam-gunu?oran=10&tarih=2026-02-30')).status, 400);
});

test('dosyalı veritabanında ağır işçi kullanılır; şube seçimi kullanıcıdan alınır', async () => {
  const kategori = 'Sentetik zam sınaması';
  const id = Number(db.prepare('INSERT INTO ilaclar(ad,kategori,alis_fiyati,satis_fiyati) VALUES(?,?,1,2)').run('Şube sentetik ürünü', kategori).lastInsertRowid);
  db.prepare('INSERT INTO ilac_stok(ilac_id,sube_id,stok) VALUES(?,1,7)').run(id);
  const tarih = yerelGun();
  db.prepare('INSERT INTO fiyat_gecmisi(ilac_id,eski_fiyat,yeni_fiyat,tarih) VALUES(?,1,2,?)').run(id, yerelGunUtcBaslangic(tarih));
  const yol = '/api/zam-gunu?' + new URLSearchParams({ tarih, oran: '10', kapsam: 'kategori', kategori, sube_id: '2' });
  const yanit = await admin.get(yol);
  assert.equal(yanit.status, 200);
  assert.equal(yanit.data.ozet.maliyet_kurus, 700);
  const degisim = await admin.get('/api/zam-gunu/degisenler?' + new URLSearchParams({ tarih, kapsam: 'kategori', kategori, sube_id: '2' }));
  assert.equal(degisim.status, 200);
  assert.deepEqual(degisim.data.satirlar.map((r) => r.id), [id]);
  for (const tur of ['csv', 'xlsx']) {
    const indir = await admin.get(yol.replace('/api/zam-gunu?', '/api/zam-gunu/' + tur + '?'));
    assert.equal(indir.status, 200);
    assert.match(indir.headers.get('content-disposition'), new RegExp('zam-gunu\\.' + tur));
  }
  const dizin = mkdtempSync(join(tmpdir(), 'eczam-zam-test-'));
  const dosya = join(dizin, 'sentetik.db');
  db.prepare('VACUUM INTO ?').run(dosya);
  const baglanti = new DatabaseSync(dosya);
  try {
    const once = agir.durum().isciIsi;
    const v = await dbContext.run(baglanti, () => agir.calistir('zamGunu', { subeId: 1, tur: 'hesap', q: { tarih, oran: '10', kapsam: 'kategori', kategori } }));
    assert.equal(v.ozet.maliyet_kurus, 700);
    assert.ok(agir.durum().isciIsi > once);
    assert.deepEqual(v, yanit.data);
  } finally {
    await agir.kapat();
    baglanti.close();
    rmSync(dizin, { recursive: true, force: true });
  }
});

test('fiyatı düşenler: gün başındaki stok ve o an eldeki karekodlar; artan, dönen ve stoksuz ürün yok', () => {
  const b = new DatabaseSync(':memory:');
  try {
    b.exec(`CREATE TABLE ilaclar(id INTEGER PRIMARY KEY, ad TEXT, barkod TEXT);
      CREATE TABLE ilac_stok(ilac_id INTEGER, sube_id INTEGER, stok INTEGER);
      CREATE TABLE fiyat_gecmisi(ilac_id INTEGER, tarih TEXT, eski_fiyat REAL, yeni_fiyat REAL);
      CREATE TABLE stok_hareketleri(ilac_id INTEGER, sube_id INTEGER, tip TEXT, adet INTEGER, tarih TEXT);
      CREATE TABLE karekod_hareketleri(id INTEGER PRIMARY KEY, sube_id INTEGER, tip TEXT, ilac_id INTEGER, gtin TEXT, seri_no TEXT, parti_no TEXT, skt TEXT, tarih TEXT);
      INSERT INTO ilaclar VALUES(1,'Düşen','9900000000001'),(2,'Artan','2'),(3,'Düşüp dönen','3'),(4,'O gün stoksuz','4'),(5,'Önceden düşen','5');
      INSERT INTO ilac_stok VALUES(1,1,4),(1,2,50),(2,1,5),(3,1,5),(4,1,6),(5,1,5);
      INSERT INTO fiyat_gecmisi VALUES(1,'2026-12-15 06:00:00',100.10,90),(1,'2026-12-15 09:00:00',90,80.05),(2,'2026-12-15 06:00:00',10,11),
        (3,'2026-12-15 06:00:00',10,9),(3,'2026-12-16 06:00:00',9,10),(4,'2026-12-15 06:00:00',10,9),(5,'2026-12-14 20:59:59',10,9);
      INSERT INTO stok_hareketleri VALUES(1,1,'cikis',2,'2026-12-14 21:00:00'),(1,1,'giris',1,'2026-12-16 08:00:00'),(1,1,'cikis',9,'2026-12-14 20:59:59'),
        (1,2,'cikis',7,'2026-12-16 08:00:00'),(4,1,'giris',6,'2026-12-15 08:00:00');
      INSERT INTO karekod_hareketleri VALUES(1,1,'giris',1,'09900000000001','ELDE',NULL,'2027-12-31','2026-12-01 08:00:00'),
        (2,1,'giris',1,'09900000000001','SATILDI',NULL,NULL,'2026-12-01 08:00:00'),(3,1,'satis',1,'9900000000001','SATILDI',NULL,NULL,'2026-12-10 08:00:00'),
        (4,1,'giris',1,'09900000000001','IADE',NULL,NULL,'2026-12-01 08:00:00'),(5,1,'satis',1,'09900000000001','IADE',NULL,NULL,'2026-12-10 08:00:00'),(6,1,'iade',1,'09900000000001','IADE',NULL,NULL,'2026-12-11 08:00:00'),
        (7,1,'giris',1,'09900000000001','SONRA-SATILDI',NULL,NULL,'2026-12-01 08:00:00'),(8,1,'satis',1,'09900000000001','SONRA-SATILDI',NULL,NULL,'2026-12-15 08:00:00'),
        (9,1,'giris',1,'09900000000001','SONRA-GELDI',NULL,NULL,'2026-12-16 08:00:00'),(10,2,'giris',1,'09900000000001','BASKA-SUBE',NULL,NULL,'2026-12-01 08:00:00');`);
    const v = agirIs(b, { subeId: 1, tur: 'dusenler', q: { tarih: '2026-12-15' } });
    assert.deepEqual(v.satirlar.map((u) => u.ad), ['Düşen']);
    const [u] = v.satirlar;
    assert.equal(u.stok, 5, '4 + 2 satılan - 1 sonradan gelen');
    assert.deepEqual(u.karekodlar.map((k) => k.seri_no).sort(), ['ELDE', 'IADE', 'SONRA-SATILDI']);
    assert.equal(u.eski_kurus, 10010);
    assert.equal(u.yeni_kurus, 8005);
    assert.equal(u.fark_kurus, 10025);
    assert.ok(agirIs(b, { subeId: 1, tur: 'dusenlerXlsx', q: { tarih: '2026-12-15' } }).length > 500);
  } finally { b.close(); }
});
