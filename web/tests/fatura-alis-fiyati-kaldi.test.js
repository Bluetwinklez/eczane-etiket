// "Tüm ürünleri stoğa ekle" katalog alış fiyatını kendiliğinden yazmaz; eski kalan fiyat söylenir, kullanıcı isteyince yazılır.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let s, a;
test.before(async () => {
  s = await sunucuBaslat();
  a = await girisliIstemci(s.base, 'eczaci');
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Fiyat Kaldı Deposu', '7900000001')").run();
});
test.after(() => s.kapat());

const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
let sira = 0;
// satirlar: [{ eski, birim, adet, mf }]; KDV %0 olduğundan birim fiyat = maliyet
async function stogaAl(satirlar) {
  const no = `KALDI-${++sira}`;
  const toplam = satirlar.reduce((n, k) => n + k.birim * k.adet, 0);
  const id = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'xml', 'okundu', 'Fiyat Kaldı Deposu', '7900000001', ?, date('now', '-1 day'), 'TRY', ?, 0, ?)`, no, toplam, toplam);
  const urunler = satirlar.map((k, i) => {
    const urun = ekle('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, ?, 500)', `${no} ürün ${i + 1}`, `99100000${String(sira * 10 + i).padStart(5, '0')}`, k.eski);
    ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, mf, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
      VALUES (?, ?, ?, ?, ?, ?, 'KUTU', ?, ?, 0, 0)`, id, i + 1, `${no} ürün ${i + 1}`, urun, k.adet, k.mf || 0, k.birim, k.birim * k.adet);
    return urun;
  });
  const { data: f } = await a.get('/api/faturalar/' + id);
  const r = await a.put('/api/faturalar/' + id, { onayla: true, otomatik_stok: true, tedarikci_sor: true, skt_bos_sor: true, revizyon: f.revizyon,
    kontrol_onay: ['toplam', 'kdv', 'mukerrer', 'katalog', 'fiyat', 'skt'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.mal_kabul_id, JSON.stringify(r.data));
  return { id, no, urunler, sonuc: r.data };
}
const alis = (u) => db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id = ?').get(u).alis_fiyati;
const stok = (u) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(u)?.stok || 0;
const kalan = async (id) => ((await a.get('/api/faturalar/' + id)).data.alis_fiyati_bekleyen || []).map((k) => [k.ilac_id, k.eski, k.yeni]);
const uygula = (id, ek = {}) => a.post('/api/mal-kabul/alis-fiyati-uygula', { fatura_id: id, ...ek });
const geriAl = async (kabul) => assert.equal((await a.post(`/api/mal-kabul/${kabul}/geri-al`, { gerekce: 'Yanlış giriş' })).status, 200);

test('fiyat kendiliğinden yazılmaz ve söylenir; istenince bir kez yazılır, geri almada stokla birlikte döner', async () => {
  const { id, urunler: [artan, ayni, bedelsiz], sonuc } = await stogaAl([{ eski: 40, birim: 60, adet: 10, mf: 2 }, { eski: 30, birim: 30, adet: 1 }, { eski: 20, birim: 0, adet: 1 }]);
  assert.equal(alis(artan), 40);
  assert.deepEqual(sonuc.alis_fiyati_bekleyen.map((k) => [k.eski, k.yeni]), [[40, 50]], 'mal fazlası dahil birim maliyet önerilir; değişmeyen ve sıfır tutarlı satır listelenmez');
  assert.deepEqual(await kalan(id), [[artan, 40, 50]]);

  const kasiyer = await girisliIstemci(s.base, 'kasiyer');
  assert.equal((await kasiyer.post('/api/mal-kabul/alis-fiyati-uygula', { fatura_id: id })).status, 403);
  assert.equal(alis(artan), 40);

  const r = await uygula(id);
  assert.deepEqual([r.status, r.data.degisen.map((k) => [k.eski, k.yeni])], [200, [[40, 50]]]);
  assert.deepEqual([alis(artan), alis(ayni), alis(bedelsiz), await kalan(id)], [50, 30, 20, []]);
  assert.deepEqual((await uygula(id)).data.degisen, [], 'ikinci tıklama bir şey yazmaz');

  await geriAl(sonuc.mal_kabul_id);
  assert.deepEqual([stok(artan), alis(artan), await kalan(id)], [0, 40, []]);
});

test('fiyat yazılmadan geri almada katalog fiyatı aynı kalır', async () => {
  const { id, urunler: [u], sonuc } = await stogaAl([{ eski: 40, birim: 60, adet: 3 }]);
  await geriAl(sonuc.mal_kabul_id);
  assert.deepEqual([stok(u), alis(u), await kalan(id)], [0, 40, []]);
});

test('yarıdan fazla düşüş sorulur; istenmezse yalnız o ürün eski fiyatta kalır', async () => {
  const { id, urunler: [dusen, artan] } = await stogaAl([{ eski: 150.8, birim: 16.5, adet: 20 }, { eski: 10, birim: 12, adet: 1 }]);
  const soru = await uygula(id);
  assert.deepEqual([soru.status, soru.data.kod, alis(dusen), alis(artan)], [409, 'alis_dususu', 150.8, 10]);
  assert.match(soru.data.error, /150,80 → 16,50/);
  assert.equal((await uygula(id, { alis_dususu_onay: false })).status, 200);
  assert.deepEqual([alis(dusen), alis(artan), await kalan(id)], [150.8, 12, [[dusen, 150.8, 16.5]]]);
  assert.equal((await uygula(id, { alis_dususu_onay: true })).status, 200);
  assert.equal(alis(dusen), 16.5);
});

test('katalog fiyatı sonradan değiştiyse eski fatura fiyatı önerilmez ve yazılmaz', async () => {
  const { id, urunler: [u] } = await stogaAl([{ eski: 40, birim: 60, adet: 2 }]);
  db.prepare('UPDATE ilaclar SET alis_fiyati = 70 WHERE id = ?').run(u);
  assert.deepEqual(await kalan(id), []);
  assert.deepEqual((await uygula(id)).data.degisen, []);
  assert.equal(alis(u), 70);
});
