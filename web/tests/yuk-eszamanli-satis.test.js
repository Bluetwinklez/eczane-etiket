// Yuk testi: dort kasa ayni anda ayni urunu satarken stok tutarli kalir, hata olusmaz.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('dort kasa ayni anda 100 satis yapar: hepsi basarili, stok tam 100 azalir', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(() => sunucu.kapat());
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  const kasalar = [eczaci, await girisliIstemci(sunucu.base, 'kasiyer'), await girisliIstemci(sunucu.base, 'eczaci'), await girisliIstemci(sunucu.base, 'kasiyer')];

  const urun = (await eczaci.post('/api/ilaclar', { ad: 'Yük Testi Ürünü', satis_fiyati: 10, alis_fiyati: 5 })).data;
  const kabul = await eczaci.post('/api/mal-kabul', { kalemler: [{ ilac_id: urun.id, adet: 150, alis_fiyati: 5, parti_no: 'YUK1', skt: '2099-01-01' }] });
  assert.equal(kabul.status, 201);
  const stok = () => db.prepare('SELECT COALESCE(SUM(miktar), 0) AS m FROM ilac_partileri WHERE ilac_id = ?').get(urun.id).m;
  assert.equal(stok(), 150);

  const basla = performance.now();
  const sonuclar = await Promise.all(kasalar.flatMap((kasa) => Array.from({ length: 25 }, () => kasa.post('/api/satislar', { kalemler: [{ ilac_id: urun.id, adet: 1 }] }))));
  const gecen = performance.now() - basla;
  t.diagnostic(`100 eşzamanlı satış: ${gecen.toFixed(0)} ms (satış başına ${(gecen / 100).toFixed(1)} ms)`);

  const durumlar = sonuclar.map((r) => r.status);
  assert.deepEqual([...new Set(durumlar)], [201], `beklenmeyen durumlar: ${JSON.stringify(sonuclar.find((r) => r.status !== 201)?.data)}`);
  assert.equal(new Set(sonuclar.map((r) => r.data.id)).size, 100, 'her satisin kendi numarasi olmali');
  assert.equal(stok(), 50);

  // Stoktan fazlasi istenirse satis reddedilir, stok eksiye dusmez
  const fazla = await Promise.all(kasalar.map((kasa) => kasa.post('/api/satislar', { kalemler: [{ ilac_id: urun.id, adet: 20 }] })));
  assert.equal(fazla.filter((r) => r.status === 201).length, 2, 'yalnizca stogun yettigi kadar satis gecmeli');
  assert.equal(stok(), 10);
  if (process.env.ECZAM_PERFORMANS_TESTI === '1') assert.ok(gecen < 5000, `100 satış ${gecen.toFixed(0)} ms sürdü`);
});
