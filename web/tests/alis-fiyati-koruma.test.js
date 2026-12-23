// Stok girişi katalogdaki alış fiyatını yazarken: sıfır tutar fiyatı değiştirmez, her değişim eski → yeni döner, yarıdan fazla düşüş sorulur.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let s;
let a;
let sira = 0;
const urun = (alis = 20) => Number(db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, ?, 40)').run(`Fiyat Deneme ${++sira}`, `86912345100${String(sira).padStart(2, '0')}`, alis).lastInsertRowid);
const alis = (id) => db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id = ?').get(id).alis_fiyati;
const stok = (id) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id)?.stok || 0;
const kabul = (kalemler, ek = {}) => a.post('/api/mal-kabul', { kalemler, faturasiz_kabul_onay: true, ...ek });
const listesi = (r) => r.data.fiyat_onerileri.map((o) => [o.ilac_id, o.eski_alis, o.yeni_alis]);
let depo;
function fatura(kalemler) {
  const no = `FYT-${++sira}`;
  const net = kalemler.reduce((t, k) => t + k.tutar, 0);
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, kdv_haric, kdv, toplam, para_birimi, belge_tipi, belge_turu)
    VALUES (1, 'elle', 'onaylandi', 'Fiyat Deposu', '7777777777', ?, '2026-12-01', ?, 0, ?, 'TRY', 'alis', 'alis')`).run(no, net, net).lastInsertRowid);
  kalemler.forEach((k, i) => db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, birim, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id)
    VALUES (?, ?, 'Fiyat Deneme', 'KUTU', ?, 0, ?, 0, 0, ?, ?)`).run(id, i + 1, k.miktar, k.tutar / k.miktar, k.tutar, k.ilac_id));
  return id;
}

test.before(async () => {
  s = await sunucuBaslat();
  a = await girisliIstemci(s.base, 'eczaci');
  depo = Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Fiyat Deposu', '7777777777')").run().lastInsertRowid);
});
test.after(() => s.kapat());

test('bedelsiz (0 TL) satır stoğa girer ama alış fiyatını 20 → 0 yapmaz; elle ve faturalı girişte aynı', async () => {
  const u = urun();
  const r = await kabul([{ ilac_id: u, adet: 2, alis_fiyati: 0 }]);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual([stok(u), alis(u), listesi(r)], [2, 20, []]);
  const eksik = await kabul([{ ilac_id: u, adet: 1 , alis_fiyati: null }]);
  assert.equal(eksik.status, 201, JSON.stringify(eksik.data));
  assert.equal(alis(u), 20);

  const [ucretli, bedelsiz] = [urun(), urun()];
  const id = fatura([{ ilac_id: ucretli, miktar: 10, tutar: 220 }, { ilac_id: bedelsiz, miktar: 2, tutar: 0 }]);
  const f = await kabul([{ ilac_id: ucretli, adet: 10, alis_fiyati: 22 }, { ilac_id: bedelsiz, adet: 2, alis_fiyati: 0 }], { fatura_id: id });
  assert.equal(f.status, 201, JSON.stringify(f.data));
  assert.deepEqual([alis(ucretli), alis(bedelsiz), stok(bedelsiz)], [22, 20, 2]);
  assert.deepEqual(listesi(f), [[ucretli, 20, 22]]);
});

test('aynı üründe ücretli satırdan sonra gelen bedelsiz satır fiyatı sıfırlamaz; ilk kez yazılan ve kuruşluk değişim de listelenir', async () => {
  const u = urun();
  await kabul([{ ilac_id: u, adet: 10, alis_fiyati: 21 }, { ilac_id: u, adet: 2, alis_fiyati: 0 }]);
  assert.equal(alis(u), 21);
  const [yeni, kurusluk] = [urun(0), urun(20)];
  const r = await kabul([{ ilac_id: yeni, adet: 1, alis_fiyati: 15 }, { ilac_id: kurusluk, adet: 1, alis_fiyati: 20.05 }]);
  assert.deepEqual(listesi(r), [[yeni, 0, 15], [kurusluk, 20, 20.05]]);
});

test('yarısından aza düşen fiyat sorulur: sorulurken hiçbir şey yazılmaz, "kalsın" stoğu alır, "yaz" fiyatı değiştirir', async () => {
  const u = urun();
  const kalemler = [{ ilac_id: u, adet: 1, alis_fiyati: 7.86 }];
  const sor = await kabul(kalemler);
  assert.deepEqual([sor.status, sor.data.kod], [409, 'alis_dususu']);
  assert.match(sor.data.error, /20,00 → 7,86 TL/);
  assert.deepEqual([stok(u), alis(u)], [0, 20]);
  const kal = await kabul(kalemler, { alis_dususu_onay: false });
  assert.deepEqual([kal.status, stok(u), alis(u), listesi(kal)], [201, 1, 20, []]);
  const yaz = await kabul(kalemler, { alis_dususu_onay: true });
  assert.deepEqual([yaz.status, stok(u), alis(u), listesi(yaz)], [201, 2, 7.86, [[u, 20, 7.86]]]);
  assert.equal((await kabul([{ ilac_id: urun(), adet: 1, alis_fiyati: 10 }])).status, 201, 'tam yarısı sorulmaz');
});

test('önceden girilen mal faturaya bağlanınca da bedelsiz satır fiyatı değiştirmez, büyük düşüş sorulur', async () => {
  const [bedelsiz, dusen] = [urun(), urun()];
  const giris = await kabul([{ ilac_id: bedelsiz, adet: 2, alis_fiyati: 20 }, { ilac_id: dusen, adet: 10, alis_fiyati: 20 }], { alis_fiyati_guncelle: false, tedarikci_id: depo });
  const id = fatura([{ ilac_id: bedelsiz, miktar: 2, tutar: 0 }, { ilac_id: dusen, miktar: 10, tutar: 50 }]);
  const yol = `/api/mal-kabul/${giris.data.id}/faturaya-bagla`;
  const govde = async () => ({ fatura_id: id, tedarikci_id: depo, revizyon: (await a.get(`/api/faturalar/${id}`)).data.revizyon });
  const sor = await a.post(yol, await govde());
  assert.deepEqual([sor.status, sor.data.kod], [409, 'alis_dususu'], JSON.stringify(sor.data));
  const r = await a.post(yol, { ...(await govde()), alis_dususu_onay: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([alis(bedelsiz), alis(dusen), listesi(r)], [20, 5, [[dusen, 20, 5]]]);
  assert.deepEqual([stok(bedelsiz), stok(dusen)], [2, 10]);
});
