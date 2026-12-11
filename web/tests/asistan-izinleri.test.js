const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const ayarYolu = '/api/asistan/izinler';
const aracYolu = '/api/asistan/calistir';
const stok = { ad: 'stok.ozet', girdi: {} };
const gorev = { ad: 'gorev.ekle', girdi: { baslik: 'Rafları düzenle' } };

test('asistan izinleri rolü ve etkin şubeyi daraltır, eski onay geri açılamaz', async (t) => {
  const { base, kapat } = await sunucuBaslat();
  t.after(kapat);
  const admin = await girisliIstemci(base, 'admin');
  const eczaci = await girisliIstemci(base, 'eczaci');
  const kasiyer = await girisliIstemci(base, 'kasiyer');
  const digerSube = db.prepare("INSERT INTO subeler(ad) VALUES ('Deneme Şubesi')").run().lastInsertRowid;
  const ilk = await admin.get(ayarYolu);
  assert.equal(ilk.status, 200);
  const { surum, kapali } = ilk.data;
  assert.deepEqual(kapali.kasiyer, []);
  assert.equal((await kasiyer.get(ayarYolu)).status, 403);
  assert.equal((await eczaci.put(ayarYolu, { surum, kapali })).status, 403);
  assert.equal((await admin.put(ayarYolu, { surum, kapali, sube_id: digerSube })).status, 400);
  assert.equal((await admin.put(ayarYolu, { surum, kapali: { ...kapali, kasiyer: ['bilinmeyen'] } })).status, 400);
  const onizleme = await kasiyer.post(aracYolu, gorev);
  assert.equal(onizleme.status, 200);

  const sonuc = await admin.put(ayarYolu, { surum, kapali: { ...kapali, kasiyer: ['okuma', 'yazma'] } });
  assert.equal(sonuc.status, 200);
  assert.notEqual(sonuc.data.surum, surum);
  assert.equal((await admin.put(ayarYolu, { surum, kapali })).status, 409);
  const liste = (await kasiyer.get('/api/asistan/araclar')).data.araclar;
  assert.ok(liste.length);
  assert.ok(liste.every((a) => a.tur === 'gezinme'));
  assert.equal((await kasiyer.post(aracYolu, stok)).status, 403);
  assert.equal((await eczaci.post(aracYolu, stok)).status, 200);
  assert.equal((await kasiyer.post(aracYolu, gorev)).status, 403);
  const sohbet = await kasiyer.post('/api/asistan', {
    pencere: true, yerel: true, mesajlar: [{ rol: 'kullanici', metin: 'Stok durumu' }]
  });
  assert.match(sohbet.data.yanit, /yetkiniz yok/i);

  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'kasiyer'").run(digerSube);
  assert.equal((await kasiyer.post(aracYolu, stok)).status, 200);
  assert.equal((await kasiyer.onay('/api/asistan/onayla', { onayKimligi: onizleme.data.onayKimligi })).status, 404);
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'kasiyer'").run(ilk.data.subeId);
  const ac = await admin.put(ayarYolu, { surum: sonuc.data.surum, kapali });
  assert.equal(ac.status, 200);
  assert.equal((await kasiyer.post(aracYolu, { ad: 'sistem.saglik', girdi: {} })).status, 403);
  assert.equal(db.prepare("SELECT COUNT(*) AS adet FROM islem_kayitlari WHERE kaynak = 'ayar_degisikligi' AND yol = ?")
    .get(ayarYolu).adet, 2);
});

test('aynı oturumdaki önizleme kategori kapatılıp açıldığında ve toplu onayda geçersizdir', async (t) => {
  const { base, kapat } = await sunucuBaslat();
  t.after(kapat);
  const admin = await girisliIstemci(base, 'admin');
  const kasiyer = await girisliIstemci(base, 'kasiyer');
  const ilk = (await admin.get(ayarYolu)).data;
  const tek = (await kasiyer.post(aracYolu, gorev)).data;
  const grup = (await kasiyer.post('/api/asistan', { pencere: true, yerel: true,
    mesajlar: [{ rol: 'kullanici', metin: 'İşlem: ' + JSON.stringify(gorev) }]
  })).data;
  assert.ok(tek.onayKimligi && grup.grupKimligi);
  const kapatilan = (await admin.put(ayarYolu, { surum: ilk.surum, kapali: { ...ilk.kapali, kasiyer: ['yazma'] } })).data;
  assert.equal((await admin.put(ayarYolu, { surum: kapatilan.surum, kapali: ilk.kapali })).status, 200);
  const onayla = (onayKimligi) => kasiyer.onay('/api/asistan/onayla', { onayKimligi });
  assert.equal((await onayla(tek.onayKimligi)).status, 409);
  assert.equal((await onayla(grup.grupKimligi)).status, 409);
  const yeni = (await kasiyer.post(aracYolu, gorev)).data;
  assert.equal((await onayla(yeni.onayKimligi)).status, 200);
});
