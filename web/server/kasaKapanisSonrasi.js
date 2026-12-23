// Gün kasası kapatıldıktan sonra yapılan işlemler. Kapanış kaydı hiç değişmez: sonraki işlemler, kapanışta saklanan son
// kayıt kimliklerinden büyük olanlardır. Kimliği olmayan eski kapanışlarda kapanış saatinden sonrakiler sayılır.
// Kasa hareketi, iptal, tahsilat geri alma, çek/senet ve hediye çeki kapanıştan sonra zaten reddedilir.
const { db } = require('./db');
const { iptalsizSatis, iptalsizIade } = require('./satisIptali');
const { gecerliTahsilat } = require('./cari');
const { yerelGun, sqlDizinliYerelGunAraligi } = require('./zaman');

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
  const sec = (tur, tablo, sutun, tutar, kosul) => {
    const [ek, deger] = sonraKosulu(kapanis, sutun);
    return db
      .prepare(`SELECT '${tur}' AS tur, id, tarih, ${tutar} AS tutar, odeme_tipi FROM ${tablo}
        WHERE ${kosul} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')}${ek}`)
      .all(sube, gun, gun, gun, gun, ...deger);
  };
  return [
    ...sec('satis', 'satislar', 'son_satis_id', 'toplam_tutar', iptalsizSatis()),
    ...sec('iade', 'iadeler', 'son_iade_id', '-toplam_tutar', iptalsizIade()),
    ...sec('tahsilat', 'cari_hareketler', 'son_cari_id', 'tutar', gecerliTahsilat())
  ].sort((a, b) => a.tarih.localeCompare(b.tarih) || a.id - b.id);
}

module.exports = { kasaKapaliMi, kapaliBilgisi, sonraKosulu, sonrakiIslemler };
