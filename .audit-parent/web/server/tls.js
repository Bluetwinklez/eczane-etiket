// HTTPS: eczane agindaki trafigin (sifre, hasta verisi) dinlenmemesi icin.
// 1) ECZAM_TLS_CERT + ECZAM_TLS_KEY verilmisse o sertifika kullanilir (ornegin alan adli gercek sertifika).
// 2) Yoksa ilk acilista eczaneye ozel bir "Eczam Yerel Sertifika Yetkilisi" (CA) ve bu CA ile imzali sunucu
//    sertifikasi uretilir. CA bir kez cihazlara (Windows/Android/iPhone) kurulunca tarayici uyari vermez.
//    Sunucu sertifikasi bilgisayar adi ve yerel IP adresleri icin gecerlidir; IP degisirse yenilenir.
// Anahtarlar veritabaniyla ayni klasorde "tls" altinda, yalnizca sunucu kullanicisina acik dosyalardadir.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const forge = require('node-forge');

const GUN = 24 * 3600 * 1000;
const SUNUCU_GUN = 397; // Apple/Chrome: sunucu sertifikasi en fazla 398 gun
let durumBilgisi = { aktif: false };

function klasor() {
  if (process.env.ECZAM_TLS_KLASORU) return process.env.ECZAM_TLS_KLASORU;
  const db = process.env.ECZANEM_DB_PATH;
  const kok = db && db !== ':memory:' ? path.dirname(db) : path.join(__dirname, '..', 'data');
  return path.join(kok, 'tls');
}

function httpsKapaliMi() {
  return process.env.ECZAM_HTTPS === '0' || process.env.ECZAM_DEMO === '1' || Boolean(process.env.RENDER);
}

function yerelAdlar() {
  const ad = os.hostname().toLowerCase().replace(/[^a-z0-9.-]/g, '');
  const dns = ['localhost', ad, ad.includes('.') ? null : ad + '.local'].filter(Boolean);
  const ip = ['127.0.0.1'];
  for (const liste of Object.values(os.networkInterfaces())) {
    for (const a of liste || []) if (a.family === 'IPv4' && !a.internal) ip.push(a.address);
  }
  return { dns: [...new Set(dns)].sort(), ip: [...new Set(ip)].sort() };
}

function anahtarCifti() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs1', format: 'pem' });
  const ozel = forge.pki.privateKeyFromPem(pem);
  return { ozel, acik: forge.pki.setRsaPublicKey(ozel.n, ozel.e), pem };
}

const seriNo = () => '01' + crypto.randomBytes(15).toString('hex'); // pozitif, 16 bayt

// Kok sertifika yalnizca yerel adlar ve ozel ag adresleri icin gecerli sertifika imzalayabilir.
// Anahtar calinsa bile onunla banka ya da devlet sitesi icin guvenilir sertifika uretilemez.
const IZINLI_AGLAR = [
  ['10.0.0.0', '255.0.0.0'], ['172.16.0.0', '255.240.0.0'], ['192.168.0.0', '255.255.0.0'],
  ['127.0.0.0', '255.0.0.0'], ['169.254.0.0', '255.255.0.0'], ['100.64.0.0', '255.192.0.0']
];
const ipSayi = (ip) => ip.split('.').reduce((t, b) => t * 256 + Number(b), 0);
const ipIzinli = (ip) => /^\d+\.\d+\.\d+\.\d+$/.test(ip) && IZINLI_AGLAR.some(([ag, maske]) => {
  // Maske kadar ust bit ayni mi (32 bit tasmasin diye bolerek karsilastirilir)
  const boy = 2 ** 32 - ipSayi(maske);
  return Math.floor(ipSayi(ip) / boy) === Math.floor(ipSayi(ag) / boy);
});
function adKisitiUzantisi(dnsler) {
  const A = forge.asn1;
  const bayt = (ip) => String.fromCharCode(...ip.split('.').map(Number));
  const alt = (tip, deger) => A.create(A.Class.UNIVERSAL, A.Type.SEQUENCE, true, [A.create(A.Class.CONTEXT_SPECIFIC, tip, false, deger)]);
  const izinli = [...dnsler.map((d) => alt(2, d)), ...IZINLI_AGLAR.map(([ag, maske]) => alt(7, bayt(ag) + bayt(maske)))];
  const govde = A.create(A.Class.UNIVERSAL, A.Type.SEQUENCE, true, [A.create(A.Class.CONTEXT_SPECIFIC, 0, true, izinli)]);
  return { id: '2.5.29.30', critical: true, value: A.toDer(govde).getBytes() };
}
// Sunucu sertifikasina yalnizca kok sertifikanin izin verdigi adlar yazilir (yoksa tarayici tum sertifikayi reddeder)
function adlariKisitla(adlar, izinliDns) {
  if (!Array.isArray(izinliDns)) return adlar;
  const dns = adlar.dns.filter((d) => izinliDns.includes(d));
  return { dns: dns.length ? dns : ['localhost'], ip: adlar.ip.filter(ipIzinli) };
}

function caUret(izinliDns) {
  const k = anahtarCifti();
  const c = forge.pki.createCertificate();
  c.publicKey = k.acik;
  c.serialNumber = seriNo();
  c.validity.notBefore = new Date(Date.now() - GUN);
  c.validity.notAfter = new Date(Date.now() + 10 * 365 * GUN);
  const ad = [{ name: 'commonName', value: `Eczam Yerel Sertifika Yetkilisi (${os.hostname().slice(0, 40)})` }, { name: 'organizationName', value: 'Eczam' }];
  c.setSubject(ad);
  c.setIssuer(ad);
  c.setExtensions([
    { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' },
    ...(Array.isArray(izinliDns) ? [adKisitiUzantisi(izinliDns)] : [])
  ]);
  c.sign(k.ozel, forge.md.sha256.create());
  return { anahtar: k.pem, sertifika: forge.pki.certificateToPem(c) };
}

function sunucuUret(ca, adlar) {
  const caSert = forge.pki.certificateFromPem(ca.sertifika);
  const caAnahtar = forge.pki.privateKeyFromPem(ca.anahtar);
  const k = anahtarCifti();
  const c = forge.pki.createCertificate();
  c.publicKey = k.acik;
  c.serialNumber = seriNo();
  c.validity.notBefore = new Date(Date.now() - GUN);
  c.validity.notAfter = new Date(Date.now() + SUNUCU_GUN * GUN);
  c.setSubject([{ name: 'commonName', value: adlar.dns[1] || 'localhost' }, { name: 'organizationName', value: 'Eczam' }]);
  c.setIssuer(caSert.subject.attributes);
  c.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [...adlar.dns.map((value) => ({ type: 2, value })), ...adlar.ip.map((ip) => ({ type: 7, ip }))] },
    { name: 'subjectKeyIdentifier' },
    { name: 'authorityKeyIdentifier', keyIdentifier: caSert.generateSubjectKeyIdentifier().getBytes() }
  ]);
  c.sign(caAnahtar, forge.md.sha256.create());
  return { anahtar: k.pem, sertifika: forge.pki.certificateToPem(c) };
}

function yaz(dosya, icerik, gizli) {
  fs.writeFileSync(dosya, icerik, { mode: gizli ? 0o600 : 0o644 });
}

function parmakIzi(pem) {
  return new crypto.X509Certificate(pem).fingerprint256;
}

// { key, cert, ca?, ozel: bool } ya da HTTPS kapaliysa null
function sertifikaHazirla({ adlar = yerelAdlar(), dizin = klasor() } = {}) {
  if (httpsKapaliMi()) return null;
  if (process.env.ECZAM_TLS_CERT && process.env.ECZAM_TLS_KEY) {
    const cert = fs.readFileSync(process.env.ECZAM_TLS_CERT, 'utf8');
    const x = new crypto.X509Certificate(cert);
    durumBilgisi = { aktif: true, ozel_sertifika: true, bitis: new Date(x.validTo).toISOString(), konu: x.subjectAltName || x.subject };
    return { key: fs.readFileSync(process.env.ECZAM_TLS_KEY), cert, ozel: true };
  }
  fs.mkdirSync(dizin, { recursive: true, mode: 0o700 });
  const d = (ad) => path.join(dizin, ad);
  let ca;
  if (fs.existsSync(d('ca.crt')) && fs.existsSync(d('ca.key'))) {
    ca = { sertifika: fs.readFileSync(d('ca.crt'), 'utf8'), anahtar: fs.readFileSync(d('ca.key'), 'utf8') };
  } else {
    const izinliDns = [...new Set(['localhost', ...adlar.dns])].filter((ad) => /^[a-z0-9.-]+$/.test(ad));
    ca = caUret(izinliDns);
    yaz(d('ca.key'), ca.anahtar, true);
    yaz(d('ca.crt'), ca.sertifika, false);
    yaz(d('ca.json'), JSON.stringify({ izinli_dns: izinliDns }), false);
    // Windows dosya kipini dikkate almaz: anahtari yalnizca bu kullanici okuyabilsin
    if (process.platform === 'win32') {
      try {
        require('node:child_process').execFileSync('icacls', [d('ca.key'), '/inheritance:r', '/grant:r', `${os.userInfo().username}:F`], { stdio: 'ignore', windowsHide: true });
      } catch { /* izin ayarlanamadiysa sunucu yine calisir */ }
    }
  }
  // Ad kisitli kok sertifikada (ca.json varsa) izin disi adlar sunucu sertifikasina yazilmaz
  try {
    adlar = adlariKisitla(adlar, JSON.parse(fs.readFileSync(d('ca.json'), 'utf8')).izinli_dns);
  } catch { /* eski kurulum: kisitsiz kok sertifika, adlar oldugu gibi kalir */ }
  const imza = JSON.stringify(adlar);
  let sunucu = null;
  try {
    const bilgi = JSON.parse(fs.readFileSync(d('sunucu.json'), 'utf8'));
    const sert = fs.readFileSync(d('sunucu.crt'), 'utf8');
    const x = new crypto.X509Certificate(sert);
    const caX = new crypto.X509Certificate(ca.sertifika);
    if (bilgi.imza === imza && Date.parse(x.validTo) - Date.now() > 30 * GUN && x.verify(caX.publicKey)) {
      sunucu = { sertifika: sert, anahtar: fs.readFileSync(d('sunucu.key'), 'utf8') };
    }
  } catch {
    sunucu = null;
  }
  if (!sunucu) {
    sunucu = sunucuUret(ca, adlar);
    yaz(d('sunucu.key'), sunucu.anahtar, true);
    yaz(d('sunucu.crt'), sunucu.sertifika, false);
    yaz(d('sunucu.json'), JSON.stringify({ imza, uretim: new Date().toISOString() }), false);
  }
  const x = new crypto.X509Certificate(sunucu.sertifika);
  durumBilgisi = {
    aktif: true, ozel_sertifika: false, adlar, bitis: new Date(x.validTo).toISOString(),
    ca_parmak_izi: parmakIzi(ca.sertifika), ca_dosyasi: d('ca.crt')
  };
  return { key: sunucu.anahtar, cert: sunucu.sertifika + ca.sertifika, ca: ca.sertifika, ozel: false };
}

function durumAyarla(ek) {
  durumBilgisi = { ...durumBilgisi, ...ek };
}

function durum() {
  const { ca_dosyasi, ...d } = durumBilgisi;
  return { ...d, ca_indirilebilir: Boolean(ca_dosyasi && fs.existsSync(ca_dosyasi)) };
}

function caSertifikasi() {
  return durumBilgisi.ca_dosyasi && fs.existsSync(durumBilgisi.ca_dosyasi) ? fs.readFileSync(durumBilgisi.ca_dosyasi, 'utf8') : null;
}

// HTTP'den gelen sayfa isteklerini HTTPS'e yonlendirir. Sertifikayi kurmamis cihazlar (telefon, musteri
// ekrani tableti) uyari ekraninda takilmasin diye yonlendirme ayarlidir:
//   'yerel'  (varsayilan): yalnizca sunucu bilgisayarinin kendisi ve sertifika oraya kurulduysa
//   'hepsi'  : tum cihazlarin tarayici sayfalari (sertifika her cihaza kurulduktan sonra secilir)
//   'kapali' : yonlendirme yok
// API cagrilari, Eczam telefon uygulamasi, sensorler ve sertifika indirme her zaman HTTP'de de calisir.
const YONLENDIRME_MODLARI = ['yerel', 'hepsi', 'kapali'];
const YEREL_ADRESLER = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
let modOnbellek = { zaman: 0, mod: 'yerel' };
function yonlendirmeModu() {
  if (process.env.ECZAM_HTTP_YONLENDIR === '0') return 'kapali';
  if (Date.now() - modOnbellek.zaman > 5000) {
    let mod = 'yerel';
    try {
      const kayitli = require('./db').ayarOku('https_yonlendirme');
      if (YONLENDIRME_MODLARI.includes(kayitli)) mod = kayitli;
    } catch {
      mod = 'yerel';
    }
    modOnbellek = { zaman: Date.now(), mod };
  }
  return modOnbellek.mod;
}
function yonlendirmeAyarla(mod) {
  if (!YONLENDIRME_MODLARI.includes(mod)) return false;
  require('./db').ayarYaz('https_yonlendirme', mod);
  modOnbellek = { zaman: Date.now(), mod };
  return true;
}
// Windows baslaticisi sertifikayi sunucu bilgisayarina kurunca bu isaret dosyasini birakir
const yereldeKurulu = () => Boolean(durumBilgisi.ca_dosyasi) && fs.existsSync(path.join(path.dirname(durumBilgisi.ca_dosyasi), 'ca-kuruldu'));

function httpYonlendirici(httpsPort) {
  return (req, res, next) => {
    const ua = req.get('user-agent') || '';
    const sayfaMi = (req.method === 'GET' || req.method === 'HEAD') && !req.path.startsWith('/api/') && req.path !== '/eczam-ca.crt';
    if (!sayfaMi || /EczamApp/.test(ua)) return next();
    const mod = yonlendirmeModu();
    if (mod === 'kapali') return next();
    if (mod === 'yerel' && !(YEREL_ADRESLER.has(req.socket.remoteAddress) && (durumBilgisi.ozel_sertifika || yereldeKurulu()))) return next();
    const host = String(req.hostname || 'localhost').replace(/[^a-zA-Z0-9.-]/g, '');
    res.redirect(302, `https://${host}${Number(httpsPort) === 443 ? '' : ':' + Number(httpsPort)}${req.originalUrl}`);
  };
}

module.exports = { ipIzinli, sertifikaHazirla, durum, durumAyarla, caSertifikasi, httpYonlendirici, yerelAdlar, httpsKapaliMi, yonlendirmeModu, yonlendirmeAyarla, YONLENDIRME_MODLARI };
