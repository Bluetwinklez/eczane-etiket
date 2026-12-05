const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('envanter yerel gune gore stok ve fatura maliyetini hesaplar', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const urun = (await admin.post('/api/ilaclar', { ad: 'Envanter A', alis_fiyati: 99, satis_fiyati: 120 })).data;
    const urun2 = (await admin.post('/api/ilaclar', { ad: 'Envanter B', alis_fiyati: 30, satis_fiyati: 50 })).data;
    const kabul = db.prepare("INSERT INTO mal_kabulleri (sube_id, fatura_tarihi) VALUES (1, ?) RETURNING id");
    const kalem = db.prepare("INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet) VALUES (?, ?, ?, ?, ?, ?)");
    const hareket = db.prepare('INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, tarih) VALUES (?, 1, ?, ?, ?)');
    for (const [tarih, adet, mf, alis, birim] of [['2026-10-10', 3, 1, 8, 6], ['2026-10-14', 4, 0, 10, 10], ['2026-10-16', 2, 0, 19, 19]]) {
      kalem.run(kabul.get(tarih).id, urun.id, adet, mf, alis, birim);
    }
    hareket.run(urun.id, 'giris', 4, '2026-10-10 12:00:00');
    hareket.run(urun.id, 'giris', 4, '2026-10-14 20:59:59');
    hareket.run(urun.id, 'cikis', 3, '2026-10-14 21:00:00');
    hareket.run(urun.id, 'giris', 2, '2026-10-16 12:00:00');
    db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 7), (?, 1, 2) ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = excluded.stok').run(urun.id, urun2.id);
    const url = '/api/raporlar/envanter?tarih=2026-10-14';
    assert.equal((await kasiyer.get(url)).status, 403);
    assert.equal((await eczaci.get(url + '&sube_id=999')).status, 404);
    const yanit = await admin.get(url + '&yontem=son_alis');
    assert.equal(yanit.status, 200, JSON.stringify(yanit.data));
    const a = yanit.data.find((r) => r.urun === 'Envanter A');
    const b = yanit.data.find((r) => r.urun === 'Envanter B');
    assert.deepEqual([a.stok, a.birim_maliyet, a.toplam_deger], [8, 10, 80]);
    assert.deepEqual([b.stok, b.birim_maliyet, b.toplam_deger], [2, 30, 60]);
    assert.match(b.maliyet_dayanagi, /dayanağı yok/);
    assert.match(b.stok_dayanagi, /tahmini/);
    const agirlikli = (await admin.get(url + '&yontem=agirlikli_ortalama')).data.find((r) => r.urun === 'Envanter A');
    assert.deepEqual([agirlikli.stok, agirlikli.birim_maliyet, agirlikli.toplam_deger], [8, 8, 64]);
    assert.equal((await admin.get('/api/raporlar/envanter?tarih=2999-12-01')).status, 400);
    assert.equal((await admin.get('/api/raporlar/envanter?tarih=2026-02-30')).status, 400);
    const csv = await fetch(s.base + url + '&format=csv', { headers: { Cookie: admin.cerez() } });
    assert.match(await csv.text(), /Envanter A/);
    const pdf = await fetch(s.base + url + '&format=pdf', { headers: { Cookie: admin.cerez() } });
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    await pdf.arrayBuffer();
  } finally {
    await s.kapat();
  }
});
