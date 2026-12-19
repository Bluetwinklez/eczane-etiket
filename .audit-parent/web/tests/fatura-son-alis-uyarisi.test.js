const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('alış fiyatı uyarısı aynı şubenin önceki mal kabulüne ve yüzde 15 eşiğine dayanır', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(() => sunucu.kapat());
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  const urun = db.prepare('SELECT id, ad, barkod FROM ilaclar ORDER BY id LIMIT 1').get();
  const { status, data: { id } } = await eczaci.post('/api/faturalar/elle', {});
  assert.equal(status, 201);
  const yabanciFatura = await eczaci.post('/api/faturalar/elle', {});
  assert.equal(yabanciFatura.status, 201);
  db.prepare('UPDATE faturalar SET tarih = ? WHERE id = ?').run('2026-06-15', id);
  db.prepare('UPDATE faturalar SET para_birimi = ? WHERE id = ?').run('EUR', yabanciFatura.data.id);
  const baskaSube = Number(db.prepare('INSERT INTO subeler (ad) VALUES (?)').run('Farklı Şube').lastInsertRowid);
  const kabul = db.prepare('INSERT INTO mal_kabulleri (sube_id, fatura_tarihi, fatura_id) VALUES (?, ?, ?)');
  const kabulKalemi = db.prepare(`INSERT INTO mal_kabul_kalemleri
    (mal_kabul_id, ilac_id, adet, alis_fiyati, birim_maliyet) VALUES (?, ?, 1, ?, ?)`);
  for (const [sube, tarih, fatura, fiyat] of [
    [1, '2026-06-10', null, 20],
    [baskaSube, '2026-06-13', null, 100],
    [1, '2026-06-14', yabanciFatura.data.id, 3],
    [1, '2026-06-15', id, 50],
    [1, '2026-06-16', null, 100],
  ]) {
    const kabulId = Number(kabul.run(sube, tarih, fatura).lastInsertRowid);
    kabulKalemi.run(kabulId, urun.id, fiyat, fiyat);
  }
  const satir = db.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, barkod, ilac_id, miktar, birim_fiyat, tutar, kdv_orani, kdv_tutari)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?, 0, 0)`);
  for (const [sira, fiyat] of [[1, 23], [2, 23.01]]) satir.run(id, sira, urun.ad, urun.barkod, urun.id, fiyat, fiyat);

  const ayrinti = await eczaci.get(`/api/faturalar/${id}`);
  assert.equal(ayrinti.status, 200);
  assert.deepEqual(ayrinti.data.kalemler.map((k) => k.son_alis_maliyeti), [20, 20]);
  const fiyatUyarisi = (kalem) => kalem.uyari_bayraklari.find((bayrak) => bayrak.kod === 'son_alis_fiyat_artisi');
  assert.equal(fiyatUyarisi(ayrinti.data.kalemler[0]), undefined);
  assert.ok(fiyatUyarisi(ayrinti.data.kalemler[1]));
});
