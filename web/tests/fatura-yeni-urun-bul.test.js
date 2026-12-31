// Katalogda olmayan fatura satırı: barkod resmî listeden, satış fiyatı yüklenen fiyat listesinden bulunur; kararsızsa seçtirilir
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { xlsxYap } = require('./xlsxYap');

let sunucu;
let admin;
before(async () => { sunucu = await sunucuBaslat(); admin = await girisliIstemci(sunucu.base, 'admin'); });
after(() => sunucu.kapat());
const yukle = async (yol, govde) => {
  const r = await fetch(sunucu.base + yol, { method: 'POST', headers: { Cookie: admin.cerez(), 'Content-Type': 'application/octet-stream' }, body: govde });
  assert.equal(r.status, 200, await r.clone().text());
};
const bul = async (q) => (await admin.get('/api/faturalar/yardim/yeni-urun?' + new URLSearchParams(q))).data;

test('hiçbir liste yüklenmeden programla gelen ilaç listesinde arar; olmayan ürün boş döner', async () => {
  const d = await bul({ ad: 'ORNEKOL SR 20 MG 30 KAPSUL' });
  assert.deepEqual([d.liste_yuklu, d.fiyat_yuklu, d.kesin, d.adaylar.length], [true, false, null, 0]);
  const c = await bul({ ad: 'CORASPIN 100MG 30 TB' });
  assert.match(c.adaylar[0].ad, /^CORASPIN 100 MG .*30/);
  assert.equal(c.adaylar[0].satis_fiyati, null, 'fiyat uydurulmaz');
});

test('tek tam eşleşme barkod ve fiyatıyla gelir; başka doz, kutu ya da ek kesin sayılmaz', async () => {
  await yukle('/api/titck/yukle', xlsxYap([
    { ad: 'AKTİF ÜRÜNLER LİSTESİ', satirlar: [['İlaç Adı', 'Barkod', 'Firma Adı'],
      ['ORNEKOL SR 20 MG UZATILMIŞ SALIMLI SERT KAPSÜL (30 KAPSÜL)', '8690000000011', 'DENEME İLAÇ'],
      ['ORNEKOL SR 40 MG UZATILMIŞ SALIMLI SERT KAPSÜL (30 KAPSÜL)', '8690000000028', 'DENEME İLAÇ'],
      ['ORNEKOL SR 20 MG UZATILMIŞ SALIMLI SERT KAPSÜL (60 KAPSÜL)', '8690000000035', 'DENEME İLAÇ'],
      ['BENZEROL 10 MG 20 TABLET', '8690000000042', 'BİR FİRMA'],
      ['BENZEROL 10 MG 20 TABLET', '8690000000059', 'ÖBÜR FİRMA'],
      ['TEKLIFOL PLUS 500 MG 20 TABLET', '8690000000066', 'DENEME İLAÇ']] },
    { ad: 'PASİF ÜRÜNLER LİSTESİ', satirlar: [['İlaç Adı', 'Barkod'], ['ESKIMOL 5 MG 10 TABLET', '8690000000073']] }
  ]));
  await yukle('/api/fiyat-listesi/yukle', Buffer.from('Barkod;PSF\n8690000000011;1.250,40\n8690000009999;45,50\n'));
  const tam = await bul({ ad: 'ORNEKOL SR 20 MG 30 KAPSUL' });
  assert.equal(tam.kesin?.barkod, '8690000000011');
  assert.equal(tam.kesin.satis_fiyati, 1250.40);
  assert.ok(!tam.adaylar.some((a) => ['8690000000028', '8690000000035'].includes(a.barkod)), 'başka doz ve kutu önerilmez');
  const kutusuz = await bul({ ad: 'ORNEKOL SR 20 MG KAPSUL' });
  assert.equal(kutusuz.kesin, null, 'kutu içeriği yazmıyorsa seçtirilir');
  assert.equal(kutusuz.adaylar.length, 2);
  const cift = await bul({ ad: 'BENZEROL 10 MG 20 TABLET' });
  assert.equal(cift.kesin, null, 'aynı adlı iki barkod varsa seçtirilir');
  assert.equal(cift.adaylar.length, 2);
  assert.equal((await bul({ ad: 'TEKLIFOL 500 MG 20 TABLET' })).kesin, null, 'PLUS başka üründür');
  assert.equal((await bul({ ad: 'ESKIMOL 5 MG 10 TABLET' })).adaylar.length, 0, 'pasif ürün önerilmez');
});

test('barkodu okunan satırda ad aranmaz; listede yoksa yalnız fiyatı gelir', async () => {
  assert.equal((await bul({ ad: 'BAŞKA BİR AD', barkod: '08690000000011' })).kesin.satis_fiyati, 1250.40);
  const d = await bul({ ad: 'ORNEKOL SR 20 MG 30 KAPSUL', barkod: '8690000009999' });
  assert.deepEqual([d.kesin, d.adaylar.length, d.satis_fiyati], [null, 0, 45.5]);
});
