// Fatura küçük düzeltmeleri: cariye işleme yalnızca onaylı faturada, elle faturada kuruş hesabı,
// mal kabulde cari borcun fatura toplamıyla kuruşu kuruşuna eşleşmesi ve kesirli adet mesajı (sentetik veri)
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const cariBorc = (kabulId) => db.prepare("SELECT tutar FROM tedarikci_hareketleri WHERE mal_kabul_id = ? AND tip = 'fatura'").get(kabulId)?.tutar;

test('tedarikçi hesabına işleme: uyarılı (kontrol) fatura reddedilir, onaylı işlenir', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const ted = db.prepare('SELECT id FROM tedarikciler ORDER BY id LIMIT 1').get().id;
    const olustur = async (no) => {
      const r = await e.post('/api/faturalar/elle', { tedarikci_ad: 'Deneme Depo', fatura_no: no, tarih: '2026-10-01', toplam: 120, kdv_haric: 100, kdv: 20, belge_turu: 'hizmet' });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data.id;
    };
    const kontrolId = await olustur('KK-1');
    db.prepare("UPDATE faturalar SET durum = 'kontrol' WHERE id = ?").run(kontrolId);
    const red = await e.post(`/api/faturalar/${kontrolId}/tedarikci-hesabina-isle`, { tedarikci_id: ted });
    assert.equal(red.status, 409);
    assert.equal(red.data.kod, 'fatura_onaysiz');
    assert.match(red.data.error, /onaylayın/);
    assert.equal(db.prepare('SELECT tedarikci_hareket_id AS h FROM faturalar WHERE id = ?').get(kontrolId).h, null);

    const onayliId = await olustur('KK-2');
    db.prepare("UPDATE faturalar SET durum = 'onaylandi' WHERE id = ?").run(onayliId);
    const ok = await e.post(`/api/faturalar/${onayliId}/tedarikci-hesabina-isle`, { tedarikci_id: ted });
    assert.equal(ok.status, 201, JSON.stringify(ok.data));
    assert.equal(db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(onayliId).durum, 'onaylandi');
  } finally {
    await s.kapat();
  }
});

test('elle fatura: tutarlar kuruş tamsayısıyla yuvarlanır (1.005 -> 1.01, 0.1+0.2 -> 0.3)', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const r = await e.post('/api/faturalar/elle', { tedarikci_ad: 'Kuruş Depo', fatura_no: 'KK-K1', toplam: 1.005, kdv_haric: 0.1 + 0.2, kdv: 1.005 });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const f = db.prepare('SELECT toplam, kdv_haric, kdv FROM faturalar WHERE id = ?').get(r.data.id);
    assert.equal(f.toplam, 1.01);
    assert.equal(f.kdv_haric, 0.3);
    assert.equal(f.kdv, 1.01);
  } finally {
    await s.kapat();
  }
});

function faturaKur(no, toplam, kalemler) {
  const id = Number(db.prepare(
    "INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam, belge_tipi, belge_turu, para_birimi) VALUES (1, 'elle', 'onaylandi', 'Sentetik Depo', ?, '2026-10-02', ?, 'alis', 'alis', 'TRY')"
  ).run(no, toplam).lastInsertRowid);
  const yaz = db.prepare('INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)');
  const ids = kalemler.map((k, i) => Number(yaz.run(id, i + 1, 'Sentetik ' + (i + 1), k.miktar, k.fiyat, k.tutar, k.ilac).lastInsertRowid));
  return { id, ids };
}

test('mal kabul: birim fiyat yuvarlaması cari borcu faturanın ödenecek toplamından kaydırmaz', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const ilac = db.prepare('SELECT id FROM ilaclar ORDER BY id LIMIT 1').get().id;
    const ted = db.prepare('SELECT id FROM tedarikciler ORDER BY id LIMIT 1').get().id;
    // 3 adet, satır tutarı 100,00 -> birim 33,33 (yuvarlı) x 3 = 99,99
    const { id, ids } = faturaKur('KK-MK1', 100, [{ miktar: 3, fiyat: 33.3333, tutar: 100, ilac }]);
    const r = await e.post('/api/mal-kabul', { fatura_id: id, tedarikci_id: ted, kalemler: [{ ilac_id: ilac, adet: 3, alis_fiyati: 33.33, fatura_kalem_id: ids[0] }] });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(cariBorc(r.data.id), 100);
    assert.equal(r.data.toplam_tutar, 100);
    // Eczacı maliyeti farklı girse de cari borç faturanın ödenecek tutarıdır.
    const b = faturaKur('KK-MK2', 100, [{ miktar: 3, fiyat: 33.3333, tutar: 100, ilac }]);
    const r2 = await e.post('/api/mal-kabul', { fatura_id: b.id, tedarikci_id: ted, kalemler: [{ ilac_id: ilac, adet: 3, alis_fiyati: 30, fatura_kalem_id: b.ids[0] }] });
    assert.equal(r2.status, 201, JSON.stringify(r2.data));
    assert.equal(cariBorc(r2.data.id), 100);
    assert.equal(r2.data.kalemler[0].birim_maliyet, 30);
  } finally {
    await s.kapat();
  }
});

test('mal kabul: kesirli adet anlaşılır mesajla reddedilir, stok değişmez', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const ilac = db.prepare('SELECT id FROM ilaclar ORDER BY id LIMIT 1').get().id;
    const once = db.prepare('SELECT COALESCE(SUM(stok), 0) AS s FROM ilac_stok WHERE ilac_id = ?').get(ilac).s;
    const r = await e.post('/api/mal-kabul', { kalemler: [{ ilac_id: ilac, adet: 2.5, alis_fiyati: 10 }] });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /tam sayı olmalı/);
    const r2 = await e.post('/api/mal-kabul', { kalemler: [{ ilac_id: ilac, adet: 2, mf: 0.5, alis_fiyati: 10 }] });
    assert.equal(r2.status, 400);
    assert.match(r2.data.error, /tam sayı olmalı/);
    assert.equal(db.prepare('SELECT COALESCE(SUM(stok), 0) AS s FROM ilac_stok WHERE ilac_id = ?').get(ilac).s, once);
  } finally {
    await s.kapat();
  }
});
