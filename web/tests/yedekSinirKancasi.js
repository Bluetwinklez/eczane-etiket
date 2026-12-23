// "node -r" ile yüklenir (işçilerde de çalışır): tek parçada SINIR'dan büyük metin ya da tampon üreten her adım,
// gerçek hayatta 512 MB'ta olduğu gibi hata verir. Böylece büyük yedek sorunu küçük veriyle sınanır.
const fs = require('node:fs');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const SINIR = Number(process.env.ECZAM_TEST_PARCA_SINIRI);

const denetle = (v) => {
  if (v != null && v.length > SINIR) throw Object.assign(new Error(`Cannot create a string longer than ${SINIR} characters`), { code: 'ERR_STRING_TOO_LONG' });
  return v;
};
const sar = (nesne, ad, { girdi = 0, sonuc = false } = {}) => {
  const asil = nesne[ad];
  nesne[ad] = function (...x) {
    denetle(x[girdi]);
    const s = asil.apply(this, x);
    return sonuc ? denetle(s) : s;
  };
};
if (SINIR) {
  sar(JSON, 'stringify', { girdi: 9, sonuc: true });
  sar(Buffer, 'from');
  sar(Buffer, 'concat', { girdi: 9, sonuc: true });
  sar(fs, 'writeFileSync', { girdi: 1 });
  sar(fs, 'writeSync', { girdi: 1 });
  sar(fs.promises, 'writeFile', { girdi: 1 });
  sar(fs, 'readFileSync', { girdi: 9, sonuc: true });
  sar(zlib, 'gzipSync');
  const asil = crypto.createCipheriv;
  crypto.createCipheriv = (...x) => {
    const c = asil(...x);
    sar(c, 'update');
    return c;
  };
}
