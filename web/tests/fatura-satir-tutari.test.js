// Elle değiştirilen satırda miktar × fiyat − iskonto tutarla uyuşmalıdır: onay listesi söyler, stok yanlış maliyetle girmez.
// Belgeden okunduğu gibi duran satır (net fiyatlı ya da birleşik iskontolu depo faturası) eskisi gibi kabul edilir.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const FT = require('../public/js/faturaTablo');

let s;
let a;
let urun;
let depo;
const KONTROL = ['toplam', 'kdv', 'mukerrer', 'benzer_fatura', 'katalog', 'fiyat', 'skt'];
const ORNEK = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'), 'utf8');
const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun)?.stok || 0;
const oku = async (id) => (await a.get(`/api/faturalar/${id}`)).data;
const toplamMaddesi = async (id) => (await a.get(`/api/faturalar/${id}/kontrol`)).data.maddeler.find((m) => m.kod === 'toplam');
async function xmlYukle(no, metin = ORNEK) {
  const y = await fetch(`${s.base}/api/faturalar/xml`, { method: 'POST', headers: { 'content-type': 'application/xml', cookie: a.cerez() },
    body: metin.replace('DEP2026000012345', no).replace('3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f5a6b', `3f2b8c1e-5d6a-4e7f-9a0b-${no.slice(-12)}`) });
  assert.equal(y.status, 201);
  return (await y.json()).id;
}
const kaydet = async (id, degistir, ek = {}) => {
  const f = await oku(id);
  return a.put(`/api/faturalar/${id}`, { kalemler: degistir(f.kalemler.map((k) => ({ ...k, ilac_id: urun, kdv_orani: k.kdv_orani ?? 10, kdv_tutari: k.kdv_tutari ?? 0 }))), revizyon: f.revizyon, ...ek });
};
const ONAY = { onayla: true, otomatik_stok: true, kontrol_onay: KONTROL };

test.before(async () => {
  s = await sunucuBaslat();
  a = await girisliIstemci(s.base, 'eczaci');
  urun = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Satır Deneme', '8691234500022', 15, 30)").run().lastInsertRowid);
  depo = Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Satır Deneme Deposu', '4560012345')").run().lastInsertRowid);
});
test.after(() => s.kapat());

test('okunan satırın miktarı 10 → 20 yapılıp tutar eski kalırsa onay listesi satırı söyler; işaretlense de stok ve borç yazılmaz', async () => {
  const id = await xmlYukle('DEP202600001001');
  assert.equal((await kaydet(id, (k) => k)).status, 200); // Bedelsiz satırın boş KDV'si tamamlanır
  assert.equal((await toplamMaddesi(id)).sorun, false);
  const r = await kaydet(id, (k) => [{ ...k[0], miktar: 20 }, ...k.slice(1)]);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const madde = await toplamMaddesi(id);
  assert.equal(madde.sorun, true);
  assert.match(madde.detay.join(' '), /1\. satır .*tutar 150,00, hesaplanan/);
  assert.equal((await kaydet(id, (k) => k, { onayla: true, otomatik_stok: true })).status, 409);
  const once = stok();
  const onayli = await kaydet(id, (k) => k, ONAY);
  assert.equal(onayli.status, 200, JSON.stringify(onayli.data));
  assert.match(onayli.data.stok_bekleme_nedeni, /1\. satırda .*Satırı düzeltmeden ürünler stoğa alınmaz/);
  const f = await oku(id);
  const ham = await a.post('/api/mal-kabul', { fatura_id: id, kalemler: f.kalemler.map((k) => ({ ilac_id: urun, adet: k.miktar, mf: k.mf || 0, alis_fiyati: 8 })) });
  assert.deepEqual([ham.status, ham.data.kod], [409, 'satir_tutarsiz']);
  assert.equal(stok(), once);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tedarikci_hareketleri WHERE tedarikci_id = ?').get(depo).n, 0);
});

test('değişmeyen depo faturası, satırda net fiyat ya da birleşik iskonto yüzünden çarpım tutmasa da stoğa girer', async () => {
  // Birim fiyat iskontosuz listeyi, tutar iskontodan sonrasını gösterir; belge iskontoyu ayrıca yazmaz
  const netFiyatli = ORNEK.replace(/<cac:AllowanceCharge>.*?<\/cac:AllowanceCharge>/s, '');
  const id = await xmlYukle('DEP202600001002', netFiyatli);
  const f = await oku(id);
  assert.ok(Math.abs(f.kalemler[0].miktar * f.kalemler[0].birim_fiyat - f.kalemler[0].tutar) > 1, 'örnek satır çarpımla tutmamalı');
  assert.equal((await kaydet(id, (k) => k)).status, 200);
  assert.equal((await toplamMaddesi(id)).sorun, false);
  const once = stok();
  const r = await kaydet(id, (k) => k, ONAY);
  assert.ok(r.data.mal_kabul_id, JSON.stringify(r.data));
  assert.ok(stok() > once);
  assert.equal(db.prepare("SELECT tutar FROM tedarikci_hareketleri WHERE tedarikci_id = ? AND tip = 'fatura'").get(depo).tutar, 521.4);
});

test('miktar düzeltilip tutarlar da hesaplanınca birim maliyet doğru girer', async () => {
  const { data } = await a.post('/api/faturalar/elle', {});
  const kalem = (miktar, tutar, kdv) => [{ urun_adi: 'Satır Deneme', barkod: '8691234500022', birim: 'KUTU', miktar, birim_fiyat: 15, kdv_orani: 10, kdv_tutari: kdv, tutar, ilac_id: urun }];
  const govde = { tedarikci_ad: 'Satır Deneme Deposu', tedarikci_vkn: '4560012345', fatura_no: 'SATIR-20', tarih: '2026-12-01', belge_turu: 'alis', kdv_haric: 300, kdv: 30, toplam: 330 };
  const yanlis = await kaydet(data.id, () => kalem(20, 150, 15), { ...govde, kdv_haric: 150, kdv: 15, toplam: 165, ...ONAY });
  assert.match(yanlis.data.stok_bekleme_nedeni, /miktar × fiyat − iskonto 300,00, tutar 150,00/);
  const r = await kaydet(data.id, () => kalem(20, 300, 30), { ...govde, ...ONAY });
  assert.ok(r.data.mal_kabul_id, JSON.stringify(r.data));
  assert.equal(db.prepare('SELECT birim_maliyet FROM mal_kabul_kalemleri WHERE mal_kabul_id = ?').get(r.data.mal_kabul_id).birim_maliyet, 16.5);
});

test('toplu düzenleme ve yapıştırma okunan tutarı yeniler, elle yazılan tutarı korur', () => {
  const satir = (elle) => ({ ...FT.bosSatir(), urun_adi: 'X', miktar: '10', birim_fiyat: '15', kdv_orani: '10', tutar: '150', kdv_tutari: '15', _elle: { tutar: elle, kdv_tutari: 'belge' } });
  assert.deepEqual(['tutar', 'kdv_tutari'].map((k) => FT.topluDuzenle([satir('belge')], [0], 'miktar', '20').satirlar[0][k]), ['300', '30']);
  assert.equal(FT.topluDuzenle([satir(true)], [0], 'miktar', '20').satirlar[0].tutar, '150');
  assert.equal(FT.yapistir([satir('belge')], { satir: 0, alan: 'birim_fiyat' }, [['20']]).satirlar[0].tutar, '200');
  assert.equal(FT.topluDuzenle([satir('belge')], [0], 'birim', 'KUTU').satirlar[0].tutar, '150');
});

test('iskontosu fiyatın içinde yazılan depo fotoğrafı: kontrol yanlış uyarmaz, miktarı düzeltilince doğru maliyetle stoğa girer', async () => {
  // Uydurma belge: liste 200,00, iskonto %10, net 180,00; fotoğraftan 1 adet okunmuş, kâğıtta 3 adet
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, iskonto, kdv_haric, kdv, toplam)
    VALUES (1, 'foto', 'kontrol', 'Satır Deneme Deposu', '4560012345', 'NET2026000000001', '2026-12-02', 20, 180, 18, 198)`).run().lastInsertRowid);
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, birim, miktar, birim_fiyat, iskonto_orani, kdv_orani, kdv_tutari, tutar, ilac_id)
    VALUES (?, 1, 'Satır Deneme', '8691234500022', 'KUTU', 1, 180, 10, 10, 18, 180, ?)`).run(id, urun);
  for (const [alan, deger] of [['miktar', 1], ['birim_fiyat', 180], ['iskonto_orani', 10], ['tutar', 180]]) {
    db.prepare("INSERT INTO fatura_alan_kaynaklari (fatura_id, sube_id, revizyon, kalem_sira, alan, deger, yol, secili) VALUES (?, 1, 1, 1, ?, ?, 'ocr', 1)").run(id, alan, JSON.stringify(deger));
  }
  const madde = await toplamMaddesi(id);
  assert.equal(madde.sorun, false, JSON.stringify(madde.detay));
  assert.deepEqual((await a.get('/api/faturalar/yardim/urun?barkod=8691234500022')).data.urun.son_alim.iskonto_orani, null);
  const r = await kaydet(id, (k) => [{ ...k[0], miktar: 3, tutar: 540, kdv_tutari: 54 }], { kdv_haric: 540, kdv: 54, toplam: 594, ...ONAY });
  assert.ok(r.data.mal_kabul_id, JSON.stringify(r.data));
  assert.equal(db.prepare('SELECT birim_maliyet FROM mal_kabul_kalemleri WHERE mal_kabul_id = ?').get(r.data.mal_kabul_id).birim_maliyet, 198);
});
