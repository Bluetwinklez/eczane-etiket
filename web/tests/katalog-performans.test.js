const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('50 bin ürün: Türkçe arama, barkod, sıralama, sayfa sınırı, şube ve rol', async (t) => {
  db.exec(`
    WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<50000)
    INSERT INTO ilaclar (ad, barkod, kategori, etken_madde, alis_fiyati, satis_fiyati)
    SELECT 'Katalog Ürünü ' || printf('%05d', x), '901' || printf('%010d', x), 'Bakım', 'Örnek', 1, x FROM n;
  `);
  const id = db.prepare("INSERT INTO ilaclar (ad,barkod,etken_madde,alis_fiyati) VALUES ('IŞIK İLAÇ','9099999999999','İBUPROFEN',25)").run().lastInsertRowid;
  const server = await sunucuBaslat();
  t.after(() => server.kapat());
  const admin = await girisliIstemci(server.base, 'admin');
  const kasiyer = await girisliIstemci(server.base, 'kasiyer');
  const ara = async (istemci, q) => {
    const r = await istemci.get('/api/ilaclar/ara?' + new URLSearchParams(q));
    assert.equal(r.status, 200);
    return r.data;
  };
  const baslangic = performance.now();
  const par = await ara(admin, { q: 'par' });
  const gecen = performance.now() - baslangic;
  assert.ok(par.satirlar.some(i => /parol/i.test(i.ad)));
  t.diagnostic(`50.000 ürün, q=par: ${gecen.toFixed(1)} ms`);
  if (process.env.ECZAM_PERFORMANS_TESTI === '1') assert.ok(gecen < 150, `Arama ${gecen.toFixed(1)} ms sürdü`);

  for (const q of ['ışık ilaç', 'ibuprofen', '9099999999999']) {
    assert.ok((await ara(kasiyer, { q })).satirlar.some(i => i.id === id && i.alis_fiyati === undefined));
  }
  assert.ok(!(await ara(admin, { q: 'işik' })).satirlar.some(i => i.id === id));
  assert.equal((await ara(admin, { barkod: '9099999999999', limit: 1 })).satirlar[0].alis_fiyati, 25);
  assert.equal((await kasiyer.get('/api/ilaclar/' + id)).data.alis_fiyati, undefined);

  const ilk = await ara(admin, { q: 'Katalog Ürünü', limit: 1000, sirala: 'fiyat_ters' });
  const ikinci = await ara(admin, { q: 'Katalog Ürünü', offset: 100, sirala: 'fiyat_ters' });
  assert.equal(ilk.toplam, 50000);
  assert.equal(ilk.satirlar.length, 100);
  assert.equal(ilk.satirlar[0].satis_fiyati, 50000);
  assert.equal(ikinci.satirlar[0].satis_fiyati, 49900);
  assert.equal((await ara(admin, { q: 'Katalog Ürünü', offset: 50000 })).satirlar.length, 0);
  assert.equal((await ara(kasiyer, { q: 'Katalog Ürünü', filtre: 'stokta', sube_id: 'all' })).toplam, 0);
  const eski = await kasiyer.get('/api/ilaclar?limit=2');
  assert.equal(eski.data.length, 2);
  assert.equal(Number(eski.headers.get('X-Toplam')), (await ara(admin, { limit: 1 })).toplam);

  const sayim = await admin.post('/api/sayimlar', {});
  assert.equal(sayim.status, 201);
  const sayimUrl = '/api/sayimlar/' + sayim.data.id;
  const sayfa = await admin.get(sayimUrl + '?limit=10&q=Katalog%20Ürünü');
  assert.equal(sayfa.status, 200);
  assert.equal(sayfa.data.urunler.length, 10);
  assert.equal(sayfa.data.toplam, 50000);
  assert.equal((await admin.put(sayimUrl + '/kalemler', { ilac_id: id, sayilan: 2 })).status, 200);
  const ozet = (await admin.get(sayimUrl + '?limit=10&q=Katalog%20Ürünü')).data.ozet;
  assert.equal(ozet.sayilan_urun, 1);
  assert.equal(ozet.fark_degeri, 50);
});
