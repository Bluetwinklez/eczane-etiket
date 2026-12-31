const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { db, ayarOku, ayarYaz } = require('../db');
const { MODUL_IZINLERI } = require('./moduller');
const { demoAcikMi } = require('../demo');

const ROLLER = ['admin', 'eczaci', 'kasiyer'];
// 'finans': fatura ve alış finansı soruları (Fatura paketi 28). Okuma kapalıysa finans da kapalı sayılır.
// 'urun.okuma', 'urun.yazma' gibi bölüm izinleri eski kategorilere eklenir; eski kayıtlar olduğu gibi geçerlidir.
const TURLER = ['gezinme', 'okuma', 'yazma', 'finans', ...MODUL_IZINLERI];
const anahtar = (subeId) => `asistan_izinleri:${subeId}`;

function kapaliKategoriler(deger) {
  if (!deger || typeof deger !== 'object' || Object.keys(deger).length !== ROLLER.length) return null;
  const sonuc = {};
  for (const rol of ROLLER) {
    const liste = deger[rol];
    if (!Object.hasOwn(deger, rol) || !Array.isArray(liste) || liste.length > TURLER.length ||
        new Set(liste).size !== liste.length || liste.some((tur) => !TURLER.includes(tur))) return null;
    sonuc[rol] = TURLER.filter((tur) => liste.includes(tur));
  }
  return sonuc;
}

function izinleriOku(subeId) {
  const ham = Number.isSafeInteger(subeId) && subeId > 0 ? ayarOku(anahtar(subeId)) : null;
  if (ham === null) return { surum: `varsayilan:${subeId}`, kapali: Object.fromEntries(ROLLER.map((rol) => [rol, []])) };
  try {
    const { surum, kapali } = JSON.parse(ham);
    const kategoriler = kapaliKategoriler(kapali);
    if (typeof surum === 'string' && surum.length === 36 && kategoriler) return { surum, kapali: kategoriler };
  } catch { /* Bozuk ayar izinleri genişletmemeli. */ }
  return { surum: `bozuk:${subeId}`, kapali: Object.fromEntries(ROLLER.map((rol) => [rol, [...TURLER]])) };
}

function izinleriYaz(subeId, surum, kapali) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const once = izinleriOku(subeId);
    if (once.surum !== surum) {
      throw Object.assign(new Error('Ayar başka bir oturumda değişti. Sayfayı yenileyin.'), { status: 409 });
    }
    const degisti = !isDeepStrictEqual(once.kapali, kapali);
    const yeni = degisti ? { surum: randomUUID(), kapali } : once;
    if (degisti) ayarYaz(anahtar(subeId), JSON.stringify(yeni));
    db.exec('COMMIT');
    return yeni;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Serbest sohbet: yerelde yanıtlanamayan soruların yapay zekâ hizmetine gönderilmesi. Anahtar bağlıysa açık gelir (demo sunucusu dışında);
// yalnız yönetici, yalnız kendi şubesi için kapatır. Kim, ne zaman: ayar değişikliği olarak işlem kaydında ve değerin içinde.
// Bozuk ya da okunamayan değer sohbeti açmaz.
// Asistanın yetkisi aynı biçimde tutulur: 'tam' (varsayılan; yönetici hesabında bütün işlemler sormadan yapılır),
// 'kucuk' (yalnız küçük düzeltmeler sormadan), 'sor' (her değişiklik onay ister). Eski kayıtta mod yoktur; acik alanından okunur.
const YETKILER = ['tam', 'kucuk', 'sor'];
function subeAyari(ad, { coz, varsayilan, bozuk }) {
  const anahtari = (subeId) => `${ad}:${subeId}`;
  function oku(subeId) {
    const gecerli = Number.isSafeInteger(subeId) && subeId > 0;
    const ham = gecerli ? ayarOku(anahtari(subeId)) : null;
    if (gecerli && ham === null) return { ...varsayilan(), kullanici_adi: null, tarih: null };
    try {
      const v = JSON.parse(ham);
      return { ...coz(v), kullanici_adi: v?.kullanici_adi ?? null, tarih: v?.tarih ?? null };
    } catch {
      return { ...bozuk, kullanici_adi: null, tarih: null };
    }
  }
  function yaz(subeId, deger, kullanici) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const { tarih, ...once } = oku(subeId);
      delete once.kullanici_adi;
      if (!tarih || !isDeepStrictEqual(once, deger)) {
        ayarYaz(anahtari(subeId), JSON.stringify({ ...deger, kullanici_adi: kullanici.kullanici_adi, tarih: new Date().toISOString() }));
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return oku(subeId);
  }
  return [oku, yaz];
}
const [serbestSohbetOku, serbestYaz] = subeAyari('asistan_serbest_sohbet', {
  coz: (v) => ({ acik: v?.acik === true }), varsayilan: () => ({ acik: !demoAcikMi() }), bozuk: { acik: false } });
const serbestSohbetYaz = (subeId, acik, kullanici) => serbestYaz(subeId, { acik }, kullanici);
const yetkiDegeri = (mod) => ({ mod, acik: mod !== 'sor' });
const [yetkiOku, yetkiKaydet] = subeAyari('asistan_kucuk_duzeltme', {
  coz: (v) => yetkiDegeri(YETKILER.includes(v?.mod) ? v.mod : v?.acik === true ? 'kucuk' : 'sor'),
  varsayilan: () => yetkiDegeri(demoAcikMi() ? 'sor' : 'tam'), bozuk: yetkiDegeri('sor') });
const yetkiYaz = (subeId, mod, kullanici) => yetkiKaydet(subeId, yetkiDegeri(mod), kullanici);
// Tam yetki yalnız yönetici hesabında geçerlidir; öbür roller her değişikliği kartla onaylar.
const tamYetkiliMi = (user) => user.rol === 'admin' && yetkiOku(user.sube_id).mod === 'tam';

module.exports = { kapaliKategoriler, izinleriOku, izinleriYaz, serbestSohbetOku, serbestSohbetYaz, YETKILER, yetkiOku, yetkiYaz, tamYetkiliMi };
