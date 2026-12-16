// Derin taramada bulunan sorunlarin geri gelmemesi icin testler.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, ayarOku, ayarYaz } = require('../server/db');
const yedek = require('../server/yedek');
const { yerelGun } = require('../server/zaman');

let sunucu;
let admin;
let eczaci;
let kasiyer;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

test('kasiyer satis listesinde hasta TC kimlik numarasini gormez', async () => {
  const s = await eczaci.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], odeme_tipi: 'nakit', hasta_tc: '12345678950' });
  assert.equal(s.status, 201);
  const kasiyerListe = (await kasiyer.get('/api/satislar')).data;
  assert.ok(kasiyerListe.length > 0);
  assert.ok(kasiyerListe.every((x) => !('hasta_tc' in x)));
  const eczaciListe = (await eczaci.get('/api/satislar')).data;
  assert.equal(eczaciListe.find((x) => x.id === s.data.id).hasta_tc, '12345678950');
});

test('satis: bozuk recete tarihi ve bozuk odeme parcasi 400 doner', async () => {
  const kalemler = [{ ilac_id: 1, adet: 1 }];
  assert.equal((await kasiyer.post('/api/satislar', { kalemler, recete_tarihi: ['2026-01-01'] })).status, 400);
  assert.equal((await kasiyer.post('/api/satislar', { kalemler, odeme_tipi: 'karma', odemeler: [null, null] })).status, 400);
});

test('kasa kapanisi gecersiz ya da ileri tarihle yapilamaz', async () => {
  assert.equal((await kasiyer.post('/api/kasa-kapanislari', { tarih: 'abc', nakit_sayilan: 0 })).status, 400);
  assert.equal((await kasiyer.post('/api/kasa-kapanislari', { tarih: '2026-02-31', nakit_sayilan: 0 })).status, 400);
  assert.equal((await kasiyer.post('/api/kasa-kapanislari', { tarih: ['2026-01-01'], nakit_sayilan: 0 })).status, 400);
  assert.equal((await kasiyer.post('/api/kasa-kapanislari', { tarih: '2099-01-01', nakit_sayilan: 0 })).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM kasa_kapanislari').get().n, 0);
  assert.equal((await kasiyer.post('/api/kasa-kapanislari', { tarih: yerelGun(), nakit_sayilan: 0 })).status, 201);
});

test('stogu ya da kullanicisi olan sube silinemez; bos sube silinir', async () => {
  const sube = (await admin.post('/api/subeler', { ad: 'Deneme Şubesi', adres: 'x', telefon: '1' })).data;
  const k = await admin.post('/api/kullanicilar', { kullanici_adi: 'deneme2', sifre: 'Deneme2026x', ad_soyad: 'Deneme İki', rol: 'kasiyer', sube_id: sube.id });
  assert.equal(k.status, 201);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (1, ?, 5) ON CONFLICT DO UPDATE SET stok = 5').run(sube.id);

  let r = await admin.del(`/api/subeler/${sube.id}`);
  assert.equal(r.status, 409);
  assert.match(r.data.error, /kullanıcı/);
  db.prepare('DELETE FROM kullanicilar WHERE id = ?').run(k.data.id);
  r = await admin.del(`/api/subeler/${sube.id}`);
  assert.equal(r.status, 409);
  assert.match(r.data.error, /stok/);
  assert.equal(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = 1 AND sube_id = ?').get(sube.id).stok, 5);

  db.prepare('UPDATE ilac_stok SET stok = 0 WHERE sube_id = ?').run(sube.id);
  assert.equal((await admin.del(`/api/subeler/${sube.id}`)).status, 204);
});

test('kasiyer baskasinin gorevini silemez, kendi gorevini siler', async () => {
  const eczaciGorevi = (await eczaci.post('/api/gorevler', { baslik: 'Eczacı görevi' })).data;
  assert.equal((await kasiyer.del(`/api/gorevler/${eczaciGorevi.id}`)).status, 403);
  const kendi = (await kasiyer.post('/api/gorevler', { baslik: 'Kasiyer görevi' })).data;
  assert.equal((await kasiyer.del(`/api/gorevler/${kendi.id}`)).status, 204);
  assert.equal((await eczaci.del(`/api/gorevler/${eczaciGorevi.id}`)).status, 204);
});

test('bozuk girdiler 500 yerine 400 doner', async () => {
  const bozuklar = [['x', 1], { a: 1 }, 5, true];
  for (const b of bozuklar) {
    assert.equal((await kasiyer.post('/api/gorevler', { baslik: b })).status, 400, `gorev ${JSON.stringify(b)}`);
    assert.equal((await eczaci.post('/api/tedarikciler', { firma_adi: b })).status, 400, `tedarikci ${JSON.stringify(b)}`);
    assert.equal((await eczaci.put('/api/tedarikciler/1', { firma_adi: b })).status, 400, `tedarikci put ${JSON.stringify(b)}`);
  }
  assert.equal((await eczaci.put('/api/gorevler/1', { baslik: ['x'] })).status < 500, true);
  assert.equal((await kasiyer.post('/api/etkilesimler/kontrol', { ilac_ids: 'abc' })).status, 200);
  assert.equal((await kasiyer.post('/api/etkilesimler/kontrol', { ilac_ids: { a: 1 } })).status, 200);
  assert.equal((await eczaci.post('/api/siparisler/oneri', { gruplar: [null, {}, 'a'] })).status, 400);
  assert.equal((await eczaci.post('/api/siparisler/oneri', { gruplar: [{ tedarikci_id: 1, kalemler: [null] }] })).status, 400);
  assert.equal((await eczaci.post('/api/mal-kabul/satis-fiyatlari', { fiyatlar: [null, {}, 'a'] })).status, 400);
  assert.equal((await kasiyer.post('/api/musteri-ekrani', { kalemler: [null, 'a', { ad: 'Parol', adet: 1, tutar: 5 }] })).status, 200);
  for (const segment of ['constructor', '__proto__', 'toString', ['tumu']]) {
    assert.equal((await eczaci.post('/api/bildirimler/toplu', { segment, kanal: 'sms', mesaj: 'x' })).status, 400, String(segment));
  }
});

test('isletme ayarlari yedege girer ve geri yuklenir; gizli anahtarlar girmez', () => {
  ayarYaz('isletme_ayarlari', JSON.stringify({ kasiyer_indirim_limiti: 7 }));
  ayarYaz('kvkk_saklama_yili', '12');
  const veri = yedek.yedekVerisi();
  assert.equal(JSON.parse(veri.ayarlar.isletme_ayarlari).kasiyer_indirim_limiti, 7);
  assert.equal(veri.ayarlar.kvkk_saklama_yili, '12');
  assert.ok(!('session_secret' in veri.ayarlar));
  assert.ok(Object.keys(veri.ayarlar).every((a) => yedek.YEDEKLENEN_AYARLAR.includes(a)));

  ayarYaz('isletme_ayarlari', JSON.stringify({ kasiyer_indirim_limiti: 50 }));
  ayarYaz('kvkk_saklama_yili', '1');
  const oturumAnahtari = ayarOku('session_secret');
  // Listede olmayan anahtar yedekte olsa bile yazilmaz
  yedek.geriYukle(veri.tablolar, { ...veri.ayarlar, session_secret: 'kotu', kvkk_saklama_yili: 12 });
  assert.equal(JSON.parse(ayarOku('isletme_ayarlari')).kasiyer_indirim_limiti, 7);
  assert.equal(ayarOku('kvkk_saklama_yili'), '1', 'metin olmayan deger yazilmaz');
  assert.equal(ayarOku('session_secret'), oturumAnahtari);

  // Ayar bolumu olmayan eski yedek mevcut ayarlara dokunmaz
  ayarYaz('isletme_ayarlari', JSON.stringify({ kasiyer_indirim_limiti: 33 }));
  yedek.geriYukle(veri.tablolar);
  assert.equal(JSON.parse(ayarOku('isletme_ayarlari')).kasiyer_indirim_limiti, 33);
});

test('adet ve tutar kutusuna barkod gibi dev sayi yazilamaz (mal kabul, kasa, istek)', async () => {
  const BARKOD = 8699525095328;
  const ilac = (await admin.post('/api/ilaclar', { ad: 'Dev Sayi Urunu', satis_fiyati: 10 })).data;
  const kabul = (kalem) => admin.post('/api/mal-kabul', { tedarikci_id: 1, kalemler: [{ ilac_id: ilac.id, alis_fiyati: 5, ...kalem }] });
  assert.equal((await kabul({ adet: BARKOD })).status, 400);
  assert.equal((await kabul({ adet: 1000001 })).status, 400);
  assert.equal((await kabul({ adet: 1, mf: BARKOD })).status, 400);
  assert.equal((await admin.get(`/api/ilaclar/${ilac.id}`)).data.stok, 0, 'reddedilen mal kabul stoga yazilmaz');
  assert.equal((await kabul({ adet: 2, mf: 1 })).status, 201);
  assert.equal((await admin.get(`/api/ilaclar/${ilac.id}`)).data.stok, 3);

  const hareket = (tutar) => kasiyer.post('/api/kasa-kapanislari/hareketler', { tip: 'giris', tutar, aciklama: 'Deneme' });
  assert.equal((await hareket(BARKOD)).status, 400);
  assert.equal((await hareket(1e15)).status, 400);
  assert.notEqual((await hareket(12.5)).status, 400, 'olagan tutar reddedilmez (kasa kapaliysa 409 doner)');
  assert.equal((await kasiyer.post('/api/kasa-kapanislari', { nakit_sayilan: BARKOD })).status, 400);

  assert.equal((await kasiyer.post('/api/istekler', { urun_adi: 'Deneme', musteri_adi: 'Ali', adet: BARKOD })).status, 400);
});
