const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.ECZANEM_SAAT_FARKI = '3';
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('Türkiye saati 01:30 iken bugün, dün ve SKT sınırı yerel takvimden gelir', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-31T22:30:00Z') });
  const server = await sunucuBaslat();
  t.after(() => server.kapat());
  const admin = await girisliIstemci(server.base, 'admin');

  const satis = db.prepare('INSERT INTO satislar (sube_id, tarih, toplam_tutar) VALUES (1, ?, ?)');
  satis.run('2027-01-30 21:15:00', 21); // Türkiye: 31 Ocak 00:15
  satis.run('2027-01-31 21:15:00', 37); // Türkiye: 1 Şubat 00:15
  const sicaklik = db.prepare('INSERT INTO sicaklik_kayitlari (sube_id, tarih, sicaklik) VALUES (1, ?, 5)');
  sicaklik.run('2027-01-31 20:59:00'); // Dün
  db.prepare('UPDATE ilac_partileri SET skt = NULL').run();
  const parti = db.prepare('INSERT INTO ilac_partileri (ilac_id, sube_id, skt, giris_miktari, miktar) VALUES (1, 1, ?, 1, 1)');
  parti.run('2027-01-31'); // Dün doldu
  parti.run('2027-03-03'); // Yerel bugünden tam 30 gün sonra
  parti.run('2027-03-04');

  const oneriler = async () => {
    const { status, data } = await admin.get('/api/bildirim-merkezi?taze=1');
    assert.equal(status, 200);
    return Object.fromEntries(data.ogeler.map(({ kod, sayi }) => [kod, sayi]));
  };
  let bildirimler = await oneriler();
  assert.equal(bildirimler.kasa_acik, 1);
  assert.equal(bildirimler.sicaklik_olcum_yok, 1);
  assert.equal(bildirimler.skt_gecmis, 1);
  assert.equal(bildirimler.skt_yakin, 1);

  sicaklik.run('2027-01-31 21:01:00'); // Bugün
  db.prepare('INSERT INTO kasa_kapanislari (sube_id, tarih) VALUES (1, ?)').run('2027-01-31');
  bildirimler = await oneriler();
  assert.equal(bildirimler.kasa_acik, undefined);
  assert.equal(bildirimler.sicaklik_olcum_yok, undefined);

  const { data: kalite } = await admin.get('/api/kalite/sicaklik');
  assert.equal(kalite.ozet.bugun_olcum, 1);
  const { data: kasa } = await admin.get('/api/kasa-kapanislari/ozet');
  assert.equal(kasa.tarih, '2027-02-01');
  assert.equal(kasa.toplam, 37);
  const { data: mobil } = await admin.get('/api/mobil/ozet');
  assert.equal(mobil.toplam, 37);
  assert.equal(mobil.onceki.toplam, 21);
  assert.equal(mobil.skt_yakin, 2); // Mobil uyarı, geçmiş partileri de sayar.
  const { data: rapor } = await admin.get('/api/raporlar/satis?baslangic=2027-02-01&bitis=2027-02-01');
  assert.deepEqual(rapor.map(({ donem, toplam_ciro }) => [donem, toplam_ciro]), [['2027-02-01', 37]]);
});
