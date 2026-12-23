// Kapanıştan sonraki işlem hangi kasaya yazılır: ekran tarihini söyler, nakdi bir kez devreder,
// kartı dahil sonraki kapanışın ekranında görünür. Gün sınırı Türkiye saatidir.
process.env.TZ = 'America/New_York';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const KAPANIS = '/api/kasa-kapanislari';

// Bütün kayıtları bir gün geriye alır: bir sonraki güne geçilmiş gibi olur
function gunGec() {
  db.exec("UPDATE kasa_kapanislari SET tarih = date(tarih, '-1 day'), olusturma_tarihi = datetime(olusturma_tarihi, '-1 day')");
  for (const t of ['satislar', 'iadeler']) db.exec(`UPDATE ${t} SET tarih = datetime(tarih, '-1 day')`);
}

test('nakit, kart, iptal ve iade: kuruşu kuruşuna tek kez sayılır, sonraki kapanışta görünür', async () => {
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    db.exec('UPDATE ilaclar SET satis_fiyati = 12.35 WHERE id = 1');
    db.exec('UPDATE ilac_stok SET stok = 100 WHERE ilac_id = 1');
    const sat = async (adet, odeme_tipi = 'nakit') => {
      const r = await eczaci.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet }], odeme_tipi });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data;
    };
    const ozetAl = async () => (await eczaci.get(KAPANIS + '/ozet')).data;

    const once = await sat(1);
    const iptalEdilen = await sat(5);
    assert.equal((await eczaci.post(`/api/iadeler/iptal/${iptalEdilen.id}`, { neden: 'yanlış' })).status, 201);
    assert.equal((await eczaci.post(KAPANIS, { nakit_sayilan: 12.35 })).data.fark, 0);
    // Dönem kilidi (en geç dün) satışı engellemez
    require('../server/donemKilidi').kilitAyarla(require('../server/zaman').yerelGun(-1));

    const nakit = await sat(2);
    await sat(3, 'kredi_karti');
    assert.equal(nakit.kasa_kapali, true);
    assert.equal((await eczaci.post(`/api/iadeler/iptal/${nakit.id}`, { neden: 'yanlış' })).status, 409);
    const kalem = db.prepare('SELECT id FROM satis_kalemleri WHERE satis_id = ?').get(once.id);
    assert.equal((await eczaci.post('/api/iadeler', { satis_id: once.id, kalemler: [{ satis_kalem_id: kalem.id, adet: 1 }] })).status, 201);
    // Başka şubenin kapanış sonrası satışı karışmaz
    db.prepare("INSERT INTO subeler (id, ad) VALUES (77, 'Deneme Şube')").run();
    db.prepare("INSERT INTO satislar (sube_id, toplam_tutar, odeme_tipi) VALUES (77, 999, 'kredi_karti')").run();
    assert.equal((await ozetAl()).onceki_sonrasi, null);

    gunGec();
    await sat(4);
    const ikinci = await ozetAl();
    const o = ikinci.onceki_sonrasi;
    assert.ok(o.tarih < ikinci.tarih);
    assert.deepEqual([o.adet, o.nakit, o.kart], [3, 12.35, 37.05]);
    assert.deepEqual([ikinci.nakit, ikinci.kart, ikinci.devir_nakit, ikinci.beklenen_nakit], [49.4, 0, 12.35, 61.75]);
    const kayit = (await eczaci.post(KAPANIS, { nakit_sayilan: 61.75 })).data;
    assert.deepEqual([kayit.nakit_sistem, kayit.kart_sistem, kayit.devir_nakit_sistem, kayit.fark], [49.4, 0, 12.35, 0]);
    // Kapatıldıktan sonra da o günün ekranında aynı liste durur
    assert.equal((await ozetAl()).onceki_sonrasi.kart, 37.05);

    // Üçüncü gün: bir daha sayılmaz
    gunGec();
    const ucuncu = await ozetAl();
    assert.deepEqual([ucuncu.onceki_sonrasi, ucuncu.devir_nakit, ucuncu.beklenen_nakit], [null, 0, 0]);
  } finally {
    await s.kapat();
  }
});

test('uyarıdaki kasa günü bilgisayar saat dilimine değil Türkiye saatine göredir', () => {
  const oku = (ad) => fs.readFileSync(path.join(__dirname, '..', 'public', 'js', ad), 'utf8');
  const kutu = {};
  const gece = Date.UTC(2026, 11, 23, 21, 30); // Türkiye 24.12 00:30, New York 23.12 16:30
  class SabitDate extends Date {
    constructor(...a) { super(...(a.length ? a : [gece])); }
  }
  const depo = { getItem: () => null, setItem: () => {} };
  const ortam = { Date: SabitDate, localStorage: depo, navigator: { language: 'tr-TR' }, window: {}, document: { documentElement: {}, addEventListener: () => {} }, Intl };
  const UI = vm.runInNewContext(oku('web-dil.js') + oku('ui.js') + '\nUI', ortam);
  assert.equal(UI.kasaGunu(new Date(gece - 31 * 60000)), '2026-12-23');
  assert.equal(UI.kasaGunu(new Date(gece)), '2026-12-24');
  UI.kasaUyarisi(kutu, true);
  assert.equal(kutu.hidden, false);
  assert.match(kutu.innerHTML, /24\.12\.2026 tarihli kasaya kapanıştan sonra yazılır/);
});
