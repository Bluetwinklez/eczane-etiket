const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yuvarla } = require('../server/cari');
const { yerelGun } = require('../server/zaman');

let sunucu;
let admin;
let kasiyer;
let digerEczaci;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  const sube = db.prepare("INSERT INTO subeler (ad) VALUES ('Senaryo şubesi')").run().lastInsertRowid;
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(sube);
  digerEczaci = await girisliIstemci(sunucu.base, 'eczaci');
});
after(() => sunucu.kapat());

async function olustur(url, govde) {
  const r = await admin.post(url, govde);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}

async function urun(ad, satis_fiyati, adet = 10) {
  const { id } = await olustur('/api/ilaclar', { ad, satis_fiyati });
  assert.equal((await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet })).status, 200);
  return id;
}

const satisGovdesi = (ilac_id, adet) => ({ kalemler: [{ ilac_id, adet }] });
const iadeGovdesi = (satis, adet) => ({
  satis_id: satis.id,
  kalemler: [{ satis_kalem_id: satis.kalemler[0].id, adet }]
});
const kasa = '/api/kasa-kapanislari';
const ozet = async (tarih = yerelGun()) => (await admin.get(`${kasa}/ozet?tarih=${tarih}`)).data;
const belgeGovdesi = (tutar) => ({ tur: 'cek', yon: 'alinan', taraf: 'Örnek', tutar, vade_tarihi: yerelGun(-2) });

test('aynı tahsilat isteğinin tekrarı borcu ve kasayı bir kez değiştirir', async () => {
  const id = await urun('Veresiye senaryosu', 1);
  const musteri = await olustur('/api/musteriler', { ad_soyad: 'Tahsilat senaryosu' });
  await olustur('/api/satislar', { ...satisGovdesi(id, 2), odeme_tipi: 'veresiye', musteri_id: musteri.id });
  const url = `/api/veresiye/${musteri.id}/tahsilat`;
  const once = await ozet();
  assert.equal((await kasiyer.post(url, { tutar: 2.01 })).status, 400);
  const istek = { tutar: 0.1 + 0.2, istek_id: randomUUID() };
  const yanitlar = await Promise.all([kasiyer.post(url, istek), kasiyer.post(url, istek)]);
  assert.deepEqual(yanitlar.map((r) => r.status).sort(), [200, 201]);
  assert.equal(yanitlar[0].data.id, yanitlar[1].data.id);
  const hesap = (await admin.get(`/api/veresiye/${musteri.id}`)).data;
  assert.equal(hesap.bakiye, 1.7);
  assert.deepEqual(hesap.hareketler.filter((h) => h.tip === 'tahsilat').map((h) => h.tutar), [0.3]);
  assert.equal((await ozet()).tahsilat, once.tahsilat + 0.3);
  assert.equal((await kasiyer.post(url, { ...istek, tutar: 0.4 })).status, 409);
  assert.equal((await kasiyer.post(url, { ...istek, istek_id: randomUUID() })).status, 201, 'ayrı ve eşit tutarlı ödeme');
});

test('silinen müşteri 404 verir, anonimleştirilmiş karta yeni tahsilat yazılmaz', async () => {
  const silinen = await olustur('/api/musteriler', { ad_soyad: 'Silinecek müşteri' });
  assert.equal((await admin.del(`/api/musteriler/${silinen.id}`)).status, 204);
  assert.equal((await admin.post(`/api/veresiye/${silinen.id}/tahsilat`, { tutar: 1 })).status, 404);
  const musteri = await olustur('/api/musteriler', { ad_soyad: 'Anonimleştirilecek müşteri' });
  await olustur('/api/satislar', { ...satisGovdesi(1, 1), odeme_tipi: 'veresiye', musteri_id: musteri.id });
  db.prepare("UPDATE musteriler SET anonimlestirme_tarihi = datetime('now') WHERE id = ?").run(musteri.id);
  assert.equal((await admin.post(`/api/veresiye/${musteri.id}/tahsilat`, { tutar: 1 })).status, 409);
  const hesap = (await admin.get(`/api/veresiye/${musteri.id}`)).data;
  assert.deepEqual(hesap.hareketler.map((h) => h.tip), ['borc']);
});

for (const tutar of [true, [1], -1, NaN, 0.001]) {
  test(`çek tutarı reddedilir (${String(tutar)}, ${typeof tutar})`, async () => {
    assert.equal((await admin.post('/api/cek-senet', belgeGovdesi(tutar))).status, 400);
  });
}

test('vadesi geçmiş çek tahsil edilebilir ve tekrar isteği kaydı değiştirmez', async () => {
  const belge = await olustur('/api/cek-senet', belgeGovdesi('120.50'));
  const liste = (await admin.get('/api/cek-senet?durum=acik')).data;
  assert.equal(liste.belgeler.find((b) => b.id === belge.id).kalan_gun, -2);
  assert.ok(liste.ozet.alinan.vadesi_gecen >= belge.tutar);
  const url = `/api/cek-senet/${belge.id}/durum`;
  assert.equal((await admin.put(url, { durum: 'tahsil_edildi', aciklama: 'İlk tahsil' })).status, 200);
  const tekrar = await admin.put(url, { durum: 'tahsil_edildi', aciklama: 'Tekrar' });
  assert.equal(tekrar.status, 200);
  assert.equal(tekrar.data.aciklama, 'İlk tahsil');
  assert.equal(tekrar.data.durum_tarihi, yerelGun());
});

test('iade edilen senet doğrudan tahsil edilemez', async () => {
  const belge = await olustur('/api/cek-senet', { ...belgeGovdesi(100), tur: 'senet' });
  const url = `/api/cek-senet/${belge.id}/durum`;
  assert.equal((await admin.put(url, { durum: 'iade' })).status, 200);
  assert.equal((await admin.put(url, { durum: 'tahsil_edildi' })).status, 409);
  const liste = (await admin.get('/api/cek-senet?durum=iade')).data;
  assert.ok(liste.belgeler.some((b) => b.id === belge.id));
});

test('şube dışındaki kayıtlar 404, kasiyerin yetkisiz işlemleri 403', async () => {
  const belge = await olustur('/api/cek-senet', belgeGovdesi(10));
  const satis = await olustur('/api/satislar', satisGovdesi(1, 1));
  const belgeUrl = `/api/cek-senet/${belge.id}/durum`;
  assert.equal((await kasiyer.put(belgeUrl, { durum: 'tahsil_edildi' })).status, 403);
  assert.equal((await digerEczaci.put(belgeUrl, { durum: 'tahsil_edildi' })).status, 404);
  assert.equal((await kasiyer.post('/api/iadeler', iadeGovdesi(satis, 1))).status, 403);
  assert.equal((await digerEczaci.get(`/api/iadeler/satis/${satis.id}`)).status, 404);
  assert.equal((await digerEczaci.post('/api/iadeler', iadeGovdesi(satis, 1))).status, 404);
});

test('iki kutuda fazla ve tekrarlanan tam iade reddedilir; indirim, borç ve stok doğru kalır', async () => {
  const id = await urun('İadeli veresiye', 100, 2);
  const musteri = await olustur('/api/musteriler', { ad_soyad: 'İade borcu senaryosu' });
  const satis = await olustur('/api/satislar', {
    ...satisGovdesi(id, 2), indirim_yuzdesi: 10, odeme_tipi: 'veresiye', musteri_id: musteri.id
  });
  const once = await ozet();
  const fazla = iadeGovdesi(satis, 4);
  assert.equal((await admin.post('/api/iadeler', fazla)).status, 400);
  const tam = iadeGovdesi(satis, 2);
  assert.equal((await admin.post('/api/iadeler', { ...tam, kalemler: [...tam.kalemler, ...tam.kalemler] })).status, 400);
  assert.equal((await admin.get(`/api/ilaclar/${id}`)).data.stok, 0);
  const iade = await olustur('/api/iadeler', tam);
  assert.equal(iade.toplam_tutar, 180);
  assert.equal((await admin.post('/api/iadeler', tam)).status, 400);
  assert.equal((await admin.get(`/api/veresiye/${musteri.id}`)).data.bakiye, 0);
  assert.equal((await admin.get(`/api/ilaclar/${id}`)).data.stok, 2);
  const sonra = await ozet();
  assert.equal(sonra.veresiye, yuvarla(once.veresiye - 180));
  assert.equal(sonra.toplam, yuvarla(once.toplam - 180));
  assert.equal(sonra.nakit, once.nakit);
});

test('iki indirimli satır ayrı iade edilse de toplam satış bedelini aşmaz', async () => {
  const ilk = await urun('İlk kuruşlu ürün', 1.01);
  const son = await urun('İkinci kuruşlu ürün', 1.01);
  const satis = await olustur('/api/satislar', {
    kalemler: [{ ilac_id: ilk, adet: 1 }, { ilac_id: son, adet: 1 }], indirim_yuzdesi: 50
  });
  assert.equal(satis.toplam_tutar, 1.01);
  const iadeler = [];
  for (const kalem of [...satis.kalemler].reverse()) {
    iadeler.push(await olustur('/api/iadeler', { satis_id: satis.id, kalemler: [{ satis_kalem_id: kalem.id, adet: 1 }] }));
  }
  assert.equal(iadeler.reduce((toplam, iade) => toplam + iade.toplam_tutar, 0), 1.01);
});

test('indirimli çoklu kutunun kısmi iadesi kalan kutuların tutarını aşmaz', async () => {
  const id = await urun('Çoklu kuruşlu ürün', 0.01);
  const satis = await olustur('/api/satislar', { ...satisGovdesi(id, 6), indirim_yuzdesi: 50 });
  assert.equal(satis.toplam_tutar, 0.03);
  const ilk = await olustur('/api/iadeler', iadeGovdesi(satis, 5));
  const son = await olustur('/api/iadeler', iadeGovdesi(satis, 1));
  assert.equal(ilk.toplam_tutar + son.toplam_tutar, 0.03);
});

test('karma ödeme parça parça iade edilince nakit ve kart ayrı ayrı kapanır', async () => {
  const id = await urun('Karma kuruşlu ürün', 0.01);
  const once = await ozet();
  const satis = await olustur('/api/satislar', {
    ...satisGovdesi(id, 3),
    odeme_tipi: 'karma',
    odemeler: [{ odeme_tipi: 'nakit', tutar: 0.01 }, { odeme_tipi: 'kredi_karti', tutar: 0.02 }]
  });
  for (let i = 0; i < 3; i++) await olustur('/api/iadeler', iadeGovdesi(satis, 1));
  const sonra = await ozet();
  assert.equal(sonra.nakit, once.nakit);
  assert.equal(sonra.kart, once.kart);
  assert.equal(sonra.toplam, once.toplam);
});

test('İstanbul gece yarısı satış ve iadeyi doğru güne ayırır', async (t) => {
  const oncekiFark = process.env.ECZANEM_SAAT_FARKI;
  process.env.ECZANEM_SAAT_FARKI = '3';
  t.after(() => {
    if (oncekiFark === undefined) delete process.env.ECZANEM_SAAT_FARKI;
    else process.env.ECZANEM_SAAT_FARKI = oncekiFark;
  });
  t.mock.method(Date, 'now', () => Date.parse('2026-05-03T20:59:59Z'));
  assert.equal(yerelGun(), '2026-05-03');
  Date.now.mock.mockImplementation(() => Date.parse('2026-05-03T21:00:00Z'));
  assert.equal(yerelGun(), '2026-05-04');
  Date.now.mock.restore();
  const satis = await olustur('/api/satislar', satisGovdesi(1, 1));
  const iade = await olustur('/api/iadeler', iadeGovdesi(satis, 1));
  db.prepare('UPDATE satislar SET tarih = ? WHERE id = ?').run('2026-05-03 20:59:59', satis.id);
  db.prepare('UPDATE iadeler SET tarih = ? WHERE id = ?').run('2026-05-03 21:00:00', iade.id);
  assert.equal((await ozet('2026-05-03')).nakit, satis.toplam_tutar);
  assert.equal((await ozet('2026-05-04')).nakit, -iade.toplam_tutar);
});

test('ikinci kapanış reddedilir, kapanış sonrası satış ve iade farkı görünür', async () => {
  const once = await ozet();
  const kapanis = await olustur(kasa, { nakit_sayilan: once.nakit });
  assert.equal(kapanis.fark, 0);
  assert.equal((await kasiyer.post(kasa, { nakit_sayilan: once.nakit })).status, 409);
  const id = await urun('Geç satış', 100);
  const satis = await olustur('/api/satislar', { ...satisGovdesi(id, 2), indirim_yuzdesi: 10 });
  await olustur('/api/iadeler', iadeGovdesi(satis, 1));
  const sonra = await ozet();
  assert.equal(sonra.zaten_kapatildi, true);
  assert.equal(sonra.nakit, yuvarla(once.nakit + 90));
  assert.equal(sonra.kapanis_farki.nakit, 90);
  assert.equal(sonra.kapanis_farki.iade, 90);
  assert.equal(sonra.kapanis_farki.toplam, 90);
  const gecmis = (await admin.get(kasa)).data.find((k) => k.id === kapanis.id);
  assert.equal(gecmis.nakit_sistem, once.nakit);
  assert.equal(gecmis.fark, 0);
});
