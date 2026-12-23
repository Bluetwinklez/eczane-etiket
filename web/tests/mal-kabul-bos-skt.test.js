// Mal girişinde boş bırakılan SKT, ürün kartındaki eski tarihle sessizce doldurulmaz: sorulur, seçilen yazılır.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let s;
let a;
let sira = 0;
const KART = '2031-11-03';
const urun = (skt = KART) => Number(db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati, skt) VALUES (?, ?, 20, 40, ?)').run(`Skt Deneme ${++sira}`, `86912345200${String(sira).padStart(2, '0')}`, skt).lastInsertRowid);
const partiler = (id) => db.prepare('SELECT skt, miktar FROM ilac_partileri WHERE ilac_id = ? ORDER BY id').all(id).map((p) => [p.skt, p.miktar]);
const kabul = (kalemler, ek = {}) => a.post('/api/mal-kabul', { kalemler, faturasiz_kabul_onay: true, ...ek });
const satir = (id, ek = {}) => ({ ilac_id: id, adet: 2, alis_fiyati: 20, ...ek });

test.before(async () => {
  s = await sunucuBaslat();
  a = await girisliIstemci(s.base, 'eczaci');
});
test.after(() => s.kapat());

test('ekran sorar, cevaba kadar hiçbir şey yazılmaz; karttaki tarih ya da SKT’siz giriş kullanıcının seçimidir', async () => {
  const [u, girilen] = [urun(), urun()];
  const kalemler = [satir(u), satir(girilen, { skt: '2032-05-01' })];
  const soru = await kabul(kalemler, { skt_bos_sor: true });
  assert.deepEqual([soru.status, soru.data.kod, soru.data.urunler], [409, 'skt_bos', [{ ilac_id: u, ad: db.prepare('SELECT ad FROM ilaclar WHERE id = ?').get(u).ad, skt: KART }]]);
  assert.match(soru.data.error, /03\.11\.2031/);
  assert.deepEqual(partiler(u), []);
  assert.equal((await kabul(kalemler, { skt_bos_sor: true, skt_bos_onay: false })).status, 201);
  assert.deepEqual([partiler(u), partiler(girilen)], [[[null, 2]], [['2032-05-01', 2]]]);
  const kart = await kabul([satir(u)], { skt_bos_sor: true, skt_bos_onay: true });
  assert.equal(kart.status, 201, JSON.stringify(kart.data));
  assert.deepEqual(partiler(u), [[null, 2], [KART, 2]]);
  assert.equal(db.prepare('SELECT skt FROM mal_kabul_kalemleri WHERE mal_kabul_id = ?').get(kart.data.id).skt, KART, 'kabul satırı da yazılan tarihi gösterir');
});

test('soramayan yol (ekran başında kimse yok) kart tarihini kopyalamaz', async () => {
  const u = urun();
  assert.equal((await kabul([satir(u)])).status, 201);
  assert.deepEqual(partiler(u), [[null, 2]]);
});

test('karttaki tarih geçmişse seçilse de ayrıca sorulur; kartında tarih olmayan üründe soru çıkmaz', async () => {
  const eski = urun('2020-01-31');
  const r = await kabul([satir(eski)], { skt_bos_sor: true, skt_bos_onay: true });
  assert.deepEqual([r.status, r.data.kod], [409, 'skt_gecmis']);
  const tarihsiz = urun(null);
  assert.equal((await kabul([satir(tarihsiz)], { skt_bos_sor: true })).status, 201);
  assert.deepEqual(partiler(tarihsiz), [[null, 2]]);
});

test('"Kaydet ve onayla" + otomatik stok: boş SKT sorulur ve onay yarım kalmaz', async () => {
  const u = urun();
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Skt Deposu', '7777777712')").run();
  const id = (await a.post('/api/faturalar/elle', { tedarikci_ad: 'Skt Deposu', fatura_no: 'SKT-1', tarih: '2026-12-01' })).data.id;
  const govde = { tedarikci_ad: 'Skt Deposu', tedarikci_vkn: '7777777712', fatura_no: 'SKT-1', tarih: '2026-12-01', kdv_haric: 40, kdv: 0, toplam: 40, onayla: true, otomatik_stok: true,
    kontrol_onay: ['toplam', 'kdv', 'mukerrer', 'katalog', 'fiyat', 'skt'], tedarikci_sor: true, skt_bos_sor: true,
    kalemler: [{ urun_adi: 'Skt Deneme', ilac_id: u, miktar: 2, birim: 'KUTU', birim_fiyat: 20, kdv_orani: 0, kdv_tutari: 0, tutar: 40 }] };
  const soru = await a.put(`/api/faturalar/${id}`, govde);
  assert.deepEqual([soru.status, soru.data.kod], [409, 'skt_bos'], JSON.stringify(soru.data));
  assert.notEqual((await a.get(`/api/faturalar/${id}`)).data.durum, 'onaylandi');
  const r = await a.put(`/api/faturalar/${id}`, { ...govde, skt_bos_onay: false });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.mal_kabul_id, JSON.stringify(r.data));
  assert.deepEqual(partiler(u), [[null, 2]]);
});
