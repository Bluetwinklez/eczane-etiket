const assert = require('node:assert/strict');
const test = require('node:test');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { sinirlayiciOlustur } = require('../server/apiSinirlayici');
const { kodUret } = require('../server/totp');
const { db } = require('../server/db');

test('API limitleri yöntem, kullanıcı ve yapay zeka uçları için ayrı çalışır', () => {
  let simdi = 1500;
  const limit = sinirlayiciOlustur({ simdi: () => simdi, ipSiniri: 10, okumaSiniri: 2, yazmaSiniri: 2, yapayZekaSiniri: 1 });
  function istek(path, { method = 'GET', userId = 1, ip = '127.0.0.1', dis = false } = {}) {
    const sonuc = { durum: 200, headers: {} };
    const res = {
      locals: {},
      set(ad, deger) { sonuc.headers[ad] = deger; },
      status(durum) { sonuc.durum = durum; return this; },
      json() {}
    };
    limit({ method, path, ip, session: { userId } }, res, () => {
      if (dis) sonuc.disBekle = res.locals.asistanDisKotasiAl();
    });
    return sonuc;
  }
  assert.equal(istek('/ilaclar').durum, 200);
  assert.equal(istek('/ilaclar').durum, 200);
  assert.deepEqual(istek('/ilaclar'), { durum: 429, headers: { 'Retry-After': '59' } });
  assert.equal(istek('/ilaclar', { userId: 2 }).durum, 200);
  assert.deepEqual(istek('/asistan', { method: 'POST', dis: true }), { durum: 200, headers: {}, disBekle: 0 });
  assert.equal(istek('/FATURALAR/9/yeniden-oku', { method: 'POST' }).durum, 429);
  assert.equal(istek('/ilaclar', { method: 'POST' }).durum, 200);
  assert.equal(istek('/ilaclar', { method: 'POST' }).durum, 429);
  simdi = 60000;
  assert.equal(istek('/ilaclar').durum, 200);
  const anonim = { userId: null };
  assert.equal(istek('/ilaclar', anonim).durum, 200);
  assert.equal(istek('/ilaclar', anonim).durum, 200);
  assert.equal(istek('/ilaclar', anonim).durum, 429);
  const yerel = { method: 'POST', userId: 2 };
  assert.equal(istek('/asistan', yerel).durum, 200);
  assert.equal(istek('/asistan', yerel).durum, 200);
  assert.deepEqual(istek('/asistan', yerel), { durum: 429, headers: { 'Retry-After': '60' } });
});

test('oturum listesi kimlik bilgisi sızdırmaz ve yetkili iptal diğer cihazı çıkarır', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const a = await girisliIstemci(s.base, 'eczaci');
    const b = await girisliIstemci(s.base, 'eczaci');
    const c = await girisliIstemci(s.base, 'kasiyer');
    const liste = (await a.get('/api/auth/oturumlar')).data;
    assert.equal(liste.length, 2);
    assert.equal(liste[0].mevcut, true);
    assert.ok(liste[0].tarayici && liste[0].ip && liste[0].son_etkinlik);
    assert.ok(!('sid' in liste[0]));
    assert.equal((await c.del('/api/auth/oturumlar/' + liste[1].kod)).status, 404);
    assert.equal((await a.del('/api/auth/oturumlar/' + liste[1].kod)).status, 204);
    assert.equal((await b.get('/api/auth/me')).status, 401);
    assert.equal((await a.get('/api/auth/me')).status, 200);
    const kim = (await a.get('/api/auth/me')).data.user.id;
    assert.equal((await c.del(`/api/kullanicilar/${kim}/oturumlar`)).status, 403);
    assert.equal((await admin.del(`/api/kullanicilar/${kim}/oturumlar`)).data.kapatilan, 1);
    assert.equal((await a.get('/api/auth/me')).status, 401);
    assert.equal((await c.del('/api/auth/oturumlar')).status, 204);
    assert.equal((await c.get('/api/auth/me')).status, 401);
  } finally {
    await s.kapat();
  }
});

test('zorunlu yönetici 2FA kurulumu tamamlanana kadar yetkili API kapalı kalır', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const yeni = await admin.post('/api/kullanicilar', { kullanici_adi: 'ikinci', sifre: 'OrnekSifre123', ad_soyad: 'İkinci Yön.', rol: 'admin', sube_id: 1 });
    assert.equal(yeni.status, 201);
    assert.equal((await admin.put('/api/sistem/iki-adim-politikasi', { zorunlu: true })).status, 409);
    assert.equal((await eczaci.put('/api/sistem/iki-adim-politikasi', { zorunlu: true })).status, 403);
    const { sir } = (await admin.post('/api/auth/iki-adim/baslat')).data;
    assert.equal((await admin.post('/api/auth/iki-adim/etkinlestir', { kod: kodUret(sir) })).status, 200);
    const kayit = db.prepare("SELECT detay FROM islem_kayitlari WHERE yol = '/api/auth/iki-adim/etkinlestir' ORDER BY id DESC LIMIT 1").get();
    assert.equal(JSON.parse(kayit.detay).kod, '***');
    assert.equal((await admin.put('/api/sistem/iki-adim-politikasi', { zorunlu: true })).status, 200);
    const ikinci = istemci(s.base);
    assert.equal((await ikinci.girisYap('ikinci', 'OrnekSifre123')).data.user.iki_adim_kurulum_gerekli, true);
    assert.equal((await ikinci.post('/api/auth/sifre-degistir', { mevcut_sifre: 'OrnekSifre123', yeni_sifre: 'OrnekYeni123' })).status, 200);
    assert.equal((await ikinci.get('/api/sistem/durum')).data.kod, 'IKI_ADIM_KURULUM');
    assert.equal((await eczaci.get('/api/ilaclar')).status, 200);
    const ikinciSir = (await ikinci.post('/api/auth/iki-adim/baslat')).data.sir;
    assert.equal((await ikinci.post('/api/auth/iki-adim/etkinlestir', { kod: kodUret(ikinciSir) })).status, 200);
    assert.equal((await ikinci.get('/api/ilaclar')).status, 200);
    assert.equal((await ikinci.post('/api/auth/iki-adim/kapat', { sifre: 'OrnekYeni123' })).status, 403);
  } finally {
    await s.kapat();
  }
});

test('API limiti: sifirla() sayaclari bosaltir, sinirlar degismez (ayni surecteki bagimsiz test sunuculari icin)', () => {
  const limit = sinirlayiciOlustur({ simdi: () => 1500, okumaSiniri: 1 });
  const istek = () => {
    let durum = 200;
    limit({ method: 'GET', path: '/ilaclar', ip: '127.0.0.1', session: { userId: 1 } }, { set() {}, status(d) { durum = d; return this; }, json() {} }, () => {});
    return durum;
  };
  assert.equal(istek(), 200);
  assert.equal(istek(), 429);
  limit.sifirla();
  assert.equal(istek(), 200);
  assert.equal(istek(), 429);
  // Uygulama sinirlayiciyi app.locals uzerinden paylasir (e2e duzenegi her testte sifirlar)
  const app = require('../server/app');
  assert.equal(typeof app.locals.apiSinirlayici.sifirla, 'function');
});
