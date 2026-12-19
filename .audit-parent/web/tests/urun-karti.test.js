const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

let sunucu;
let admin;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
after(() => sunucu.kapat());

test('urun karti bozuk girdide 500 vermez, takvimde olmayan SKT ve sacma adetleri reddeder', async () => {
  const temel = { ad: 'Kart Deneme', satis_fiyati: 10 };
  const bozuklar = [
    { barkod: { a: 1 } },
    { kategori: ['x'] },
    { etken_madde: { x: 1 } },
    { ad: 'y'.repeat(201) },
    { uretici: 'x'.repeat(151) },
    { skt: '2026-02-30' },
    { skt: '2026-13-45' },
    { stok: -5 },
    { stok: 2.5 },
    { stok: 1e300 },
    { kritik_stok: -3 },
    { kritik_stok: 'Infinity' },
    { stok: 3, parti_no: { x: 1 } }
  ];
  for (const bozuk of bozuklar) {
    const r = await admin.post('/api/ilaclar', { ...temel, ...bozuk });
    assert.equal(r.status, 400, JSON.stringify(bozuk));
  }
  const id = (await admin.post('/api/ilaclar', temel)).data.id;
  assert.equal((await admin.put(`/api/ilaclar/${id}`, { ...temel, skt: '2026-02-31' })).status, 400);
  assert.equal((await admin.put(`/api/ilaclar/${id}`, { ...temel, barkod: { a: 1 } })).status, 400);
});

test('kritik stok 0 girilirse 0 kalir (10 yapilmaz)', async () => {
  const r = await admin.post('/api/ilaclar', { ad: 'Kritik Sifir', satis_fiyati: 5, kritik_stok: 0 });
  assert.equal(r.status, 201);
  assert.equal(r.data.kritik_stok, 0);
  const bos = await admin.post('/api/ilaclar', { ad: 'Kritik Bos', satis_fiyati: 5, kritik_stok: '' });
  assert.equal(bos.data.kritik_stok, 10, 'bos birakilirsa varsayilan 10');
});

test('acilis stoku hareket defterine ve kontrollu ilac defterine girer', async () => {
  const r = await admin.post('/api/ilaclar', { ad: 'Acilis Kontrollu', satis_fiyati: 40, stok: 10, recete_turu: 'kirmizi' });
  assert.equal(r.status, 201);
  const hareketler = (await admin.get(`/api/ilaclar/${r.data.id}/hareketler`)).data;
  assert.equal(hareketler.length, 1);
  assert.equal(hareketler[0].tip, 'giris');
  assert.equal(hareketler[0].adet, 10);
  assert.equal(hareketler[0].aciklama, 'Açılış stoku');

  const defter = (await admin.get('/api/raporlar/kontrollu-ilac')).data.filter((x) => x.ilac_adi === 'Acilis Kontrollu');
  assert.equal(defter.length, 1);
  assert.equal(defter[0].giris, 10);
  assert.equal(defter[0].bakiye, 10);
});

test('eksik alanli guncelleme fiyati 0a, barkodu ve kategoriyi bosa cekmez', async () => {
  const yeni = (
    await admin.post('/api/ilaclar', {
      ad: 'Kismi Guncelleme', barkod: '8690000077001', kategori: 'Vitamin', uretici: 'Firma',
      satis_fiyati: 50, alis_fiyati: 30, kritik_stok: 7, skt: '2028-05-31'
    })
  ).data;
  const r = await admin.put(`/api/ilaclar/${yeni.id}`, { ad: 'Kismi Guncelleme 2' });
  assert.equal(r.status, 200);
  assert.equal(r.data.ad, 'Kismi Guncelleme 2');
  assert.equal(r.data.satis_fiyati, 50);
  assert.equal(r.data.alis_fiyati, 30);
  assert.equal(r.data.barkod, '8690000077001');
  assert.equal(r.data.kategori, 'Vitamin');
  assert.equal(r.data.uretici, 'Firma');
  assert.equal(r.data.kritik_stok, 7);
  assert.equal(r.data.skt, '2028-05-31');
  assert.deepEqual((await admin.get(`/api/ilaclar/${yeni.id}/fiyat-gecmisi`)).data, [], 'fiyat degismedi, gecmise yazilmaz');

  assert.equal((await admin.put(`/api/ilaclar/${yeni.id}`, { satis_fiyati: null })).status, 400);
  assert.equal((await admin.put(`/api/ilaclar/${yeni.id}`, { satis_fiyati: '' })).status, 400);
  const fiyat = await admin.put(`/api/ilaclar/${yeni.id}`, { satis_fiyati: 55 });
  assert.equal(fiyat.data.satis_fiyati, 55);
  assert.equal(fiyat.data.barkod, '8690000077001');
});

test('stoktaki urun silinemez; once stok cikisi yapilir', async () => {
  const id = (await admin.post('/api/ilaclar', { ad: 'Stoklu Silme', satis_fiyati: 5, stok: 20 })).data.id;
  const r = await admin.del(`/api/ilaclar/${id}`);
  assert.equal(r.status, 409);
  assert.match(r.data.error, /stokta 20 adet/);
  assert.equal((await admin.get(`/api/ilaclar/${id}`)).data.stok, 20, 'urun ve stok yerinde');

  assert.equal((await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'cikis', adet: 20, aciklama: 'Hatalı kart' })).status, 200);
  assert.equal((await admin.del(`/api/ilaclar/${id}`)).status, 204);
  assert.equal((await admin.get(`/api/ilaclar/${id}`)).status, 404);
});

test('toplu fiyat: bilinmeyen yuvarlama adi fiyatlari bozmaz, 0 TL kalir, 10 milyon siniri asilmaz', async () => {
  const kategori = 'Toplu Sinir';
  const sifir = (await admin.post('/api/ilaclar', { ad: 'Numune', satis_fiyati: 0, kategori })).data;
  const normal = (await admin.post('/api/ilaclar', { ad: 'Normal', satis_fiyati: 100, kategori })).data;
  const hedef = { tip: 'kategori', deger: kategori };

  for (const yuvarlama of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    const r = await admin.post('/api/ilaclar/toplu-fiyat', { hedef, yuzde: 10, yuvarlama });
    assert.equal(r.status, 400, yuvarlama);
  }
  assert.equal((await admin.get(`/api/ilaclar/${normal.id}`)).data.satis_fiyati, 100);

  const doksan = (await admin.post('/api/ilaclar/toplu-fiyat', { hedef, yuzde: 10, yuvarlama: 'doksan', onizleme: true })).data;
  assert.equal(doksan.degisiklikler.find((d) => d.id === sifir.id).yeni_satis, 0, '0 TL urun 0,90 olmaz');

  await admin.post('/api/ilaclar', { ad: 'Cok Pahali', satis_fiyati: 9000000, kategori });
  const asan = await admin.post('/api/ilaclar/toplu-fiyat', { hedef, yuzde: 50 });
  assert.equal(asan.status, 400);
  assert.match(asan.data.error, /Cok Pahali/);
  assert.equal((await admin.get(`/api/ilaclar/${normal.id}`)).data.satis_fiyati, 100, 'hicbir fiyat degismedi');
});

test('CSV ice aktarma takvimde olmayan SKTyi, dev fiyat ve adedi, uzun adi reddeder', async () => {
  const csv = [
    'Ad;Barkod;Satis Fiyati;SKT;Kritik Stok',
    'Subat;8690000088001;5;31.02.2027;5',
    'Ay;8690000088002;5;2027-13-01;5',
    'Fiyat;8690000088003;99999999;31.12.2027;5',
    'Kritik;8690000088004;5;31.12.2027;1e300',
    `${'u'.repeat(201)};8690000088005;5;31.12.2027;5`,
    'Dogru;8690000088006;5;29.02.2028;5'
  ].join('\n');
  const r = (await admin.post('/api/ilaclar/ice-aktar', { csv, onizleme: true })).data;
  const islem = r.satirlar.map((s) => s.islem);
  assert.deepEqual(islem, ['hata', 'hata', 'hata', 'hata', 'hata', 'yeni']);
  assert.equal(r.satirlar[5].alanlar.skt, '2028-02-29', 'artik yil gunu gecerli');
});

test('urun adi ve barkoddaki gorunmez denetim karakterleri temizlenir; okutulan barkod urunu bulur', async () => {
  const r = await admin.post('/api/ilaclar', { ad: 'Gorunmez\u000bAd\u001d', barkod: '8690000099001\u001d', kategori: 'Vit\u0007amin', satis_fiyati: 5 });
  assert.equal(r.status, 201);
  assert.equal(r.data.ad, 'Gorunmez Ad');
  assert.equal(r.data.barkod, '8690000099001');
  assert.equal(r.data.kategori, 'Vit amin');
  const bulunan = (await admin.get('/api/ilaclar?q=8690000099001')).data;
  assert.ok(bulunan.some((u) => u.id === r.data.id), 'okutulan barkodla bulunur');
  assert.equal((await admin.post('/api/ilaclar', { ad: '\u001d\u0007', satis_fiyati: 5 })).status, 400, 'yalnizca gorunmez karakterden olusan ad kabul edilmez');
  assert.equal((await admin.put(`/api/ilaclar/${r.data.id}`, { ad: '\u001d' })).status, 400);
});
