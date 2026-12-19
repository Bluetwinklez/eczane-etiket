// Iki adimli dogrulama (TOTP, RFC 6238): Google Authenticator / Microsoft Authenticator vb. ile uyumlu.
const crypto = require('crypto');

const ALFABE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(buf) {
  let bit = 0;
  let deger = 0;
  let s = '';
  for (const b of buf) {
    deger = (deger << 8) | b;
    bit += 8;
    while (bit >= 5) {
      s += ALFABE[(deger >>> (bit - 5)) & 31];
      bit -= 5;
    }
  }
  if (bit > 0) s += ALFABE[(deger << (5 - bit)) & 31];
  return s;
}
function base32Coz(s) {
  const temiz = String(s || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bit = 0;
  let deger = 0;
  const cikti = [];
  for (const c of temiz) {
    deger = (deger << 5) | ALFABE.indexOf(c);
    bit += 5;
    if (bit >= 8) {
      cikti.push((deger >>> (bit - 8)) & 255);
      bit -= 8;
    }
  }
  return Buffer.from(cikti);
}

const yeniSir = () => base32(crypto.randomBytes(20));

function kodUret(sir, zaman = Date.now(), adim = 30) {
  const sayac = Math.floor(zaman / 1000 / adim);
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(sayac));
  const h = crypto.createHmac('sha1', base32Coz(sir)).update(b).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}

// Saat kaymasi icin bir onceki/sonraki 30 sn de kabul edilir
function dogrula(sir, kod, zaman = Date.now()) {
  const k = String(kod || '').replace(/\D/g, '');
  if (k.length !== 6 || !sir) return false;
  for (const fark of [-1, 0, 1]) {
    const beklenen = kodUret(sir, zaman + fark * 30000);
    if (crypto.timingSafeEqual(Buffer.from(beklenen), Buffer.from(k))) return true;
  }
  return false;
}

// Dogru kodun zaman adimini doner (yoksa null): ayni kod ikinci kez kullanilamasin diye
// son kullanilan adim saklanir ve ondan buyuk olmayan adimlar reddedilir.
function dogrulaAdim(sir, kod, zaman = Date.now()) {
  const k = String(kod || '').replace(/\D/g, '');
  if (k.length !== 6 || !sir) return null;
  for (const fark of [-1, 0, 1]) {
    const an = zaman + fark * 30000;
    if (crypto.timingSafeEqual(Buffer.from(kodUret(sir, an)), Buffer.from(k))) return Math.floor(an / 30000);
  }
  return null;
}

const otpauth = (sir, hesap, kurum = 'Eczam') => `otpauth://totp/${encodeURIComponent(kurum)}:${encodeURIComponent(hesap)}?secret=${sir}&issuer=${encodeURIComponent(kurum)}&algorithm=SHA1&digits=6&period=30`;

// Yedek kodlar: 8 adet, tek kullanimlik; veritabaninda yalnizca ozetleri saklanir
const kodOzeti = (k) => crypto.createHash('sha256').update(String(k).replace(/\W/g, '').toUpperCase()).digest('hex');
function yedekKodlar(adet = 8) {
  return Array.from({ length: adet }, () => {
    const h = base32(crypto.randomBytes(5)).slice(0, 8);
    return `${h.slice(0, 4)}-${h.slice(4)}`;
  });
}

module.exports = { base32, base32Coz, yeniSir, kodUret, dogrula, dogrulaAdim, otpauth, yedekKodlar, kodOzeti };
