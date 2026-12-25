// Telefon eslestirme (sifresiz telefon girisi).
// 1. Telefon rastgele bir anahtar uretir ve POST /api/mobil-eslesme/istek ile gonderir; ekranda 6 haneli kod gorur.
// 2. Bilgisayarda oturum acik kullanici ayni kodu gorur ve "Izin ver" der; telefon o kullaniciya baglanir.
// 3. Telefon anahtariyla POST /api/auth/cihaz-giris yapar ve normal (8 saatlik) bir oturum alir.
// Anahtarin kendisi sunucuda tutulmaz, yalnizca SHA-256 ozeti. Sifre degisince ya da butun oturumlar kapatilinca
// telefonlar silinir ve yeniden onay ister.
const { createHash, randomInt } = require('node:crypto');
const { db } = require('./db');

const ISTEK_OMRU_DK = 10;
const IP_BASINA_BEKLEYEN = 3;
const TOPLAM_BEKLEYEN = 20;
const ANAHTAR_DESENI = /^[A-Za-z0-9_-]{43,128}$/;

const ozet = (anahtar) => createHash('sha256').update(anahtar).digest('hex');
const anahtarGecerli = (a) => typeof a === 'string' && ANAHTAR_DESENI.test(a);

function eskileriSil() {
  db.prepare(`DELETE FROM mobil_cihazlar WHERE durum != 'onaylandi' AND olusturma < datetime('now', ?)`).run(`-${ISTEK_OMRU_DK} minutes`);
}

function cihazAdi(ham) {
  const ad = typeof ham === 'string' ? [...ham].map((h) => (h.charCodeAt(0) < 32 || h.charCodeAt(0) === 127 ? ' ' : h)).join('').trim().slice(0, 60) : '';
  return ad || 'Telefon';
}

// Yeni istek: { kod } ya da { hata, durum }
function istekOlustur({ anahtar, ad, ip }) {
  if (!anahtarGecerli(anahtar)) return { durum: 400, hata: 'Geçersiz cihaz anahtarı' };
  eskileriSil();
  const o = ozet(anahtar);
  const mevcut = db.prepare('SELECT durum, kod FROM mobil_cihazlar WHERE anahtar_ozet = ?').get(o);
  if (mevcut) return mevcut.durum === 'bekliyor' ? { kod: mevcut.kod } : { durum: 409, hata: 'Bu cihaz için karar zaten verildi' };
  const bekleyen = db.prepare("SELECT COUNT(*) AS c, SUM(ip = ?) AS ipden FROM mobil_cihazlar WHERE durum = 'bekliyor'").get(ip);
  if ((bekleyen.ipden || 0) >= IP_BASINA_BEKLEYEN || bekleyen.c >= TOPLAM_BEKLEYEN) {
    return { durum: 429, hata: 'Çok fazla bekleyen bağlantı isteği var. Birkaç dakika sonra tekrar deneyin.' };
  }
  const kod = String(randomInt(0, 1000000)).padStart(6, '0');
  db.prepare('INSERT INTO mobil_cihazlar (ad, anahtar_ozet, kod, ip) VALUES (?, ?, ?, ?)').run(cihazAdi(ad), o, kod, String(ip || '').slice(0, 64));
  return { kod };
}

// Şifreyle giren telefon kendi isteğini geri alır; anahtarı bilmeyen başka cihazın isteğine, onaylı ya da reddedilmiş kayda dokunulmaz
function istekGeriCek(anahtar) {
  if (!anahtarGecerli(anahtar)) return false;
  return db.prepare("DELETE FROM mobil_cihazlar WHERE anahtar_ozet = ? AND durum = 'bekliyor'").run(ozet(anahtar)).changes === 1;
}

function bekleyenler() {
  eskileriSil();
  return db.prepare("SELECT id, ad, kod, ip, olusturma FROM mobil_cihazlar WHERE durum = 'bekliyor' ORDER BY id").all();
}

function karar(id, kullanici, onay, ikiAdim) {
  eskileriSil();
  const r = onay
    ? db.prepare(`UPDATE mobil_cihazlar SET durum = 'onaylandi', kullanici_id = ?, iki_adim = ?, karar_zamani = datetime('now')
        WHERE id = ? AND durum = 'bekliyor'`).run(kullanici.id, ikiAdim ? 1 : 0, id)
    : db.prepare(`UPDATE mobil_cihazlar SET durum = 'reddedildi', karar_zamani = datetime('now') WHERE id = ? AND durum = 'bekliyor'`).run(id);
  return r.changes === 1;
}

// Telefon girisi: { cihaz } (onaylandi), { bekliyor: true } ya da { yok: true } / { reddedildi: true }
function anahtarDurumu(anahtar) {
  if (!anahtarGecerli(anahtar)) return { yok: true };
  eskileriSil();
  const c = db.prepare('SELECT * FROM mobil_cihazlar WHERE anahtar_ozet = ?').get(ozet(anahtar));
  if (!c) return { yok: true };
  if (c.durum === 'bekliyor') return { bekliyor: true, kod: c.kod };
  if (c.durum === 'reddedildi') return { reddedildi: true };
  db.prepare("UPDATE mobil_cihazlar SET son_kullanim = datetime('now') WHERE id = ?").run(c.id);
  return { cihaz: c };
}

function cihazlar(kullanici) {
  const hepsi = kullanici.rol === 'admin';
  return db.prepare(`SELECT c.id, c.ad, c.ip, c.karar_zamani, c.son_kullanim, c.kullanici_id, k.ad_soyad AS kullanici_ad
    FROM mobil_cihazlar c JOIN kullanicilar k ON k.id = c.kullanici_id
    WHERE c.durum = 'onaylandi' ${hepsi ? '' : 'AND c.kullanici_id = ?'} ORDER BY c.id DESC`).all(...(hepsi ? [] : [kullanici.id]));
}

function cihazSil(id, kullanici) {
  const r = kullanici.rol === 'admin'
    ? db.prepare("DELETE FROM mobil_cihazlar WHERE id = ? AND durum = 'onaylandi'").run(id)
    : db.prepare("DELETE FROM mobil_cihazlar WHERE id = ? AND durum = 'onaylandi' AND kullanici_id = ?").run(id, kullanici.id);
  return r.changes === 1;
}

function kullaniciCihazlariniSil(kullaniciId) {
  return db.prepare('DELETE FROM mobil_cihazlar WHERE kullanici_id = ?').run(kullaniciId).changes;
}

module.exports = { istekOlustur, istekGeriCek, bekleyenler, karar, anahtarDurumu, cihazlar, cihazSil, kullaniciCihazlariniSil, anahtarGecerli, ISTEK_OMRU_DK };
