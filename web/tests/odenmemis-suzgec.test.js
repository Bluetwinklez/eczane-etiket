// "Ödenmemiş" süzgeci ödeme şekline bakmaz: borcu açık olan her fatura listelenir. Yalnızca sentetik veri.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const OS = require('../server/odemeSekli');

test('Ödenmemiş süzgeci belirsiz ödeme şeklindeki açık borçları da gösterir; ödenen, iptal edilen ve ters kayıtlı görünmez', async (t) => {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  const e = await girisliIstemci(s.base, 'admin');
  const firma = 'Süzgeç Deneme Deposu';
  const ted = (await e.post('/api/tedarikciler', { firma_adi: firma })).data;
  const urun = db.prepare('SELECT id FROM ilaclar ORDER BY id LIMIT 1').get().id;
  const tarih = OS.gunEkle(yerelGun(), -10);
  let sayac = 0;
  const kur = (toplam, sekil) => {
    const no = `ODM-${++sayac}`;
    const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, vade_tarihi, toplam,
        belge_tipi, belge_turu, para_birimi, odeme_sekli) VALUES (1, 'elle', 'onaylandi', ?, ?, ?, ?, ?, 'alis', 'alis', 'TRY', ?)`)
      .run(firma, no, tarih, OS.gunEkle(tarih, 30), toplam, sekil).lastInsertRowid);
    const kalem = Number(db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id)
      VALUES (?, 1, 'Sentetik ürün', 1, 0, ?, 0, 0, ?, ?)`).run(id, toplam, toplam, urun).lastInsertRowid);
    return { id, no, toplam, kalem };
  };
  const stogaAl = async (f) => {
    const r = await e.post('/api/mal-kabul', { tedarikci_id: ted.id, fatura_id: f.id, fatura_no: f.no, fatura_tarihi: tarih,
      alis_dususu_onay: true, faturasiz_kabul_onay: true, kalemler: [{ ilac_id: urun, adet: 1, alis_fiyati: f.toplam, fatura_kalem_id: f.kalem }] });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  };
  const belirsiz = kur(101, 'belirsiz');
  const vadeli = kur(102, 'vadeli');
  const islenmemis = kur(103, 'belirsiz'); // onaylı, stoğa ve cariye henüz işlenmemiş
  const odenen = kur(104, 'belirsiz');
  const iptal = kur(105, 'belirsiz');
  const ters = kur(106, 'belirsiz');
  const pesin = kur(107, 'pesin');
  for (const f of [belirsiz, vadeli, odenen, ters, pesin]) await stogaAl(f);
  const odeme = await e.post(`/api/tedarikciler/${ted.id}/hareketler`, { tip: 'odeme', tutar: 104, odeme_sekli: 'havale', belge_tarihi: yerelGun(), istek_anahtari: 'odenmemis-suzgec-0001',
    tahsisler: [{ fatura_hareket_id: db.prepare('SELECT tedarikci_hareket_id AS h FROM faturalar WHERE id = ?').get(odenen.id).h, tutar: 104 }] });
  assert.equal(odeme.status, 201, JSON.stringify(odeme.data));
  assert.equal((await e.post(`/api/faturalar/${iptal.id}/iptal`, { gerekce: 'Sentetik iptal' })).status, 200);
  const r = await e.post(`/api/faturalar/${ters.id}/ters-islem`, { gerekce: 'Sentetik ters işlem' });
  assert.equal(r.status, 201, JSON.stringify(r.data));

  const liste = (await e.get('/api/faturalar?odeme_durumu=odenmemis_vadeli')).data.map((f) => f.id).sort((a, b) => a - b);
  assert.deepEqual(liste, [belirsiz.id, vadeli.id, islenmemis.id]);
  assert.equal((await e.get('/api/faturalar/ozet?odeme_durumu=odenmemis_vadeli')).data.adet, 3);
  // Ödeme takvimi aynı açık borç listesini kullanır: ters kayıtlı fatura orada da borç sayılmaz
  const tk = (await e.get('/api/faturalar/odeme-takvimi')).data;
  const takvimde = [...tk.gecikmis.kayitlar, ...tk.haftalar.flatMap((h) => h.kayitlar)].map((k) => k.fatura_id);
  assert.ok(!takvimde.includes(ters.id), 'ters kayıtlı fatura takvimde');
});
