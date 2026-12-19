const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { agDurumu, telefonBaglantiAcikMi } = require('../server/telefonBaglanti');
const { sunucuBaslat, istemci, girisliIstemci } = require('./helpers');

const yol = '/api/sistem/telefon-baglanti';
const dinleyici = (port, address = '::', listening = true) => ({ listening, address: () => ({ port, address }) });
const arabirimler = {
  Dongu: [{ address: '127.0.0.1', internal: true }, { address: '::1', internal: true }],
  'Deneme Ethernet': [{ address: '192.0.2.23' }],
  'Deneme Wi-Fi': [{ address: '192.0.2.23' }, { address: 'fd00::23' }, { address: 'fe80::23' }]
};
const wifi = [{ ad: 'Deneme Wi-Fi', profil: 'Public' }];
const kural = { izin: true, profil: 'Any', protokol: 'TCP', portlar: ['3000', '3443'] };

test('ağ adresleri gerçek dinleyiciye bağlanır, Wi-Fi öne gelir ve sertifika uyumu ayrı gösterilir', () => {
  const sonuc = agDurumu({
    http: dinleyici(3000),
    https: dinleyici(3443, '0.0.0.0'),
    sertifika: { checkIP: (ip) => ip === '192.0.2.23' ? ip : undefined },
    arabirimler, windows: { wifi }
  });
  assert.deepEqual(sonuc.dinleme, { http: 3000, https: 3443 });
  assert.deepEqual(sonuc.aglar, [
    { ad: 'Deneme Wi-Fi', ip: '192.0.2.23', adresler: [
      { tur: 'http', adres: 'http://192.0.2.23:3000', sertifikaUyumlu: null },
      { tur: 'https', adres: 'https://192.0.2.23:3443', sertifikaUyumlu: true }
    ] },
    { ad: 'Deneme Wi-Fi', ip: 'fd00::23', adresler: [
      { tur: 'http', adres: 'http://[fd00::23]:3000', sertifikaUyumlu: null }
    ] }
  ]);
  assert.deepEqual(sonuc.wifi, wifi);
});

test('kapalı HTTPS ve sadece geri döngüdeki HTTP için telefon adresi üretilmez', () => {
  const sonuc = agDurumu({ http: dinleyici(3000, '127.0.0.1'), https: dinleyici(3443, '::', false), arabirimler });
  assert.deepEqual(sonuc.dinleme, { http: 3000, https: null });
  assert.ok(sonuc.aglar.length > 0);
  assert.ok(sonuc.aglar.every((ag) => ag.adresler.length === 0));
  assert.equal(sonuc.wifi, null);
  assert.deepEqual(sonuc.guvenlikDuvari, { kuralVar: null, profiller: null });
});

test('kurulum betiğindeki kural tüm profilleri kapsar; Windows’taki etkin kural farklı olabilir', () => {
  const betik = readFileSync(join(__dirname, '../../kurulum/eczam-guvenlik-duvari.bat'), 'utf8');
  assert.match(betik, /add rule name="Eczam \(telefon baglantisi\)".*remoteip=localsubnet profile=any/);
  const denetle = (kurallar) => agDurumu({
    http: dinleyici(3000), https: dinleyici(3443), arabirimler, windows: { wifi, kurallar }
  }).guvenlikDuvari;
  assert.deepEqual(denetle([kural]), { kuralVar: true, profiller: { Public: [3000, 3443], Private: [3000, 3443], Domain: [3000, 3443] } });
  assert.deepEqual(denetle([]), { kuralVar: false, profiller: { Public: [], Private: [], Domain: [] } });
  assert.deepEqual(denetle([
    { ...kural, profil: 'Private, Domain' },
    { ...kural, profil: 'Public', izin: false },
    { ...kural, profil: 'Public', protokol: 'UDP' },
    { ...kural, profil: 'Public', portlar: ['2999-3001'] }
  ]), { kuralVar: true, profiller: { Public: [3000], Private: [3000, 3443], Domain: [3000, 3443] } });
});

test('bağlantı tanısı yalnız yerel yöneticiye açık ve önbelleğe alınmaz', async (t) => {
  const app = require('../server/app');
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  app.locals.telefonDinleyicileri = { http: dinleyici(3000) };
  t.after(() => { delete app.locals.telefonDinleyicileri; });
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  assert.equal((await istemci(sunucu.base).get(yol)).status, 401);
  assert.equal((await eczaci.get(yol)).status, 403);
  assert.equal((await eczaci.get('/api/auth/me')).data.user.telefon_bagla, false);
  const sonuc = await admin.get(yol);
  assert.equal(sonuc.status, 200);
  assert.equal(sonuc.headers.get('cache-control'), 'no-store');
  assert.deepEqual(sonuc.data.dinleme, { http: 3000, https: null });
  assert.equal((await admin.get('/api/auth/me')).data.user.telefon_bagla, true);
  const arac = 'sayfa.telefon-bagla';
  const araclar = async () => (await admin.get('/api/asistan/araclar')).data.araclar;
  assert.ok((await araclar()).some((oge) => oge.ad === arac));
  assert.equal(telefonBaglantiAcikMi({ ECZAM_DEMO: '1' }), false);
  for (const kip of ['ECZAM_BULUT', 'RENDER']) {
    const onceki = process.env[kip];
    process.env[kip] = '1';
    try {
      assert.equal((await admin.get(yol)).status, 404);
      assert.equal((await admin.get('/api/auth/me')).data.user.telefon_bagla, false);
      assert.ok(!(await araclar()).some((oge) => oge.ad === arac));
    } finally {
      if (onceki === undefined) delete process.env[kip];
      else process.env[kip] = onceki;
    }
  }
});

test('ağ listesi okunamadığında dinleyici ve sertifika bilgisi korunur, adres uydurulmaz', async (t) => {
  const { telefonBaglantiDurumu } = require('../server/telefonBaglanti');
  const ag = t.mock.method(require('node:os'), 'networkInterfaces', () => {
    throw Object.assign(new Error('izin yok'), { syscall: 'uv_interface_addresses' });
  });
  const durum = await telefonBaglantiDurumu({ http: dinleyici(3000) }, null, { ca_indirilebilir: true });
  assert.equal(durum.agOkunamadi, true);
  assert.deepEqual(durum.aglar, []);
  assert.equal(durum.dinleme.http, 3000);
  assert.equal(durum.sertifika.indirmeYolu, '/eczam-ca.crt');
  ag.mock.mockImplementation(() => arabirimler);
  const tekrar = await telefonBaglantiDurumu({ http: dinleyici(3000) });
  assert.equal(tekrar.agOkunamadi, false);
  assert.ok(tekrar.aglar.length > 0);
});
