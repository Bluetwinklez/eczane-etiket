// Onaylanan elle fatura stoğa girer: boş birim kutudur, giremeyen satırın nedeni açıkça söylenir,
// stok girişi geri alınıp düzeltilen fatura yeniden stoğa alınabilir.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let s;
let a;
let urun;
const KONTROL = ['toplam', 'kdv', 'mukerrer', 'benzer_fatura', 'katalog', 'fiyat', 'skt'];
const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun)?.stok || 0;
const borc = (ted) => db.prepare("SELECT COALESCE(SUM(CASE WHEN tip = 'odeme' THEN -tutar ELSE tutar END), 0) AS b FROM tedarikci_hareketleri WHERE tedarikci_id = ?").get(ted).b;
const tedarikci = (ad, vkn = null) => Number(db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run(ad, vkn).lastInsertRowid);

async function faturaGir(no, ek = {}, kalemEk = {}) {
  const { data } = await a.post('/api/faturalar/elle', {});
  const govde = {
    tedarikci_ad: 'Yeni Deneme Deposu', tedarikci_vkn: '9876543210', fatura_no: no, tarih: '2026-12-01', belge_turu: 'alis',
    kdv_haric: 300, kdv: 30, toplam: 330,
    kalemler: [{ urun_adi: 'Borç Deneme', barkod: '8691234500015', miktar: 3, birim_fiyat: 100, kdv_orani: 10, kdv_tutari: 30, tutar: 300, ilac_id: urun, ...kalemEk }],
    onayla: true, otomatik_stok: true, kontrol_onay: KONTROL, ...ek
  };
  const { data: f } = await a.get(`/api/faturalar/${data.id}`);
  const r = await a.put(`/api/faturalar/${data.id}`, { ...govde, revizyon: f.revizyon });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return { id: data.id, sonuc: r.data };
}
const oku = async (id) => (await a.get(`/api/faturalar/${id}`)).data;

test.before(async () => {
  s = await sunucuBaslat();
  a = await girisliIstemci(s.base, 'eczaci');
  urun = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Borç Deneme', '8691234500015', 100, 150)").run().lastInsertRowid);
});
test.before(() => { tedarikci('Yeni Deneme Deposu', '9876543210'); });
test.after(() => s.kapat());

test('elle girilip onaylanan satırda boş birim kutu sayılır; tanınmayan birim ve geçmiş SKT ayrı ayrı söylenir', async () => {
  const once = stok();
  assert.ok((await faturaGir('BRM-5')).sonuc.mal_kabul_id);
  assert.equal(stok(), once + 3);
  assert.match((await faturaGir('BRM-6', {}, { birim: 'TOP' })).sonuc.stok_bekleme_nedeni, /1\. satırın birimi "TOP" tanınmadı/);
  assert.match((await faturaGir('BRM-7', {}, { birim: 'KUTU', skt: '2020-01-31' })).sonuc.stok_bekleme_nedeni, /1\. satırın son kullanma tarihi/);
  assert.equal(stok(), once + 3);
});

test('stok girişi geri alınıp düzeltilen fatura onaylanırken yeniden stoğa alınır, borç yeni tutarla bir kez kalır', async () => {
  const ted = tedarikci('Yeniden Depo', '1111111137');
  const once = stok();
  const { id } = await faturaGir('BRM-8', { tedarikci_ad: 'Yeniden Depo', tedarikci_vkn: '1111111137' });
  await a.post(`/api/faturalar/${id}/stok-girisini-geri-al`, { gerekce: 'adet yanlış', revizyon: (await oku(id)).revizyon });
  assert.equal(borc(ted), 0);
  const f = await oku(id);
  const r = await a.put(`/api/faturalar/${id}`, {
    kdv_haric: 200, kdv: 20, toplam: 220, onayla: true, otomatik_stok: true, kontrol_onay: KONTROL, revizyon: f.revizyon,
    kalemler: [{ urun_adi: 'Borç Deneme', barkod: '8691234500015', miktar: 2, birim_fiyat: 100, kdv_orani: 10, kdv_tutari: 20, tutar: 200, ilac_id: urun }]
  });
  assert.ok(r.data.mal_kabul_id, JSON.stringify(r.data));
  assert.equal(stok(), once + 2);
  assert.equal(borc(ted), 220);
});
