const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const T = require('../server/totp');

test('TOTP RFC 6238 test vektorleri', () => {
  const sir = T.base32(Buffer.from('12345678901234567890'));
  assert.equal(T.kodUret(sir, 59000), '287082');
  assert.equal(T.kodUret(sir, 1111111109000), '081804');
  assert.equal(T.kodUret(sir, 2000000000000), '279037');
  const simdi = 1111111110000;
  assert.equal(T.dogrula(sir, T.kodUret(sir, simdi - 30000), simdi), true, 'bir onceki pencere kabul');
  assert.equal(T.dogrula(sir, T.kodUret(sir, simdi - 120000), simdi), false);
  const sinir = Math.ceil(simdi / 30000) * 30000;
  assert.equal(T.dogrula(sir, T.kodUret(sir, sinir - 1), sinir + 1), true, 'sınırda önceki kod geçerlidir');
  assert.equal(T.dogrula(sir, T.kodUret(sir, sinir - 1), sinir + 30000), false, 'iki pencere önceki kod geçersizdir');
  assert.equal(T.dogrula(sir, 'abc'), false);
});

test('iki adimli giris: kurulum, kodla giris, yedek kod, yonetici sifirlama', async (t) => {
  // HTTP istekleri aynı saatten okur; yavaş makinede gerçek 30 saniye sınırı testi değiştirmez.
  let simdi = Math.floor(Date.now() / 30000) * 30000 + 15000;
  t.mock.method(Date, 'now', () => simdi);
  t.mock.method(T, 'yeniSir', () => T.base32(Buffer.from('12345678901234567890')));
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const admin = await girisliIstemci(s.base, 'admin');
    // girisliIstemci sifreyi degistirdi; guncel sifreyi bul
    const sifre = 'eczaciYeni2026';

    assert.equal((await eczaci.post('/api/auth/iki-adim/etkinlestir', { kod: '123456' })).status, 400, 'once baslatilmali');
    const k = (await eczaci.post('/api/auth/iki-adim/baslat')).data;
    assert.match(k.otpauth, /^otpauth:\/\/totp\/Eczam:eczaci\?secret=/);
    assert.equal((await eczaci.post('/api/auth/iki-adim/etkinlestir', { kod: T.kodUret(k.sir, simdi - 120000) })).status, 400);
    const et = (await eczaci.post('/api/auth/iki-adim/etkinlestir', { kod: T.kodUret(k.sir) })).data;
    assert.equal(et.aktif, true);
    assert.equal(et.yedek_kodlar.length, 8);
    const etkinlestirmeKodu = T.kodUret(k.sir);
    const me = (await eczaci.get('/api/auth/me')).data.user;
    assert.equal(me.totp_aktif, true);
    assert.equal(me.totp_sirri, undefined, 'sir disari verilmez');

    // Yeni giris: kod istenir
    const c = istemci(s.base);
    let r = await c.post('/api/auth/login', { kullanici_adi: 'eczaci', sifre });
    assert.equal(r.status, 401);
    assert.equal(r.data.iki_adim, true);
    r = await c.post('/api/auth/login', { kullanici_adi: 'eczaci', sifre, kod: T.kodUret(k.sir, simdi - 120000) });
    assert.equal(r.status, 401);
    assert.match(r.data.error, /hatalı/);
    r = await c.post('/api/auth/login', { kullanici_adi: 'eczaci', sifre, kod: etkinlestirmeKodu });
    assert.equal(r.status, 401, 'etkinleştirmede kullanılan kod girişte reddedilir');
    assert.equal(r.data.kod, 'IKI_ADIM');
    assert.equal(r.data.iki_adim, true);
    assert.match(r.data.error, /az önce kullanıldı/);
    simdi += 30000;
    r = await c.post('/api/auth/login', { kullanici_adi: 'eczaci', sifre, kod: T.kodUret(k.sir) });
    assert.equal(r.status, 200, 'sonraki kod kabul edilir');
    assert.equal((await istemci(s.base).post('/api/auth/login', { kullanici_adi: 'eczaci', sifre, kod: T.kodUret(k.sir) })).status, 401, 'aynı kod tekrar kullanılamaz');
    simdi += 30000;
    assert.equal((await istemci(s.base).post('/api/auth/login', { kullanici_adi: 'eczaci', sifre, kod: T.kodUret(k.sir) })).status, 200, 'yeni zaman penceresi kabul edilir');
    // Yanlis sifreyle kod adimina gecilmez
    r = await istemci(s.base).post('/api/auth/login', { kullanici_adi: 'eczaci', sifre: 'yanlis123', kod: T.kodUret(k.sir) });
    assert.equal(r.status, 401);
    assert.equal(r.data.iki_adim, undefined);

    // Yedek kod tek kullanimlik
    const yedek = et.yedek_kodlar[0].toLocaleLowerCase('en-US');
    assert.equal((await istemci(s.base).post('/api/auth/login', { kullanici_adi: 'eczaci', sifre, kod: yedek })).status, 200);
    assert.equal((await istemci(s.base).post('/api/auth/login', { kullanici_adi: 'eczaci', sifre, kod: yedek })).status, 401);
    assert.equal((await eczaci.get('/api/auth/iki-adim')).data.yedek_kalan, 7);

    // Yonetici sifirlar
    const id = (await admin.get('/api/kullanicilar')).data.find((u) => u.kullanici_adi === 'eczaci').id;
    assert.equal((await admin.post(`/api/kullanicilar/${id}/iki-adim-sifirla`)).status, 200);
    assert.equal((await eczaci.get('/api/auth/me')).status, 401);
    assert.equal((await eczaci.girisYap('eczaci', sifre)).status, 200);

    // Kendi kapatma sifre ister
    await eczaci.post('/api/auth/iki-adim/baslat');
    assert.equal((await eczaci.post('/api/auth/iki-adim/kapat', { sifre: 'yanlis' })).status, 400);
    assert.equal((await eczaci.post('/api/auth/iki-adim/kapat', { sifre })).status, 200);
  } finally {
    await s.kapat();
  }
});

test('bozuk kayitli yedek kod listesi girisi ve ayar ekranini 500 ile dusurmez', async () => {
  const { db } = require('../server/db');
  const s = await sunucuBaslat();
  try {
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const k = (await kasiyer.post('/api/auth/iki-adim/baslat')).data;
    const et = (await kasiyer.post('/api/auth/iki-adim/etkinlestir', { kod: T.kodUret(k.sir) })).data;
    assert.equal(et.aktif, true);
    for (const bozuk of ['{bozuk', '"metin"', '{"a":1}', '[1, null, {"x": 2}]']) {
      db.prepare("UPDATE kullanicilar SET totp_yedek = ? WHERE kullanici_adi = 'kasiyer'").run(bozuk);
      const durum = await kasiyer.get('/api/auth/iki-adim');
      assert.equal(durum.status, 200, bozuk);
      assert.equal(durum.data.yedek_kalan, 0, bozuk);
      // Yedek kod biciminde bir kodla giris denemesi: hata 401 olmali, 500 degil
      const giris = await istemci(s.base).post('/api/auth/login', { kullanici_adi: 'kasiyer', sifre: 'kasiyerYeni2026', kod: 'ABCD-2345' });
      assert.equal(giris.status, 401, bozuk);
    }
  } finally {
    await s.kapat();
  }
});
