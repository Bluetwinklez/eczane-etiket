const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const { kontrolListesi } = require('../server/faturaKontrol');
const { kokpitListesi } = require('../server/alisKokpiti');

let s, eczaci, kasiyer, bSube, ted, acik, bugunku, eski, iptal, gider, diger;
function fatura(no, { sube = 1, tarih = '2020-01-01', stok = false, tur = 'alis', iptal = false } = {}) {
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih, olusturma, tedarikci_ad, tedarikci_vkn, belge_turu, iptal_tarihi)
    VALUES (?, 'elle', 'kontrol', ?, ?, '2020-01-01 09:00:00', 'Sentetik Kokpit Deposu', '9900000019', ?, ?)`)
    .run(sube, no, tarih, tur, iptal ? '2020-01-01' : null).lastInsertRowid);
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, 'Sentetik kokpit ürünü', 3, 1, 0, 0, 0, 0)`).run(id);
  if (stok) {
    const mk = Number(db.prepare('INSERT INTO mal_kabulleri (sube_id, fatura_id) VALUES (?, ?)').run(sube, id).lastInsertRowid);
    db.prepare('UPDATE faturalar SET mal_kabul_id = ? WHERE id = ?').run(mk, id);
  }
  return id;
}
test.before(async () => {
  s = await sunucuBaslat();
  eczaci = await girisliIstemci(s.base, 'eczaci');
  kasiyer = await girisliIstemci(s.base, 'kasiyer');
  bSube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Sentetik Kokpit B')").run().lastInsertRowid);
  ted = Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Sentetik Kokpit Deposu', '9900000019')").run().lastInsertRowid);
  acik = fatura('AK-ACIK');
  bugunku = fatura('AK-BUGUN', { tarih: yerelGun(), stok: true });
  eski = fatura('AK-ESKI', { stok: true });
  iptal = fatura('AK-IPTAL', { iptal: true });
  gider = fatura('AK-GIDER', { tur: 'genel_gider' });
  diger = fatura('AK-DIGER', { sube: bSube });
});
test.after(async () => { await s?.kapat(); });

test('kokpit bugünün ve açık alış faturalarını getirir, diğer belgeleri dışarıda bırakır', async () => {
  const r = await eczaci.get('/api/faturalar/alis-kokpiti?sube_id=' + bSube);
  assert.equal(r.status, 200);
  const idler = r.data.kayitlar.map((f) => f.id);
  assert.ok(idler.includes(acik));
  assert.ok(idler.includes(bugunku));
  for (const id of [eski, iptal, gider, diger]) assert.ok(!idler.includes(id));
  assert.equal(r.data.kayitlar.find((f) => f.id === acik).tedarikci_id, ted);
});

test('kontrol ilerlemesi mevcut kontrol listesi ve onay işaretleriyle aynıdır', () => {
  const f = db.prepare('SELECT * FROM faturalar WHERE id = ?').get(acik);
  const ks = db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ?').all(acik);
  const maddeler = kontrolListesi(f, ks);
  const isaretlenen = maddeler.filter((m) => m.sorun).map((m) => m.kod);
  db.prepare('UPDATE faturalar SET onay_kontrol = ? WHERE id = ?').run(JSON.stringify({ isaretlenen }), acik);
  const kart = kokpitListesi(1).kayitlar.find((k) => k.id === acik);
  assert.deepEqual(kart.kontrol, { tamam: maddeler.length, toplam: maddeler.length });
  assert.deepEqual(kart.sayim, { tamam: 0, toplam: 4 });
});

test('karekod sayısı yalnızca aynı şubenin geri alınmamış mal kabulünden gelir', () => {
  const mk = db.prepare('SELECT mal_kabul_id FROM faturalar WHERE id = ?').get(bugunku).mal_kabul_id;
  const ekle = db.prepare(`INSERT INTO karekod_hareketleri (sube_id, tip, gtin, seri_no, mal_kabul_id) VALUES (?, 'giris', '09900000000019', ?, ?)`);
  ekle.run(1, 'AK-S1', mk);
  ekle.run(bSube, 'AK-S2', mk);
  const geri = Number(db.prepare("INSERT INTO mal_kabulleri (sube_id, fatura_id, geri_alma_tarihi) VALUES (1, ?, '2020-01-01')").run(bugunku).lastInsertRowid);
  ekle.run(1, 'AK-S3', geri);
  assert.equal(kokpitListesi(1).kayitlar.find((f) => f.id === bugunku).sayim.tamam, 1);
});

test('yeni yüklenen eski tarihli belge ve kısmi teslim açık listede kalır', () => {
  const yeni = fatura('AK-YENI', { stok: true });
  db.prepare("UPDATE faturalar SET olusturma = datetime('now') WHERE id = ?").run(yeni);
  const kismi = fatura('AK-KISMI');
  db.prepare('INSERT INTO mal_kabulleri (sube_id, fatura_id) VALUES (1, ?)').run(kismi);
  const idler = kokpitListesi(1).kayitlar.map((f) => f.id);
  assert.ok(idler.includes(yeni));
  assert.ok(idler.includes(kismi));
});

test('kasiyer ve oturumsuz kullanıcı kokpite erişemez', async () => {
  assert.equal((await kasiyer.get('/api/faturalar/alis-kokpiti')).status, 403);
  assert.equal((await fetch(s.base + '/api/faturalar/alis-kokpiti')).status, 401);
  assert.equal((await eczaci.get('/api/faturalar/' + diger)).status, 404);
  assert.equal((await eczaci.get('/api/tedarikciler/kampanyalar/fatura/' + diger)).status, 404);
});

test('liste konumu ve tedarikçi parametreleri doğrulanır', async () => {
  for (const v of ['0', '-1', 'a', '1.5', '9007199254740992', '']) assert.equal((await eczaci.get('/api/faturalar/alis-kokpiti?once=' + v)).status, 400);
  for (const v of ['0', '-1', 'a', '1.5', '9007199254740992']) assert.equal((await eczaci.get('/api/siparisler/alis-onerileri?tedarikci_id=' + v)).status, 400);
});

test('sayfalama açık faturaları atlamadan ve yinelemeden getirir', async () => {
  for (let i = 0; i < 23; i++) fatura('AK-SAYFA-' + i);
  const a = (await eczaci.get('/api/faturalar/alis-kokpiti')).data;
  assert.equal(a.kayitlar.length, 20);
  assert.ok(a.sonraki);
  const b = (await eczaci.get('/api/faturalar/alis-kokpiti?once=' + a.sonraki)).data;
  assert.ok(b.kayitlar.length > 0);
  assert.ok(b.kayitlar.every((f) => !a.kayitlar.some((x) => x.id === f.id)));
  assert.equal(b.sonraki, null);
});
