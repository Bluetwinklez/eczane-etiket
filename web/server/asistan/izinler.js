const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { db, ayarOku, ayarYaz } = require('../db');

const ROLLER = ['admin', 'eczaci', 'kasiyer'];
// 'finans': fatura ve alış finansı soruları (Fatura paketi 28). Okuma kapalıysa finans da kapalı sayılır.
const TURLER = ['gezinme', 'okuma', 'yazma', 'finans'];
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

// Serbest sohbet: yerelde yanıtlanamayan soruların yapay zekâ hizmetine gönderilmesi. Varsayılan kapalıdır; yalnız
// yönetici, yalnız kendi şubesi için açar. Kim, ne zaman: ayar değişikliği olarak işlem kaydında ve değerin içinde.
// Bozuk ya da okunamayan değer sohbeti açmaz.
const serbestAnahtar = (subeId) => `asistan_serbest_sohbet:${subeId}`;

function serbestSohbetOku(subeId) {
  const ham = Number.isSafeInteger(subeId) && subeId > 0 ? ayarOku(serbestAnahtar(subeId)) : null;
  try {
    const v = JSON.parse(ham);
    return { acik: v?.acik === true, kullanici_adi: v?.kullanici_adi ?? null, tarih: v?.tarih ?? null };
  } catch {
    return { acik: false, kullanici_adi: null, tarih: null };
  }
}

function serbestSohbetYaz(subeId, acik, kullanici) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (serbestSohbetOku(subeId).acik !== acik) {
      ayarYaz(serbestAnahtar(subeId), JSON.stringify({ acik, kullanici_adi: kullanici.kullanici_adi, tarih: new Date().toISOString() }));
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return serbestSohbetOku(subeId);
}

module.exports = { kapaliKategoriler, izinleriOku, izinleriYaz, serbestSohbetOku, serbestSohbetYaz };
