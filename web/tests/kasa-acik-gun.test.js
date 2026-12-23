// Kapatılmamış günler: son kapanıştan sonraki her açık gün listelenir, ayrı kapatılabilir ya da bugünün beklenen nakdine
// ayrı satırla devredilir. Aynı para iki kez sayılmaz; hiç kapanış yapmamış eczanede devir yoktur.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, baseDb } = require('../server/db');
const { yerelGun } = require('../server/zaman');

const KAPANIS = '/api/kasa-kapanislari';
const gun = (once) => yerelGun(-once);
const TABLOLAR = ['kasa_kapanislari', 'kasa_hareketleri', 'iadeler', 'satis_odemeleri', 'cari_hareketler', 'hediye_cekleri', 'satislar'];
let s;
let c;

test.before(async () => {
  s = await sunucuBaslat();
  c = await girisliIstemci(s.base, 'eczaci');
});
test.after(() => s.kapat());
test.beforeEach(() => {
  db.exec('PRAGMA foreign_keys = OFF');
  for (const t of TABLOLAR) db.exec(`DELETE FROM ${t}`);
  db.exec('PRAGMA foreign_keys = ON');
});

const satis = (once, tutar, odeme = 'nakit', saat = '09:00:00') => Number(db
  .prepare('INSERT INTO satislar (sube_id, toplam_tutar, odeme_tipi, tarih) VALUES (1, ?, ?, ?)')
  .run(tutar, odeme, `${gun(once)} ${saat}`).lastInsertRowid);
const hareket = (once, tip, tutar) => Number(db
  .prepare("INSERT INTO kasa_hareketleri (sube_id, tip, tutar, aciklama, tarih) VALUES (1, ?, ?, 'deneme', ?)")
  .run(tip, tutar, `${gun(once)} 10:00:00`).lastInsertRowid);
const ozet = async (once = 0) => (await c.get(`${KAPANIS}/ozet?tarih=${gun(once)}`)).data;
const kapat = (once, sayilan, ek = {}) => c.post(KAPANIS, { tarih: gun(once), nakit_sayilan: sayilan, ...ek });
async function kapatildi(once, sayilan) {
  const r = await kapat(once, sayilan);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}

test('ilk kapanıştan önceki günler devredilmez ve listelenmez', async () => {
  satis(400, 5000);
  satis(2, 700);
  satis(0, 100);
  const o = await ozet();
  assert.equal(o.beklenen_nakit, 100);
  assert.deepEqual(o.acik_gunler, []);
  const k = await kapatildi(0, 100);
  assert.equal(k.fark, 0);
  assert.equal(k.devir_nakit_sistem, 0);
  assert.equal(k.devir_acik, null);
});

test('kapatılmayan günün nakdi bugüne bir kez devredilir; o gün sonradan kapatılamaz ve değiştirilemez', async () => {
  satis(3, 40);
  await kapatildi(3, 40);
  satis(2, 2000);
  const h = hareket(2, 'cikis', 300);
  satis(1, 90, 'kredi_karti');
  satis(0, 3000);

  const o = await ozet();
  assert.equal(o.nakit, 3000);
  assert.equal(o.devir_nakit, 0);
  assert.equal(o.devir_acik_nakit, 1700);
  // Yalnız kartla satış olan gün listede yoktur
  assert.deepEqual(o.acik_gunler, [{ tarih: gun(2), nakit: 1700 }]);
  assert.equal(o.beklenen_nakit, 4700);
  const x = (await c.get(KAPANIS + '/x-raporu')).data;
  assert.equal(x.beklenen_nakit, 4700);
  assert.deepEqual(x.acik_gunler, o.acik_gunler);

  const k = await kapatildi(0, 4700);
  assert.equal(k.fark, 0);
  assert.equal(k.nakit_sistem, 3000);
  assert.equal(k.devir_nakit_sistem, 1700);
  const devirAcik = { nakit: 1700, gunler: [{ tarih: gun(2), nakit: 1700 }] };
  assert.deepEqual(k.devir_acik, devirAcik);
  const [satir, eski] = (await c.get(KAPANIS)).data;
  assert.deepEqual(satir.devir_acik, devirAcik);
  assert.equal(eski.devir_acik, null);
  assert.equal((await c.get(KAPANIS + '/x-raporu')).data.beklenen_nakit, 4700);

  // Devredilen gün: kapanış, kasa hareketi silme ve tahsilat geri alma reddedilir
  assert.equal((await ozet(2)).devredildi, gun(0));
  const red = await kapat(2, 1700);
  assert.equal(red.status, 409);
  assert.equal(red.data.kod, 'devredildi');
  assert.equal((await c.del(`${KAPANIS}/hareketler/${h}`)).status, 409);
  // Nakdi olmayan gün devre girmedi; sonradan kapatılabilir ve kayıtlı devri bozmaz
  await kapatildi(1, 0);
  assert.deepEqual((await c.get(KAPANIS)).data[0].devir_acik, devirAcik);
  assert.equal((await kapat(2, 1700)).status, 409);

  // Muhasebe günlük nakdi devirsiz gösterir: üç günün toplamı kasaya giren paradır
  const m = (await c.get(`/api/muhasebe/kasa?baslangic=${gun(3)}&bitis=${gun(0)}`)).data;
  assert.equal(m.reduce((t, g) => t + g.beklenen_nakit, 0), 40 + 1700 + 3000);
  assert.equal(m.find((g) => g.tarih === gun(0)).kasa_farki, 0);
});

test('devredilen günün tahsilatı geri alınamaz; devredilmemiş günün tahsilatı alınır ve devir azalır', async () => {
  const m = (await c.post('/api/musteriler', { ad_soyad: 'Deneme Devir' })).data;
  const tahsilat = async (tutar) => {
    const { id } = (await c.post(`/api/veresiye/${m.id}/tahsilat`, { tutar, odeme_tipi: 'nakit' })).data;
    db.prepare('UPDATE cari_hareketler SET tarih = ? WHERE id = ?').run(`${gun(1)} 09:00:00`, id);
    return id;
  };
  await kapatildi(2, 0);
  db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, tarih) VALUES (?, 1, 'borc', 500, ?)").run(m.id, `${gun(5)} 09:00:00`);
  const a = await tahsilat(50);
  const b = await tahsilat(30);
  assert.equal((await ozet()).beklenen_nakit, 80);
  assert.equal((await c.post(`/api/veresiye/tahsilat/${a}/geri-al`, {})).status, 201);
  assert.equal((await ozet()).beklenen_nakit, 30);
  assert.equal((await kapatildi(0, 30)).fark, 0);
  const red = await c.post(`/api/veresiye/tahsilat/${b}/geri-al`, {});
  assert.equal(red.status, 409);
  assert.equal(red.data.kod, 'kasa_kapali');
  assert.match(red.data.error, /devredildi/);
});

test('açık günler tek tek kapatılınca bugüne devredilmez', async () => {
  await kapatildi(4, 0);
  satis(3, 10);
  satis(1, 200);
  satis(0, 3000);
  assert.deepEqual((await ozet()).acik_gunler.map((g) => g.nakit), [10, 200]);
  assert.equal((await kapatildi(3, 10)).devir_nakit_sistem, 0);
  assert.deepEqual((await ozet()).acik_gunler, [{ tarih: gun(1), nakit: 200 }]);
  assert.equal((await kapatildi(1, 200)).devir_nakit_sistem, 0);
  const o = await ozet();
  assert.deepEqual(o.acik_gunler, []);
  assert.equal(o.beklenen_nakit, 3000);
  assert.equal((await kapatildi(0, 3000)).fark, 0);
});

test('önce yeni gün kapatılırsa eski gün ona devredilir, bugüne kalmaz', async () => {
  await kapatildi(4, 0);
  satis(3, 10);
  satis(1, 200);
  satis(0, 3000);
  const k = await kapatildi(1, 210);
  assert.equal(k.fark, 0);
  assert.deepEqual(k.devir_acik.gunler, [{ tarih: gun(3), nakit: 10 }]);
  assert.equal((await kapat(3, 10)).status, 409);
  assert.equal((await ozet()).beklenen_nakit, 3000);
});

test('önceki kapanıştan sonraki nakit ile açık gün devri ayrı satırdır', async () => {
  await kapatildi(2, 0);
  satis(2, 5); // kapanıştan sonra, aynı gün
  satis(1, 70);
  const o = await ozet();
  assert.equal(o.devir_nakit, 5);
  assert.equal(o.devir_tarih, gun(2));
  assert.equal(o.devir_acik_nakit, 70);
  const k = await kapatildi(0, 75);
  assert.equal(k.fark, 0);
  assert.equal(k.devir_nakit_sistem, 75);
  assert.equal(k.devir_acik.nakit, 70);
});

test('toplamı sıfır olan açık günler de devredilmiş sayılır', async () => {
  await kapatildi(3, 0);
  hareket(2, 'giris', 100);
  hareket(1, 'cikis', 100);
  assert.equal((await ozet()).acik_gunler.length, 2);
  assert.equal((await kapatildi(0, 0)).devir_acik.gunler.length, 2);
  assert.equal((await kapat(2, 100)).status, 409);
});

test('eski sürümün devretmediği gün devredilmiş sayılmaz, sonradan kapatılabilir', async () => {
  await kapatildi(3, 0);
  satis(3, 5);
  satis(2, 2000);
  await kapatildi(0, 0);
  // Eski sürüm yalnız önceki kapanışın sonrasını (5) saklardı
  db.prepare('UPDATE kasa_kapanislari SET devir_nakit_sistem = 5 WHERE tarih = ?').run(gun(0));
  assert.equal((await c.get(KAPANIS)).data[0].devir_acik, null);
  assert.equal((await ozet(2)).devredildi, null);
  const k = await kapatildi(2, 2000);
  assert.equal(k.fark, 0);
  assert.equal(k.devir_nakit_sistem, 0);
});

test('son kapanış 31 gün önceyse devir sürer, 32 gün önceyse ilk kapanış gibi davranılır', async () => {
  await kapatildi(32, 0);
  satis(32, 5); // kapanıştan sonra, aynı gün
  satis(20, 700);
  satis(0, 100);
  // Dünün ekranında ara 31 gündür
  const dun = await ozet(1);
  assert.equal(dun.eski_kapanis, null);
  assert.deepEqual([dun.devir_nakit, dun.devir_acik_nakit], [5, 700]);

  const o = await ozet();
  assert.equal(o.eski_kapanis, gun(32));
  assert.deepEqual([o.devir_nakit, o.devir_acik_nakit, o.acik_gunler, o.beklenen_nakit], [0, 0, [], 100]);
  const x = (await c.get(KAPANIS + '/x-raporu')).data;
  assert.deepEqual([x.eski_kapanis, x.beklenen_nakit], [gun(32), 100]);
  const k = await kapatildi(0, 100);
  assert.deepEqual([k.fark, k.devir_nakit_sistem, k.devir_acik], [0, 0, null]);
  assert.equal((await c.get(KAPANIS)).data[0].devir_acik, null);
  assert.equal((await ozet()).beklenen_nakit, 100);

  // Devredilmeyen gün sonradan kapatılabilir; parası yalnız kendi kapanışındadır
  assert.equal((await ozet(20)).devredildi, null);
  const eski = await kapatildi(20, 700);
  assert.deepEqual([eski.fark, eski.devir_nakit_sistem], [0, 0]);
  assert.equal((await c.get(KAPANIS)).data[0].devir_acik, null);
});

test('uzun arada önce ara gün kapatılırsa kalan günler ona göre devredilir, para bir kez sayılır', async () => {
  await kapatildi(40, 0);
  satis(35, 11);
  satis(15, 200);
  satis(3, 30);
  satis(0, 1);
  assert.equal((await ozet()).beklenen_nakit, 1);
  const ara = await kapatildi(15, 211);
  assert.deepEqual([ara.fark, ara.devir_acik.gunler], [0, [{ tarih: gun(35), nakit: 11 }]]);
  const o = await ozet();
  assert.deepEqual([o.eski_kapanis, o.acik_gunler], [null, [{ tarih: gun(3), nakit: 30 }]]);
  assert.equal((await kapatildi(0, 31)).fark, 0);
  assert.equal((await kapat(35, 11)).status, 409);
});

test('eski sürümün uzun arada devrettiği kapanış sonrası nakit kayıtta değişmez', async () => {
  await kapatildi(50, 0);
  satis(50, 5);
  await kapatildi(0, 5);
  db.prepare('UPDATE kasa_kapanislari SET devir_nakit_sistem = 5, fark = 0 WHERE tarih = ?').run(gun(0));
  const x = (await c.get(KAPANIS + '/x-raporu')).data;
  assert.deepEqual([x.devir_nakit, x.beklenen_nakit], [5, 5]);
});

test('ekranda görülen beklenen nakit değiştiyse kapanış yazılmaz', async () => {
  satis(0, 1000);
  const { beklenen_nakit: gorulen } = await ozet();
  satis(0, 200);
  const red = await kapat(0, 1000, { beklenen_nakit: gorulen });
  assert.equal(red.status, 409);
  assert.equal(red.data.kod, 'beklenen_degisti');
  assert.equal(red.data.beklenen_nakit, 1200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM kasa_kapanislari').get().n, 0);
  assert.equal((await kapat(0, 1000, { beklenen_nakit: 1200 })).data.fark, -200);
});

test('kör kapanışta kasiyer açık günün yalnız tarihini görür; yanıt beklenen tutarı ele vermez', async () => {
  const admin = await girisliIstemci(s.base, 'admin');
  const kasiyer = await girisliIstemci(s.base, 'kasiyer');
  await kapatildi(2, 0);
  satis(1, 321);
  assert.equal((await admin.put('/api/ayarlar', { kor_kapanis: true })).status, 200);
  try {
    const o = (await kasiyer.get(KAPANIS + '/ozet')).data;
    assert.deepEqual(o.acik_gunler, [{ tarih: gun(1) }]);
    assert.doesNotMatch(JSON.stringify(o), /321|nakit/);
    const r = await kasiyer.post(KAPANIS, { nakit_sayilan: 0, beklenen_nakit: 1 });
    assert.equal(r.status, 201);
    assert.doesNotMatch(JSON.stringify(r.data), /321|devir/);
    assert.doesNotMatch(JSON.stringify((await kasiyer.get(KAPANIS)).data), /321|devir/);
    const red = await kasiyer.post(KAPANIS, { tarih: gun(1), nakit_sayilan: 0 });
    assert.equal(red.status, 409);
    assert.doesNotMatch(JSON.stringify(red.data), /321/);
  } finally {
    await admin.put('/api/ayarlar', { kor_kapanis: false });
  }
});

test('açık günün nakdi, o gün tek başına kapatılsa beklenecek nakitle aynıdır', async () => {
  await kapatildi(2, 0);
  satis(1, 100.1);
  const karma = satis(1, 99.99, 'karma');
  const ode = db.prepare('INSERT INTO satis_odemeleri (satis_id, odeme_tipi, tutar) VALUES (?, ?, ?)');
  ode.run(karma, 'nakit', 33.33);
  ode.run(karma, 'kredi_karti', 66.66);
  const iade = db.prepare('INSERT INTO iadeler (satis_id, sube_id, toplam_tutar, odeme_tipi, tarih) VALUES (?, 1, ?, ?, ?)');
  for (let i = 0; i < 2; i++) iade.run(karma, 10.05, 'karma', `${gun(1)} 11:00:00`);
  const dovizli = satis(1, 400);
  db.prepare("UPDATE satislar SET doviz_cinsi = 'EUR', doviz_tutari = 11.11, doviz_kuru = 37.123 WHERE id = ?").run(dovizli);
  db.prepare("INSERT INTO hediye_cekleri (sube_id, kod, tutar, bakiye, odeme_tipi, olusturma) VALUES (1, 'DENEME1', 25, 25, 'nakit', ?)").run(`${gun(1)} 12:00:00`);
  hareket(1, 'giris', 7.07);
  const tek = await ozet(1);
  const o = await ozet();
  assert.deepEqual(o.acik_gunler, [{ tarih: gun(1), nakit: tek.nakit }]);
  assert.equal(o.devir_acik_nakit, tek.nakit);
});

test('X raporu ve hareket listesi gün sınırında doğrudur, dizinli aralık kullanır', async () => {
  // Yerel gün UTC 21:00'de başlar
  satis(1, 1, 'nakit', '20:59:59');
  satis(1, 10, 'nakit', '21:00:00');
  satis(0, 100, 'nakit', '20:59:59');
  satis(0, 1000, 'nakit', '21:00:00');
  const ekle = db.prepare("INSERT INTO kasa_hareketleri (sube_id, tip, tutar, aciklama, tarih) VALUES (1, 'giris', ?, 'sınır', ?)");
  ekle.run(1, `${gun(1)} 20:59:59`);
  ekle.run(2, `${gun(1)} 21:00:00`);
  ekle.run(4, `${gun(0)} 20:59:59`);
  ekle.run(8, `${gun(0)} 21:00:00`);
  const asil = baseDb.prepare;
  const sorgular = new Set();
  baseDb.prepare = function (sql) {
    sorgular.add(sql);
    return asil.call(baseDb, sql);
  };
  let x;
  let liste;
  try {
    x = (await c.get(KAPANIS + '/x-raporu')).data;
    liste = (await c.get(KAPANIS + '/hareketler')).data;
  } finally {
    delete baseDb.prepare;
  }
  assert.equal(x.saatlik.reduce((t, r) => t + r.ciro, 0), 110);
  assert.deepEqual(x.saatlik.map((r) => r.saat), [0, 23]);
  assert.equal(x.personel.reduce((t, r) => t + r.ciro, 0), 110);
  assert.deepEqual(x.hareketler.map((h) => h.tutar), [2, 4]);
  assert.deepEqual(liste.map((h) => h.tutar), [4, 2]);
  assert.equal(x.kasa_giris, 6);

  const satisSorgulari = [...sorgular].filter((q) => /FROM satislar/.test(q) && /strftime|personel/.test(q));
  assert.equal(satisSorgulari.length, 2);
  for (const q of satisSorgulari) {
    const plan = db.prepare('EXPLAIN QUERY PLAN ' + q).all(...Array((q.match(/\?/g) || []).length).fill(null)).map((p) => p.detail).join('\n');
    assert.match(plan, /idx_satislar_sube_tarih \(sube_id=\? AND tarih>\? AND tarih<\?\)/);
  }
  const hareketSorgulari = [...sorgular].filter((q) => /FROM kasa_hareketleri/.test(q));
  assert.equal(hareketSorgulari.length, 3);
  for (const q of hareketSorgulari) assert.match(q, /tarih BETWEEN COALESCE/);
});
