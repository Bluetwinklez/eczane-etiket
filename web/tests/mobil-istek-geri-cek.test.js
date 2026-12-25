// Şifreyle giren telefon kendi bekleyen eşleştirme isteğini anahtarıyla geri alır; başkasının isteğine ve onaylı cihaza dokunamaz.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { sunucuBaslat, istemci, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const yeniAnahtar = () => randomBytes(32).toString('base64url');
const YOL = '/api/mobil-eslesme/geri-cek';

test('istek yalnız kendi anahtarıyla ve oturumla geri alınır; onaylı ve reddedilen kayıt kalır', async () => {
  const s = await sunucuBaslat();
  try {
    const tel = await girisliIstemci(s.base, 'eczaci');
    const bekleyen = async () => (await tel.get('/api/mobil-eslesme/bekleyen')).data.map((x) => x.ad).sort();
    const iste = async (ad) => {
      const anahtar = yeniAnahtar();
      assert.equal((await istemci(s.base).post('/api/mobil-eslesme/istek', { anahtar, ad })).status, 201);
      return anahtar;
    };
    const benim = await iste('Benim');
    await iste('Baska');

    assert.equal((await istemci(s.base).post(YOL, { anahtar: benim })).status, 401, 'oturumsuz geri alınamaz');
    for (const kotu of [yeniAnahtar(), 'kisa', null, { a: 1 }, undefined]) assert.equal((await tel.post(YOL, { anahtar: kotu })).status, 200);
    assert.deepEqual(await bekleyen(), ['Baska', 'Benim']);

    assert.equal((await tel.post(YOL, { anahtar: benim })).status, 200);
    assert.deepEqual(await bekleyen(), ['Baska']);
    assert.equal((await istemci(s.base).post('/api/auth/cihaz-giris', { anahtar: benim })).status, 401, 'geri alınan istek onaylanamaz');

    // Onaylı telefon şifreyle girse de otomatik giriş bozulmaz; reddedilen kayıt silinip yeniden sorulamaz
    const onayli = await iste('Onayli');
    const ret = await iste('Ret');
    const liste = (await tel.get('/api/mobil-eslesme/bekleyen')).data;
    const no = (ad) => liste.find((x) => x.ad === ad).id;
    await tel.post(`/api/mobil-eslesme/${no('Onayli')}/onayla`);
    await tel.post(`/api/mobil-eslesme/${no('Ret')}/reddet`);
    await tel.post(YOL, { anahtar: onayli });
    await tel.post(YOL, { anahtar: ret });
    assert.equal((await istemci(s.base).post('/api/auth/cihaz-giris', { anahtar: onayli })).status, 200);
    assert.equal((await istemci(s.base).post('/api/auth/cihaz-giris', { anahtar: ret })).status, 403);
  } finally {
    await s.kapat();
  }
});

test('şifresini değiştirmesi istenen kullanıcı da kendi isteğini geri alabilir', async () => {
  const s = await sunucuBaslat();
  try {
    const tel = await girisliIstemci(s.base, 'kasiyer');
    const anahtar = yeniAnahtar();
    await tel.post('/api/mobil-eslesme/istek', { anahtar, ad: 'Yeni' });
    db.prepare("UPDATE kullanicilar SET sifre_degistirilmeli = 1 WHERE kullanici_adi = 'kasiyer'").run();
    assert.equal((await tel.get('/api/mobil-eslesme/bekleyen')).status, 403);
    assert.equal((await tel.post(YOL, { anahtar })).status, 200);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM mobil_cihazlar WHERE durum = 'bekliyor' AND ad = 'Yeni'").get().c, 0);
  } finally {
    await s.kapat();
  }
});
