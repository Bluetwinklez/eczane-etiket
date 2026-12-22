// SGK alacak defteri (SEMA_SURUMU 29): fatura, kesinti, ödeme ve ödemenin faturalara dağıtımı.
// Tutarlar kuruş tamsayısıdır. Bakiye hiçbir tabloda saklanmaz; her zaman kayıtlardan hesaplanır (sgkAlacak.js).
// Kesinti ve ödeme satırı değiştirilmez: yanlış kayıt eksi tutarlı ters kayıtla kapatılır.
const SGK_ALACAK_TABLOLARI = [
  'sgk_faturalari', 'sgk_fatura_gecmisi', 'sgk_fatura_receteleri', 'sgk_kesintileri',
  'sgk_odemeleri', 'sgk_odeme_dagitimlari', 'sgk_emekli_katilim', 'sgk_sayfa_eslemeleri', 'sgk_recete_gruplari'
];

function kur(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sgk_faturalari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
      donem TEXT NOT NULL,
      grup TEXT NOT NULL,
      tur TEXT NOT NULL DEFAULT 'ana' CHECK (tur IN ('ana', 'ek', 'kan', 'diger')),
      dokum_no TEXT,
      efatura_no TEXT,
      fatura_tarihi TEXT,
      teslim_tarihi TEXT,
      beklenen_tarih TEXT,
      recete_sayisi INTEGER,
      brut_kurus INTEGER,
      indirim_kurus INTEGER,
      katilim_kurus INTEGER,
      hizmet_kurus INTEGER,
      kdv_kurus INTEGER,
      indirim_kdv REAL,
      hizmet_kdv REAL,
      odenecek_kurus INTEGER NOT NULL,
      medula_odenen_kurus INTEGER,
      medula_kesinti_kurus INTEGER,
      durum TEXT NOT NULL DEFAULT 'taslak' CHECK (durum IN ('taslak', 'teslim', 'kapandi', 'iptal')),
      kaynak TEXT NOT NULL DEFAULT 'elle' CHECK (kaynak IN ('elle', 'donem', 'medula')),
      notlar TEXT,
      surum INTEGER NOT NULL DEFAULT 1,
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      olusturma TEXT NOT NULL DEFAULT (datetime('now')),
      guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sgk_faturalari_donem ON sgk_faturalari (sube_id, donem, grup);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sgk_faturalari_dokum ON sgk_faturalari (sube_id, dokum_no) WHERE dokum_no IS NOT NULL AND durum <> 'iptal';
    CREATE TABLE IF NOT EXISTS sgk_fatura_gecmisi (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
      fatura_id INTEGER NOT NULL REFERENCES sgk_faturalari(id) ON DELETE CASCADE,
      kesinti_id INTEGER,
      islem TEXT NOT NULL,
      degisim TEXT,
      gerekce TEXT,
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      zaman TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sgk_fatura_gecmisi ON sgk_fatura_gecmisi (fatura_id, id);
    CREATE TABLE IF NOT EXISTS sgk_fatura_receteleri (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
      fatura_id INTEGER NOT NULL REFERENCES sgk_faturalari(id) ON DELETE CASCADE,
      recete_no TEXT NOT NULL,
      tutar_kurus INTEGER,
      UNIQUE (fatura_id, recete_no)
    );
    CREATE TABLE IF NOT EXISTS sgk_kesintileri (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
      fatura_id INTEGER NOT NULL REFERENCES sgk_faturalari(id) ON DELETE CASCADE,
      tur TEXT NOT NULL,
      neden TEXT,
      tutar_kurus INTEGER NOT NULL CHECK (tutar_kurus <> 0),
      tarih TEXT NOT NULL,
      recete_no TEXT,
      ters_kesinti_id INTEGER REFERENCES sgk_kesintileri(id) ON DELETE CASCADE,
      itiraz TEXT NOT NULL DEFAULT 'yok' CHECK (itiraz IN ('yok', 'edildi', 'kabul', 'ret')),
      itiraz_tarihi TEXT,
      itiraz_sonuc_tarihi TEXT,
      itiraz_notu TEXT,
      kabul_kurus INTEGER NOT NULL DEFAULT 0,
      kaynak TEXT NOT NULL DEFAULT 'elle' CHECK (kaynak IN ('elle', 'medula')),
      anahtar TEXT,
      surum INTEGER NOT NULL DEFAULT 1,
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      olusturma TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sgk_kesintileri_fatura ON sgk_kesintileri (fatura_id);
    CREATE INDEX IF NOT EXISTS idx_sgk_kesintileri_tarih ON sgk_kesintileri (sube_id, tarih);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sgk_kesintileri_ters ON sgk_kesintileri (ters_kesinti_id) WHERE ters_kesinti_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS sgk_odemeleri (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
      tarih TEXT NOT NULL,
      tutar_kurus INTEGER NOT NULL,
      yontem TEXT NOT NULL DEFAULT 'banka' CHECK (yontem IN ('banka', 'mahsup', 'diger')),
      referans TEXT,
      aciklama TEXT,
      ters_odeme_id INTEGER REFERENCES sgk_odemeleri(id) ON DELETE CASCADE,
      banka_hareket_id INTEGER,
      istek_anahtari TEXT,
      istek_ozeti TEXT,
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      olusturma TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sgk_odemeleri_tarih ON sgk_odemeleri (sube_id, tarih);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sgk_odemeleri_ters ON sgk_odemeleri (ters_odeme_id) WHERE ters_odeme_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sgk_odemeleri_istek ON sgk_odemeleri (sube_id, istek_anahtari) WHERE istek_anahtari IS NOT NULL;
    CREATE TABLE IF NOT EXISTS sgk_odeme_dagitimlari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
      odeme_id INTEGER NOT NULL REFERENCES sgk_odemeleri(id) ON DELETE CASCADE,
      fatura_id INTEGER NOT NULL REFERENCES sgk_faturalari(id) ON DELETE CASCADE,
      kesinti_id INTEGER REFERENCES sgk_kesintileri(id) ON DELETE CASCADE,
      tutar_kurus INTEGER NOT NULL CHECK (tutar_kurus <> 0),
      olusturma TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sgk_dagitim_fatura ON sgk_odeme_dagitimlari (fatura_id);
    CREATE INDEX IF NOT EXISTS idx_sgk_dagitim_odeme ON sgk_odeme_dagitimlari (odeme_id);
    CREATE TABLE IF NOT EXISTS sgk_emekli_katilim (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
      donem TEXT NOT NULL,
      gereken_kurus INTEGER NOT NULL,
      yatirilan_kurus INTEGER,
      guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (sube_id, donem)
    );
    CREATE TABLE IF NOT EXISTS sgk_sayfa_eslemeleri (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
      imza TEXT NOT NULL,
      esleme TEXT NOT NULL,
      guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (sube_id, imza)
    );
    -- SEMA_SURUMU 30: reçetenin SGK grubunu eczacı elle seçtiyse burada durur; satır yoksa grup otomatiktir
    CREATE TABLE IF NOT EXISTS sgk_recete_gruplari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
      recete_no TEXT NOT NULL,
      grup TEXT NOT NULL,
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (sube_id, recete_no)
    );
  `);
}

module.exports = { kur, SGK_ALACAK_TABLOLARI };
