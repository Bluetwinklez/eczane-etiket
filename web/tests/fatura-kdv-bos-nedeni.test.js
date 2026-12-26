// İlk kez alınan üründe KDV oranı boş kalırsa stok bekleme nedeni bunu söyler; "toplam tutmuyor" yazmaz (liste, ayrıntı, telefon).
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { telefonNedeni } = (() => {
  global.window = {};
  require('../public/mobil/fatura-islemleri.js');
  return { telefonNedeni: Object.values(global.window.FaturaIslemleri).find((x) => typeof x === 'function' && /Stoğa alınmadı/.test(String(x))) };
})();

let s, a;
test.before(async () => { s = await sunucuBaslat(); a = await girisliIstemci(s.base, 'eczaci'); });
test.after(() => s.kapat());

const onayli = async (no, kalemler, baslik) => {
  const urunler = kalemler.map((k, i) => ({ ...k, ilac_id: Number(db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, 0, 0)').run(k.urun_adi, `98000${no.slice(-5)}${i}00`).lastInsertRowid) }));
  const r = await a.post('/api/faturalar/elle', { tedarikci_ad: 'Sentetik Neden Depo', fatura_no: no, tarih: '2026-05-10', toplam: baslik.toplam });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const k = await a.put('/api/faturalar/' + r.data.id, { ...baslik, revizyon: r.data.revizyon, kalemler: urunler, onayla: true, kontrol_onay: ['toplam', 'kdv', 'mukerrer', 'katalog', 'fiyat', 'skt'] });
  assert.equal(k.status, 200, JSON.stringify(k.data));
  const f = (await a.get('/api/faturalar/' + r.data.id)).data;
  const liste = (await a.get('/api/faturalar/stok-nedenleri?idler=' + r.data.id)).data[r.data.id];
  const kontrol = (await a.get(`/api/faturalar/${r.data.id}/kontrol`)).data.maddeler.find((m) => m.kod === 'toplam');
  return { f, liste, kontrol };
};

test('KDV oranı boş satır asıl neden olarak yazar', async () => {
  const { f, liste, kontrol } = await onayli('KDN2026000000001', [
    { urun_adi: 'ORNEKOL A', miktar: 1, birim_fiyat: 100, kdv_orani: 10, tutar: 100 },
    { urun_adi: 'ORNEKOL B', miktar: 10, birim_fiyat: 25, tutar: 250 }
  ], { kdv_haric: 350, kdv: 10, toplam: 360 });
  assert.equal(f.stok_bekleme_nedeni, '2. satırın KDV oranı boş; oranı belgeye bakarak yazın.');
  assert.equal(liste.stok_bekleme_nedeni, f.stok_bekleme_nedeni);
  assert.equal(liste.stok_bekleme_kisa, 'KDV oranı boş');
  assert.equal(telefonNedeni(f), 'Stoğa alınmadı: 2. satırın KDV oranı boş; oranı belgeye bakarak yazın');
  assert.equal(kontrol.sorun, true);
  assert.equal(kontrol.sorun_baslik, f.stok_bekleme_nedeni);
});

test('gerçekten tutmayan toplam, KDV oranı boş olsa da toplam diye yazılır', async () => {
  const { f } = await onayli('KDN2026000000002', [
    { urun_adi: 'ORNEKOL C', miktar: 10, birim_fiyat: 25, tutar: 250 }
  ], { kdv_haric: 300, toplam: 300 });
  assert.equal(f.stok_bekleme_nedeni, 'Satır toplamları fatura toplamını tutmuyor');
});
