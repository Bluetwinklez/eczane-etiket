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
