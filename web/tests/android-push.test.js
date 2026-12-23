const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { execFileSync } = require('node:child_process');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { pushGonder } = require('../server/push');
const { fcmAyar, fcmYetki, fcmGonder } = require('../server/fcm');

const AYARLAR = ['ECZAM_FCM_SERVICE_ACCOUNT', 'ECZAM_FCM_SERVICE_ACCOUNT_FILE', 'ECZAM_APNS_KEY_ID', 'ECZAM_APNS_TEAM_ID', 'ECZAM_APNS_PRIVATE_KEY', 'ECZAM_DEMO'];
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const hesap = (ek = {}) => JSON.stringify({
  project_id: 'ornek-proje', client_email: 'deneme@ornek-proje.example', private_key: privateKey.export({ format: 'pem', type: 'pkcs8' }),
  token_uri: 'https://kotu.example/token', ...ek
});
const belirtec = (harf) => `${harf}:APA91b_` + harf.repeat(120);

async function temizOrtam(f) {
  const onceki = AYARLAR.map((k) => process.env[k]);
  for (const k of AYARLAR) delete process.env[k];
  try { await f(); } finally {
    AYARLAR.forEach((k, i) => {
      if (onceki[i] === undefined) delete process.env[k];
      else process.env[k] = onceki[i];
    });
  }
}

const yanit = (status, govde = {}, basliklar = {}) => ({ status, headers: new Headers(basliklar), json: async () => govde });

// Sahte Google uç noktası: jeton isteklerini ve gönderimleri ayrı ayrı kaydeder.
function sahteGoogle(gonderimYaniti = () => yanit(200)) {
  const jetonlar = [];
  const gonderimler = [];
  const beklemeler = [];
  return {
    jetonlar, gonderimler, beklemeler,
    bekle: async (ms) => { beklemeler.push(ms); },
    istek: async (adres, secenek) => {
      if (adres === 'https://oauth2.googleapis.com/token') {
        jetonlar.push(secenek);
        return yanit(200, { access_token: 'jeton-' + jetonlar.length, expires_in: 3600 });
      }
      gonderimler.push({ adres, ...secenek });
      return gonderimYaniti(gonderimler.length);
    }
  };
}

const icerik = { aps: { alert: { title: 'Başlık', body: 'Metin' }, sound: 'default' }, tur: 'fatura' };

test('yapılandırma yoksa, bozuksa ya da demoda kapalı; dosyadan ve ortamdan okunur', () => temizOrtam(async () => {
  assert.equal(fcmAyar(), null);
  for (const bozuk of ['{', hesap({ private_key: undefined }), hesap({ project_id: '../x' })]) {
    process.env.ECZAM_FCM_SERVICE_ACCOUNT = bozuk;
    assert.equal(fcmAyar(), null);
  }
  process.env.ECZAM_FCM_SERVICE_ACCOUNT = hesap();
  assert.equal(fcmAyar().proje, 'ornek-proje');
  process.env.ECZAM_DEMO = '1';
  assert.equal(fcmAyar(), null);
  delete process.env.ECZAM_DEMO;
  delete process.env.ECZAM_FCM_SERVICE_ACCOUNT;
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fcm-'));
  try {
    process.env.ECZAM_FCM_SERVICE_ACCOUNT_FILE = path.join(dizin, 'yok.json');
    assert.equal(fcmAyar(), null);
    fs.writeFileSync(process.env.ECZAM_FCM_SERVICE_ACCOUNT_FILE, hesap());
    assert.equal(fcmAyar().eposta, 'deneme@ornek-proje.example');
  } finally {
    fs.rmSync(dizin, { recursive: true, force: true });
  }
}));

test('OAuth JWT iddiaları, RS256 imzası ve erişim jetonunun önbelleği', () => temizOrtam(async () => {
  process.env.ECZAM_FCM_SERVICE_ACCOUNT = hesap({ client_email: 'jwt@ornek-proje.example' });
  const g = sahteGoogle();
  const ayar = fcmAyar();
  const [a, b] = [await fcmYetki(ayar, { ...g, saniye: 1000 }), await fcmYetki(ayar, { ...g, saniye: 4299 })];
  assert.equal(a, b);
  assert.equal(g.jetonlar.length, 1);
  assert.equal(await fcmYetki(ayar, { ...g, saniye: 4300 }), 'jeton-2');
  const form = new URLSearchParams(g.jetonlar[0].body);
  assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  const [ust, govde, imza] = form.get('assertion').split('.');
  const coz = (x) => JSON.parse(Buffer.from(x, 'base64url'));
  assert.deepEqual(coz(ust), { alg: 'RS256', typ: 'JWT' });
  assert.deepEqual(coz(govde), {
    iss: 'jwt@ornek-proje.example', scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token', iat: 1000, exp: 4600
  });
  assert.ok(crypto.verify('sha256', Buffer.from(ust + '.' + govde), publicKey, Buffer.from(imza, 'base64url')));
}));

test('hata durumları: 429/5xx artan beklemeyle yinelenir, 401 jetonu yeniler, yalnız UNREGISTERED silinir', () => temizOrtam(async () => {
  process.env.ECZAM_FCM_SERVICE_ACCOUNT = hesap({ client_email: 'hata@ornek-proje.example' });
  const ayar = fcmAyar();
  const cihaz = { belirtec: belirtec('a') };
  let g = sahteGoogle((n) => yanit(n < 3 ? 503 : 200));
  assert.equal(await fcmGonder(cihaz, icerik, ayar, g), 200);
  assert.deepEqual(g.beklemeler, [500, 1000]);
  g = sahteGoogle(() => yanit(429, {}, { 'retry-after': '3' }));
  assert.equal(await fcmGonder(cihaz, icerik, ayar, g), 429);
  assert.equal(g.gonderimler.length, 3);
  assert.deepEqual(g.beklemeler, [3000, 3000]);
  g = sahteGoogle((n) => yanit(n === 1 ? 401 : 200));
  assert.equal(await fcmGonder(cihaz, icerik, ayar, g), 200);
  assert.equal(g.gonderimler.length, 2);
  assert.equal(g.jetonlar.length, 1);
  g = sahteGoogle(() => yanit(404, { error: { details: [{ errorCode: 'UNREGISTERED' }] } }));
  assert.equal(await fcmGonder(cihaz, icerik, ayar, g), 410);
  g = sahteGoogle(() => yanit(404, { error: { status: 'NOT_FOUND' } }));
  assert.equal(await fcmGonder(cihaz, icerik, ayar, g), 404);
  g = sahteGoogle(() => yanit(400, { error: { status: 'INVALID_ARGUMENT' } }));
  assert.equal(await fcmGonder(cihaz, icerik, ayar, g), 400);
  assert.equal(g.gonderimler.length, 1);
}));

test('kayıt, platform ayrımı, gönderim içeriği, sınır, temizlik ve çıkışta silme', () => temizOrtam(async () => {
  const s = await sunucuBaslat();
  const say = () => db.prepare("SELECT COUNT(*) AS n FROM bildirim_cihazlari WHERE platform = 'android'").get().n;
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const kayit = (b) => admin.post('/api/bildirim-cihazlari', { platform: 'android', belirtec: b });
    assert.equal((await admin.get('/api/bildirim-cihazlari?platform=android')).data.aktif, false);
    assert.equal((await kayit(belirtec('a'))).status, 204);
    assert.equal(say(), 0);
    assert.equal((await pushGonder('fatura')).gonderilen, 0);

    process.env.ECZAM_FCM_SERVICE_ACCOUNT = hesap({ client_email: 'akis@ornek-proje.example' });
    assert.equal((await admin.get('/api/bildirim-cihazlari?platform=android')).data.aktif, true);
    assert.equal((await admin.get('/api/bildirim-cihazlari')).data.aktif, false, 'iPhone durumu FCM ayarından etkilenmez');
    for (const bozuk of ['kisa', 'a'.repeat(513), 'a b'.repeat(40), '<x>'.repeat(40), 5]) assert.equal((await kayit(bozuk)).status, 400);
    assert.equal((await admin.post('/api/bildirim-cihazlari', { platform: '__proto__', belirtec: belirtec('a') })).status, 400);
    assert.equal((await kayit(belirtec('A'))).status, 204);
    assert.equal(db.prepare('SELECT belirtec FROM bildirim_cihazlari').get().belirtec, belirtec('A'), 'harf durumu korunur');

    const g = sahteGoogle();
    assert.equal((await pushGonder('fatura_bildirimi', g)).gonderilen, 1);
    const [gonderim] = g.gonderimler;
    assert.equal(gonderim.adres, 'https://fcm.googleapis.com/v1/projects/ornek-proje/messages:send');
    assert.equal(gonderim.headers.authorization, 'Bearer jeton-1');
    assert.deepEqual(JSON.parse(gonderim.body), {
      message: {
        token: belirtec('A'),
        notification: { title: 'Yeni fatura bildirimi', body: 'Ayrıntıyı Eczam’daki bildirimlerde görüntüleyin.' },
        data: { tur: 'fatura_bildirimi' },
        android: { priority: 'HIGH', notification: { channel_id: 'eczam_genel' } }
      }
    });
    await admin.put('/api/bildirim-cihazlari/tercihler', { fatura_bildirimi: false });
    assert.equal((await pushGonder('fatura_bildirimi', g)).gonderilen, 0);
    await admin.put('/api/bildirim-cihazlari/tercihler', { fatura_bildirimi: true });

    for (let i = 1; i < 20; i++) assert.equal((await kayit(belirtec('A') + i)).status, 204);
    assert.equal((await kayit(belirtec('Z'))).status, 409);
    assert.equal(say(), 20);
    db.prepare('DELETE FROM bildirim_cihazlari WHERE belirtec != ?').run(belirtec('A'));

    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    await kasiyer.post('/api/bildirim-cihazlari/kapat', { platform: 'android', belirtec: belirtec('A') });
    assert.equal(say(), 1, 'başkasının cihazını silemez');
    assert.equal((await admin.post('/api/bildirim-cihazlari/kapat', { platform: 'android', belirtec: belirtec('A') })).status, 204);
    assert.equal(say(), 0);

    await kayit(belirtec('B'));
    const silinmis = sahteGoogle(() => yanit(404, { error: { details: [{ errorCode: 'UNREGISTERED' }] } }));
    assert.equal((await pushGonder('fatura', silinmis)).gonderilen, 0);
    assert.equal(say(), 0);
  } finally {
    db.prepare('DELETE FROM bildirim_cihazlari').run();
    await s.kapat();
  }
}));

test('sürüm 24 veritabanındaki iPhone kayıtları korunur ve Android eklenebilir', () => {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-goc-'));
  const calistir = (kod) => execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', kod], {
    cwd: path.join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: path.join(dizin, 'eczane.db') }, encoding: 'utf8'
  });
  try {
    calistir(`const { db } = require('./server/db');
      db.exec("DROP TABLE bildirim_cihazlari; CREATE TABLE bildirim_cihazlari (id INTEGER PRIMARY KEY AUTOINCREMENT, kullanici_id INTEGER NOT NULL REFERENCES kullanicilar(id) ON DELETE CASCADE, platform TEXT NOT NULL CHECK (platform IN ('ios')), belirtec TEXT NOT NULL, guncelleme TEXT NOT NULL, son_gun_sonu TEXT, son_kritik_stok TEXT, son_ilac_hatirlatma TEXT, UNIQUE (platform, belirtec))");
      db.exec("INSERT INTO bildirim_cihazlari (kullanici_id, platform, belirtec, guncelleme) VALUES (1, 'ios', 'eski', 'x'); PRAGMA user_version = 24");`);
    const sonuc = JSON.parse(calistir(`const { db } = require('./server/db');
      db.prepare("INSERT INTO bildirim_cihazlari (kullanici_id, platform, belirtec, guncelleme) VALUES (1, 'android', 'yeni', 'x')").run();
      console.log(JSON.stringify({ kayit: db.prepare('SELECT id, belirtec FROM bildirim_cihazlari ORDER BY id').all(),
        dizin: Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'idx_bildirim_cihazlari_kullanici'").get()) }));`));
    assert.deepEqual(sonuc, { kayit: [{ id: 1, belirtec: 'eski' }, { id: 2, belirtec: 'yeni' }], dizin: true });
  } finally {
    fs.rmSync(dizin, { recursive: true, force: true });
  }
});

test('e-posta özeti kapalıyken yalnız Android kurulu eczanede zamanlı bildirim de başlar', (t) => {
  const eski = process.env.ECZANEM_GUN_SONU;
  t.after(() => {
    if (eski === undefined) delete process.env.ECZANEM_GUN_SONU;
    else process.env.ECZANEM_GUN_SONU = eski;
  });
  process.env.ECZANEM_GUN_SONU = '0';
  for (const ad of AYARLAR) delete process.env[ad];
  const { gunSonuZamanlayiciBaslat } = require('../server/gunSonuOzeti');
  assert.equal(gunSonuZamanlayiciBaslat(), null, 'hiçbiri kurulu değilse zamanlayıcı yok');
  process.env.ECZAM_FCM_SERVICE_ACCOUNT = hesap();
  const z = gunSonuZamanlayiciBaslat();
  clearInterval(z);
  assert.ok(z);
});
