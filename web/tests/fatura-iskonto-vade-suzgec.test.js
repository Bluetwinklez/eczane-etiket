// Belge iskontosu toplam kontrolü, belirsiz ödeme şeklinde varsayılan vade, süzgeç doğrulaması,
// mal kabul adet mesajı ve kasiyerin tedarikçi bilgisine erişimi (sentetik veri)
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { kontrolListesi } = require('../server/faturaKontrol');
const { kontrolEt } = require('../server/faturaOku');

const kalemler = [{ sira: 1, urun_adi: 'Sentetik Urun', miktar: 10, birim_fiyat: 10, kdv_orani: 10, kdv_tutari: 10, tutar: 100 }];

test('belge iskontosu: iskonto sonrası KDV hariç/toplam girilince toplam uyarısı çıkmaz', () => {
  const fatura = { id: 999998, sube_id: 1, kaynak: 'elle', para_birimi: 'TRY', iskonto: 10, kdv_haric: 90, kdv: 9, toplam: 99 };
  const toplam = kontrolListesi(fatura, kalemler).find((m) => m.kod === 'toplam');
  assert.equal(toplam.sorun, false, JSON.stringify(toplam.detay));
  const yanlis = kontrolListesi({ ...fatura, kdv_haric: 80, toplam: 89 }, kalemler).find((m) => m.kod === 'toplam');
  assert.equal(yanlis.sorun, true);
  // iskonto öncesi tutarlarla girilmiş fatura da eskisi gibi tutar
  const oncesi = kontrolListesi({ ...fatura, kdv_haric: 100, kdv: 10, toplam: 110 }, kalemler).find((m) => m.kod === 'toplam');
  assert.equal(oncesi.sorun, false);
  const uyari = kontrolEt({ baslik: { fatura_no: '1', tarih: '2026-01-01', iskonto: 10, kdv_haric: 90, toplam: 99 }, kalemler: [{ urun_adi: 'X', miktar: 10, birim_fiyat: 10, tutar: 100, kdv_tutari: 10 }] });
  assert.deepEqual(uyari.filter((u) => /toplam/i.test(u)), []);
  const hatali = kontrolEt({ baslik: { fatura_no: '1', tarih: '2026-01-01', iskonto: 10, kdv_haric: 70, toplam: 99 }, kalemler: [{ urun_adi: 'X', miktar: 10, birim_fiyat: 10, tutar: 100, kdv_tutari: 10 }] });
  assert.ok(hatali.some((u) => /KDV hariç toplamı/.test(u)));
});

test('liste süzgeçleri, mal kabul adet mesajı, varsayılan vade ve kasiyer tedarikçi erişimi', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const k = await girisliIstemci(s.base, 'kasiyer');
    for (const yol of ['/api/faturalar?odeme_sekli=xyz', '/api/faturalar?odeme_durumu=xyz', '/api/faturalar/ozet?odeme_sekli=xyz']) {
      const r = await e.get(yol);
      assert.equal(r.status, 400, yol);
      assert.match(r.data.error, /geçersiz/);
    }
    assert.equal((await e.get('/api/faturalar?odeme_sekli=vadeli')).status, 200);
    assert.equal((await e.get('/api/faturalar?odeme_durumu=odenmemis_vadeli')).status, 200);

    const ilac = db.prepare('SELECT id FROM ilaclar ORDER BY id LIMIT 1').get().id;
    const abc = await e.post('/api/mal-kabul', { kalemler: [{ ilac_id: ilac, adet: 'abc', alis_fiyati: 10 }] });
    assert.equal(abc.status, 400);
    assert.match(abc.data.error, /adet sayı olmalı/);
    const buyuk = await e.post('/api/mal-kabul', { kalemler: [{ ilac_id: ilac, adet: 99999999, alis_fiyati: 10 }] });
    assert.match(buyuk.data.error, /en fazla 1\.000\.000/);

    // Belirsiz ödeme şekilli fatura stoğa alınınca cariye yazılan vade faturada da görünür
    const ted = db.prepare('SELECT id FROM tedarikciler ORDER BY id LIMIT 1').get().id;
    const fid = Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam, belge_tipi, belge_turu, para_birimi, odeme_sekli) VALUES (1, 'elle', 'onaylandi', 'Sentetik Depo', 'VADE-1', '2026-10-02', 100, 'alis', 'alis', 'TRY', 'belirsiz')").run().lastInsertRowid);
    const kid = Number(db.prepare('INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id) VALUES (?, 1, ?, 1, 100, 0, 0, 100, ?)').run(fid, 'Sentetik', ilac).lastInsertRowid);
    const mk = await e.post('/api/mal-kabul', { fatura_id: fid, tedarikci_id: ted, kalemler: [{ ilac_id: ilac, adet: 1, alis_fiyati: 100, fatura_kalem_id: kid }] });
    assert.equal(mk.status, 201, JSON.stringify(mk.data));
    const f = db.prepare('SELECT odeme_sekli, vade_tarihi, vade_hesaplanan FROM faturalar WHERE id = ?').get(fid);
    const hareket = db.prepare("SELECT vade_tarihi FROM tedarikci_hareketleri WHERE mal_kabul_id = ? AND tip = 'fatura'").get(mk.data.id);
    assert.equal(f.odeme_sekli, 'belirsiz');
    assert.equal(f.vade_hesaplanan, 1);
    assert.equal(f.vade_tarihi, hareket.vade_tarihi);

    assert.equal((await e.get('/api/tedarikciler')).status, 200);
    assert.equal((await e.get(`/api/tedarikciler/${ted}`)).status, 200);
    const kl = await k.get('/api/tedarikciler');
    assert.equal(kl.status, 200);
    assert.ok(kl.data.length > 0);
    for (const t of kl.data) assert.deepEqual(Object.keys(t).sort(), ['firma_adi', 'id']);
    assert.equal((await k.get(`/api/tedarikciler/${ted}`)).status, 403);
  } finally {
    await s.kapat();
  }
});
