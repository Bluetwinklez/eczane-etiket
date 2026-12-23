// Arka planda ayri baglantiyla yazan bir is (veri tasima iscisi) bir tabloyu tek islemde yazarken
// yazma kilidi ondadir. Ana iplikteki yazma istegi kilidi SQLite'in busy_timeout beklemesinde
// alirsa olay dongusu durur: diger sekmelerin okumalari, sayfa acilislari ve yoklamalar da bekler,
// bekleme 5 sn'yi asarsa satis "database is locked" ile duser. Bu ara katman, arka plan yazicisi
// varken yazma istegini kilit bosalana kadar olay dongusunu tutmadan bekletir.
const { db } = require('./db');

const YAZMA_YONTEMLERI = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ARALIK_MS = 25;
const EN_COK_BEKLEME_MS = 60000;
const BUSY_TIMEOUT_MS = 5000;
const yazicilar = new Map();

const bakimlar = new Set();

const dosyaAdi = () => db.prepare('PRAGMA database_list').get()?.file || '';

// Arka plan yazicisi basladi; donen islev bittiginde cagrilir.
function arkaYaziciBasladi(dosya) {
  if (!dosya) return () => {};
  yazicilar.set(dosya, (yazicilar.get(dosya) || 0) + 1);
  let bitti = false;
  return () => {
    if (bitti) return;
    bitti = true;
    const kalan = (yazicilar.get(dosya) || 1) - 1;
    if (kalan) yazicilar.set(dosya, kalan);
    else yazicilar.delete(dosya);
  };
}

// Yedek geri yuklenirken yeni kayit alinmaz: guvenlik yedeginden sonra yazilan satis kaybolurdu.
// Okumalar surer. Donen islev bakimi bitirir.
function bakimBasladi() {
  const dosya = dosyaAdi();
  bakimlar.add(dosya);
  return () => bakimlar.delete(dosya);
}

// Kilit su an alinabiliyor mu? Beklemeden dener (busy_timeout 0), alirsa hemen birakir.
function kilitBos() {
  if (db.isTransaction) return true;
  db.exec('PRAGMA busy_timeout = 0');
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec('ROLLBACK');
    return true;
  } catch (err) {
    if (/locked|busy/i.test(String(err.message))) return false;
    throw err;
  } finally {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  }
}

function araKatman(req, res, next) {
  if (!YAZMA_YONTEMLERI.has(req.method) || !(yazicilar.size || bakimlar.size)) return next();
  const dosya = dosyaAdi();
  if (bakimlar.has(dosya)) return res.status(503).set('Retry-After', '30').json({ error: 'Yedek geri yükleniyor; şu anda kayıt yapılamaz. Birkaç dakika sonra yeniden deneyin.' });
  if (!yazicilar.has(dosya)) return next();
  const bas = Date.now();
  const dene = () => {
    let bos;
    try {
      bos = kilitBos();
    } catch (err) {
      return next(err);
    }
    // Sure dolarsa eski davranis: istek SQLite'in kendi beklemesiyle devam eder
    if (bos || Date.now() - bas >= EN_COK_BEKLEME_MS || res.destroyed) return next();
    setTimeout(dene, ARALIK_MS);
  };
  dene();
}

module.exports = { bakimBasladi, araKatman, arkaYaziciBasladi, kilitBos };
