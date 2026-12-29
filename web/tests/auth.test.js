const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, istemci, girisliIstemci } = require('./helpers');

let sunucu;
before(async () => {
  sunucu = await sunucuBaslat();
});
after(() => sunucu.kapat());

test('dogru bilgilerle giris yapilir ve /me kullaniciyi dondurur', async () => {
  const c = await girisliIstemci(sunucu.base, 'admin');
  const me = await c.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user.kullanici_adi, 'admin');
  assert.equal(me.data.user.sifre_hash, undefined, 'sifre hash disari sizmamali');
});

test('yanlis sifre 401 doner', async () => {
  const c = istemci(sunucu.base);
  const res = await c.girisYap('admin', 'yanlis');
  assert.equal(res.status, 401);
});

test('oturum olmadan korumali endpoint 401 doner', async () => {
  const c = istemci(sunucu.base);
  const res = await c.get('/api/ilaclar');
  assert.equal(res.status, 401);
});

test('cikis yapildiktan sonra oturum gecersiz olur', async () => {
  const c = await girisliIstemci(sunucu.base, 'eczaci');
  assert.equal((await c.post('/api/auth/logout')).status, 204);
  assert.equal((await c.get('/api/auth/me')).status, 401);
});

test('kasiyer admin-only endpointlere erisemez', async () => {
  const c = await girisliIstemci(sunucu.base, 'kasiyer');
  assert.equal((await c.get('/api/kullanicilar')).status, 403);
  assert.equal((await c.get('/api/raporlar/satis')).status, 403);
  assert.equal((await c.get('/api/yedekleme/export')).status, 403);
});

test('yalnız harf büyüklüğü ya da baş/son boşlukla ayrılan kullanıcı adı açılamaz', async () => {
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const ekle = (kullanici_adi) => admin.post('/api/kullanicilar', { kullanici_adi, sifre: 'IlkSifre2026', ad_soyad: 'Deneme Kişi', rol: 'kasiyer' });
  assert.equal((await ekle('Şükrü Öz')).status, 201);
  for (const ad of ['Admin', 'ADMIN', ' admin ', 'ŞÜKRÜ ÖZ', 'şükrü öz']) {
    const r = await ekle(ad);
    assert.equal(r.status, 409, ad);
    assert.equal(r.data.error, 'Bu kullanıcı adı zaten kayıtlı');
  }
});

test('yalnız boşluktan oluşan kullanıcı adı ve ad soyad reddedilir', async () => {
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const govde = { kullanici_adi: 'bosluk1', sifre: 'IlkSifre2026', ad_soyad: 'Boşluk Deneme', rol: 'kasiyer' };
  assert.equal((await admin.post('/api/kullanicilar', { ...govde, kullanici_adi: '   ' })).status, 400);
  assert.equal((await admin.post('/api/kullanicilar', { ...govde, ad_soyad: '   ' })).status, 400);
  const u = (await admin.post('/api/kullanicilar', govde)).data;
  assert.equal((await admin.put(`/api/kullanicilar/${u.id}`, { ad_soyad: '   ', rol: 'kasiyer' })).status, 400);
});

test('aktif alanı gönderilmeyen güncelleme pasif kullanıcıyı etkinleştirmez', async () => {
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const u = (await admin.post('/api/kullanicilar', { kullanici_adi: 'pasif1', sifre: 'IlkSifre2026', ad_soyad: 'Pasif Deneme', rol: 'kasiyer' })).data;
  const guncelle = async (ek) => (await admin.put(`/api/kullanicilar/${u.id}`, { ad_soyad: 'Pasif Deneme', rol: 'kasiyer', ...ek })).data.aktif;
  assert.equal(Boolean(await guncelle({})), true);
  assert.equal(Boolean(await guncelle({ aktif: false })), false);
  assert.equal(Boolean(await guncelle({})), false);
  assert.equal(Boolean(await guncelle({ aktif: null })), false);
  assert.equal(Boolean(await guncelle({ aktif: true })), true);
});
