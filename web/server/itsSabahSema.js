// Şema kurulumu db.js içindeki sürümlü göçten çağrılır.
module.exports = (db) => db.exec(`
  CREATE TABLE IF NOT EXISTS its_sabah_ayar (
    sube_id INTEGER PRIMARY KEY REFERENCES subeler(id) ON DELETE CASCADE,
    acik INTEGER NOT NULL DEFAULT 0 CHECK (acik IN (0, 1)),
    saat TEXT NOT NULL DEFAULT '07:30',
    baslangic_gun TEXT,
    liste TEXT,
    liste_tarihi TEXT
  );
  CREATE TABLE IF NOT EXISTS its_sabah_kosular (
    id INTEGER PRIMARY KEY,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    gun TEXT NOT NULL,
    baslama TEXT NOT NULL,
    bitis TEXT,
    durum TEXT NOT NULL CHECK (durum IN ('suruyor', 'tamam', 'hata')),
    neden TEXT,
    liste_tarihi TEXT,
    yeni INTEGER NOT NULL DEFAULT 0,
    devam INTEGER NOT NULL DEFAULT 0,
    kapandi INTEGER NOT NULL DEFAULT 0,
    toplam INTEGER NOT NULL DEFAULT 0,
    UNIQUE (sube_id, gun)
  );
  CREATE INDEX IF NOT EXISTS idx_its_sabah_son ON its_sabah_kosular (sube_id, id DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_its_sabah_calisan ON its_sabah_kosular (sube_id) WHERE durum = 'suruyor';
  CREATE TABLE IF NOT EXISTS its_sabah_farklar (
    kosu_id INTEGER NOT NULL REFERENCES its_sabah_kosular(id) ON DELETE CASCADE,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    gtin TEXT NOT NULL,
    ilac_adi TEXT NOT NULL,
    kontrollu INTEGER NOT NULL,
    its_adet REAL NOT NULL,
    sistem_adet REAL NOT NULL,
    fark REAL NOT NULL,
    durum TEXT NOT NULL CHECK (durum IN ('yeni', 'devam', 'kapandi')),
    ilk_gun TEXT NOT NULL,
    yas INTEGER NOT NULL,
    neden TEXT NOT NULL,
    link TEXT NOT NULL,
    PRIMARY KEY (sube_id, kosu_id, gtin)
  );
  CREATE INDEX IF NOT EXISTS idx_its_sabah_satis ON its_bildirimleri (sube_id, satis_id, tip);
  CREATE INDEX IF NOT EXISTS idx_its_sabah_hareket ON its_bildirimleri (sube_id, karekod_hareket_id, tip);
  CREATE INDEX IF NOT EXISTS idx_its_sabah_kabul ON karekod_hareketleri (sube_id, mal_kabul_kalem_id);
`);
