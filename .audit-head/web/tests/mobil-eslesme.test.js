// Telefon eslestirme: telefon kod alir, bilgisayardaki kullanici onaylar, telefon sifresiz girer;
// reddedilen / onaysiz / sahte anahtar giremez; sifre degisince telefon yeniden onay ister.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { sunucuBaslat, istemci, girisliIstemci } = require('./helpers');

const yeniAnahtar = () => randomBytes(32).toString('base64url');

test('telefon eslestirme: onaylanan telefon sifresiz girer, reddedilen ve bilinmeyen giremez', async () => {
  const s = await sunucuBaslat();
  try {
    const pc = await girisliIstemci(s.base, 'eczaci');
    const tel = istemci(s.base);
    const anahtar = yeniAnahtar();

    // Onaydan once: istek yok -> eslesmemis
    assert.equal((await tel.post('/api/auth/cihaz-giris', { anahtar })).status, 401);
    const istek = await tel.post('/api/mobil-eslesme/istek', { anahtar, ad: 'iPhone 15' });
    assert.equal(istek.status, 201);
    assert.match(istek.data.kod, /^\d{6}$/);
    // Ayni anahtarla tekrar istek ayni kodu verir (yeni kayit acmaz)
    assert.equal((await tel.post('/api/mobil-eslesme/istek', { anahtar, ad: 'iPhone 15' })).data.kod, istek.data.kod);

    const bekliyor = await tel.post('/api/auth/cihaz-giris', { anahtar });
    assert.equal(bekliyor.status, 202);
    assert.equal((await tel.get('/api/mobil/ozet')).status, 401, 'onaysiz telefon veriye ulasamaz');
    // Oturumsuz kimse bekleyen listeyi goremez ya da onaylayamaz
    assert.equal((await tel.get('/api/mobil-eslesme/bekleyen')).status, 401);

    const liste = (await pc.get('/api/mobil-eslesme/bekleyen')).data;
    const kayit = liste.find((x) => x.kod === istek.data.kod);
    assert.ok(kayit);
    assert.equal(kayit.ad, 'iPhone 15');
    assert.equal(JSON.stringify(liste).includes(anahtar), false, 'anahtar listede gorunmez');
    assert.equal((await tel.post(`/api/mobil-eslesme/${kayit.id}/onayla`)).status, 401);
    assert.equal((await pc.post(`/api/mobil-eslesme/${kayit.id}/onayla`)).status, 200);

    const giris = await tel.post('/api/auth/cihaz-giris', { anahtar });
    assert.equal(giris.status, 200);
    assert.equal(giris.data.user.kullanici_adi, 'eczaci', 'telefon onaylayanin hesabiyla acilir');
    assert.equal((await tel.get('/api/mobil/ozet')).status, 200);

    // Sahte / bozuk anahtar
    for (const kotu of [yeniAnahtar(), 'kisa', 123, null, { a: 1 }, ['x']]) {
      const r = await istemci(s.base).post('/api/auth/cihaz-giris', { anahtar: kotu });
      assert.equal(r.status, 401, JSON.stringify(kotu));
    }
    for (const kotu of ['kisa', 123, null, { a: 1 }]) {
      assert.equal((await istemci(s.base).post('/api/mobil-eslesme/istek', { anahtar: kotu })).status, 400);
    }

    // Reddedilen telefon giremez
    const ret = yeniAnahtar();
    await istemci(s.base).post('/api/mobil-eslesme/istek', { anahtar: ret, ad: 'Bilinmeyen' });
    const retKayit = (await pc.get('/api/mobil-eslesme/bekleyen')).data.find((x) => x.ad === 'Bilinmeyen');
    assert.equal((await pc.post(`/api/mobil-eslesme/${retKayit.id}/reddet`)).status, 200);
    assert.equal((await istemci(s.base).post('/api/auth/cihaz-giris', { anahtar: ret })).status, 403);
    // Karar verilmis istek ikinci kez onaylanamaz
    assert.equal((await pc.post(`/api/mobil-eslesme/${retKayit.id}/onayla`)).status, 404);

    // Cihaz listesi ve kaldirma
    const cihazlar = (await pc.get('/api/mobil-eslesme/cihazlar')).data;
    assert.equal(cihazlar.length, 1);
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await kasiyer.del(`/api/mobil-eslesme/cihazlar/${cihazlar[0].id}`)).status, 404, 'baskasinin telefonunu kaldiramaz');
    assert.equal((await pc.del(`/api/mobil-eslesme/cihazlar/${cihazlar[0].id}`)).status, 200);
    assert.equal((await istemci(s.base).post('/api/auth/cihaz-giris', { anahtar })).status, 401, 'kaldirilan telefon giremez');
  } finally {
    await s.kapat();
  }
});

test('telefon eslestirme: sifre degisince telefon yeniden onay ister; istek yigilamaz', async () => {
  const s = await sunucuBaslat();
  try {
    const pc = await girisliIstemci(s.base, 'admin');
    const anahtar = yeniAnahtar();
    await istemci(s.base).post('/api/mobil-eslesme/istek', { anahtar, ad: 'Tel' });
    const k = (await pc.get('/api/mobil-eslesme/bekleyen')).data[0];
    await pc.post(`/api/mobil-eslesme/${k.id}/onayla`);
    assert.equal((await istemci(s.base).post('/api/auth/cihaz-giris', { anahtar })).status, 200);

    // Yonetici "butun oturumlari kapat" deyince telefon da duser
    assert.ok([200, 204].includes((await pc.del('/api/auth/oturumlar')).status));
    assert.equal((await istemci(s.base).post('/api/auth/cihaz-giris', { anahtar })).status, 401);

    // Ayni yerden en fazla 3 bekleyen istek
    const sonuclar = [];
    for (let i = 0; i < 5; i++) sonuclar.push((await istemci(s.base).post('/api/mobil-eslesme/istek', { anahtar: yeniAnahtar() })).status);
    assert.deepEqual(sonuclar, [201, 201, 201, 429, 429]);
  } finally {
    await s.kapat();
  }
});
