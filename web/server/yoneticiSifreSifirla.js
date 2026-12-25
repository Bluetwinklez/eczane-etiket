// Şifresini unutan yönetici için kurtarma komutu. Yalnız sunucunun kurulu olduğu bilgisayarda, komut satırından çalışır:
//   node server/yoneticiSifreSifirla.js [kullanıcı adı]      (Windows: kurulum\eczam-yonetici-sifre.bat)
// Ağ ucu yoktur ve sunucu bu dosyayı yüklemez. Tek kullanımlık şifre rastgele üretilir ve bir kez ekrana yazılır;
// veritabanında yalnız özeti durur. İki adımlı doğrulama, giriş denemesi sınırı ve oturum süresi değişmez.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const WEB_KLASORU = path.join(__dirname, '..');
// Birbirine karışan harf ve rakamlar (0/O, 1/l/I) yoktur: şifre ekrandan elle yazılır.
const HARFLER = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
const RAKAMLAR = '23456789';
const UZUNLUK = 16;

class SifirlamaHatasi extends Error {}

// Sunucuyla aynı veritabanı: ortam değişkeni, web/.env, varsayılan. Ayarların kalanı bu sürece alınmaz.
function veritabaniYolu() {
  const ortam = { ...process.env };
  const { yukle, VARSAYILAN } = require('./ortamDosyasi');
  yukle(VARSAYILAN, ortam);
  return ortam.ECZANEM_DB_PATH ? path.resolve(WEB_KLASORU, ortam.ECZANEM_DB_PATH) : path.join(WEB_KLASORU, 'data', 'eczane.db');
}

// db.js yüklenmeden önce bakılır: olmayan veritabanı açılmaz, çalışan sunucunun altında şema geçişi başlamaz.
function veritabaniniDenetle(yol) {
  if (!fs.existsSync(yol)) throw new SifirlamaHatasi(`Eczam veritabanı bulunamadı: ${yol}`);
  const { DatabaseSync } = require('node:sqlite');
  let surum;
  try {
    const vt = new DatabaseSync(yol, { readOnly: true });
    try {
      surum = vt.prepare('PRAGMA user_version').get().user_version;
    } finally {
      vt.close();
    }
  } catch {
    throw new SifirlamaHatasi(`Veritabanı okunamadı: ${yol}`);
  }
  if (surum !== require('./semaAnligi.json').semaSurumu) {
    throw new SifirlamaHatasi('Veritabanı bu programın sürümüyle uyuşmuyor. Eczam Programını bir kez açıp yeniden deneyin.');
  }
}

function sifreUret(kuralHatasi) {
  for (;;) {
    const sifre = Array.from({ length: UZUNLUK }, () => (HARFLER + RAKAMLAR)[crypto.randomInt(HARFLER.length + RAKAMLAR.length)]).join('');
    if (!kuralHatasi(sifre)) return sifre;
  }
}

function sifirla(kullaniciAdi) {
  const { db, hashPassword } = require('./db');
  const { findUserByUsername, sifreKuraliHatasi } = require('./auth');
  const SqliteOturumDeposu = require('./oturumDeposu');
  const sifre = sifreUret(sifreKuraliHatasi);
  const { hash, salt } = hashPassword(sifre);

  db.exec('BEGIN IMMEDIATE');
  try {
    const user = findUserByUsername(kullaniciAdi);
    if (!user) throw new SifirlamaHatasi(`"${kullaniciAdi}" adında bir kullanıcı yok. Büyük ve küçük harfe dikkat edin.`);
    if (user.rol !== 'admin') {
      throw new SifirlamaHatasi(`"${kullaniciAdi}" yönetici değil. Bu kullanıcının şifresini yönetici, Kullanıcılar sayfasından sıfırlar.`);
    }
    if (!user.aktif) throw new SifirlamaHatasi(`"${kullaniciAdi}" hesabı kapalı; şifresi sıfırlansa da giriş yapamaz.`);
    db.prepare('UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 1 WHERE id = ?').run(hash, salt, user.id);
    const kapatilan = new SqliteOturumDeposu(db).kullaniciOturumlariniSil(user.id, null, null);
    db.prepare(`INSERT INTO islem_kayitlari
      (kullanici_id, kullanici_adi, sube_id, yontem, yol, kaynak, kayit_id, durum_kodu, detay, ip)
      VALUES (?, ?, ?, 'PUT', 'komut:yonetici-sifre-sifirla', 'kullanicilar', ?, 200, ?, NULL)`)
      .run(user.id, user.kullanici_adi, user.sube_id, String(user.id), JSON.stringify({ kaynak: 'sunucu bilgisayarı', kapatilan_oturum: kapatilan }));
    db.exec('COMMIT');
    return { sifre, kapatilan, ikiAdim: Boolean(user.totp_aktif) };
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}

async function adSor() {
  const okuyucu = require('node:readline').createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await new Promise((tamam) => {
      okuyucu.once('close', () => tamam(''));
      okuyucu.question('Şifresi sıfırlanacak yöneticinin kullanıcı adı: ', tamam);
    });
  } finally {
    okuyucu.close();
  }
}

async function calistir(args) {
  if (args.length > 1) throw new SifirlamaHatasi('Yalnız kullanıcı adını yazın. Yeni şifreyi program üretir.');
  const yol = veritabaniYolu();
  veritabaniniDenetle(yol);
  const kullaniciAdi = (args[0] ?? await adSor()).trim();
  if (!kullaniciAdi) throw new SifirlamaHatasi('Kullanıcı adı yazılmadı.');
  process.env.ECZANEM_DB_PATH = yol;
  process.env.ECZAM_VT_BAKIMI = '0';
  const { sifre, kapatilan, ikiAdim } = sifirla(kullaniciAdi);
  console.log([
    '',
    `"${kullaniciAdi}" için tek kullanımlık şifre: ${sifre}`,
    '',
    'Bu şifre bir daha gösterilmez. Girişten sonra program yeni şifre ister.',
    `Kapatılan açık oturum: ${kapatilan}. Eşleşmiş telefonlar yeniden onay ister.`,
    ...(ikiAdim ? ['İki adımlı doğrulama açık kaldı: girişte doğrulama kodunuz ya da yedek kodunuz da gerekir.'] : []),
    'Çok sayıda yanlış denemeden sonra giriş kilitlendiyse 15 dakika bekleyin.'
  ].join('\n'));
}

if (require.main === module) {
  calistir(process.argv.slice(2)).catch((err) => {
    const mesgul = /database is locked|SQLITE_BUSY/i.test(err.message);
    console.error(`Şifre değiştirilmedi. ${err instanceof SifirlamaHatasi ? err.message
      : mesgul ? 'Veritabanı şu an meşgul; biraz sonra yeniden deneyin.' : `Beklenmeyen hata: ${err.message}`}`);
    process.exitCode = 1;
  });
}

module.exports = { sifreUret };
