const { db } = require('./db');

function yuvarla(n) {
  return Math.round(n * 100) / 100;
}

// Tahsilatın alınabildiği yollar: nakit kasaya, kart POS'a, havale/EFT banka hesabına girer (kasaya girmez)
const TAHSILAT_ODEMELERI = ['nakit', 'kredi_karti', 'havale'];

// Toplamlara giren tahsilat satırı: geri alınanlar (ters satırı olanlar) sayılmaz. ad: sorgudaki tablo takma adı (yoksa boş)
const gecerliTahsilat = (ad = 'cari_hareketler') =>
  `(${ad}.tip = 'tahsilat' AND NOT EXISTS (SELECT 1 FROM cari_hareketler trs WHERE trs.ters_hareket_id = ${ad}.id))`;

function musteriBakiyesi(musteriId) {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN tip = 'borc' THEN tutar ELSE -tutar END), 0) AS bakiye
       FROM cari_hareketler WHERE musteri_id = ?`
    )
    .get(musteriId);
  return yuvarla(row.bakiye);
}

function cariHareketEkle({ musteri_id, sube_id, tip, tutar, satis_id, odeme_tipi, aciklama, kullanici_id, tahsilat_istek_id }) {
  const info = db
    .prepare(
      `INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, satis_id, odeme_tipi, aciklama, kullanici_id, tahsilat_istek_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(musteri_id, sube_id || null, tip, yuvarla(tutar), satis_id || null, odeme_tipi || null, aciklama || null, kullanici_id || null, tahsilat_istek_id ?? null);
  return Number(info.lastInsertRowid);
}

module.exports = { TAHSILAT_ODEMELERI, gecerliTahsilat, musteriBakiyesi, cariHareketEkle, yuvarla };
