// Bulut yedegi: gunluk yedegin sifrelenmis kopyasi OneDrive / Google Drive / Dropbox gibi bir esitleme klasorune yazilir;
// esitleme programi dosyayi buluta tasir. API anahtari gerekmez. Sifreleme: scrypt + AES-256-GCM (gzip'li JSON).
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { ayarOku, ayarYaz } = require('./db');

const AYAR = 'bulut_yedek';
const IMZA = Buffer.from('ECZAMYDK1');
const DESEN = /^Eczam-yedek-\d{4}-\d{2}-\d{2}-\d{6}(?:-(?:eksik|kayip))?\.(eczam|json\.gz)$/;
const VARSAYILAN = { aktif: false, klasor: '', sifre: '', sakla: 30, son: null };

function ayarlar() {
  const { nesneOku, tipliBirlestir } = require('./ayarJson');
  return tipliBirlestir(VARSAYILAN, nesneOku(ayarOku(AYAR)), { sakla: (v) => Number.isInteger(v) && v >= 1 && v <= 3650 });
}
function ayarlariYaz(yeni) {
  const a = { ...ayarlar(), ...yeni };
  ayarYaz(AYAR, JSON.stringify(a));
  return a;
}
// Disariya sifre gonderilmez
const disaAcik = (a) => ({ aktif: a.aktif, klasor: a.klasor, sakla: a.sakla, son: a.son, sifre_var: Boolean(a.sifre) });

function anahtar(sifre, tuz) {
  return crypto.scryptSync(String(sifre), tuz, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

function sifrele(metin, sifre) {
  const tuz = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', anahtar(sifre, tuz), iv);
  const govde = Buffer.concat([c.update(zlib.gzipSync(Buffer.from(metin))), c.final()]);
  return Buffer.concat([IMZA, tuz, iv, c.getAuthTag(), govde]);
}

const sifreliYedekMi = (tampon) => tampon.subarray(0, IMZA.length).equals(IMZA);

// Açılınca tek metne sığmayan (yaklaşık 512 MB) yedek bozuk değildir; dosyadan akışla geri yüklenir
const BUYUK_KODLARI = new Set(['ERR_STRING_TOO_LONG', 'ERR_BUFFER_TOO_LARGE']);

// Sifreli (.eczam), gzip (.json.gz) ya da duz JSON yedegi metne cevirir
function yedegiAc(tampon, sifre) {
  if (sifreliYedekMi(tampon)) {
    if (!sifre) {
      const e = new Error('Bu yedek şifreli; şifreyi girin');
      e.kullanici = true;
      throw e;
    }
    const o = IMZA.length;
    const tuz = tampon.subarray(o, o + 16);
    const iv = tampon.subarray(o + 16, o + 28);
    const etiket = tampon.subarray(o + 28, o + 44);
    const d = crypto.createDecipheriv('aes-256-gcm', anahtar(sifre, tuz), iv);
    d.setAuthTag(etiket);
    try {
      return zlib.gunzipSync(Buffer.concat([d.update(tampon.subarray(o + 44)), d.final()])).toString('utf8');
    } catch (err) {
      if (BUYUK_KODLARI.has(err.code)) throw err;
      const e = new Error('Şifre yanlış ya da dosya bozuk');
      e.kullanici = true;
      throw e;
    }
  }
  if (tampon[0] === 0x1f && tampon[1] === 0x8b) return zlib.gunzipSync(tampon).toString('utf8');
  return tampon.toString('utf8');
}

// yedegiAc ile ayni bicimler, dosyayi butun almadan: ilk baytlara gore cozucu akislar ve atlanacak baslik boyu.
// Sifreli dosyanin etiketi akis bitince denetlenir; o ana kadar gelen veriye guvenilmez.
function yedekCozuculeri(bas, sifre) {
  if (sifreliYedekMi(bas)) {
    if (!sifre) throw Object.assign(new (require('./yedek').YedekHatasi)('Bu yedek şifreli; şifreyi girin'), { code: 'YEDEK_GECERSIZ' });
    const o = IMZA.length;
    if (bas.length < o + 44) throw Object.assign(new (require('./yedek').YedekHatasi)('Şifre yanlış ya da dosya bozuk.'), { code: 'YEDEK_GECERSIZ' });
    const d = crypto.createDecipheriv('aes-256-gcm', anahtar(sifre, bas.subarray(o, o + 16)), bas.subarray(o + 16, o + 28));
    d.setAuthTag(bas.subarray(o + 28, o + 44));
    return { atla: o + 44, cozuculer: [d, zlib.createGunzip()], sifreli: true };
  }
  return { atla: 0, cozuculer: bas[0] === 0x1f && bas[1] === 0x8b ? [zlib.createGunzip()] : [], sifreli: false };
}

// Windows/macOS'ta yaygin esitleme klasorleri (varsa)
function klasorAdaylari(ev = os.homedir()) {
  const adaylar = [];
  const ekle = (ad, yol) => {
    try {
      if (yol && fs.existsSync(yol) && fs.statSync(yol).isDirectory()) adaylar.push({ ad, yol: path.join(yol, 'Eczam Yedekleri') });
    } catch {
      /* erisilemeyen klasor atlanir */
    }
  };
  try {
    for (const f of fs.readdirSync(ev)) if (/^OneDrive/i.test(f)) ekle(f.replace(/^OneDrive\s*-\s*/i, 'OneDrive '), path.join(ev, f));
  } catch {
    /* ev dizini okunamadi */
  }
  ekle('Google Drive', path.join(ev, 'Google Drive'));
  ekle('Google Drive (G:)', 'G:\\My Drive');
  ekle('Google Drive (G:)', 'G:\\Drive\'ım');
  ekle('Dropbox', path.join(ev, 'Dropbox'));
  ekle('iCloud Drive', path.join(ev, 'iCloudDrive'));
  ekle('iCloud Drive', path.join(ev, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'));
  return adaylar;
}

function bulutYedekleri(klasor) {
  if (!klasor || !fs.existsSync(klasor)) return [];
  return fs
    .readdirSync(klasor)
    .filter((f) => DESEN.test(f))
    .map((f) => ({ dosya: f, boyut: fs.statSync(path.join(klasor, f)).size }))
    .sort((a, b) => (a.dosya < b.dosya ? 1 : -1));
}

// Ayarlıysa bulut kopyasının hedefi; değilse null. Kopya yerel yedekle aynı anda, aynı parçalardan yazılır (yedekYazici.js).
function bulutHedefi(simdi = new Date()) {
  const a = ayarlar();
  if (!a.aktif || !a.klasor) return null;
  const d = simdi.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const dosya = `Eczam-yedek-${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}-${d.slice(9, 15)}.${a.sifre ? 'eczam' : 'json.gz'}`;
  return { klasor: a.klasor, dosya, gecici: path.join(a.klasor, dosya + '.' + crypto.randomUUID() + '.tmp'), sifre: a.sifre, gzip: true, sakla: a.sakla, tarih: simdi.toISOString() };
}

// Tamamlanan kopyayı yerine koyar, eskileri temizler. İşçide çalışır: yavaş bir eşitleme klasörü kasaları bekletmez.
function bulutuTamamla(hedef, { bulut, bulutHatasi }) {
  try {
    if (bulutHatasi) throw bulutHatasi;
    fs.renameSync(hedef.gecici, path.join(hedef.klasor, hedef.dosya));
    const adlar = bulutYedekleri(hedef.klasor).map((y) => y.dosya);
    for (const eski of require('./yedekYazici').silinecekYedekler(adlar, Math.max(1, Number(hedef.sakla) || 30))) fs.rmSync(path.join(hedef.klasor, eski), { force: true });
    return { durum: 'tamam', dosya: hedef.dosya, boyut: bulut.boyut, sifreli: Boolean(hedef.sifre) };
  } catch (err) {
    require('./yedekYazici').geciciyiSil(hedef.gecici);
    return { durum: 'hata', mesaj: err.code === 'ENOSPC' ? 'Diskte yer kalmadı' : err.message };
  }
}

// son_basarili: hata sürerken en son ne zaman kopya alındığı ekranda söylenebilsin
function bulutSonucuYaz(sonuc, tarih) {
  const once = ayarlar().son;
  const sonBasarili = sonuc.durum === 'tamam' ? tarih : once?.durum === 'tamam' ? once.tarih : once?.son_basarili;
  ayarlariYaz({ son: { ...sonuc, tarih, ...(sonBasarili ? { son_basarili: sonBasarili } : {}) } });
}

module.exports = { BUYUK_KODLARI, IMZA, anahtar, sifreliYedekMi, ayarlar, ayarlariYaz, disaAcik, sifrele, yedegiAc, yedekCozuculeri, klasorAdaylari, bulutYedekleri, bulutHedefi, bulutuTamamla, bulutSonucuYaz };
