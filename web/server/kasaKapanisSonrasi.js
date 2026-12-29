// Gün kasası kapatıldıktan sonra yapılan işlemler. Kapanış kaydı hiç değişmez: sonraki işlemler, kapanışta saklanan son
// kayıt kimliklerinden büyük olanlardır. Kimliği olmayan eski kapanışlarda kapanış saatinden sonrakiler sayılır.
// Kasa hareketi, iptal, tahsilat geri alma, çek/senet ve hediye çeki kapanıştan sonra zaten reddedilir.
const { db } = require('./db');
const { iptalsizSatis, iptalsizIade } = require('./satisIptali');
const { alinanTahsilat } = require('./cari');
const { CEK_NAKDI } = require('./hediyeCeki');
const { yerelGun, sqlYerelGun, sqlDizinliYerelGunAraligi } = require('./zaman');

const kasaKapaliMi = (subeId, tarih = yerelGun()) =>
  Boolean(db.prepare('SELECT 1 FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ?').get(subeId, tarih));
// Satış, iade ve tahsilat yanıtına eklenir; ekran uyarı satırını gösterir
const kapaliBilgisi = (subeId) => (kasaKapaliMi(subeId) ? { kasa_kapali: true } : {});

// kapanis: kasa_kapanislari satırı (boşsa koşul yok). sutun: son_satis_id, son_iade_id, son_cari_id
function sonraKosulu(kapanis, sutun, onEk = '') {
  if (!kapanis) return ['', []];
  return kapanis[sutun] != null
    ? [` AND ${onEk}id > ?`, [kapanis[sutun]]]
    : [` AND ${onEk}tarih > ?`, [kapanis.olusturma_tarihi]];
}

function sonrakiIslemler(kapanis) {
  const { sube_id: sube, tarih: gun } = kapanis;
  const sec = (tur, tablo, sutun, tutar, kosul, ekSutun = '') => {
    const [ek, deger] = sonraKosulu(kapanis, sutun);
    return db
      .prepare(`SELECT '${tur}' AS tur, id, tarih, ${tutar} AS tutar, odeme_tipi${ekSutun} FROM ${tablo}
        WHERE ${kosul} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')}${ek}`)
      .all(sube, gun, gun, gun, gun, ...deger);
  };
  return [
    ...sec('satis', 'satislar', 'son_satis_id', 'toplam_tutar', iptalsizSatis()),
    ...sec('iade', 'iadeler', 'son_iade_id', '-toplam_tutar', iptalsizIade(), `, nakit_iade, ${CEK_NAKDI('iadeler')} AS hediye_ceki_nakit`),
    ...sec('tahsilat', 'cari_hareketler', 'son_cari_id', 'tutar', alinanTahsilat())
  ].sort((a, b) => a.tarih.localeCompare(b.tarih) || a.id - b.id);
}

// Kapanış listesi için sonraki işlem adetleri: satır sayısı ne olursa olsun tek sorgu. Koşullar yukarıdakilerle aynıdır.
function sonrakiAdetler(kapanisIdleri) {
  if (!kapanisIdleri.length) return new Map();
  const say = (tablo, sutun, kosul) => `(SELECT COUNT(*) FROM ${tablo} t WHERE ${kosul} AND t.sube_id = k.sube_id
    AND t.tarih BETWEEN date(k.tarih, '-2 days') AND date(k.tarih, '+3 days') AND ${sqlYerelGun('t.tarih')} = k.tarih
    AND CASE WHEN k.${sutun} IS NULL THEN t.tarih > k.olusturma_tarihi ELSE t.id > k.${sutun} END)`;
  const satirlar = db
    .prepare(`SELECT k.id, ${say('satislar', 'son_satis_id', iptalsizSatis('t'))} + ${say('iadeler', 'son_iade_id', iptalsizIade('t'))}
      + ${say('cari_hareketler', 'son_cari_id', alinanTahsilat('t'))} AS adet
      FROM kasa_kapanislari k WHERE k.id IN (${kapanisIdleri.map(() => '?').join(',')})`)
    .all(...kapanisIdleri);
  return new Map(satirlar.map((r) => [r.id, r.adet]));
}

module.exports = { kasaKapaliMi, kapaliBilgisi, sonraKosulu, sonrakiIslemler, sonrakiAdetler };
