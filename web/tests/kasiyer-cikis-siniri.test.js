// Kasiyerin elle yazdığı kasa çıkışları günlük toplamda sınırlanır; eczacı ve yönetici sınırsızdır.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { db, hashPassword, ayarOku, ayarYaz } = require('../server/db');

const HAREKET = '/api/kasa-kapanislari/hareketler';
let s, admin, eczaci, kasiyer;
const cikis = (c, tutar) => c.post(HAREKET, { tip: 'cikis', tutar, aciklama: 'Kargo' });
const sinirKoy = (v) => admin.put('/api/ayarlar', { kasiyer_kasa_cikis_limiti: v });

test.before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
  eczaci = await girisliIstemci(s.base, 'eczaci');
  kasiyer = await girisliIstemci(s.base, 'kasiyer');
});
test.after(() => s.kapat());
test.beforeEach(() => {
  db.exec('DELETE FROM kasa_hareketleri');
  ayarYaz('isletme_ayarlari', '{}');
});

test('varsayılan sınır 500 TL; tam sınır kabul, parça parça aşma reddedilir', async () => {
  assert.equal((await kasiyer.get('/api/ayarlar')).data.kasiyer_kasa_cikis_limiti, 500);
  for (const tutar of [200.1, 299.8, 0.1]) assert.equal((await cikis(kasiyer, tutar)).status, 201, String(tutar));
  const r = await cikis(kasiyer, 0.01);
  assert.equal(r.status, 403);
  assert.equal(r.data.error, 'Kasiyer bir günde en çok 500,00 TL kasa çıkışı yazabilir. Bugün 500,00 TL yazdınız. Bu çıkışı eczacı ya da yönetici kaydedebilir.');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM kasa_hareketleri').get().n, 3);
});

test('giriş, eczacı ve yönetici sınırsız; başka kullanıcının ve depo ödemesinin çıkışı sayılmaz', async () => {
  assert.equal((await kasiyer.post(HAREKET, { tip: 'giris', tutar: 5000, aciklama: 'Bozuk para' })).status, 201);
  assert.equal((await cikis(eczaci, 5000)).status, 201);
  assert.equal((await cikis(admin, 5000)).status, 201);
  const { hash, salt } = hashPassword('IkinciKasiyer123');
  db.prepare("INSERT INTO kullanicilar (kullanici_adi, sifre_hash, sifre_salt, ad_soyad, rol, sube_id, aktif, sifre_degistirilmeli) VALUES ('kasiyer_iki', ?, ?, 'İkinci Kasiyer', 'kasiyer', 1, 1, 0)").run(hash, salt);
  const ikinci = istemci(s.base);
  assert.equal((await ikinci.girisYap('kasiyer_iki', 'IkinciKasiyer123')).status, 200);
  assert.equal((await cikis(ikinci, 500)).status, 201);
  const kendi = db.prepare("SELECT id FROM kullanicilar WHERE kullanici_adi = 'kasiyer'").get().id;
  const tedarikci = (await admin.post('/api/tedarikciler', { firma_adi: 'Deneme Deposu' })).data.id;
  const odeme = db.prepare("INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar) VALUES (?, 1, 'odeme', 900)").run(tedarikci).lastInsertRowid;
  db.prepare("INSERT INTO kasa_hareketleri (sube_id, tip, tutar, aciklama, kullanici_id, tedarikci_hareket_id) VALUES (1, 'cikis', 900, 'Depo', ?, ?)").run(kendi, odeme);
  assert.equal((await cikis(kasiyer, 500)).status, 201);
  assert.equal((await cikis(kasiyer, 1)).status, 403);
});

test('sınır yerel güne göre yenilenir', async () => {
  assert.equal((await cikis(kasiyer, 500)).status, 201);
  db.prepare("UPDATE kasa_hareketleri SET tarih = datetime('now', '-1 day')").run();
  assert.equal((await cikis(kasiyer, 500)).status, 201);
  assert.equal((await cikis(kasiyer, 1)).status, 403);
});

test('sınırı yalnız yönetici değiştirir; boş ve geçersiz değer reddedilir, diğer ayarlar korunur', async () => {
  assert.equal((await eczaci.put('/api/ayarlar', { kasiyer_kasa_cikis_limiti: 1 })).status, 403);
  for (const kotu of ['', ' ', null, -1, 'abc', 1e9 + 1, true]) assert.equal((await sinirKoy(kotu)).status, 400, JSON.stringify(kotu));
  assert.equal((await admin.put('/api/ayarlar', { kasiyer_indirim_limiti: 7, kor_kapanis: true })).status, 200);
  assert.deepEqual((await sinirKoy('0')).data, { kasiyer_indirim_limiti: 7, kor_kapanis: true, kasiyer_kasa_cikis_limiti: 0 });
  assert.equal((await cikis(kasiyer, 0.01)).status, 403, '0: kasiyer çıkış yazamaz');
  assert.equal((await cikis(eczaci, 10)).status, 201);
  assert.equal((await admin.put('/api/ayarlar', { kasiyer_indirim_limiti: 9 })).data.kasiyer_kasa_cikis_limiti, 0);
  assert.equal((await admin.put('/api/ayarlar', { kor_kapanis: false })).data.kasiyer_kasa_cikis_limiti, 0);
  assert.equal((await sinirKoy(1e9)).status, 200);
});

test('eski iki alanlı ayar dosyası içe aktarılır, yöneticinin koyduğu sınır değişmez; yeni alan denetlenir', async () => {
  const yol = '/api/sistem/ayarlar/ice-aktar';
  assert.equal((await sinirKoy(50)).status, 200);
  const eski = { bicim: 1, ayarlar: { isletme_ayarlari: { kasiyer_indirim_limiti: 12, kor_kapanis: false } } };
  assert.equal((await admin.put('/api/ayarlar', { kasiyer_kasa_cikis_limiti: 40 })).status, 200);
  const onizleme = await admin.post(yol, eski);
  assert.equal(onizleme.status, 200);
  assert.equal(onizleme.data.degisiklikler[0].sonra.kasiyer_kasa_cikis_limiti, 40);
  assert.equal((await admin.post(yol, { ...eski, onay: onizleme.data.onay })).status, 200);
  assert.equal(JSON.parse(ayarOku('isletme_ayarlari')).kasiyer_kasa_cikis_limiti, 40);
  for (const kotu of [-1, '5', null, 2e9]) {
    const r = await admin.post(yol, { bicim: 1, ayarlar: { isletme_ayarlari: { ...eski.ayarlar.isletme_ayarlari, kasiyer_kasa_cikis_limiti: kotu } } });
    assert.equal(r.status, 400, JSON.stringify(kotu));
  }
  const fazla = { ...eski.ayarlar.isletme_ayarlari, baska: 1 };
  assert.equal((await admin.post(yol, { bicim: 1, ayarlar: { isletme_ayarlari: fazla } })).status, 400);
  // Eski yedekten dönen iki alanlı kayıt da varsayılanla okunur
  ayarYaz('isletme_ayarlari', JSON.stringify(eski.ayarlar.isletme_ayarlari));
  assert.equal((await admin.get('/api/ayarlar')).data.kasiyer_kasa_cikis_limiti, 500);
});
