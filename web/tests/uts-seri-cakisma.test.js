const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { utsListesiCoz } = require('../server/utsStokKiyas');
const { db } = require('../server/db');

const GS = '\x1d';
const kod = (gtin, { seri, lot, skt = '290131' }) => `01${gtin.padStart(14, '0')}${seri ? '21' + seri + GS : ''}17${skt}${lot ? '10' + lot : ''}`;
const CIHAZ = '8691234500017';
const CIHAZ2 = '8691234500024';

test('aynı GTIN ve seride çelişen lot/SKT iki sırada da reddedilir, aynı kayıt bir kez sayılır', () => {
  const baslik = 'Ürün Numarası;Seri No;Lot No;Adet;SKT';
  const a = `${CIHAZ};T1;L1;1;31.01.2029`;
  const coz = (...satirlar) => utsListesiCoz([baslik, ...satirlar].join('\n'));
  for (const b of [
    `${CIHAZ};T1;L2;1;28.02.2029`,
    `${CIHAZ};T1;L2;1;31.01.2029`,
    `${CIHAZ};T1;L1;1;28.02.2029`,
    `${CIHAZ};T1;;1;31.01.2029`,
    `${CIHAZ};T1;L1;1;`
  ]) {
    for (const satirlar of [[a, b], [b, a]]) {
      const r = coz(...satirlar);
      assert.match(r.hata, /aynı ürün ve seri için çelişen lot veya SKT/);
      assert.equal(r.kayitlar, undefined);
    }
  }
  assert.deepEqual(coz(a, `0${CIHAZ};T1;L1;1;2029-01-31`).kayitlar,
    [{ gtin: CIHAZ, seri_no: 'T1', parti_no: 'L1', adet: 1, skt: '2029-01-31' }]);
  assert.equal(coz(a, `${CIHAZ};T2;L2;1;28.02.2029`, `${CIHAZ2};T1;L2;1;28.02.2029`).kayitlar.length, 3);
});

test('çelişen ÜTS dosyası son geçerli kıyası SQLite ve API üzerinde değiştirmez', async () => {
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const barkod = '8691234500194';
    db.prepare("INSERT INTO ilaclar (ad, barkod, urun_tipi, alis_fiyati, satis_fiyati) VALUES (?, ?, 'medikal', 10, 15)").run('Deneme Seri Çatışması', barkod);
    const ac = await eczaci.post('/api/sayimlar', { tur: 'karekod' });
    assert.equal(ac.status, 201, JSON.stringify(ac.data));
    const sayim = ac.data;
    const url = '/api/sayimlar/' + sayim.id + '/uts-karsilastir';
    const okut = await eczaci.post(`/api/raf-sayim/${sayim.id}/okumalar`, {
      bolum: { istemci_id: randomUUID(), ad: 'Deneme dolabı', durum: 'acik' },
      okumalar: [{ id: randomUUID(), ham: kod(barkod, { seri: 'T1', lot: 'L1' }) }]
    });
    assert.equal(okut.status, 200, JSON.stringify(okut.data));
    const a = `${barkod};T1;L1;1;31.01.2029`;
    const b = `${barkod};T1;L2;1;28.02.2029`;
    const yukle = async (...satirlar) => eczaci.post(url, { metin: ['Ürün No;Seri No;Lot No;Adet;SKT', ...satirlar].join('\n') });
    const ilk = await yukle(a, a);
    assert.equal(ilk.status, 200);
    assert.equal(ilk.data.eslesen.length, 1);
    assert.equal(ilk.data.eslesen[0].uts_adet, 1);
    const kayit = () => db.prepare('SELECT uts_stok_listesi AS u FROM sayimlar WHERE id = ?').get(sayim.id).u;
    const onceki = kayit();
    for (const satirlar of [[a, b], [b, a]]) {
      const r = await yukle(...satirlar);
      assert.equal(r.status, 400, JSON.stringify(r.data));
      assert.match(r.data.error, /aynı ürün ve seri için çelişen lot veya SKT/);
      assert.equal(kayit(), onceki, 'son geçerli dosya değişmemeli');
      const son = await eczaci.get(url);
      assert.equal(son.status, 200);
      assert.deepEqual(son.data, ilk.data);
    }
  } finally { await s.kapat(); }
});
