// Mal Kabul ekranından aktarılan, Alış Faturaları'nda kaydı olmayan e-Fatura: borcu yazılamayan mal stoğa girmez.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
let s, a, urun;
test.before(async () => {
  s = await sunucuBaslat();
  a = await girisliIstemci(s.base, 'eczaci');
  urun = ekle("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Arşivsiz Deneme', '9900000088873', 100, 150)");
});
test.after(() => s.kapat());

const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun)?.stok || 0;
const borclar = (no) => db.prepare('SELECT tedarikci_id, tip, tutar FROM tedarikci_hareketleri WHERE belge_no = ?').all(no).map((h) => ({ ...h }));
const sayilar = () => ['mal_kabulleri', 'mal_kabul_kalemleri', 'stok_hareketleri', 'tedarikci_hareketleri', 'tedarikciler'].map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n);
const al = (no, ek) => a.post('/api/mal-kabul', { fatura_no: no, fatura_tarihi: '2026-12-01', tedarikci_vkn: '7400000001', tedarikci_ad: 'Arşivsiz Depo', fatura_odenecek: 330,
  kalemler: [{ ilac_id: urun, adet: 3, alis_fiyati: 110 }], ...ek });

test('tedarikçi bilinmiyorsa sorulur ve hiçbir şey yazılmaz; seçilince stok ve borç birlikte yazılır', async () => {
  const [once, kayit] = [stok(), sayilar()];
  const soru = await al('ARS-1');
  assert.deepEqual([soru.status, soru.data.kod, soru.data.tedarikci?.ad, soru.data.tedarikci?.vkn, soru.data.tedarikci?.tutar],
    [409, 'tedarikci_secin', 'Arşivsiz Depo', '7400000001', 330], JSON.stringify(soru.data));
  assert.equal((await al('ARS-1', { tedarikci_secimi: { id: 999999 } })).status, 404);
  assert.deepEqual([stok(), sayilar()], [once, kayit], 'soru sorulurken iz kalmaz');
  const r = await al('ARS-1', { tedarikci_secimi: { yeni: { firma_adi: 'Arşivsiz Depo', vergi_no: '7400000001' } } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const kart = db.prepare("SELECT id FROM tedarikciler WHERE vergi_no = '7400000001'").get().id;
  assert.deepEqual(borclar('ARS-1'), [{ tedarikci_id: kart, tip: 'fatura', tutar: 330 }]);
  assert.equal(stok(), once + 3);
  assert.equal((await al('ARS-1')).status, 409, 'aynı belge ikinci kez girmez');
  assert.equal(stok(), once + 3);
  // Kart artık tanınıyor: sonraki faturada soru yok
  const sonraki = await al('ARS-2', { faturasiz_kabul_onay: true });
  assert.equal(sonraki.status, 201, JSON.stringify(sonraki.data));
  assert.deepEqual(borclar('ARS-2'), [{ tedarikci_id: kart, tip: 'fatura', tutar: 330 }]);
});

test('aynı vergi numarası iki kartta: ilki seçilmez, sorulur', async () => {
  for (const ad of ['Çift Bir', 'Çift İki']) ekle('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)', ad, '7400000002');
  const once = stok();
  const r = await al('ARS-3', { tedarikci_vkn: '7400000002' });
  assert.deepEqual([r.data.kod, r.data.tedarikci?.ayni_vkn], ['tedarikci_secin', 2]);
  assert.deepEqual([stok(), borclar('ARS-3')], [once, []]);
});

test('faturası olmayan mal kabulü soru sormadan girer', async () => {
  const once = stok();
  assert.equal((await a.post('/api/mal-kabul', { kalemler: [{ ilac_id: urun, adet: 2, alis_fiyati: 110 }] })).status, 201);
  assert.equal((await a.post('/api/mal-kabul', { fatura_no: 'ELLE-1', fatura_tarihi: '2026-12-01', fatura_odenecek: null, kalemler: [{ ilac_id: urun, adet: 2, alis_fiyati: 110 }] })).status, 201);
  assert.equal(stok(), once + 4);
});

// Eski sürüm soru sormadan stoğa alıyordu; bıraktığı kayıt: stok var, tedarikçi ve borç yok, belge anahtarı duruyor
async function eskiKayit(no, tedarikciVkn) {
  const kart = db.prepare('SELECT id FROM tedarikciler WHERE vergi_no = ?').get(tedarikciVkn)?.id ?? ekle('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)', `Eski ${no}`, tedarikciVkn);
  const r = await al(no, { tedarikci_vkn: tedarikciVkn, tedarikci_id: kart, faturasiz_kabul_onay: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  db.prepare('DELETE FROM tedarikci_hareketleri WHERE mal_kabul_id = ?').run(r.data.id);
  db.prepare('UPDATE mal_kabulleri SET tedarikci_id = NULL WHERE id = ?').run(r.data.id);
  return { id: r.data.id, kart };
}
const liste = async (c = a) => (await c.get('/api/faturalar/borcu-yazilmayanlar')).data;
const yaz = (id, secim, c = a) => c.post(`/api/faturalar/borcu-yazilmayanlar/${id}`, secim ? { tedarikci_secimi: secim } : {});

test('borcu yazılmamış eski kayıt listelenir; tedarikçi sorulur, borç bir kez yazılır, stok değişmez', async () => {
  const { id, kart } = await eskiKayit('ARS-ESKI', '7400000003');
  const once = stok();
  assert.deepEqual(await liste(), [{ id: null, mal_kabul_id: id, fatura_no: 'ARS-ESKI', tedarikci_ad: null, tarih: '2026-12-01', tutar: 330 }]);
  assert.match(JSON.stringify((await a.get('/api/bildirim-merkezi')).data), /fatura_borcu_yazilmadi/);
  const soru = await yaz(id);
  assert.deepEqual([soru.status, soru.data.kod, soru.data.tedarikci.ad, soru.data.tedarikci.vkn, soru.data.tedarikci.tutar], [409, 'tedarikci_secin', '', null, 330]);
  assert.deepEqual(borclar('ARS-ESKI'), []);
  const kasiyer = await girisliIstemci(s.base, 'kasiyer');
  assert.equal((await yaz(id, { id: kart }, kasiyer)).status, 403);
  // İki istemci aynı anda: biri yazar
  const admin = await girisliIstemci(s.base, 'admin');
  const r = await Promise.all([yaz(id, { id: kart }), yaz(id, { id: kart }, admin)]);
  assert.deepEqual(r.map((x) => x.status).sort(), [201, 409], JSON.stringify(r.map((x) => x.data)));
  assert.equal((await yaz(id, { id: kart })).status, 409, 'ikinci tıklama');
  assert.deepEqual(borclar('ARS-ESKI'), [{ tedarikci_id: kart, tip: 'fatura', tutar: 330 }]);
  assert.deepEqual([stok(), await liste()], [once, []]);
  assert.ok(db.prepare("SELECT kullanici_id FROM islem_kayitlari WHERE yol = ? AND durum_kodu = 201").get(`/api/faturalar/borcu-yazilmayanlar/${id}`)?.kullanici_id, 'işlem kaydında durur');
  // Yazılan borç, mal kabul geri alınınca onunla birlikte kapanır
  assert.equal((await a.post(`/api/mal-kabul/${id}/geri-al`, { gerekce: 'yanlış giriş' })).status, 200);
  assert.equal(stok(), once - 3);
  assert.equal((await a.get(`/api/tedarikciler/${kart}/cari`)).data.bakiye, 0);
});

test('listeye girmeyenler: elle girilen tedarikçisiz mal, geri alınmış kayıt, borcu elle yazılmış belge, başka şube', async () => {
  const elle = await a.post('/api/mal-kabul', { fatura_no: 'ELLE-2', fatura_tarihi: '2026-12-01', faturasiz_kabul_onay: true, kalemler: [{ ilac_id: urun, adet: 2, alis_fiyati: 110 }] });
  assert.equal(elle.status, 201, JSON.stringify(elle.data));
  assert.equal((await yaz(elle.data.id, { yeni: { firma_adi: 'Olmaz' } })).status, 409);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tedarikciler WHERE firma_adi = 'Olmaz'").get().n, 0);

  const geri = await eskiKayit('ARS-GERI', '7400000004');
  assert.equal((await liste()).length, 1);
  assert.equal((await a.post(`/api/mal-kabul/${geri.id}/geri-al`, { gerekce: 'yanlış giriş' })).status, 200);
  assert.deepEqual(await liste(), []);
  assert.equal((await yaz(geri.id, { id: geri.kart })).status, 409);

  const elden = await eskiKayit('ARS-ELDEN', '7400000005');
  const h = ekle("INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no) VALUES (?, 1, 'fatura', 330, 'ARS-ELDEN')", elden.kart);
  assert.deepEqual(await liste(), [], 'borcu cariye elle yazılmış belge ikinci kez istenmez');
  db.prepare('UPDATE tedarikci_hareketleri SET tutar = 300 WHERE id = ?').run(h);
  assert.equal((await liste()).length, 1);
  assert.equal((await yaz(elden.id, { id: elden.kart })).status, 409, 'aynı numaralı borç varken ikinci kez yazılmaz');
  assert.equal(borclar('ARS-ELDEN').length, 1);

  const sube = ekle("INSERT INTO subeler (ad) VALUES ('Arşivsiz Şube')");
  const subeYaz = (n) => db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'eczaci'").run(n);
  subeYaz(sube);
  try {
    assert.deepEqual(await liste(), []);
    assert.equal((await yaz(elden.id, { id: geri.kart })).status, 404);
  } finally { subeYaz(1); }
  assert.deepEqual(borclar('ARS-GERI'), []);
});
