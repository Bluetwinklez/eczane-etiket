// Asistanın yazmaları ve önizlemeleri: servis işlevleri kendi BEGIN/COMMIT komutlarını değiştirmeden tek dış işlemde çalışır.
// dene: servis gerçekten çalışır, sonuç okunur, sonra her şey geri alınır. Önizleme böylece ekranın kurallarıyla birebir aynıdır.
const { baseDb, dbContext } = require('../db');
const { disIslem, acikMi } = require('../icIslem');

function islemde(fn, { dene = false } = {}) {
  const vt = dbContext.getStore() || baseDb;
  let sonuc;
  if (acikMi()) {
    vt.exec('SAVEPOINT asistan_adimi');
    let tamam = false;
    try {
      sonuc = fn();
      tamam = !dene;
    } finally {
      vt.exec(tamam ? 'RELEASE asistan_adimi' : 'ROLLBACK TO asistan_adimi; RELEASE asistan_adimi');
    }
    return sonuc;
  }
  let tamam = false;
  try {
    tamam = !disIslem(vt, () => { sonuc = fn(); }).acikKaldi && !dene;
  } finally {
    if (vt.isTransaction) vt.exec(tamam ? 'COMMIT' : 'ROLLBACK');
  }
  return sonuc;
}

module.exports = { islemde };
