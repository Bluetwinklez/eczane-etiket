const { db } = require('./db');
const { gecerliTahsilat } = require('./cari');

function grupBakiyeKalemleri(grupId, subeId) {
  const satirlar = db.prepare(`SELECT c.id, c.musteri_id, c.tip, c.tutar, c.tarih
    FROM cari_hareketler c JOIN musteriler m ON m.id = c.musteri_id
    WHERE m.grup_id = ? AND m.anonimlestirme_tarihi IS NULL AND c.sube_id = ?
      AND c.ters_hareket_id IS NULL AND (c.tip <> 'tahsilat' OR ${gecerliTahsilat('c')}) ORDER BY c.tarih, c.id`).all(grupId, subeId);
  const kredi = new Map();
  for (const h of satirlar) {
    if (h.tip !== 'borc') kredi.set(h.musteri_id, (kredi.get(h.musteri_id) || 0) + Math.round(h.tutar * 100));
  }
  const kalemler = [];
  for (const h of satirlar) {
    if (h.tip !== 'borc') continue;
    const tutar = Math.round(h.tutar * 100);
    const kullanilan = Math.min(tutar, kredi.get(h.musteri_id) || 0);
    kredi.set(h.musteri_id, (kredi.get(h.musteri_id) || 0) - kullanilan);
    if (tutar > kullanilan) kalemler.push({ musteri_id: h.musteri_id, kurus: tutar - kullanilan });
  }
  return kalemler;
}

function grupBakiyesi(grupId, subeId) {
  return grupBakiyeKalemleri(grupId, subeId).reduce((t, k) => t + k.kurus, 0);
}

module.exports = { grupBakiyesi, grupBakiyeKalemleri };
