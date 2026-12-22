// Aynı mal önce faturayla stoğa girmişse siparişte "Teslim Alındı" ikinci kez eklemez (D4 devamı).
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let sunucu, admin, sira = 0;
test.before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
test.after(() => sunucu.kapat());

async function urun(ek = {}) {
  sira++;
  const r = await admin.post('/api/ilaclar', { ad: `Deneme Ürün ${sira}`, barkod: String(8690000100000 + sira), satis_fiyati: 100, alis_fiyati: 50, stok: 10, ...ek });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}
const stok = (id) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id)?.stok ?? 0;
const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
function depoFaturasi(depo, kalemler) {
  const net = kalemler.reduce((t, [, adet, fiyat]) => t + adet * fiyat, 0);
  const id = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih, tedarikci_ad, tedarikci_vkn, kdv_haric, kdv, toplam, para_birimi)
    VALUES (1, 'elle', 'onaylandi', ?, ?, ?, ?, ?, 0, ?, 'TRY')`, `SF-${++sira}`, yerelGun(), depo.firma_adi, depo.vergi_no, net, net);
  const satir = kalemler.map(([u, adet, fiyat, mf = 0], i) => ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim_fiyat, kdv_orani, tutar, ilac_id)
    VALUES (?, ?, 'Satır', ?, ?, ?, 0, ?, ?)`, id, i + 1, adet, mf, fiyat, adet * fiyat, u.id));
  return { id, no: `SF-${sira}`, satir, kalemler };
}
const depoAc = async () => { const n = ++sira; return (await admin.post('/api/tedarikciler', { firma_adi: `Deneme Depo ${n}`, vergi_no: String(7200000000 + n) })).data; };
const borc = (d) => db.prepare("SELECT COALESCE(SUM(CASE WHEN tip = 'fatura' THEN tutar ELSE -tutar END), 0) AS t FROM tedarikci_hareketleri WHERE tedarikci_id = ?").get(d.id).t;
const siparisAc = async (d, kalemler) => (await admin.post('/api/siparisler', { tedarikci_id: d.id, kalemler: kalemler.map(([u, adet]) => ({ ilac_id: u.id, istenen_adet: adet, tahmini_birim_fiyat: 40 })) })).data;
const stogaAl = (f, d, ek = {}) => admin.post('/api/mal-kabul', { fatura_id: f.id, tedarikci_id: d.id, ...ek,
  kalemler: f.kalemler.map(([u, adet, fiyat, mf = 0], i) => ({ ilac_id: u.id, adet, mf, alis_fiyati: fiyat, fatura_kalem_id: f.satir[i] })) });

test('D4: fatura önce stoğa alındıysa "Teslim Alındı" malı ikinci kez eklemez; siparişi o girişe bağlar, geri alma siparişi açar', async () => {
  const u = await urun({ stok: 0 }), d = await depoAc();
  const s = await siparisAc(d, [[u, 10]]);
  const kabul = await stogaAl(depoFaturasi(d, [[u, 10, 45]]), d);
  assert.equal(kabul.status, 201, JSON.stringify(kabul.data));
  const teslim = (ek) => admin.put(`/api/siparisler/${s.id}/durum`, { durum: 'teslim_alindi', ...ek });
  const r = await teslim();
  assert.deepEqual([r.status, r.data.kod, r.data.mal_kabul_id], [409, 'siparis_stokta', kabul.data.id]);
  assert.equal((await teslim({ mal_kabul_id: kabul.data.id + 999 })).status, 409, 'başka girişe bağlanmaz');
  assert.equal(stok(u.id), 10);
  const b = await teslim({ mal_kabul_id: kabul.data.id });
  assert.deepEqual([b.status, b.data.durum, b.data.baglandi], [200, 'teslim_alindi', true]);
  assert.deepEqual([stok(u.id), borc(d)], [10, 450]);
  const g = await admin.onay(`/api/mal-kabul/${kabul.data.id}/geri-al`, { gerekce: 'Deneme geri alma' });
  assert.equal(g.status, 200, JSON.stringify(g.data));
  assert.equal(stok(u.id), 0);
  assert.equal(db.prepare('SELECT durum FROM siparisler WHERE id = ?').get(s.id).durum, 'gonderildi');
});

test('D4: ayrı teslimat açık onayla eklenir; eksik gelen ya da siparişten önceki giriş soru sordurmaz', async () => {
  const u = await urun({ stok: 0 }), d = await depoAc();
  await stogaAl(depoFaturasi(d, [[u, 10, 45]]), d);
  db.prepare("UPDATE mal_kabulleri SET tarih = datetime('now', '-1 day') WHERE tedarikci_id = ?").run(d.id);
  const s1 = await siparisAc(d, [[u, 10]]);
  assert.equal((await admin.put(`/api/siparisler/${s1.id}/durum`, { durum: 'teslim_alindi' })).status, 200);
  assert.equal(stok(u.id), 20);
  const s2 = await siparisAc(d, [[u, 10]]);
  await stogaAl(depoFaturasi(d, [[u, 4, 45]]), d);
  assert.equal((await admin.put(`/api/siparisler/${s2.id}/durum`, { durum: 'teslim_alindi' })).status, 200);
  assert.equal(stok(u.id), 34);
  const s3 = await siparisAc(d, [[u, 5]]);
  await stogaAl(depoFaturasi(d, [[u, 5, 45]]), d);
  assert.equal((await admin.put(`/api/siparisler/${s3.id}/durum`, { durum: 'teslim_alindi' })).data.kod, 'siparis_stokta');
  assert.equal((await admin.put(`/api/siparisler/${s3.id}/durum`, { durum: 'teslim_alindi', ayri_mal_onay: true })).status, 200);
  assert.equal(stok(u.id), 44);
});
