// Ortam ayarlari: koddaki her ayar taninir ve belgelenir; yanlis ad / gecersiz deger uyari verir
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { AYARLAR, denetle } = require('../server/ayarDenetimi');

const sunucu = path.join(__dirname, '..', 'server');
function dosyalar(klasor) {
  return fs.readdirSync(klasor, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? dosyalar(path.join(klasor, d.name)) : d.name.endsWith('.js') ? [path.join(klasor, d.name)] : []
  );
}

test('sunucu kodunda okunan her ayar denetim listesinde var', () => {
  const adlar = new Set();
  for (const f of dosyalar(sunucu)) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)(?![A-Za-z0-9_])/g)) adlar.add(m[1]);
    for (const m of s.matchAll(/\b((?:ECZAM|ECZANEM)_[A-Z0-9_]+):\s*\w+/g)) adlar.add(m[1]);
  }
  const genel = new Set(['NODE_ENV', 'CI', 'RENDER']);
  const eksik = [...adlar].filter((a) => !AYARLAR[a] && !genel.has(a)).sort();
  assert.deepEqual(eksik, [], 'ayarDenetimi.js AYARLAR listesine eklenmeli');
});

test('kullaniciya acik her ayar ornek dosyada (.env.example) yer alir', () => {
  const ornek = fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8');
  const eksik = Object.keys(AYARLAR).filter((a) => AYARLAR[a].ornek && !new RegExp(`^#${a}=`, 'm').test(ornek));
  assert.deepEqual(eksik, []);
  const fazla = [...ornek.matchAll(/^#([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]).filter((a) => !AYARLAR[a]);
  assert.deepEqual(fazla, [], 'ornek dosyada kodun tanimadigi ayar olmamali');
});

test('gecerli ayarlar uyari vermez; ornek dosyadaki ornek degerler gecerlidir', () => {
  assert.deepEqual(denetle({}), []);
  assert.deepEqual(denetle({
    PORT: '3000', ECZANEM_SAAT_FARKI: '3', MEDULA_KULLANICI: 'a', MEDULA_SIFRE: 'b', ITS_KULLANICI_2: 'a', ITS_SIFRE_2: 'b',
    SMS_SAGLAYICI: 'netgsm', NETGSM_KULLANICI: 'a', NETGSM_SIFRE: 'b', NETGSM_BASLIK: 'ECZANE', ECZAM_DEPO_KIMLIK_SELCUK_SIFRE: 'x',
    PATH: '/usr/bin', SMTP_PORT: '', ECZAM_YEDEK_SIFRESI: 'uzun-bir-sifre'
  }), []);
  const ornek = fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8');
  const degerler = Object.fromEntries([...ornek.matchAll(/^#([A-Z][A-Z0-9_]*)=(.+)$/gm)].map((m) => [m[1], m[2]]));
  assert.ok(Object.keys(degerler).length >= 10);
  assert.deepEqual(denetle({ ...degerler, NETGSM_KULLANICI: 'a', NETGSM_SIFRE: 'b', NETGSM_BASLIK: 'ECZANE' }), []);
});

test('yazim hatasi, gecersiz deger ve yarim ayar uyari verir; uyarida deger gecmez', () => {
  const u = denetle({
    ECZAM_YEDEK_SIFRE: 'cok-gizli-deger', PORT: 'abc', ECZANEM_SAAT_FARKI: '99', ECZAM_HTTPS: 'hayir', SMTP_SECURE: '1',
    MEDULA_KULLANICI: 'k', ITS_SIFRE_3: 'gizli-its', SMTP_HOST: 'x', SMS_SAGLAYICI: 'netgsm', ECZAM_YEDEK_SIFRESI: 'kisa'
  });
  const metin = u.join('\n');
  assert.match(metin, /ECZAM_YEDEK_SIFRE tanınmayan/);
  for (const ad of ['PORT', 'ECZANEM_SAAT_FARKI', 'ECZAM_HTTPS', 'SMTP_SECURE', 'ECZAM_YEDEK_SIFRESI']) assert.match(metin, new RegExp(`${ad} değeri geçersiz`));
  assert.match(metin, /MEDULA_KULLANICI verilmiş ama MEDULA_SIFRE eksik/);
  assert.match(metin, /ITS_SIFRE_3 verilmiş ama ITS_KULLANICI_3 eksik/);
  assert.match(metin, /SMTP_HOST verilmiş ama SMTP_USER, SMTP_PASS eksik/);
  assert.match(metin, /netgsm için NETGSM_KULLANICI, NETGSM_SIFRE, NETGSM_BASLIK eksik/);
  assert.ok(!/cok-gizli-deger|gizli-its|kisa/.test(metin), 'uyarilarda ayar degeri gecmemeli');
});
