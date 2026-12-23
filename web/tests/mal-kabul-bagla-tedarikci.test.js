// Faturasız girilen mal, tedarikçisi tanınmayan faturaya bağlanırken yarım kalmaz: tedarikçi sorulur, borç bir kez yazılır.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
let s, a, urun;
test.before(async () => {
  s = await sunucuBaslat();
  a = await girisliIstemci(s.base, 'eczaci');
  urun = ekle("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Bağ Deneme', '9900000088859', 100, 150)");
});
test.after(() => s.kapat());

const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun)?.stok || 0;
const borclar = (no = 'BAG-1') => db.prepare('SELECT tedarikci_id, tip, tutar FROM tedarikci_hareketleri WHERE belge_no = ?').all(no).map((h) => ({ ...h }));

test('tedarikçi seçilmeden bağlanmaz ve hiçbir şey yazılmaz; yeni kart açılınca bağlanır, borç fatura kadar yazılır', async () => {
  const kabul = (await a.post('/api/mal-kabul', { kalemler: [{ ilac_id: urun, adet: 3, alis_fiyati: 100 }] })).data.id;
  const f = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'elle', 'onaylandi', 'Tanınmayan Depo', '7300000001', 'BAG-1', date('now'), 'TRY', 300, 30, 330)`);
  ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, 'Bağ Deneme', ?, 3, 'KUTU', 100, 300, 10, 30)`, f, urun);
  const once = stok();
  const bagla = (ek) => a.post(`/api/mal-kabul/${kabul}/faturaya-bagla`, { fatura_id: f, ...ek });

  const soru = await bagla();
  assert.deepEqual([soru.status, soru.data.kod, soru.data.tedarikci?.vkn], [409, 'tedarikci_secin', '7300000001'], JSON.stringify(soru.data));
  assert.deepEqual(borclar(), []);
  assert.equal(db.prepare('SELECT fatura_id FROM mal_kabulleri WHERE id = ?').get(kabul).fatura_id, null);

  const r = await bagla({ tedarikci_secimi: { yeni: { firma_adi: 'Tanınmayan Depo', vergi_no: '7300000001' } } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const kart = db.prepare("SELECT id FROM tedarikciler WHERE vergi_no = '7300000001'").get().id;
  assert.deepEqual(borclar(), [{ tedarikci_id: kart, tip: 'fatura', tutar: 330 }]);
  assert.equal(stok(), once);
  assert.equal((await a.get(`/api/tedarikciler/${kart}/cari`)).data.bakiye, 330);
});

test('aynı vergi numarası iki kartta: ilk kart kendiliğinden seçilmez, seçilen ikinci karta yazılır', async () => {
  const ilk = ekle("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Çift Kart Bir', '7300000009')");
  const ikinci = ekle("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Çift Kart İki', '7300000009')");
  const kabul = (await a.post('/api/mal-kabul', { kalemler: [{ ilac_id: urun, adet: 3, alis_fiyati: 110 }] })).data.id;
  const f = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'elle', 'onaylandi', 'Çift Kart Bir', '7300000009', 'BAG-2', date('now'), 'TRY', 300, 30, 330)`);
  ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, 1, 'Bağ Deneme', ?, 3, 'KUTU', 100, 300, 10, 30)`, f, urun);
  const bagla = (ek) => a.post(`/api/mal-kabul/${kabul}/faturaya-bagla`, { fatura_id: f, ...ek });
  const soru = await bagla();
  assert.deepEqual([soru.status, soru.data.kod, soru.data.tedarikci?.ayni_vkn], [409, 'tedarikci_secin', 2], JSON.stringify(soru.data));
  assert.deepEqual(borclar('BAG-2'), []);
  assert.deepEqual((await a.get(`/api/faturalar/${f}/mal-kabul-onizleme`)).data.fatura.tedarikci.eslesen, null, 'ekran da ilk kartı seçili getirmez');
  const r = await bagla({ tedarikci_secimi: { id: ikinci } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(borclar('BAG-2'), [{ tedarikci_id: ikinci, tip: 'fatura', tutar: 330 }]);
  assert.equal((await a.get(`/api/tedarikciler/${ilk}/cari`)).data.bakiye, 0);
});
