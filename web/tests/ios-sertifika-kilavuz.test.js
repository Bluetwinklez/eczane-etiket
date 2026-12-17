const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-ios-sertifika-'));
process.env.ECZAM_TLS_KLASORU = dizin;

const { sunucuBaslat, istemci, girisliIstemci } = require('./helpers');
const tls = require('../server/tls');

let sunucu;
let beklenenParmakIzi;

before(async () => {
  const ayar = tls.sertifikaHazirla({ adlar: { dns: ['localhost', 'deneme-pc'], ip: ['127.0.0.1', '192.168.1.25'] } });
  beklenenParmakIzi = new crypto.X509Certificate(ayar.ca).fingerprint256;
  sunucu = await sunucuBaslat();
});

after(async () => {
  await sunucu.kapat();
  fs.rmSync(dizin, { recursive: true, force: true });
});

test('mobil sertifika ucu oturum ister ve /eczam-ca.crt yolu ile SHA-256 parmak izini döner (A7)', async () => {
  const anonim = await istemci(sunucu.base).get('/api/mobil/sertifika');
  assert.equal(anonim.status, 401);

  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  const yanit = await eczaci.get('/api/mobil/sertifika');
  assert.equal(yanit.status, 200);
  assert.equal(yanit.headers.get('cache-control'), 'no-store');
  assert.equal(yanit.data.aktif, true);
  assert.equal(yanit.data.ca_indirilebilir, true);
  assert.equal(yanit.data.indirme_yolu, '/eczam-ca.crt');
  assert.equal(yanit.data.ca_parmak_izi, beklenenParmakIzi);
});

test('telefon-baglanti ucu iPhone sertifika indirme yolu ve parmak izini içerir (A7)', async () => {
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const yanit = await admin.get('/api/sistem/telefon-baglanti');
  assert.equal(yanit.status, 200);
  assert.equal(yanit.data.sertifika.caIndirilebilir, true);
  assert.equal(yanit.data.sertifika.indirmeYolu, '/eczam-ca.crt');
  assert.equal(yanit.data.sertifika.caParmakIzi, beklenenParmakIzi);
});

test('mobil ve masaüstü arayüzde iPhone sertifika kurulum adımları ve 390px taşma koruması var (A7)', () => {
  const mobilJs = fs.readFileSync(path.join(__dirname, '../public/mobil/mobil.js'), 'utf8');
  assert.match(mobilJs, /\/api\/mobil\/sertifika/);
  assert.match(mobilJs, /\/eczam-ca\.crt/);
  assert.match(mobilJs, /Sertifika Güven Ayarları/);
  assert.match(mobilJs, /SHA-256/);
  assert.match(mobilJs, /sertifikaKilavuzuAc/);

  const mobilCss = fs.readFileSync(path.join(__dirname, '../public/mobil/mobil.css'), 'utf8');
  assert.match(mobilCss, /\.sertifika-kod[\s\S]*word-break:\s*break-all/);
  assert.match(mobilCss, /\.sertifika-kod[\s\S]*overflow-wrap:\s*anywhere/);

  const telefonBaglaJs = fs.readFileSync(path.join(__dirname, '../public/js/views/telefonBagla.js'), 'utf8');
  assert.match(telefonBaglaJs, /sertifikaKilavuzuGoster/);
  assert.match(telefonBaglaJs, /\/eczam-ca\.crt/);
  assert.match(telefonBaglaJs, /Sertifika Güven Ayarları/);
  assert.match(telefonBaglaJs, /SHA-256/);

  const styleCss = fs.readFileSync(path.join(__dirname, '../public/css/style.css'), 'utf8');
  assert.match(styleCss, /\.telefon-bagla-parmak-izi[\s\S]*word-break:\s*break-all/);
});
