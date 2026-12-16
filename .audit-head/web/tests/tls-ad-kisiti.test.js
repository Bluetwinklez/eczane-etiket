// Yerel kok sertifika yalnizca yerel adlar ve ozel ag adresleri icin sertifika imzalayabilir.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const tlsModul = require('node:tls');
const crypto = require('node:crypto');
const forge = require('node-forge');
const { sertifikaHazirla, ipIzinli } = require('../server/tls');

const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-tls-test-'));
after(() => fs.rmSync(dizin, { recursive: true, force: true }));

function baglan(sunucuAyar, ca, servername) {
  return new Promise((coz) => {
    const sunucu = https.createServer(sunucuAyar, (req, res) => res.end('ok')).listen(0, '127.0.0.1', () => {
      const soket = tlsModul.connect({ host: '127.0.0.1', port: sunucu.address().port, ca, servername }, () => {
        soket.end();
        sunucu.close();
        coz({ tamam: true });
      });
      soket.on('error', (err) => {
        sunucu.close();
        coz({ tamam: false, kod: err.code });
      });
    });
  });
}

test('ozel ag adresi denetimi', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.10', '169.254.3.4', '100.64.0.1']) assert.ok(ipIzinli(ip), ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.0.1', '100.128.0.1', '11.0.0.1', 'abc']) assert.ok(!ipIzinli(ip), ip);
});

test('kok sertifika ad kisitli uretilir; yerel ad kabul, yabanci alan adi reddedilir', async () => {
  const hazir = sertifikaHazirla({ adlar: { dns: ['deneme-pc', 'localhost'], ip: ['127.0.0.1', '192.168.1.10', '8.8.8.8'] }, dizin });
  if (!hazir) return; // HTTPS ortam degiskeniyle kapatildiysa
  const sunucuSert = new crypto.X509Certificate(hazir.cert);
  assert.match(sunucuSert.subjectAltName, /192\.168\.1\.10/);
  assert.doesNotMatch(sunucuSert.subjectAltName, /8\.8\.8\.8/, 'ozel ag disi adres sertifikaya yazilmaz');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dizin, 'ca.json'), 'utf8')).izinli_dns, ['localhost', 'deneme-pc']);

  // Gercek TLS dogrulamasi: yerel ad gecerli
  assert.deepEqual(await baglan({ key: hazir.key, cert: hazir.cert }, hazir.ca, 'localhost'), { tamam: true });

  // Ayni kok anahtarla yabanci bir alan adi icin sertifika imzalanirsa istemci reddeder
  const caSert = forge.pki.certificateFromPem(hazir.ca);
  const caAnahtar = forge.pki.privateKeyFromPem(fs.readFileSync(path.join(dizin, 'ca.key'), 'utf8'));
  const cift = forge.pki.rsa.generateKeyPair(2048);
  const sahte = forge.pki.createCertificate();
  sahte.publicKey = cift.publicKey;
  sahte.serialNumber = '01' + crypto.randomBytes(8).toString('hex');
  sahte.validity.notBefore = new Date(Date.now() - 86400000);
  sahte.validity.notAfter = new Date(Date.now() + 86400000);
  sahte.setSubject([{ name: 'commonName', value: 'banka.example' }]);
  sahte.setIssuer(caSert.subject.attributes);
  sahte.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'subjectAltName', altNames: [{ type: 2, value: 'banka.example' }] }
  ]);
  sahte.sign(caAnahtar, forge.md.sha256.create());
  const sonuc = await baglan({ key: forge.pki.privateKeyToPem(cift.privateKey), cert: forge.pki.certificateToPem(sahte) }, hazir.ca, 'banka.example');
  assert.equal(sonuc.tamam, false, 'ad kisiti yabanci alan adini engellemeli');
});

test('recete okuma kullanici basina dakikada sinirlidir', () => {
  const { sinirlayiciOlustur } = require('../server/apiSinirlayici');
  const limit = sinirlayiciOlustur({ simdi: () => 1500, agirSinir: 2 });
  const istek = (yol, userId = 1) => {
    let durum = 200;
    const res = { set() {}, status(d) { durum = d; return this; }, json() {} };
    limit({ method: 'POST', path: yol, ip: '127.0.0.1', session: { userId } }, res, () => {});
    return durum;
  };
  assert.equal(istek('/recete-oku'), 200);
  assert.equal(istek('/recete-oku/'), 200);
  assert.equal(istek('/Recete-Oku'), 429);
  assert.equal(istek('/recete-oku', 2), 200, 'baska kullanici etkilenmez');
  assert.equal(istek('/satislar'), 200, 'diger yazma istekleri etkilenmez');
});
