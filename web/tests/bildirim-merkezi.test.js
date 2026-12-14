const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let sunucu;
let admin;
let kasiyer;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

function oge(r, kod) {
  return r.ogeler.find((o) => o.kod === kod);
}

test('ornek verideki kritik stok ve SKT uyarilari gorunur, en ciddiler once', async () => {
  // Ornek verinin SKT'leri kurulum gunune goredir; miadi gecmis parti burada olusturulur
  const eski = (await admin.post('/api/ilaclar', { ad: 'Miadi Gecmis Ornek', satis_fiyati: 5 })).data;
  await admin.post(`/api/ilaclar/${eski.id}/stok`, { tip: 'giris', adet: 2, parti_no: 'ESKI', skt: '2020-01-01' });
  const r = (await admin.get('/api/bildirim-merkezi')).data;
  assert.ok(oge(r, 'kritik_stok'), 'Beloc Zok kritik');
  assert.ok(oge(r, 'skt_gecmis'), 'SKTsi gecmis parti uyarisi');
  assert.equal(r.ogeler[0].seviye, 'danger');
  assert.equal(r.toplam, r.ogeler.reduce((t, o) => t + o.sayi, 0));
});

test('istek geldi, devir notu, acik sayim ve gelen transfer sayilir; kasiyer yonetici ogelerini gormez', async () => {
  const ilac = (await admin.post('/api/ilaclar', { ad: 'Bildirim Test', satis_fiyati: 5 })).data;
  await kasiyer.post('/api/istekler', { musteri_id: 1, ilac_id: ilac.id });
  assert.ok(!oge((await kasiyer.get('/api/bildirim-merkezi')).data, 'istek_geldi'));
  await admin.post(`/api/ilaclar/${ilac.id}/stok`, { tip: 'giris', adet: 1 });
  assert.equal(oge((await kasiyer.get('/api/bildirim-merkezi?taze=1')).data, 'istek_geldi').sayi, 1);

  await kasiyer.post('/api/vardiyalar/notlar', { metin: 'Kasa bozuk para azaldi' });
  await admin.post('/api/sayimlar', {});
  const k = (await kasiyer.get('/api/bildirim-merkezi?taze=1')).data;
  assert.equal(oge(k, 'devir_notu').sayi, 1);
  assert.ok(!oge(k, 'sayim_acik'), 'kasiyer yonetici ogelerini gormez');
  assert.equal(oge((await admin.get('/api/bildirim-merkezi?taze=1')).data, 'sayim_acik').sayi, 1);
});

test('dun satis yapilip kasa kapatilmadiysa uyarir', async () => {
  const s = (await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }] })).data;
  db.prepare("UPDATE satislar SET tarih = datetime('now', '-1 day') WHERE id = ?").run(s.id);
  assert.equal(oge((await kasiyer.get('/api/bildirim-merkezi?taze=1')).data, 'kasa_acik').sayi, 1);
  const dun = require('../server/zaman').yerelGun(-1);
  await kasiyer.post('/api/kasa-kapanislari', { tarih: dun, nakit_sayilan: 0 });
  assert.ok(!oge((await kasiyer.get('/api/bildirim-merkezi?taze=1')).data, 'kasa_acik'));
});

test('ITS takilan/reddedilen bildirim ve basarisiz Medula alimi zilde gorunur (yalnizca canli baglantida)', async () => {
  const its = require('../server/kamu/its');
  const medula = require('../server/kamu/medula');
  const { ayarYaz } = require('../server/db');
  const ekle = (seri, durum, deneme) =>
    db.prepare(
      "INSERT INTO its_bildirimleri (sube_id, tip, gtin, seri_no, durum, deneme, gonderim) VALUES (1, 'deaktivasyon', '8699504010012', ?, ?, ?, datetime('now'))"
    ).run(seri, durum, deneme);
  ekle('T1', 'hata', 5);
  ekle('T2', 'hata', 2);
  ekle('T3', 'reddedildi', 1);
  db.prepare("INSERT INTO its_bildirimleri (sube_id, tip, gtin, seri_no, durum, deneme, gonderim) VALUES (1, 'deaktivasyon', '8699504010012', 'T4', 'reddedildi', 1, datetime('now', '-30 days'))").run();
  ayarYaz('kamu:medula-hata:1', JSON.stringify({ zaman: new Date().toISOString(), mesaj: 'Servise ulaşılamadı' }));

  let r = (await admin.get('/api/bildirim-merkezi?taze=1')).data;
  assert.equal(oge(r, 'its_takilan'), undefined, 'baglanti kapaliyken uyari yok');
  assert.equal(oge(r, 'medula_alinamadi'), undefined);

  its.ayarKaydet(1, { mod: 'canli', gln: '8680001000001' });
  medula.ayarKaydet(1, { mod: 'canli', eczane_kodu: '123', otomatik: true });
  try {
    r = (await admin.get('/api/bildirim-merkezi?taze=1')).data;
    assert.equal(oge(r, 'its_takilan').sayi, 1);
    assert.equal(oge(r, 'its_takilan').seviye, 'danger');
    assert.equal(oge(r, 'its_reddedilen').sayi, 1, 'yalnizca son 7 gun');
    assert.equal(oge(r, 'medula_alinamadi').sayi, 1);
    assert.equal(oge(r, 'its_takilan').link, '#kamu-baglanti');
    const k = (await kasiyer.get('/api/bildirim-merkezi')).data;
    assert.equal(oge(k, 'its_takilan'), undefined, 'kasiyer gormez');
  } finally {
    its.ayarKaydet(1, { mod: 'kapali' });
    medula.ayarKaydet(1, { mod: 'kapali' });
    db.prepare("DELETE FROM its_bildirimleri WHERE seri_no IN ('T1', 'T2', 'T3', 'T4')").run();
    ayarYaz('kamu:medula-hata:1', '');
  }
});
