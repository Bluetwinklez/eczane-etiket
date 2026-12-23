const { yerelGun } = require('./zaman');
const { db } = require('./db');
const KampanyaHesap = require('../public/mobil/kampanya-hesap.js');

const PARTI_KOSULU = `p.ilac_id = CAST(k.hedef_deger AS INTEGER) AND p.sube_id = k.skt_sube_id
  AND p.skt = k.skt_tarihi AND p.miktar > 0`;

function sktKampanyalariniKapat(tarih = yerelGun()) {
  db.prepare(`UPDATE kampanyalar AS k SET aktif = 0 WHERE k.aktif = 1 AND k.skt_tarihi IS NOT NULL
    AND (k.bitis < ? OR NOT EXISTS (SELECT 1 FROM ilac_partileri p WHERE ${PARTI_KOSULU}))`).run(tarih);
}

function aktifKampanyalar(tarih = yerelGun(), subeId = null) {
  sktKampanyalariniKapat(tarih);
  return db.prepare(`SELECT k.*,
       CASE WHEN k.skt_tarihi IS NOT NULL THEN
         (SELECT COALESCE(SUM(p.miktar), 0) FROM ilac_partileri p WHERE ${PARTI_KOSULU})
       END AS skt_adet,
       CASE WHEN k.skt_tarihi IS NOT NULL THEN
         (SELECT COALESCE(SUM(p.miktar), 0) FROM ilac_partileri p
          WHERE p.ilac_id = CAST(k.hedef_deger AS INTEGER) AND p.sube_id = k.skt_sube_id
            AND p.skt < k.skt_tarihi AND p.skt >= ? AND p.miktar > 0)
       END AS skt_oncesi_adet
       FROM kampanyalar k WHERE k.aktif = 1
         AND (k.baslangic IS NULL OR k.baslangic <= ?)
         AND (k.bitis IS NULL OR k.bitis >= ?)
         AND (k.skt_sube_id IS NULL OR k.skt_sube_id = ?)`).all(tarih, tarih, tarih, subeId);
}

const sepetHesapla = (hazirlanmis, indirimYuzdesi, subeId) =>
  KampanyaHesap.sepet(hazirlanmis, indirimYuzdesi, aktifKampanyalar(yerelGun(), subeId));

// Telefonun çevrimdışı fiyatı için: bugün geçerli olanlar ve sonradan başlayacaklar
const telefonKampanyalari = (subeId) => db.prepare(`SELECT id, ad, tip, hedef_tip, hedef_deger, indirim_yuzdesi, al_adet, ode_adet,
    baslangic, bitis, skt_tarihi IS NOT NULL AS skt
  FROM kampanyalar WHERE aktif = 1 AND (bitis IS NULL OR bitis >= ?) AND (skt_sube_id IS NULL OR skt_sube_id = ?) ORDER BY id`).all(yerelGun(), subeId);

module.exports = {
  aktifKampanyalar, sktKampanyalariniKapat, telefonKampanyalari, sepetHesapla,
  kampanyaUygunMu: KampanyaHesap.uygunMu, kampanyaIndirimi: KampanyaHesap.indirimi
};
