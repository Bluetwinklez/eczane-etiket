const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const http = require('node:http');
const crypto = require('node:crypto');
process.env.ECZANEM_DB_PATH = ':memory:';
const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-tls-'));
process.env.ECZAM_TLS_KLASORU = dizin;
const express = require('express');
const app = require('../server/app');
const tls = require('../server/tls');

let httpsSunucu;
let httpSunucu;
let ayar;

function iste(mod, secenek, govde) {
  return new Promise((resolve, reject) => {
    const r = mod.request(secenek, (res) => {
      let veri = '';
      res.on('data', (p) => (veri += p));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, veri }));
    });
    r.on('error', reject);
    if (govde) r.write(govde);
    r.end();
  });
}

before(async () => {
  ayar = tls.sertifikaHazirla({ adlar: { dns: ['localhost', 'eczane-pc'], ip: ['127.0.0.1', '192.168.1.20'] } });
  httpsSunucu = https.createServer({ key: ayar.key, cert: ayar.cert }, app).listen(0, '127.0.0.1');
  await new Promise((r) => httpsSunucu.once('listening', r));
  tls.durumAyarla({ port: httpsSunucu.address().port });
  const h = express();
  h.use(tls.httpYonlendirici(httpsSunucu.address().port));
  h.use(app);
  httpSunucu = h.listen(0, '127.0.0.1');
  await new Promise((r) => httpSunucu.once('listening', r));
});
after(() => {
  httpsSunucu.closeAllConnections();
  httpsSunucu.close();
  httpSunucu.closeAllConnections();
  httpSunucu.close();
  fs.rmSync(dizin, { recursive: true, force: true });
});

test('yerel CA ile imzali sunucu sertifikasi: dogru adlar, kisa omur, anahtar dosyalari gizli', () => {
  const x = new crypto.X509Certificate(ayar.cert);
  const ca = new crypto.X509Certificate(ayar.ca);
  assert.ok(ca.ca);
  assert.ok(!x.ca);
  assert.ok(x.verify(ca.publicKey));
  assert.match(x.subjectAltName, /DNS:eczane-pc/);
  assert.match(x.subjectAltName, /IP Address:192\.168\.1\.20/);
  const gun = (Date.parse(x.validTo) - Date.now()) / 864e5;
  assert.ok(gun > 390 && gun < 399, 'tarayicilarin kabul ettigi sure');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(dizin, 'ca.key')).mode & 0o077, 0);
    assert.equal(fs.statSync(path.join(dizin, 'sunucu.key')).mode & 0o077, 0);
  }
  // Ayni adlarla tekrar: ayni sertifika; IP degisince yenilenir, CA ayni kalir
  const tekrar = tls.sertifikaHazirla({ adlar: { dns: ['localhost', 'eczane-pc'], ip: ['127.0.0.1', '192.168.1.20'] } });
  assert.equal(tekrar.cert, ayar.cert);
  const yeni = tls.sertifikaHazirla({ adlar: { dns: ['localhost', 'eczane-pc'], ip: ['127.0.0.1', '192.168.1.99'] } });
  assert.notEqual(yeni.cert, ayar.cert);
  assert.equal(yeni.ca, ayar.ca);
});

test('HTTPS baglantisi eczane CA ile dogrulanir; CA disari indirilebilir, ozel anahtar asla', async () => {
  const port = httpsSunucu.address().port;
  const r = await iste(https, { host: '127.0.0.1', port, path: '/api/health', ca: ayar.ca, servername: 'localhost' });
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(r.veri).ok, true);
  await assert.rejects(iste(https, { host: '127.0.0.1', port, path: '/api/health' }), 'CA kurulmadan guvenilmez');
  const ca = await iste(https, { host: '127.0.0.1', port, path: '/eczam-ca.crt', ca: ayar.ca });
  assert.equal(ca.status, 200);
  assert.match(ca.veri, /BEGIN CERTIFICATE/);
  assert.doesNotMatch(ca.veri, /PRIVATE KEY/);
  assert.equal(r.headers['strict-transport-security'], undefined, 'yerel sertifikada HSTS yok');
});

test('HTTP: tarayici sayfasi HTTPS e yonlenir; API, telefon uygulamasi ve sertifika indirme yonlenmez', async () => {
  const port = httpSunucu.address().port;
  const hp = httpsSunucu.address().port;
  // Varsayilan 'yerel': sertifika bu bilgisayara kurulmadan (isaret dosyasi yok) yonlendirme yapilmaz
  assert.equal(tls.yonlendirmeModu(), 'yerel');
  assert.equal((await iste(http, { host: '127.0.0.1', port, path: '/login.html', headers: { 'User-Agent': 'Mozilla/5.0' } })).status, 200);
  fs.writeFileSync(path.join(dizin, 'ca-kuruldu'), '');
  assert.equal((await iste(http, { host: '127.0.0.1', port, path: '/login.html', headers: { 'User-Agent': 'Mozilla/5.0' } })).status, 302);
  assert.equal(tls.yonlendirmeAyarla('olmayan'), false);
  assert.equal(tls.yonlendirmeAyarla('kapali'), true);
  assert.equal((await iste(http, { host: '127.0.0.1', port, path: '/login.html', headers: { 'User-Agent': 'Mozilla/5.0' } })).status, 200);
  tls.yonlendirmeAyarla('hepsi');
  const sayfa = await iste(http, { host: '127.0.0.1', port, path: '/login.html?x=1', headers: { 'User-Agent': 'Mozilla/5.0' } });
  assert.equal(sayfa.status, 302);
  assert.equal(sayfa.headers.location, `https://127.0.0.1:${hp}/login.html?x=1`);
  const kotuHost = await iste(http, { host: '127.0.0.1', port, path: '/', headers: { Host: 'evil.com"><x', 'User-Agent': 'Mozilla' } });
  assert.ok(!/["<>]/.test(kotuHost.headers.location || ''), 'host basligi temizlenir');
  assert.equal((await iste(http, { host: '127.0.0.1', port, path: '/api/health' })).status, 200);
  assert.equal((await iste(http, { host: '127.0.0.1', port, path: '/mobil/', headers: { 'User-Agent': 'Mozilla/5.0 EczamApp/1.0' } })).status, 200);
  assert.equal((await iste(http, { host: '127.0.0.1', port, path: '/eczam-ca.crt' })).status, 200);
});

test('HTTPS oturum cerezi Secure, HTTP oturumu eskisi gibi', async () => {
  // Oturum cerezi basarili giriste olusur (varsayilan sifreyle yerel adresten giris serbest)
  const giris = (mod, port, ek) => iste(mod, { host: '127.0.0.1', port, path: '/api/auth/login', method: 'POST', headers: { 'Content-Type': 'application/json' }, ...ek }, JSON.stringify({ kullanici_adi: 'admin', sifre: 'admin123' }));
  const s = await giris(https, httpsSunucu.address().port, { ca: ayar.ca, servername: 'localhost' });
  assert.equal(s.status, 200, s.veri);
  assert.match(String(s.headers['set-cookie']), /; Secure/i);
  const h = await giris(http, httpSunucu.address().port, {});
  assert.equal(h.status, 200, h.veri);
  assert.doesNotMatch(String(h.headers['set-cookie']), /; Secure/i);
});
