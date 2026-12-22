function kur(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS ilac_takipleri (
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    musteri_id INTEGER NOT NULL REFERENCES musteriler(id) ON DELETE CASCADE,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
    erteleme_tarihi TEXT,
    birakildi INTEGER NOT NULL DEFAULT 0 CHECK (birakildi IN (0, 1)),
    gunluk_birim REAL CHECK (gunluk_birim > 0),
    kutu_birim INTEGER CHECK (kutu_birim > 0),
    PRIMARY KEY (sube_id, musteri_id, ilac_id)
  ) WITHOUT ROWID`);
  if (db.prepare('PRAGMA table_info(ilac_hatirlatmalari)').all().some((r) => r.name === 'sube_id')) return;
  // semaKur'un işlemi içinde: eski dönem anahtarı şubeye özel hale gelir.
  // Belirsiz eski kayıtlar korunur; hiçbir şubenin takviminde gösterilmez.
  db.exec(`
    ALTER TABLE ilac_hatirlatmalari RENAME TO ilac_hatirlatmalari_eski;
    CREATE TABLE ilac_hatirlatmalari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER REFERENCES subeler(id),
      musteri_id INTEGER NOT NULL REFERENCES musteriler(id) ON DELETE CASCADE,
      ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
      bitis_tarihi TEXT NOT NULL,
      bildirim_id INTEGER REFERENCES bildirimler(id) ON DELETE SET NULL,
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      tarih TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (sube_id, musteri_id, ilac_id, bitis_tarihi)
    );
    INSERT INTO ilac_hatirlatmalari (id, sube_id, musteri_id, ilac_id, bitis_tarihi, bildirim_id, kullanici_id, tarih)
      SELECT h.id, COALESCE(u.sube_id, (
        SELECT CASE WHEN COUNT(DISTINCT sa.sube_id) = 1 THEN MIN(sa.sube_id) END
        FROM satislar sa JOIN satis_kalemleri sk ON sk.satis_id = sa.id
        WHERE sa.musteri_id = h.musteri_id AND sk.ilac_id = h.ilac_id
      )), h.musteri_id, h.ilac_id, h.bitis_tarihi, h.bildirim_id, h.kullanici_id, h.tarih
      FROM ilac_hatirlatmalari_eski h LEFT JOIN kullanicilar u ON u.id = h.kullanici_id;
    DROP TABLE ilac_hatirlatmalari_eski;`);
}
module.exports = { kur };
