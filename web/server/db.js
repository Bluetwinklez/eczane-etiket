const { sqlKatalogMetni, sqlTurkceKucuk } = require('./aramaMetni');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { isletmeAyariniCoz } = require('./ayarDenetimi');
const icIslem = require('./icIslem');

const fs = require('node:fs');

const dbPath = process.env.ECZANEM_DB_PATH || path.join(__dirname, '..', 'data', 'eczane.db');
if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const baseDb = new DatabaseSync(dbPath);
const { AsyncLocalStorage } = require('node:async_hooks');
const dbContext = new AsyncLocalStorage();
const ayarIstekBaglami = new AsyncLocalStorage();
const db = new Proxy(baseDb, { get(target, key) {
  const current = dbContext.getStore() || target;
  if (icIslem.acikMi()) {
    if (key === 'exec') return (sql) => icIslem.exec(current, sql);
    if (key === 'isTransaction') return icIslem.icIslemAcikMi(current);
  }
  const value = current[key];
  return typeof value === 'function' ? value.bind(current) : value;
} });

// Sema surumu: tablo, sutun, dizin, gorunum, tetikleyici veya baslangic verisi degistiginde artirilir.
// Mevcut veritabani ayni surumdeyse her acilista yuzlerce DDL ve tablo taramasi tekrarlanmaz.
const SEMA_SURUMU = 47;
// WAL dosyası denetim noktasından sonra en çok 16 MiB'a kısaltılır (yalnız dosya veritabanında).
if (dbPath !== ':memory:') baseDb.exec('PRAGMA journal_size_limit = 16777216');

// busy_timeout: veri tasima isci ipligi ya da yedekleme yazarken kasadaki satis aninda "database is locked"
// hatasi almasin, kilit birakilana kadar (en cok 5 sn) beklesin
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
`);

// Yalnızca güvenli olduğu bilinen alanların değerleri kayda girer.
const KAYDA_ACIK_AYARLAR = new Map([
  ['isletme_ayarlari', isletmeAyariniCoz],
  ['yedek_belgeler_dahil', (v) => v === '1'],
  ['yonetici_iki_adim_zorunlu', (v) => v === '1'],
  ['https_yonlendirme', (v) => require('./tls').YONLENDIRME_MODLARI.includes(v) ? v : 'yerel'],
  ['kvkk_saklama_yili', (v) => /^\d{1,3}$/.test(v) && Number(v) <= 100 ? Number(v) : null],
  ['donem_kilidi', (v) => require('./zaman').GUN_DENETIMI.test(v) ? v : null],
  ['guncelleme_otomatik', (v) => require('./guncellemeServisi').otomatikAyarCoz(v)]
]);
// Şube anahtarlı ayarlar: faturaları yapay zekâ ile okuma kalıcı izni (faturaYzIzni.js) ve asistanın serbest sohbeti
// (asistan/izinler.js); kayda yalnız açık/kapalı girer
const KAYDA_ACIK_ONEKLI = [
  // Asistanın yetkisi: 'tam', 'kucuk' ya da 'sor'
  [/^asistan_kucuk_duzeltme:\d+$/, (v) => {
    try {
      const { mod, acik } = JSON.parse(v);
      return ['tam', 'kucuk', 'sor'].includes(mod) ? mod : acik === true ? 'kucuk' : 'sor';
    } catch {
      return null;
    }
  }],
  [/^(?:fatura_yz_kalici_izin|asistan_serbest_sohbet):\d+$/, (v) => {
    try {
      return JSON.parse(v)?.acik === true;
    } catch {
      return false;
    }
  }]
];

// Ayarlar tablosu arka plan işlerinin durumunu da tutar.
const ISLETIM_DURUMU = /^(?:katalog_(?:seri|geri_yukleniyor)$|son_(?:otomatik_yedek|yedek_dogrulama|yedek_hatasi|yedek_eksik)$|guncelleme_(?:bekleyen|gecmisi)$|gelen_fatura_eposta_durum:|kamu:medula-(?:hata|son|dun|karar|takip|gunler|is):|medula_kopru:)/;

function ayarOku(anahtar) {
  const row = db.prepare('SELECT deger FROM ayarlar WHERE anahtar = ?').get(anahtar);
  return row ? row.deger : null;
}

// Yerel izleme kayıtları JSON yedeğinden bağımsızdır. Katalog serisi, geri
// yüklemede yeniden kullanılan şube, fatura ve kullanıcı kimliklerini ayırır.
function ekstreIzlemeDeposu(subeId) {
  const onEk = `depo_ekstre_uyusmazlik:${ayarOku('katalog_seri')}:${subeId}:`;
  return {
    listele(onceki) {
      return db.prepare('SELECT deger FROM ayarlar WHERE anahtar >= ? AND anahtar < ? ORDER BY anahtar DESC LIMIT 100')
        .all(onEk, onEk + onceki).map(({ deger }) => JSON.parse(deger));
    },
    getir(id) {
      return JSON.parse(ayarOku(onEk + id));
    },
    kaydet(kayit) {
      return db.prepare('INSERT INTO ayarlar (anahtar, deger) VALUES (?, ?) ON CONFLICT (anahtar) DO NOTHING')
        .run(onEk + kayit.id, JSON.stringify(kayit)).changes > 0;
    },
    guncelle(kayit, oncekiRevizyon) {
      return db.prepare("UPDATE ayarlar SET deger = ? WHERE anahtar = ? AND json_extract(deger, '$.revizyon') = ?")
        .run(JSON.stringify(kayit), onEk + kayit.id, oncekiRevizyon).changes > 0;
    }
  };
}

function ayarYaz(anahtar, deger) {
  const yaz = db.prepare(
    'INSERT INTO ayarlar (anahtar, deger) VALUES (?, ?) ON CONFLICT(anahtar) DO UPDATE SET deger = excluded.deger'
  );
  const baglam = ayarIstekBaglami.getStore();
  const req = baglam?.req;
  if (!req?.user || req.res.writableEnded || ISLETIM_DURUMU.test(anahtar)) {
    yaz.run(anahtar, deger);
    return;
  }

  baglam.ayarYazildi = true;
  db.exec('SAVEPOINT ayar_yaz');
  try {
    const eski = ayarOku(anahtar);
    yaz.run(anahtar, deger);
    const yeni = ayarOku(anahtar);
    const acikDeger = KAYDA_ACIK_AYARLAR.get(anahtar) || KAYDA_ACIK_ONEKLI.find(([desen]) => desen.test(anahtar))?.[1];
    // Fatura okuma ayarının kaydı yokken karşılığı açıktır (faturaYzIzni.js)
    const detay = acikDeger ? { once: eski === null && anahtar.startsWith('fatura_yz_kalici_izin:') ? true : acikDeger(eski), sonra: acikDeger(yeni) } : { degisiklik: 'değiştirildi' };
    if (eski !== yeni && (!acikDeger || JSON.stringify(detay.once) !== JSON.stringify(detay.sonra))) {
      db.prepare(`INSERT INTO islem_kayitlari
        (kullanici_id, kullanici_adi, sube_id, yontem, yol, kaynak, kayit_id, durum_kodu, detay, ip)
        VALUES (?, ?, ?, ?, ?, 'ayar_degisikligi', ?, 200, ?, ?)`)
        .run(req.user.id, req.user.kullanici_adi, req.user.sube_id, req.method,
          req.originalUrl.split('?')[0].slice(0, 300), anahtar, JSON.stringify(detay), req.ip);
    }
    db.exec('RELEASE ayar_yaz');
  } catch (err) {
    db.exec('ROLLBACK TO ayar_yaz; RELEASE ayar_yaz');
    throw err;
  }
}

function hashPassword(plain, salt) {
  if (salt === undefined) {
    // İlk kurulumda varsayılan hesapların özetleri işçide önceden hesaplanmış olabilir (sifreOnHesap.js).
    const hazir = require('./sifreOnHesap').al(plain);
    if (hazir) return hazir;
    salt = crypto.randomBytes(16).toString('hex');
  }
  const hash = crypto.scryptSync(plain, salt, 64).toString('hex');
  return { hash, salt };
}

function verifyPassword(plain, salt, hash) {
  const check = crypto.scryptSync(plain, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(check, 'hex'), Buffer.from(hash, 'hex'));
}

const KATALOG_FTS_TETIKLEYICILERI = `
  CREATE TRIGGER IF NOT EXISTS ilac_arama_fts_guncelle AFTER UPDATE OF id, arama_metni ON ilaclar
  BEGIN
    DELETE FROM ilac_arama_fts WHERE rowid = old.id;
    INSERT INTO ilac_arama_fts(rowid, metin) SELECT new.id, new.arama_metni WHERE new.arama_metni IS NOT NULL;
  END;
  CREATE TRIGGER IF NOT EXISTS ilac_arama_fts_sil AFTER DELETE ON ilaclar
  BEGIN
    DELETE FROM ilac_arama_fts WHERE rowid = old.id;
  END;
`;

function ilacAramaFtsKur() {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'ilac_arama_fts'").get()) {
    const ic = () => {
      db.exec(`
        CREATE VIRTUAL TABLE ilac_arama_fts USING fts5(metin, tokenize = 'trigram case_sensitive 1');
        INSERT INTO ilac_arama_fts(rowid, metin) SELECT id, arama_metni FROM ilaclar WHERE arama_metni IS NOT NULL;
        ${KATALOG_FTS_TETIKLEYICILERI}
      `);
    };
    if (db.isTransaction) {
      ic();
    } else {
      db.exec('BEGIN IMMEDIATE');
      try {
        ic();
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }
  } else {
    const { n } = db.prepare(
      "SELECT COUNT(*) AS n FROM sqlite_schema WHERE type = 'trigger' AND name IN ('ilac_arama_fts_guncelle', 'ilac_arama_fts_sil')"
    ).get();
    if (n < 2) db.exec(KATALOG_FTS_TETIKLEYICILERI);
  }
}

function siparisCheckGocunuYap() {
  const siparisSemasi = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'siparisler'").get()?.sql;
  if (!siparisSemasi || siparisSemasi.includes("'kismi_teslim'")) return;
  const sira = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'siparisler'").get()?.seq ?? 0;
  db.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;');
  try {
    db.exec(siparisSemasi.replace('CREATE TABLE siparisler', 'CREATE TABLE siparisler_yeni')
      .replace("'gonderildi', 'teslim_alindi'", "'gonderildi', 'kismi_teslim'"));
    db.exec('INSERT INTO siparisler_yeni SELECT * FROM siparisler; DROP TABLE siparisler; ALTER TABLE siparisler_yeni RENAME TO siparisler;');
    if (sira) {
      db.prepare("DELETE FROM sqlite_sequence WHERE name = 'siparisler'").run();
      db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('siparisler', ?)").run(sira);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

function sayimBolumleriCheckGocunuYap() {
  const sema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sayim_bolumleri'").get()?.sql;
  if (!sema || sema.includes("'atanmis'")) return;
  const sira = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'sayim_bolumleri'").get()?.seq ?? 0;
  db.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;');
  try {
    db.exec(sema.replace(/^CREATE TABLE "?sayim_bolumleri"?\s*\(/i, 'CREATE TABLE sayim_bolumleri_yeni (')
      .replace("('acik', 'duraklatildi', 'bitti')", "('atanmis', 'acik', 'duraklatildi', 'bitti', 'iptal', 'cevrimdisi_bekleyen')"));
    db.exec('INSERT INTO sayim_bolumleri_yeni SELECT * FROM sayim_bolumleri; DROP TABLE sayim_bolumleri; ALTER TABLE sayim_bolumleri_yeni RENAME TO sayim_bolumleri;');
    if (sira) {
      db.prepare("DELETE FROM sqlite_sequence WHERE name = 'sayim_bolumleri'").run();
      db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('sayim_bolumleri', ?)").run(sira);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

// SEMA_SURUMU 26: bildirim cihazlarına Android eklenir (CHECK değiştiği için tablo yeniden kurulur).
function bildirimCihaziCheckGocunuYap() {
  const sema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'bildirim_cihazlari'").get()?.sql;
  if (!sema || sema.includes("'android'")) return;
  const sira = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'bildirim_cihazlari'").get()?.seq ?? 0;
  db.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;');
  try {
    db.exec(sema.replace(/^CREATE TABLE "?bildirim_cihazlari"?\s*\(/i, 'CREATE TABLE bildirim_cihazlari_yeni (')
      .replace("platform IN ('ios')", "platform IN ('ios', 'android')"));
    db.exec('INSERT INTO bildirim_cihazlari_yeni SELECT * FROM bildirim_cihazlari; DROP TABLE bildirim_cihazlari; ALTER TABLE bildirim_cihazlari_yeni RENAME TO bildirim_cihazlari;');
    if (sira) {
      db.prepare("DELETE FROM sqlite_sequence WHERE name = 'bildirim_cihazlari'").run();
      db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('bildirim_cihazlari', ?)").run(sira);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

// Eşleştirme profiline geçmiş satış türü (sürüm 38). Tabloya bağlı başka tablo yoktur; semaKur işlemi içinde kurulur.
function veriProfiliCheckGocunuYap() {
  const sema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'veri_tasima_profilleri'").get()?.sql;
  if (!sema || sema.includes("'gecmis_satis'")) return;
  db.exec(sema.replace(/^CREATE TABLE "?veri_tasima_profilleri"?\s*\(/i, 'CREATE TABLE veri_tasima_profilleri_yeni (')
    .replace("'tedarikci')", "'tedarikci', 'gecmis_satis')"));
  db.exec('INSERT INTO veri_tasima_profilleri_yeni SELECT * FROM veri_tasima_profilleri; DROP TABLE veri_tasima_profilleri; ALTER TABLE veri_tasima_profilleri_yeni RENAME TO veri_tasima_profilleri;');
}

// Sürüm 35'ten önceki depoya iadelerin hesap satırı yalnız açıklamadaki iade numarasıyla bulunur; bağ bir kez kurulur
// (göçte ve eski yedek geri yüklenince). Hesap satırına dokunulmaz.
function depoIadeCariBagiKur() {
  db.exec(`UPDATE depo_iadeleri SET cari_hareket_id = (
      SELECT MAX(h.id) FROM tedarikci_hareketleri h
      WHERE h.sube_id = depo_iadeleri.sube_id AND h.tedarikci_id = depo_iadeleri.tedarikci_id AND h.tip = 'odeme' AND h.odeme_sekli = 'iade'
        AND h.aciklama = 'Miadı yaklaşan ürün iadesi #' || depo_iadeleri.id AND ABS(h.tutar - depo_iadeleri.toplam) < 0.005)
    WHERE cari_hareket_id IS NULL AND tedarikci_id IS NOT NULL AND toplam > 0`);
}

function semaKur() {
  const tabloKolonlari = new Map();
  function sutunEkleGerekirse(tablo, sutun, tanim) {
    let kolonlar = tabloKolonlari.get(tablo);
    if (!kolonlar) {
      kolonlar = new Set(db.prepare(`PRAGMA table_info(${tablo})`).all().map((k) => k.name));
      tabloKolonlari.set(tablo, kolonlar);
    }
    if (!kolonlar.has(sutun)) {
      db.exec(`ALTER TABLE ${tablo} ADD COLUMN ${sutun} ${tanim}`);
      kolonlar.add(sutun);
    }
  }

db.exec(`
  CREATE TABLE IF NOT EXISTS subeler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ad TEXT NOT NULL,
    adres TEXT,
    telefon TEXT,
    olusturma_tarihi TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS kullanicilar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kullanici_adi TEXT NOT NULL UNIQUE,
    sifre_hash TEXT NOT NULL,
    sifre_salt TEXT NOT NULL,
    ad_soyad TEXT NOT NULL,
    rol TEXT NOT NULL CHECK (rol IN ('admin', 'eczaci', 'kasiyer')),
    sube_id INTEGER REFERENCES subeler(id) ON DELETE SET NULL,
    aktif INTEGER NOT NULL DEFAULT 1,
    olusturma_tarihi TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS ilaclar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ad TEXT NOT NULL,
    barkod TEXT UNIQUE,
    kategori TEXT,
    uretici TEXT,
    receteli INTEGER NOT NULL DEFAULT 0,
    kritik_stok INTEGER NOT NULL DEFAULT 10,
    alis_fiyati REAL NOT NULL DEFAULT 0,
    satis_fiyati REAL NOT NULL DEFAULT 0,
    skt TEXT,
    olusturma_tarihi TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS ilac_stok (
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    stok INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (ilac_id, sube_id)
  );

  CREATE TABLE IF NOT EXISTS fiyat_gecmisi (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
    eski_fiyat REAL NOT NULL,
    yeni_fiyat REAL NOT NULL,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS stok_hareketleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    tip TEXT NOT NULL CHECK (tip IN ('giris', 'cikis')),
    adet INTEGER NOT NULL,
    aciklama TEXT,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS musteri_gruplari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    ad TEXT NOT NULL,
    tur TEXT NOT NULL CHECK (tur IN ('aile', 'kurum')),
    "limit" REAL,
    UNIQUE (sube_id, tur, ad)
  );

  CREATE TABLE IF NOT EXISTS musteriler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ad_soyad TEXT NOT NULL,
    telefon TEXT,
    email TEXT,
    tc_no TEXT,
    adres TEXT,
    olusturma_tarihi TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS tedarikciler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    firma_adi TEXT NOT NULL,
    yetkili TEXT,
    telefon TEXT,
    email TEXT,
    olusturma_tarihi TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS satislar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    musteri_id INTEGER REFERENCES musteriler(id) ON DELETE SET NULL,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    ara_toplam REAL NOT NULL DEFAULT 0,
    indirim_tutari REAL NOT NULL DEFAULT 0,
    toplam_tutar REAL NOT NULL DEFAULT 0,
    odeme_tipi TEXT NOT NULL DEFAULT 'nakit',
    sgk_recete INTEGER NOT NULL DEFAULT 0,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS satis_kalemleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    satis_id INTEGER NOT NULL REFERENCES satislar(id) ON DELETE CASCADE,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id),
    ilac_adi TEXT NOT NULL,
    adet INTEGER NOT NULL,
    birim_fiyat REAL NOT NULL,
    alis_fiyati REAL NOT NULL DEFAULT 0,
    ara_toplam REAL NOT NULL
  );

  CREATE TABLE IF NOT EXISTS bildirimler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    musteri_id INTEGER REFERENCES musteriler(id) ON DELETE CASCADE,
    kanal TEXT NOT NULL CHECK (kanal IN ('email', 'sms')),
    mesaj TEXT NOT NULL,
    durum TEXT NOT NULL DEFAULT 'bekliyor' CHECK (durum IN ('bekliyor', 'gonderildi', 'simule', 'hata')),
    hata_mesaji TEXT,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS kasa_kapanislari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    tarih TEXT NOT NULL,
    nakit_sistem REAL NOT NULL DEFAULT 0,
    kart_sistem REAL NOT NULL DEFAULT 0,
    sgk_sistem REAL NOT NULL DEFAULT 0,
    toplam_sistem REAL NOT NULL DEFAULT 0,
    nakit_sayilan REAL NOT NULL DEFAULT 0,
    fark REAL NOT NULL DEFAULT 0,
    not_metni TEXT,
    olusturma_tarihi TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (sube_id, tarih)
  );

  CREATE TABLE IF NOT EXISTS giderler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    kategori TEXT NOT NULL CHECK (kategori IN ('kira', 'fatura', 'maas', 'vergi', 'tedarik', 'diger')),
    aciklama TEXT,
    tutar REAL NOT NULL,
    tarih TEXT NOT NULL DEFAULT (date('now')),
    olusturma_tarihi TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS siparisler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tedarikci_id INTEGER NOT NULL REFERENCES tedarikciler(id),
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    durum TEXT NOT NULL DEFAULT 'beklemede' CHECK (durum IN ('beklemede', 'gonderildi', 'kismi_teslim', 'teslim_alindi', 'iptal')),
    notlar TEXT,
    olusturma_tarihi TEXT NOT NULL DEFAULT (datetime('now')),
    teslim_tarihi TEXT
  );

  CREATE TABLE IF NOT EXISTS siparis_kalemleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    siparis_id INTEGER NOT NULL REFERENCES siparisler(id) ON DELETE CASCADE,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id),
    ilac_adi TEXT NOT NULL,
    istenen_adet INTEGER NOT NULL,
    tahmini_birim_fiyat REAL NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS gorevler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    baslik TEXT NOT NULL,
    aciklama TEXT,
    atanan_kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    olusturan_kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    oncelik TEXT NOT NULL DEFAULT 'orta' CHECK (oncelik IN ('dusuk', 'orta', 'yuksek')),
    durum TEXT NOT NULL DEFAULT 'bekliyor' CHECK (durum IN ('bekliyor', 'tamamlandi')),
    olusturma_tarihi TEXT NOT NULL DEFAULT (datetime('now')),
    tamamlanma_tarihi TEXT
  );

  CREATE TABLE IF NOT EXISTS nobetler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    tarih TEXT NOT NULL,
    notlar TEXT,
    UNIQUE (sube_id, tarih)
  );
`);

// sutunEkleGerekirse semaKur icinde tanimlidir.

sutunEkleGerekirse('satislar', 'okc_fis_no', 'TEXT');
db.exec(`
CREATE TABLE IF NOT EXISTS okc_islemleri (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sube_id INTEGER NOT NULL REFERENCES subeler(id),
  satis_id INTEGER NOT NULL REFERENCES satislar(id),
  anahtar TEXT NOT NULL,
  terminal TEXT NOT NULL,
  servis TEXT NOT NULL,
  toplam_kurus INTEGER NOT NULL,
  durum TEXT NOT NULL CHECK (durum IN ('gonderiliyor', 'belirsiz', 'onaylandi', 'reddedildi')),
  fis_no TEXT,
  zaman TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (sube_id, anahtar),
  UNIQUE (satis_id)
);
`);
sutunEkleGerekirse('satislar', 'ara_toplam', 'REAL NOT NULL DEFAULT 0');
sutunEkleGerekirse('satislar', 'indirim_tutari', 'REAL NOT NULL DEFAULT 0');
sutunEkleGerekirse('musteriler', 'grup_id', 'INTEGER REFERENCES musteri_gruplari(id) ON DELETE SET NULL');
db.exec('CREATE INDEX IF NOT EXISTS idx_musteriler_grup ON musteriler(grup_id)');
sutunEkleGerekirse('musteriler', 'saglik_notu', 'TEXT');
sutunEkleGerekirse('kullanicilar', 'sifre_degistirilmeli', 'INTEGER NOT NULL DEFAULT 0');
sutunEkleGerekirse('kullanicilar', 'yetki_surumu', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`
  CREATE TRIGGER IF NOT EXISTS trg_kullanici_yetki_surumu
  AFTER UPDATE OF rol, sube_id, aktif, sifre_hash ON kullanicilar
  WHEN OLD.rol IS NOT NEW.rol OR OLD.sube_id IS NOT NEW.sube_id
    OR OLD.aktif IS NOT NEW.aktif OR OLD.sifre_hash IS NOT NEW.sifre_hash
  BEGIN
    UPDATE kullanicilar SET yetki_surumu = OLD.yetki_surumu + 1 WHERE id = NEW.id;
  END;
`);
// Iki adimli dogrulama (TOTP): sir ve tek kullanimlik yedek kod ozetleri
sutunEkleGerekirse('kullanicilar', 'totp_sirri', 'TEXT');
sutunEkleGerekirse('kullanicilar', 'totp_aktif', 'INTEGER NOT NULL DEFAULT 0');
sutunEkleGerekirse('kullanicilar', 'totp_yedek', 'TEXT');
sutunEkleGerekirse('kullanicilar', 'totp_son_adim', 'INTEGER');
sutunEkleGerekirse('ilaclar', 'urun_tipi', "TEXT NOT NULL DEFAULT 'ilac'");

db.exec(`
  CREATE TABLE IF NOT EXISTS ayarlar (
    anahtar TEXT PRIMARY KEY,
    deger TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS oturumlar (
    sid TEXT PRIMARY KEY,
    veri TEXT NOT NULL,
    bitis INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS islem_kayitlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tarih TEXT NOT NULL DEFAULT (datetime('now')),
    kullanici_id INTEGER,
    kullanici_adi TEXT,
    sube_id INTEGER,
    yontem TEXT NOT NULL,
    yol TEXT NOT NULL,
    kaynak TEXT,
    kayit_id TEXT,
    durum_kodu INTEGER NOT NULL,
    detay TEXT,
    ip TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_islem_kayitlari_tarih ON islem_kayitlari (tarih);
  -- Ana sayfa, raporlar ve stok tahminleri bu kolonlarla arar; indekssiz tum tablo taranirdi
  CREATE INDEX IF NOT EXISTS idx_satislar_sube_tarih ON satislar (sube_id, tarih);
  CREATE INDEX IF NOT EXISTS idx_satislar_musteri ON satislar (musteri_id);
  CREATE INDEX IF NOT EXISTS idx_satis_kalemleri_satis ON satis_kalemleri (satis_id);
  CREATE INDEX IF NOT EXISTS idx_satis_kalemleri_ilac ON satis_kalemleri (ilac_id);
  CREATE INDEX IF NOT EXISTS idx_satis_kalemleri_satis_ilac ON satis_kalemleri (satis_id, ilac_id);
  CREATE INDEX IF NOT EXISTS idx_stok_hareketleri_ilac ON stok_hareketleri (ilac_id, sube_id);

  -- Parti/lot bazli stok: ilac_stok.stok toplam miktari tutar, partiler bu
  -- miktarin hangi SKT'li lotlardan olustugunu gosterir (toplamlar esit tutulur).
  CREATE TABLE IF NOT EXISTS ilac_partileri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    parti_no TEXT,
    skt TEXT,
    giris_miktari INTEGER NOT NULL,
    miktar INTEGER NOT NULL,
    kaynak TEXT,
    giris_tarihi TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_ilac_partileri_ilac_sube ON ilac_partileri (ilac_id, sube_id);
  CREATE INDEX IF NOT EXISTS idx_ilac_partileri_ilac_sube_skt ON ilac_partileri (ilac_id, sube_id, skt);
  CREATE INDEX IF NOT EXISTS idx_ilac_stok_sube_ilac ON ilac_stok (sube_id, ilac_id);
  CREATE INDEX IF NOT EXISTS idx_ilaclar_ad_nocase ON ilaclar (ad COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_fiyat_gecmisi_ilac_tarih ON fiyat_gecmisi (ilac_id, tarih);

  CREATE TABLE IF NOT EXISTS satis_kalemi_partileri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    satis_kalem_id INTEGER NOT NULL REFERENCES satis_kalemleri(id) ON DELETE CASCADE,
    parti_id INTEGER REFERENCES ilac_partileri(id) ON DELETE SET NULL,
    adet INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_satis_kalemi_partileri_kalem ON satis_kalemi_partileri (satis_kalem_id);

  -- Kampanyalar: yuzde indirim veya "X al Y ode"; urun, kategori, urun tipi
  -- ya da tum (recetesiz) urunler icin tanimlanabilir.
  CREATE TABLE IF NOT EXISTS kampanyalar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ad TEXT NOT NULL,
    tip TEXT NOT NULL CHECK (tip IN ('yuzde', 'x_al_y_ode')),
    hedef_tip TEXT NOT NULL CHECK (hedef_tip IN ('tumu', 'urun', 'kategori', 'urun_tipi')),
    hedef_deger TEXT,
    indirim_yuzdesi REAL,
    al_adet INTEGER,
    ode_adet INTEGER,
    baslangic TEXT,
    bitis TEXT,
    aktif INTEGER NOT NULL DEFAULT 1,
    olusturma_tarihi TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

sutunEkleGerekirse('kampanyalar', 'skt_tarihi', 'TEXT');
sutunEkleGerekirse('kampanyalar', 'skt_sube_id', 'INTEGER');
sutunEkleGerekirse('satis_kalemleri', 'kalem_indirimi', 'REAL NOT NULL DEFAULT 0');
sutunEkleGerekirse('satis_kalemleri', 'kampanya_id', 'INTEGER');
sutunEkleGerekirse('satis_kalemleri', 'kampanya_adi', 'TEXT');
sutunEkleGerekirse('satislar', 'kampanya_indirimi', 'REAL NOT NULL DEFAULT 0');
sutunEkleGerekirse('musteriler', 'veresiye_limiti', 'REAL');
sutunEkleGerekirse('kasa_kapanislari', 'veresiye_sistem', 'REAL NOT NULL DEFAULT 0');
sutunEkleGerekirse('kasa_kapanislari', 'tahsilat_sistem', 'REAL NOT NULL DEFAULT 0');

// Veresiye (cari hesap) defteri: borc = veresiye satis, tahsilat = musteriden
// alinan odeme, iade = veresiye satisin iadesi. Bakiye = borc - tahsilat - iade.
db.exec(`
  CREATE TABLE IF NOT EXISTS cari_hareketler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    musteri_id INTEGER NOT NULL REFERENCES musteriler(id) ON DELETE CASCADE,
    sube_id INTEGER REFERENCES subeler(id),
    tip TEXT NOT NULL CHECK (tip IN ('borc', 'tahsilat', 'iade')),
    tutar REAL NOT NULL CHECK (tutar > 0),
    satis_id INTEGER REFERENCES satislar(id) ON DELETE SET NULL,
    odeme_tipi TEXT,
    aciklama TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_cari_hareketler_musteri ON cari_hareketler (musteri_id);

  -- Satis iadeleri: iade tutari kalemin net tutarindan (kampanya ve satis
  -- geneli indirim dusulmus) adet oraninda hesaplanir.
  CREATE TABLE IF NOT EXISTS iadeler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    satis_id INTEGER NOT NULL REFERENCES satislar(id),
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    toplam_tutar REAL NOT NULL,
    odeme_tipi TEXT NOT NULL,
    stoga_alindi INTEGER NOT NULL DEFAULT 1,
    neden TEXT,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_iadeler_satis ON iadeler (satis_id);
  CREATE INDEX IF NOT EXISTS idx_iadeler_sube_tarih ON iadeler (sube_id, tarih);

  CREATE TABLE IF NOT EXISTS iade_kalemleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    iade_id INTEGER NOT NULL REFERENCES iadeler(id) ON DELETE CASCADE,
    satis_kalem_id INTEGER NOT NULL REFERENCES satis_kalemleri(id),
    ilac_id INTEGER NOT NULL,
    ilac_adi TEXT NOT NULL,
    adet INTEGER NOT NULL,
    tutar REAL NOT NULL,
    alis_fiyati REAL NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_iade_kalemleri_kalem ON iade_kalemleri (satis_kalem_id);
  CREATE INDEX IF NOT EXISTS idx_iade_kalemleri_iade ON iade_kalemleri (iade_id);
`);

sutunEkleGerekirse('satis_kalemi_partileri', 'iade_edilen', 'INTEGER NOT NULL DEFAULT 0');
sutunEkleGerekirse('cari_hareketler', 'tahsilat_istek_id', 'TEXT');
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_cari_tahsilat_istek ON cari_hareketler (sube_id, tahsilat_istek_id)
  WHERE tahsilat_istek_id IS NOT NULL;
`);
// Tahsilatı geri alma (SEMA_SURUMU 31): ters satır geri aldığı tahsilatı gösterir (tahsilat bir kez geri alınır);
// ortak hesap tahsilatının üyelere bölünen satırları aynı toplu_tahsilat_no'yu (ilk satırın id'si) taşır
sutunEkleGerekirse('cari_hareketler', 'ters_hareket_id', 'INTEGER REFERENCES cari_hareketler(id) ON DELETE CASCADE');
sutunEkleGerekirse('cari_hareketler', 'toplu_tahsilat_no', 'INTEGER');
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_cari_ters_hareket ON cari_hareketler (ters_hareket_id) WHERE ters_hareket_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_cari_toplu_tahsilat ON cari_hareketler (toplu_tahsilat_no) WHERE toplu_tahsilat_no IS NOT NULL;
`);
sutunEkleGerekirse('kasa_kapanislari', 'iade_sistem', 'REAL NOT NULL DEFAULT 0');
sutunEkleGerekirse('ilaclar', 'etken_madde', 'TEXT');
// Bir kutunun kac gun yettigi (kronik ilaclar icin bitis hatirlatmasi); bos = takip edilmez
sutunEkleGerekirse('ilaclar', 'kutu_gun', 'INTEGER');
sutunEkleGerekirse('satislar', 'puan_indirimi', 'REAL NOT NULL DEFAULT 0');
sutunEkleGerekirse('satislar', 'kullanilan_puan', 'INTEGER NOT NULL DEFAULT 0');
sutunEkleGerekirse('satislar', 'kazanilan_puan', 'INTEGER NOT NULL DEFAULT 0');
// Recete bilgisi (satisa bagli) ve ilacin gerektirdigi recete turu
sutunEkleGerekirse('satislar', 'yerel_aktarim_id', 'TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_satis_yerel_aktarim ON satislar(yerel_aktarim_id) WHERE yerel_aktarim_id IS NOT NULL');
sutunEkleGerekirse('satislar', 'recete_no', 'TEXT');
sutunEkleGerekirse('satislar', 'recete_turu', 'TEXT');
sutunEkleGerekirse('satislar', 'recete_tarihi', 'TEXT');
sutunEkleGerekirse('satislar', 'doktor_adi', 'TEXT');
sutunEkleGerekirse('satislar', 'hasta_tc', 'TEXT');
// null: normal; 'kirmizi' / 'yesil': kontrollu (defter tutulur); 'mor' / 'turuncu': ozel receteli
sutunEkleGerekirse('ilaclar', 'recete_turu', 'TEXT');
// Satista girilen kullanim talimati (orn. 'Gunde 2x1 tok') - hasta kullanim karti icin
sutunEkleGerekirse('satis_kalemleri', 'kullanim', 'TEXT');
// Kalem kasadaki bir oneriden (rehber 'birlikte onerin', SKT onceligi) mi eklendi: personel performansinda olculur
sutunEkleGerekirse('satis_kalemleri', 'oneri', 'INTEGER NOT NULL DEFAULT 0');
// SEMA_SURUMU 44: urun satildigi anda receteli miydi (puan kazandirmaz); iade puani buna gore geri alir. NULL = eski satis, bilinmiyor
sutunEkleGerekirse('satis_kalemleri', 'satista_receteli', 'INTEGER');
// Ticari elektronik ileti onayi (IYS): toplu kampanya mesajlari yalnizca onayli musterilere
sutunEkleGerekirse('musteriler', 'ileti_izni', 'INTEGER NOT NULL DEFAULT 0');
// Ekip duyuru panosu
db.exec(`
  CREATE TABLE IF NOT EXISTS duyurular (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER REFERENCES subeler(id),
    baslik TEXT NOT NULL,
    metin TEXT,
    onemli INTEGER NOT NULL DEFAULT 0,
    bitis TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id),
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Kasa ve finans: gun ici kasa giris/cikislari, tedarikci cari hesabi
db.exec(`
  CREATE TABLE IF NOT EXISTS kasa_hareketleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    tip TEXT NOT NULL CHECK (tip IN ('giris', 'cikis')),
    tutar REAL NOT NULL,
    aciklama TEXT NOT NULL,
    kullanici_id INTEGER REFERENCES kullanicilar(id),
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS tedarikci_hareketleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tedarikci_id INTEGER NOT NULL REFERENCES tedarikciler(id) ON DELETE CASCADE,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    tip TEXT NOT NULL CHECK (tip IN ('fatura', 'odeme')),
    tutar REAL NOT NULL,
    belge_no TEXT,
    belge_tarihi TEXT,
    vade_tarihi TEXT,
    odeme_sekli TEXT,
    aciklama TEXT,
    mal_kabul_id INTEGER REFERENCES mal_kabulleri(id) ON DELETE SET NULL,
    kullanici_id INTEGER REFERENCES kullanicilar(id),
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_tedarikci_hareketleri ON tedarikci_hareketleri (tedarikci_id, sube_id);
`);
sutunEkleGerekirse('tedarikci_hareketleri', 'tahsis_verisi', 'TEXT');
sutunEkleGerekirse('tedarikci_hareketleri', 'istek_anahtari', 'TEXT');
sutunEkleGerekirse('tedarikci_hareketleri', 'istek_ozeti', 'TEXT');
sutunEkleGerekirse('tedarikci_hareketleri', 'ters_odeme_id', 'INTEGER REFERENCES tedarikci_hareketleri(id)');
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_tedarikci_odeme_istegi
    ON tedarikci_hareketleri(sube_id, tedarikci_id, istek_anahtari) WHERE istek_anahtari IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_tedarikci_ters_odeme
    ON tedarikci_hareketleri(ters_odeme_id) WHERE ters_odeme_id IS NOT NULL;
  -- Mevcut yedek ödeme hareketlerini taşır. Tahsis kayıtları o hareketin parçasıdır.
  CREATE VIEW IF NOT EXISTS tedarikci_odeme_tahsisleri AS
    SELECT o.id AS odeme_id, o.sube_id, o.tedarikci_id,
      json_extract(t.value, '$.fatura_hareket_id') AS fatura_hareket_id,
      json_extract(t.value, '$.tutar_kurus') AS tutar_kurus
    FROM tedarikci_hareketleri o JOIN json_each(o.tahsis_verisi) t;
  CREATE TRIGGER IF NOT EXISTS trg_tedarikci_odeme_tahsis_gecmisi BEFORE DELETE ON tedarikci_hareketleri
  WHEN (SELECT foreign_keys FROM pragma_foreign_keys) = 1 AND (
    OLD.istek_anahtari IS NOT NULL OR EXISTS (
      SELECT 1 FROM tedarikci_odeme_tahsisleri
      WHERE sube_id = OLD.sube_id AND tedarikci_id = OLD.tedarikci_id AND fatura_hareket_id = OLD.id
    )
  )
  BEGIN
    SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed');
  END;
`);
sutunEkleGerekirse('tedarikciler', 'vade_gun', 'INTEGER NOT NULL DEFAULT 30');
sutunEkleGerekirse('siparisler', 'depo_siparis_no', 'TEXT');
// siparisler CHECK gocu semaKur oncesinde siparisCheckGocunuYap() ile yapilir.
if (!db.prepare('PRAGMA table_info(siparis_kalemleri)').all().some((k) => k.name === 'teslim_alinan')) {
  sutunEkleGerekirse('siparis_kalemleri', 'teslim_alinan', 'INTEGER NOT NULL DEFAULT 0');
  db.exec("UPDATE siparis_kalemleri SET teslim_alinan = istenen_adet WHERE siparis_id IN (SELECT id FROM siparisler WHERE durum = 'teslim_alindi')");
}
sutunEkleGerekirse('siparisler', 'kapatma_gerekcesi', 'TEXT');

sutunEkleGerekirse('tedarikciler', 'vergi_no', 'TEXT');
// Kasadan yapılan depo ödemesinin kasa çıkışı (SEMA_SURUMU 39): ödeme geri alınınca çıkış da geri alınır
sutunEkleGerekirse('kasa_hareketleri', 'tedarikci_hareket_id', 'INTEGER REFERENCES tedarikci_hareketleri(id) ON DELETE SET NULL');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_kasa_tedarikci_hareketi ON kasa_hareketleri(tedarikci_hareket_id) WHERE tedarikci_hareket_id IS NOT NULL');
// "Kasadan ödendi" denen giderin kasa çıkışı (SEMA_SURUMU 46): gider düzeltilir ya da silinirken çıkış da değişir
sutunEkleGerekirse('kasa_hareketleri', 'gider_id', 'INTEGER REFERENCES giderler(id) ON DELETE SET NULL');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_kasa_gider ON kasa_hareketleri(gider_id) WHERE gider_id IS NOT NULL');
sutunEkleGerekirse('kasa_kapanislari', 'kasa_giris_sistem', 'REAL NOT NULL DEFAULT 0');
sutunEkleGerekirse('kasa_kapanislari', 'kasa_cikis_sistem', 'REAL NOT NULL DEFAULT 0');
// Kapanıştan sonraki işlemler (SEMA_SURUMU 36): kapanış anındaki son kayıt kimlikleri (NULL = eski kapanış, saat
// kullanılır) ve önceki kapanıştan sonra kasaya giren, bu kapanışta beklenen nakde eklenen tutar
sutunEkleGerekirse('kasa_kapanislari', 'devir_nakit_sistem', 'REAL NOT NULL DEFAULT 0');
sutunEkleGerekirse('kasa_kapanislari', 'son_satis_id', 'INTEGER');
sutunEkleGerekirse('kasa_kapanislari', 'son_iade_id', 'INTEGER');
sutunEkleGerekirse('kasa_kapanislari', 'son_cari_id', 'INTEGER');

// Kalite: geri cagirma, imha tutanagi, soguk zincir sicaklik defteri
db.exec(`
  CREATE TABLE IF NOT EXISTS geri_cagirmalar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id),
    parti_no TEXT NOT NULL,
    aciklama TEXT,
    stoktan_cekilen INTEGER NOT NULL DEFAULT 0,
    etkilenen_satis INTEGER NOT NULL DEFAULT 0,
    kullanici_id INTEGER REFERENCES kullanicilar(id),
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS imhalar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    yontem TEXT NOT NULL,
    tanik TEXT,
    aciklama TEXT,
    toplam_adet INTEGER NOT NULL DEFAULT 0,
    toplam_maliyet REAL NOT NULL DEFAULT 0,
    kullanici_id INTEGER REFERENCES kullanicilar(id),
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS imha_kalemleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    imha_id INTEGER NOT NULL REFERENCES imhalar(id) ON DELETE CASCADE,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id),
    ilac_adi TEXT NOT NULL,
    parti_id INTEGER REFERENCES ilac_partileri(id) ON DELETE SET NULL,
    parti_no TEXT,
    skt TEXT,
    adet INTEGER NOT NULL,
    birim_maliyet REAL NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS sicaklik_kayitlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    dolap TEXT NOT NULL DEFAULT 'Buzdolabı',
    sicaklik REAL NOT NULL,
    aralik_disi INTEGER NOT NULL DEFAULT 0,
    notlar TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id),
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_sicaklik_sube_tarih ON sicaklik_kayitlari (sube_id, tarih);
`);
// Geri çağırmanın durumu (SEMA_SURUMU 33). Eski kayıtlar ve eski yedekler açık sayılır; gozden_gecirildi = 0 olanlar
// eczacıya bir kez bildirilir (yeni kayıt 1 ile yazılır). Satış yalnız açık kayıtların dizinine bakar.
sutunEkleGerekirse('geri_cagirmalar', 'durum', "TEXT NOT NULL DEFAULT 'acik' CHECK (durum IN ('acik', 'kapandi', 'iptal'))");
sutunEkleGerekirse('geri_cagirmalar', 'kapanis_tarihi', 'TEXT');
sutunEkleGerekirse('geri_cagirmalar', 'kapatan_id', 'INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL');
sutunEkleGerekirse('geri_cagirmalar', 'kapanis_nedeni', 'TEXT');
sutunEkleGerekirse('geri_cagirmalar', 'gozden_gecirildi', 'INTEGER NOT NULL DEFAULT 0 CHECK (gozden_gecirildi IN (0, 1))');
db.exec("CREATE INDEX IF NOT EXISTS idx_geri_cagirma_acik ON geri_cagirmalar (sube_id, ilac_id, parti_no) WHERE durum = 'acik'");

// Hasta guvenligi: gebelik/emzirme ve yas uyarilari, raf konumu
sutunEkleGerekirse('musteriler', 'dogum_tarihi', 'TEXT');
sutunEkleGerekirse('musteriler', 'gebelik_durumu', 'TEXT');
sutunEkleGerekirse('musteriler', 'acik_riza_tarihi', 'TEXT');
sutunEkleGerekirse('musteriler', 'acik_riza_kapsami', 'TEXT');
sutunEkleGerekirse('musteriler', 'riza_kaynagi', 'TEXT');
sutunEkleGerekirse('musteriler', 'anonimlestirme_tarihi', 'TEXT');
sutunEkleGerekirse('musteriler', 'kvkk_guncelleme', 'TEXT');

sutunEkleGerekirse('ilaclar', 'gebelik_uyari', 'TEXT');
sutunEkleGerekirse('ilaclar', 'min_yas', 'INTEGER');
sutunEkleGerekirse('ilaclar', 'yasli_uyari', 'INTEGER NOT NULL DEFAULT 0');
sutunEkleGerekirse('ilaclar', 'raf_konumu', 'TEXT');
sutunEkleGerekirse('ilaclar', 'hizli_tus', 'INTEGER NOT NULL DEFAULT 0');
// Eczanenin cektigi urun fotografi degisince artar (dosya: urun-gorselleri/<id>.*); 0 = fotograf yok
sutunEkleGerekirse('ilaclar', 'gorsel_surum', 'INTEGER NOT NULL DEFAULT 0');
sutunEkleGerekirse('ilaclar', 'arama_metni', 'TEXT');
db.exec(`
  CREATE TRIGGER IF NOT EXISTS ilac_katalog_arama_ekle AFTER INSERT ON ilaclar
  BEGIN
    UPDATE ilaclar SET arama_metni = ${sqlKatalogMetni('new')} WHERE id = new.id;
  END;
  CREATE TRIGGER IF NOT EXISTS ilac_katalog_arama_guncelle
  AFTER UPDATE OF ad, barkod, kategori, etken_madde ON ilaclar
  BEGIN
    UPDATE ilaclar SET arama_metni = ${sqlKatalogMetni('new')} WHERE id = new.id;
  END;
  UPDATE ilaclar SET arama_metni = ${sqlKatalogMetni('ilaclar')} WHERE arama_metni IS NULL;
`);
// Aramadaki raf eşitliği (katalog.js) dizinle çözülür; yoksa OR koşulu bütün kataloğu tarar.
db.exec(`CREATE INDEX IF NOT EXISTS idx_ilaclar_raf_arama ON ilaclar(${sqlTurkceKucuk('raf_konumu')})`);


// Fatura arsivi: telefonla taranan (fotograf + QR) ya da e-fatura XML'i yuklenen alis faturalari.
// Kalemler yapay zekayla okunur ya da elle duzenlenir; fotograf dosyalari veritabaninda degil
// "fatura-gorselleri/<fatura_id>/<sayfa>.jpg" altinda durur.
db.exec(`
  CREATE TABLE IF NOT EXISTS faturalar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    kaynak TEXT NOT NULL CHECK (kaynak IN ('foto', 'xml', 'elle')),
    durum TEXT NOT NULL DEFAULT 'bekliyor' CHECK (durum IN ('bekliyor', 'okunuyor', 'okundu', 'kontrol', 'hata', 'onaylandi')),
    tedarikci_ad TEXT, tedarikci_vkn TEXT, fatura_no TEXT, tarih TEXT, ettn TEXT, para_birimi TEXT DEFAULT 'TRY',
    kdv_haric REAL, iskonto REAL, kdv REAL, toplam REAL,
    sayfa_sayisi INTEGER NOT NULL DEFAULT 0,
    qr_veri TEXT, okuyan TEXT, uyarilar TEXT, hata TEXT, notlar TEXT,
    olusturma TEXT NOT NULL DEFAULT (datetime('now')),
    guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_faturalar_sube_tarih ON faturalar (sube_id, tarih);
  CREATE TABLE IF NOT EXISTS fatura_kalemleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fatura_id INTEGER NOT NULL REFERENCES faturalar(id) ON DELETE CASCADE,
    sira INTEGER NOT NULL,
    urun_adi TEXT NOT NULL, barkod TEXT, miktar REAL, mf REAL, birim TEXT, birim_fiyat REAL,
    iskonto_orani REAL, kdv_orani REAL, kdv_tutari REAL, tutar REAL, parti_no TEXT, skt TEXT,
    ilac_id INTEGER REFERENCES ilaclar(id) ON DELETE SET NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fatura_kalemleri_fatura ON fatura_kalemleri (fatura_id);
`);
sutunEkleGerekirse('faturalar', 'mal_kabul_id', 'INTEGER REFERENCES mal_kabulleri(id) ON DELETE SET NULL');
sutunEkleGerekirse('faturalar', 'siparis_id', 'INTEGER REFERENCES siparisler(id) ON DELETE SET NULL');
sutunEkleGerekirse('faturalar', 'klasorden', 'INTEGER NOT NULL DEFAULT 0');
// Onaydan once kontrol listesinde eczacinin isaretledigi maddeler: { kullanici, zaman, isaretlenen: [kod] }
sutunEkleGerekirse('faturalar', 'onay_kontrol', 'TEXT');
// Faturada yazan son odeme gunu (e-Fatura PaymentDueDate ya da elle). Mal kabulde cari hesabin vadesi bu olur.
sutunEkleGerekirse('faturalar', 'vade_tarihi', 'TEXT');
// Faturadaki tum sayilar: mal/hizmet toplami, vade gunu, KDV oranina gore matrah/KDV dilimleri (JSON dizi) ve satir PSF'si
sutunEkleGerekirse('faturalar', 'mal_hizmet_toplam', 'REAL');
sutunEkleGerekirse('faturalar', 'vade_gunu', 'INTEGER');
sutunEkleGerekirse('faturalar', 'kdv_dilimleri', 'TEXT');
sutunEkleGerekirse('fatura_kalemleri', 'psf', 'REAL');
// Belge tipi: 'alis' (normal alis faturasi) ya da 'iade' (e-Fatura InvoiceTypeCode IADE ya da elle secilen).
// Iade faturasi stoga alinmaz; toplamlarda alistan duser.
sutunEkleGerekirse('faturalar', 'belge_tipi', "TEXT NOT NULL DEFAULT 'alis'");
// Ekleyici belge turu, iade baglantisi ve fiyat farki yonu/vergi alanlari (Paket 08)
sutunEkleGerekirse('faturalar', 'belge_turu', "TEXT CHECK (belge_turu IS NULL OR belge_turu IN ('alis', 'iade', 'fiyat_farki', 'irsaliye', 'genel_gider', 'hizmet'))");
sutunEkleGerekirse('faturalar', 'kaynak_fatura_id', 'INTEGER REFERENCES faturalar(id) ON DELETE SET NULL');
sutunEkleGerekirse('faturalar', 'iade_nedeni', "TEXT CHECK (iade_nedeni IS NULL OR iade_nedeni IN ('hasarli_urun', 'yanlis_urun', 'eksik_hatali_teslimat', 'skt', 'fiyat_uyusmazligi', 'fazla_gonderim', 'diger'))");
sutunEkleGerekirse('faturalar', 'fiyat_farki_yonu', "TEXT CHECK (fiyat_farki_yonu IS NULL OR fiyat_farki_yonu IN ('borc_artiran', 'borc_azaltan'))");
sutunEkleGerekirse('faturalar', 'fiyat_farki_matrah', 'REAL');
sutunEkleGerekirse('faturalar', 'fiyat_farki_kdv', 'REAL');
sutunEkleGerekirse('faturalar', 'fiyat_farki_toplam', 'REAL');
// Fiyat farki faturasinin tedarikci cari hesabina islendigi hareket (iki kez islenmesin)
sutunEkleGerekirse('faturalar', 'tedarikci_hareket_id', 'INTEGER REFERENCES tedarikci_hareketleri(id) ON DELETE SET NULL');
// Ekleyici belge revizyonu, yumusak iptal, ters islem ve degisiklik gecmisi sutunlari
sutunEkleGerekirse('faturalar', 'revizyon', 'INTEGER NOT NULL DEFAULT 1');
sutunEkleGerekirse('faturalar', 'iptal_tarihi', 'TEXT');
sutunEkleGerekirse('faturalar', 'iptal_nedeni', 'TEXT');
sutunEkleGerekirse('faturalar', 'iptal_kullanici_id', 'INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL');
sutunEkleGerekirse('faturalar', 'ters_islem_hareket_id', 'INTEGER REFERENCES tedarikci_hareketleri(id) ON DELETE SET NULL');
sutunEkleGerekirse('faturalar', 'degisiklik_gecmisi', "TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(degisiklik_gecmisi) AND json_type(degisiklik_gecmisi) = 'array')");
// Fatura degisiklik gecmisi gorunumu: mevcut yedek faturalar tablosuyla tasinir, olaylar ekleyici olarak saklanir.
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS uq_faturalar_ters_islem ON faturalar (ters_islem_hareket_id)
    WHERE ters_islem_hareket_id IS NOT NULL;
  CREATE VIEW IF NOT EXISTS fatura_gecmisi AS
    SELECT
      f.id AS fatura_id,
      f.sube_id,
      CAST(json_extract(o.value, '$.id') AS INTEGER) AS id,
      CAST(json_extract(o.value, '$.revizyon') AS INTEGER) AS revizyon,
      json_extract(o.value, '$.islem_turu') AS islem_turu,
      CAST(json_extract(o.value, '$.kullanici_id') AS INTEGER) AS kullanici_id,
      json_extract(o.value, '$.kullanici_adi') AS kullanici_adi,
      json_extract(o.value, '$.fatura_no') AS fatura_no,
      json_extract(o.value, '$.gerekce') AS gerekce,
      json_extract(o.value, '$.onceki') AS onceki_deger,
      json_extract(o.value, '$.sonraki') AS yeni_deger,
      json_extract(o.value, '$.ters_islem_anahtari') AS ters_islem_anahtari,
      json_extract(o.value, '$.olusturma') AS olusturma
    FROM faturalar f JOIN json_each(f.degisiklik_gecmisi) o;
`);
// Satirin kataloga nasil baglandigi: 'barkod', 'elle' ya da 'hafiza' (ayni tedarikcinin onceki faturasinda elle baglanan ad)
sutunEkleGerekirse('fatura_kalemleri', 'ilac_kaynak', 'TEXT');
sutunEkleGerekirse('fatura_kalemleri', 'parti_no', 'TEXT');
sutunEkleGerekirse('fatura_kalemleri', 'skt', 'TEXT');
sutunEkleGerekirse('fatura_kalemleri', 'kaynak_kalem_id', 'INTEGER REFERENCES fatura_kalemleri(id) ON DELETE SET NULL');
sutunEkleGerekirse('fatura_kalemleri', 'iade_nedeni', "TEXT CHECK (iade_nedeni IS NULL OR iade_nedeni IN ('hasarli_urun', 'yanlis_urun', 'eksik_hatali_teslimat', 'skt', 'fiyat_uyusmazligi', 'fazla_gonderim', 'diger'))");
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_faturalar_kaynak_fatura ON faturalar (sube_id, kaynak_fatura_id) WHERE kaynak_fatura_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_fatura_kalemleri_kaynak ON fatura_kalemleri (kaynak_kalem_id) WHERE kaynak_kalem_id IS NOT NULL;
`);
// Tedarikci + urun adi (ya da katalogda olmayan barkod) -> katalogdaki urun. Eczaci bir satiri elle baglayinca ogrenilir,
// ayni tedarikciden gelen sonraki faturalarda barkodla eslesmeyen satir kendiliginden baglanir.
// SEMA_SURUMU 9 bu tabloyu şube kapsamlı yeniden kurar (semaKur sonundaki Paket 19 göçü).
db.exec(`
  CREATE TABLE IF NOT EXISTS fatura_urun_hafizasi (
    tedarikci_anahtar TEXT NOT NULL,
    urun_anahtar TEXT NOT NULL,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
    kullanim INTEGER NOT NULL DEFAULT 1,
    guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (tedarikci_anahtar, urun_anahtar)
  );
`);
db.exec("CREATE INDEX IF NOT EXISTS idx_faturalar_ettn ON faturalar (lower(trim(ettn))) WHERE ettn IS NOT NULL");
// İptal edilen faturanın ETTN'si yeniden yüklenebilir; eski sürümün iptali saymayan dizin ve tetikleyicileri yenilenir (SEMA_SURUMU 24).
db.exec('DROP INDEX IF EXISTS uq_faturalar_sube_ettn; DROP TRIGGER IF EXISTS trg_fatura_ettn_yeni; DROP TRIGGER IF EXISTS trg_fatura_ettn_duzenle;');
// Eski mukerrer belgeler silinmez. Eski veride cakisma varsa yeni kayitlar tetikleyiciyle korunur.
if (!db.prepare(`SELECT 1 FROM faturalar WHERE trim(COALESCE(ettn, '')) <> '' AND iptal_tarihi IS NULL
  GROUP BY sube_id, lower(trim(ettn)) HAVING COUNT(*) > 1 LIMIT 1`).get()) {
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS uq_faturalar_sube_ettn ON faturalar (sube_id, lower(trim(ettn)))
    WHERE trim(COALESCE(ettn, '')) <> '' AND iptal_tarihi IS NULL`);
}
db.exec(`
  CREATE TRIGGER IF NOT EXISTS trg_fatura_ettn_yeni BEFORE INSERT ON faturalar
  WHEN trim(COALESCE(NEW.ettn, '')) <> '' AND EXISTS (
    SELECT 1 FROM faturalar WHERE sube_id = NEW.sube_id AND iptal_tarihi IS NULL AND lower(trim(ettn)) = lower(trim(NEW.ettn))
  ) BEGIN SELECT RAISE(ABORT, 'Bu ETTN ile fatura daha önce alınmış'); END;
  CREATE TRIGGER IF NOT EXISTS trg_fatura_ettn_duzenle BEFORE UPDATE OF ettn, sube_id ON faturalar
  WHEN (OLD.sube_id <> NEW.sube_id OR lower(trim(COALESCE(OLD.ettn, ''))) <> lower(trim(COALESCE(NEW.ettn, ''))))
  AND trim(COALESCE(NEW.ettn, '')) <> '' AND EXISTS (
    SELECT 1 FROM faturalar WHERE id <> NEW.id AND sube_id = NEW.sube_id AND iptal_tarihi IS NULL AND lower(trim(ettn)) = lower(trim(NEW.ettn))
  ) BEGIN SELECT RAISE(ABORT, 'Bu ETTN ile fatura daha önce alınmış'); END;
`);


// Ayni ilac bitis donemi icin musteriye tekrar tekrar hatirlatma gitmesin
db.exec(`
  CREATE TABLE IF NOT EXISTS ilac_hatirlatmalari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    musteri_id INTEGER NOT NULL REFERENCES musteriler(id) ON DELETE CASCADE,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
    bitis_tarihi TEXT NOT NULL,
    bildirim_id INTEGER REFERENCES bildirimler(id) ON DELETE SET NULL,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    tarih TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (musteri_id, ilac_id, bitis_tarihi)
  );

  -- Stok sayimi: sayilan adetler girilir, tamamlaninca farklar stoga islenir
  CREATE TABLE IF NOT EXISTS sayimlar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    durum TEXT NOT NULL DEFAULT 'acik' CHECK (durum IN ('acik', 'tamamlandi', 'iptal')),
    kapsam TEXT,
    aciklama TEXT,
    baslangic TEXT NOT NULL DEFAULT (datetime('now')),
    bitis TEXT
  );

  CREATE TABLE IF NOT EXISTS sayim_kalemleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sayim_id INTEGER NOT NULL REFERENCES sayimlar(id) ON DELETE CASCADE,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
    sayilan INTEGER NOT NULL,
    sistem_stok INTEGER,
    fark INTEGER,
    UNIQUE (sayim_id, ilac_id)
  );

  CREATE TABLE IF NOT EXISTS sayim_karekodlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sayim_id INTEGER NOT NULL REFERENCES sayimlar(id) ON DELETE CASCADE,
    gtin TEXT NOT NULL,
    seri_no TEXT NOT NULL,
    parti_no TEXT,
    skt TEXT,
    ilac_id INTEGER REFERENCES ilaclar(id) ON DELETE SET NULL,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    zaman TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (sayim_id, gtin, seri_no)
  );
  CREATE INDEX IF NOT EXISTS idx_sayim_karekodlari_urun ON sayim_karekodlari (sayim_id, ilac_id);

  -- Subeler arasi transfer: gonderimde kaynaktan duser, teslimde hedefe ayni
  -- parti/SKT ile girer
  CREATE TABLE IF NOT EXISTS transferler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kaynak_sube_id INTEGER NOT NULL REFERENCES subeler(id),
    hedef_sube_id INTEGER NOT NULL REFERENCES subeler(id),
    gonderen_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    teslim_alan_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    durum TEXT NOT NULL DEFAULT 'yolda' CHECK (durum IN ('yolda', 'teslim_alindi', 'iptal')),
    aciklama TEXT,
    tarih TEXT NOT NULL DEFAULT (datetime('now')),
    teslim_tarihi TEXT
  );

  CREATE TABLE IF NOT EXISTS transfer_kalemleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    transfer_id INTEGER NOT NULL REFERENCES transferler(id) ON DELETE CASCADE,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id),
    adet INTEGER NOT NULL,
    parti_no TEXT,
    skt TEXT
  );

  -- Mal kabul (irsaliye/fatura girisi). mf: mal fazlasi (bedelsiz gelen adet);
  -- gercek birim maliyet = alis_fiyati * adet / (adet + mf)
  CREATE TABLE IF NOT EXISTS mal_kabulleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    tedarikci_id INTEGER REFERENCES tedarikciler(id) ON DELETE SET NULL,
    siparis_id INTEGER REFERENCES siparisler(id) ON DELETE SET NULL,
    fatura_no TEXT,
    fatura_tarihi TEXT,
    toplam_tutar REAL NOT NULL DEFAULT 0,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS mal_kabul_kalemleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mal_kabul_id INTEGER NOT NULL REFERENCES mal_kabulleri(id) ON DELETE CASCADE,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id),
    adet INTEGER NOT NULL,
    mf INTEGER NOT NULL DEFAULT 0,
    alis_fiyati REAL NOT NULL,
    birim_maliyet REAL NOT NULL,
    parti_no TEXT,
    skt TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_mal_kabul_kalemleri_ilac ON mal_kabul_kalemleri (ilac_id);
  CREATE INDEX IF NOT EXISTS idx_mal_kabulleri_sube_tarih ON mal_kabulleri (sube_id, tarih);
  CREATE INDEX IF NOT EXISTS idx_mal_kabul_kalemleri_kabul ON mal_kabul_kalemleri (mal_kabul_id);

  -- Bolunmus (karma) odemeli satislarin odeme kirilimi
  CREATE TABLE IF NOT EXISTS satis_odemeleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    satis_id INTEGER NOT NULL REFERENCES satislar(id) ON DELETE CASCADE,
    odeme_tipi TEXT NOT NULL CHECK (odeme_tipi IN ('nakit', 'kredi_karti')),
    tutar REAL NOT NULL CHECK (tutar > 0)
  );
  CREATE INDEX IF NOT EXISTS idx_satis_odemeleri_satis ON satis_odemeleri (satis_id);

  -- Sadakat puani hareketleri (+ kazanim / - kullanim, iadede ters kayit)
  CREATE TABLE IF NOT EXISTS puan_hareketleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    musteri_id INTEGER NOT NULL REFERENCES musteriler(id) ON DELETE CASCADE,
    satis_id INTEGER REFERENCES satislar(id) ON DELETE SET NULL,
    iade_id INTEGER REFERENCES iadeler(id) ON DELETE SET NULL,
    puan INTEGER NOT NULL,
    aciklama TEXT,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_puan_hareketleri_musteri ON puan_hareketleri (musteri_id);

  -- Eksik / istek defteri: stokta olmayan ama musterinin istedigi urunler
  CREATE TABLE IF NOT EXISTS istekler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    musteri_id INTEGER REFERENCES musteriler(id) ON DELETE SET NULL,
    musteri_adi TEXT,
    telefon TEXT,
    ilac_id INTEGER REFERENCES ilaclar(id) ON DELETE SET NULL,
    urun_adi TEXT NOT NULL,
    adet INTEGER NOT NULL DEFAULT 1,
    durum TEXT NOT NULL DEFAULT 'bekliyor' CHECK (durum IN ('bekliyor', 'haber_verildi', 'teslim_edildi', 'iptal')),
    notlar TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    tarih TEXT NOT NULL DEFAULT (datetime('now')),
    guncelleme TEXT
  );

  -- Emanet ilac defteri: baska eczaneden alinan / baska eczaneye verilen ilaclar
  CREATE TABLE IF NOT EXISTS emanetler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    yon TEXT NOT NULL CHECK (yon IN ('alinan', 'verilen')),
    karsi_eczane TEXT NOT NULL,
    telefon TEXT,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id),
    adet INTEGER NOT NULL CHECK (adet > 0),
    durum TEXT NOT NULL DEFAULT 'acik' CHECK (durum IN ('acik', 'kapandi')),
    kapanis_sekli TEXT,
    notlar TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    tarih TEXT NOT NULL DEFAULT (datetime('now')),
    kapanis_tarihi TEXT
  );

  CREATE TABLE IF NOT EXISTS emanet_karekodlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    emanet_id INTEGER NOT NULL REFERENCES emanetler(id) ON DELETE CASCADE,
    gtin TEXT NOT NULL,
    seri_no TEXT NOT NULL,
    parti_no TEXT,
    skt TEXT,
    durum TEXT NOT NULL DEFAULT 'gitti' CHECK (durum IN ('gitti', 'geri_geldi', 'mahsup')),
    UNIQUE (emanet_id, gtin, seri_no)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_emanet_acik_seri ON emanet_karekodlari (gtin, seri_no) WHERE durum = 'gitti';

  -- SEMA_SURUMU 34: emanetin kapatma adimlari (adet = adimda kapanan kutu, karekodsuz_adet = okutulmadan adetle kapanan)
  CREATE TABLE IF NOT EXISTS emanet_adimlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    emanet_id INTEGER NOT NULL REFERENCES emanetler(id) ON DELETE CASCADE,
    tarih TEXT NOT NULL DEFAULT (datetime('now')),
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    sekil TEXT NOT NULL CHECK (sekil IN ('urun_iade', 'mahsup')),
    adet INTEGER NOT NULL CHECK (adet > 0),
    karekodsuz_adet INTEGER NOT NULL CHECK (karekodsuz_adet >= 0 AND karekodsuz_adet <= adet)
  );
  CREATE INDEX IF NOT EXISTS idx_emanet_adimlari ON emanet_adimlari (emanet_id);

  -- Verilen karekodsuz kutularin ciktigi partiler; kalan = henuz geri gelmemis kutu
  CREATE TABLE IF NOT EXISTS emanet_cikis_partileri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    emanet_id INTEGER NOT NULL REFERENCES emanetler(id) ON DELETE CASCADE,
    parti_id INTEGER REFERENCES ilac_partileri(id) ON DELETE SET NULL,
    parti_no TEXT,
    skt TEXT,
    kalan INTEGER NOT NULL CHECK (kalan >= 0)
  );
  CREATE INDEX IF NOT EXISTS idx_emanet_cikis_partileri ON emanet_cikis_partileri (emanet_id);

  -- Personel vardiya cizelgesi: kisi basina gunde bir kayit
  CREATE TABLE IF NOT EXISTS vardiyalar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    kullanici_id INTEGER NOT NULL REFERENCES kullanicilar(id) ON DELETE CASCADE,
    tarih TEXT NOT NULL,
    tip TEXT NOT NULL DEFAULT 'calisma' CHECK (tip IN ('calisma', 'izin', 'rapor')),
    baslangic TEXT,
    bitis TEXT,
    notlar TEXT,
    UNIQUE (kullanici_id, tarih)
  );

  -- Vardiya devir notlari (bir sonraki vardiyaya aktarilacaklar)
  CREATE TABLE IF NOT EXISTS vardiya_notlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    metin TEXT NOT NULL,
    tamamlandi INTEGER NOT NULL DEFAULT 0,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Aylik satis hedefleri (sube bazinda)
  CREATE TABLE IF NOT EXISTS satis_hedefleri (
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    ay TEXT NOT NULL,
    hedef_tutar REAL NOT NULL CHECK (hedef_tutar > 0),
    PRIMARY KEY (sube_id, ay)
  );

  -- POS'ta bekletilen (park edilen) sepetler
  CREATE TABLE IF NOT EXISTS bekleyen_sepetler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    etiket TEXT,
    veri TEXT NOT NULL,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);
sutunEkleGerekirse('mal_kabulleri', 'fatura_id', 'INTEGER REFERENCES faturalar(id) ON DELETE SET NULL');
sutunEkleGerekirse('faturalar', 'belge_ozetleri', "TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(belge_ozetleri) AND json_type(belge_ozetleri) = 'array')");
sutunEkleGerekirse('mal_kabulleri', 'belge_anahtari', 'TEXT');
sutunEkleGerekirse('mal_kabulleri', 'teslim_ozeti', 'TEXT');
sutunEkleGerekirse('mal_kabulleri', 'teslim_istek_anahtari', 'TEXT');
// Stok girişi geri alınan mal kabul silinmez; bu alanlarla işaretlenir (NULL = geçerli kabul)
sutunEkleGerekirse('mal_kabulleri', 'geri_alma_tarihi', 'TEXT');
sutunEkleGerekirse('mal_kabulleri', 'geri_alma_nedeni', 'TEXT');
sutunEkleGerekirse('mal_kabulleri', 'geri_alan_kullanici_id', 'INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL');
sutunEkleGerekirse('stok_hareketleri', 'belge_anahtari', 'TEXT');
sutunEkleGerekirse('tedarikci_hareketleri', 'belge_anahtari', 'TEXT');
sutunEkleGerekirse('tedarikci_hareketleri', 'fatura_id', 'INTEGER REFERENCES faturalar(id) ON DELETE SET NULL');
sutunEkleGerekirse('tedarikci_hareketleri', 'kaynak_fatura_id', 'INTEGER REFERENCES faturalar(id) ON DELETE SET NULL');
sutunEkleGerekirse('tedarikci_hareketleri', 'iade_nedeni', 'TEXT');
sutunEkleGerekirse('tedarikci_hareketleri', 'ters_hareket_id', 'INTEGER REFERENCES tedarikci_hareketleri(id) ON DELETE SET NULL');
sutunEkleGerekirse('tedarikci_hareketleri', 'kdv_haric', 'REAL');
sutunEkleGerekirse('tedarikci_hareketleri', 'kdv', 'REAL');
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_mal_kabul_belge ON mal_kabulleri(sube_id, belge_anahtari) WHERE belge_anahtari IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_tedarikci_hareket_belge ON tedarikci_hareketleri(sube_id, belge_anahtari) WHERE belge_anahtari IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS uq_tedarikci_hareket_ters ON tedarikci_hareketleri(ters_hareket_id) WHERE ters_hareket_id IS NOT NULL;
  CREATE TRIGGER IF NOT EXISTS trg_mal_kabul_belge_turu BEFORE INSERT ON mal_kabulleri
  WHEN NEW.fatura_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM faturalar
    WHERE id = NEW.fatura_id
      AND COALESCE(belge_turu, belge_tipi, 'alis') IN ('iade', 'fiyat_farki', 'irsaliye', 'hizmet', 'genel_gider')
  )
  BEGIN
    SELECT RAISE(ABORT, 'Bu belge türü mal stok girişi olarak işlenemez');
  END;
`);
sutunEkleGerekirse('mal_kabul_kalemleri', 'siparis_kalem_id', 'INTEGER REFERENCES siparis_kalemleri(id) ON DELETE SET NULL');
sutunEkleGerekirse('mal_kabul_kalemleri', 'fatura_kalem_id', 'INTEGER REFERENCES fatura_kalemleri(id) ON DELETE SET NULL');
sutunEkleGerekirse('mal_kabul_kalemleri', 'parti_id', 'INTEGER REFERENCES ilac_partileri(id) ON DELETE SET NULL');
// Kabulün kataloğa yazdığı alış fiyatı ve önceki değeri (SEMA_SURUMU 24; NULL = fiyata dokunulmadı ya da eski kayıt)
sutunEkleGerekirse('mal_kabul_kalemleri', 'onceki_alis_fiyati', 'REAL');
sutunEkleGerekirse('mal_kabul_kalemleri', 'yazilan_alis_fiyati', 'REAL');
// Faturasız girilen malın sonradan faturaya bağlanması: bağlamadan önceki durum JSON olarak durur, geri almada aynen yazılır (SEMA_SURUMU 25)
sutunEkleGerekirse('mal_kabulleri', 'baglama_verisi', 'TEXT CHECK (baglama_verisi IS NULL OR json_valid(baglama_verisi))');
// Koli/paket satırı stoğa alınırken kullanılan kutu adedi (NULL = çevrilmedi). Hatırlanan çarpan depo + ürün + birim başınadır.
sutunEkleGerekirse('fatura_kalemleri', 'birim_carpani', 'INTEGER CHECK (birim_carpani IS NULL OR birim_carpani >= 1)');
db.exec(`
  CREATE TABLE IF NOT EXISTS urun_koli_carpanlari (
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    tedarikci_anahtar TEXT NOT NULL,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
    birim TEXT NOT NULL CHECK (birim IN ('koli', 'paket')),
    kutu_adedi INTEGER NOT NULL CHECK (kutu_adedi BETWEEN 1 AND 10000),
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (sube_id, tedarikci_anahtar, ilac_id, birim)
  );
  CREATE INDEX IF NOT EXISTS idx_urun_koli_carpanlari_ilac ON urun_koli_carpanlari (ilac_id);
  -- Ekranda yazılan kutu adedi stok girişi kaydedilene kadar burada bekler (mal_kabul_id boş). Girişle birlikte kalıcı
  -- çarpan değişirse satır o girişe bağlanır ve önceki değeri saklar: giriş geri alınınca çarpan da eski hâline döner (SEMA_SURUMU 43).
  CREATE TABLE IF NOT EXISTS koli_carpan_kayitlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    tedarikci_anahtar TEXT NOT NULL,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
    birim TEXT NOT NULL CHECK (birim IN ('koli', 'paket')),
    kutu_adedi INTEGER NOT NULL CHECK (kutu_adedi BETWEEN 1 AND 10000),
    onceki_adet INTEGER,
    fatura_id INTEGER REFERENCES faturalar(id) ON DELETE CASCADE,
    mal_kabul_id INTEGER REFERENCES mal_kabulleri(id) ON DELETE CASCADE,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_koli_carpan_kayitlari_ilac ON koli_carpan_kayitlari (ilac_id, birim);
  CREATE INDEX IF NOT EXISTS idx_koli_carpan_kayitlari_fatura ON koli_carpan_kayitlari (fatura_id);
  CREATE INDEX IF NOT EXISTS idx_koli_carpan_kayitlari_kabul ON koli_carpan_kayitlari (mal_kabul_id);
  -- Tek kutuyu "paket" diye yazan depo: bütün ürünlerinde 1 paket = 1 kutu. Koli ya da başka bir adet depo geneline yazılamaz.
  CREATE TABLE IF NOT EXISTS depo_paket_varsayilanlari (
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    tedarikci_anahtar TEXT NOT NULL,
    birim TEXT NOT NULL DEFAULT 'paket' CHECK (birim = 'paket'),
    kutu_adedi INTEGER NOT NULL DEFAULT 1 CHECK (kutu_adedi = 1),
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (sube_id, tedarikci_anahtar, birim)
  );
`);
db.exec('CREATE INDEX IF NOT EXISTS idx_mal_kabul_fatura ON mal_kabulleri(fatura_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_mal_kabul_kalem_fatura ON mal_kabul_kalemleri(fatura_kalem_id) WHERE fatura_kalem_id IS NOT NULL');
sutunEkleGerekirse('sayimlar', 'tur', "TEXT NOT NULL DEFAULT 'adet' CHECK (tur IN ('adet', 'karekod'))");
sutunEkleGerekirse('sayimlar', 'its_stok_listesi', 'TEXT');
sutunEkleGerekirse('sayimlar', 'uts_stok_listesi', 'TEXT');
// Sayimdan sonra, sayim kapatilmadan once olan stok hareketleri (satis, mal kabul) kapanista hesaba katilir:
// hareket_sinir = urun sayildigi andaki son stok hareketi; sonraki_hareket = kapanista bulunan net fark
sutunEkleGerekirse('sayim_kalemleri', 'hareket_sinir', 'INTEGER');
sutunEkleGerekirse('sayim_kalemleri', 'sonraki_hareket', 'INTEGER');
sutunEkleGerekirse('emanetler', 'karsi_gln', 'TEXT');
sutunEkleGerekirse('emanetler', 'kabul_durumu', "TEXT NOT NULL DEFAULT 'bekliyor' CHECK (kabul_durumu IN ('bekliyor', 'kabul', 'ret'))");
sutunEkleGerekirse('emanetler', 'kabul_zamani', 'TEXT');
sutunEkleGerekirse('emanetler', 'kabul_kullanici_id', 'INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL');
// Tedarikci kampanya kosullari (Paket 10): satis kampanyalarindan ayri, tarihli ve urune bagli.
// Tutarlar kurus tamsayi; yalnizca sozlesmeyle dogrulanan kosul kesin kayip uretir.
db.exec(`
  CREATE TABLE IF NOT EXISTS tedarik_kampanyalari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    tedarikci_id INTEGER NOT NULL REFERENCES tedarikciler(id),
    ad TEXT NOT NULL,
    tur TEXT NOT NULL CHECK (tur IN ('mf', 'yuzde_iskonto', 'tutar_ustu_indirim')),
    baz_adet INTEGER CHECK (baz_adet IS NULL OR baz_adet > 0),
    mf_adet INTEGER CHECK (mf_adet IS NULL OR mf_adet > 0),
    iskonto_orani REAL CHECK (iskonto_orani IS NULL OR (iskonto_orani > 0 AND iskonto_orani < 100)),
    esik_kurus INTEGER CHECK (esik_kurus IS NULL OR esik_kurus > 0),
    indirim_kurus INTEGER CHECK (indirim_kurus IS NULL OR indirim_kurus > 0),
    baslangic TEXT NOT NULL,
    bitis TEXT NOT NULL CHECK (bitis >= baslangic),
    dogrulama TEXT NOT NULL DEFAULT 'dogrulanmadi' CHECK (dogrulama IN ('dogrulanmadi', 'sozlesme')),
    dogrulama_belgesi TEXT,
    dogrulayan_kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    dogrulama_zamani TEXT,
    aktif INTEGER NOT NULL DEFAULT 1 CHECK (aktif IN (0, 1)),
    notlar TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    revizyon INTEGER NOT NULL DEFAULT 1,
    olusturma TEXT NOT NULL DEFAULT (datetime('now')),
    guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_tedarik_kampanya_tarih ON tedarik_kampanyalari (sube_id, tedarikci_id, baslangic, bitis);
  CREATE TABLE IF NOT EXISTS tedarik_kampanya_urunleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kampanya_id INTEGER NOT NULL REFERENCES tedarik_kampanyalari(id) ON DELETE CASCADE,
    ilac_id INTEGER REFERENCES ilaclar(id) ON DELETE CASCADE,
    barkod TEXT,
    CHECK (ilac_id IS NOT NULL OR barkod IS NOT NULL)
  );
  CREATE INDEX IF NOT EXISTS idx_tedarik_kampanya_urun ON tedarik_kampanya_urunleri (kampanya_id);
`);
// Gider belgesi baglantisi (Paket 10): ayrintili kategori, sabit/degisken ve tekil kaynak referansi.
// Ayni belge (ayni VKN + belge no ya da ayni fatura) yalnizca bir gider kaydina baglanabilir.
{
  const giderSutunlari = new Set(db.prepare('PRAGMA table_info(giderler)').all().map((k) => k.name));
  for (const [sutun, tanim] of [
    ['alt_kategori', 'TEXT'],
    ['gider_tipi', "TEXT CHECK (gider_tipi IS NULL OR gider_tipi IN ('sabit', 'degisken'))"],
    ['kaynak_fatura_id', 'INTEGER REFERENCES faturalar(id) ON DELETE SET NULL'],
    ['kaynak_ref', 'TEXT']
  ]) if (!giderSutunlari.has(sutun)) db.exec(`ALTER TABLE giderler ADD COLUMN ${sutun} ${tanim}`);
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_giderler_kaynak_ref ON giderler (sube_id, kaynak_ref) WHERE kaynak_ref IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_giderler_kaynak_fatura ON giderler (kaynak_fatura_id) WHERE kaynak_fatura_id IS NOT NULL;
  `);
}


// Etken madde ciftleri arasindaki bilinen etkilesimler (madde_a < madde_b sirali saklanir)
db.exec(`
  CREATE TABLE IF NOT EXISTS etkilesimler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    madde_a TEXT NOT NULL,
    madde_b TEXT NOT NULL,
    seviye TEXT NOT NULL CHECK (seviye IN ('ciddi', 'orta', 'hafif')),
    aciklama TEXT NOT NULL,
    UNIQUE (madde_a, madde_b)
  );
`);

// Sinirli ornek veri seti: klinik karar destek sisteminin yerini tutmaz.
if (db.prepare('SELECT COUNT(*) AS c FROM etkilesimler').get().c === 0) {
  const ekle = db.prepare('INSERT OR IGNORE INTO etkilesimler (madde_a, madde_b, seviye, aciklama) VALUES (?, ?, ?, ?)');
  const ornekler = [
    ['asetilsalisilik asit', 'ibuprofen', 'orta', 'İbuprofen, düşük doz aspirinin antiplatelet (kalbi koruyucu) etkisini azaltabilir; birlikte kullanımda mide-bağırsak kanama riski artar.'],
    ['asetilsalisilik asit', 'essitalopram', 'orta', "SSRI'lar ile aspirinin birlikte kullanımında kanama riski artar."],
    ['essitalopram', 'ibuprofen', 'orta', "SSRI'lar ile NSAİİ'lerin birlikte kullanımında özellikle mide-bağırsak kanama riski artar."],
    ['diklofenak', 'essitalopram', 'orta', "SSRI'lar ile NSAİİ'lerin birlikte kullanımında kanama riski artar."],
    ['diklofenak', 'ibuprofen', 'orta', "İki NSAİİ'nin birlikte kullanımı ek fayda sağlamadan mide ve böbrek yan etki riskini artırır."],
    ['ibuprofen', 'metoprolol', 'hafif', "NSAİİ'ler beta blokerlerin tansiyon düşürücü etkisini azaltabilir; tansiyon takibi önerilir."],
    ['essitalopram', 'tramadol', 'ciddi', 'Serotonin sendromu ve nöbet riski artar.'],
    ['asetilsalisilik asit', 'varfarin', 'ciddi', 'Kanama riski belirgin şekilde artar.'],
    ['ibuprofen', 'varfarin', 'ciddi', 'Kanama riski belirgin şekilde artar.'],
    ['hidrotalsit', 'siprofloksasin', 'orta', 'Antasitler siprofloksasinin emilimini azaltır; en az 2 saat arayla alınmalıdır.']
  ];
  for (const [a, b, seviye, aciklama] of ornekler) ekle.run(a, b, seviye, aciklama);
}

// ayarOku, ekstreIzlemeDeposu, ayarYaz, hashPassword ve verifyPassword ust kisimda tanimlidir.

// Karekod (seri no) hareket defteri: kutu bazli takip. Gercek ITS bildirimi icin hazirlik kaydidir.
db.exec(`
  CREATE TABLE IF NOT EXISTS karekod_hareketleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    tip TEXT NOT NULL CHECK (tip IN ('giris', 'satis', 'iade')),
    ilac_id INTEGER REFERENCES ilaclar(id) ON DELETE SET NULL,
    gtin TEXT NOT NULL,
    seri_no TEXT NOT NULL,
    parti_no TEXT,
    skt TEXT,
    satis_id INTEGER REFERENCES satislar(id) ON DELETE SET NULL,
    mal_kabul_id INTEGER REFERENCES mal_kabulleri(id) ON DELETE SET NULL,
    iade_id INTEGER REFERENCES iadeler(id) ON DELETE SET NULL,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_karekod_seri ON karekod_hareketleri (gtin, seri_no, id);
  -- Kutu okutulunca seri no ile aranir (satis, iade, mal kabul): tablo buyudukce tam tarama olmasin
  CREATE INDEX IF NOT EXISTS idx_karekod_seri_no ON karekod_hareketleri (seri_no, id);
  -- Karekoddaki 14 haneli GTIN ile 13 haneli barkod bastaki sifirlar atilarak eslestirilir
  CREATE INDEX IF NOT EXISTS idx_ilaclar_barkod_sifirsiz ON ilaclar (ltrim(barkod, '0'));
`);
sutunEkleGerekirse('karekod_hareketleri', 'mal_kabul_kalem_id', 'INTEGER REFERENCES mal_kabul_kalemleri(id) ON DELETE SET NULL');

// Transferde eksik gelen kutular (SEMA_SURUMU 37). kalan = cozum bekleyen kutu; hicbir subenin stogunda degildir.
// kaynak_parti_id: kutunun ciktigi parti (NULL = eski kayit). son_hareket_id: kayip yazildigi andaki son karekod hareketi.
sutunEkleGerekirse('transfer_kalemleri', 'kaynak_parti_id', 'INTEGER REFERENCES ilac_partileri(id) ON DELETE SET NULL');
db.exec(`
  CREATE TABLE IF NOT EXISTS transfer_eksikleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    transfer_id INTEGER NOT NULL REFERENCES transferler(id) ON DELETE CASCADE,
    kalem_id INTEGER NOT NULL UNIQUE REFERENCES transfer_kalemleri(id) ON DELETE CASCADE,
    adet INTEGER NOT NULL CHECK (adet > 0),
    kalan INTEGER NOT NULL CHECK (kalan >= 0 AND kalan <= adet),
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_transfer_eksikleri ON transfer_eksikleri (transfer_id);
  CREATE INDEX IF NOT EXISTS idx_transfer_eksik_acik ON transfer_eksikleri (id) WHERE kalan > 0;

  CREATE TABLE IF NOT EXISTS transfer_eksik_cozumleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    eksik_id INTEGER NOT NULL REFERENCES transfer_eksikleri(id) ON DELETE CASCADE,
    sekil TEXT NOT NULL CHECK (sekil IN ('alicida', 'gonderende', 'kayip')),
    adet INTEGER NOT NULL CHECK (adet > 0),
    neden TEXT,
    birim_maliyet_kurus INTEGER,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    tarih TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (sekil <> 'kayip' OR (neden IS NOT NULL AND birim_maliyet_kurus IS NOT NULL))
  );
  CREATE INDEX IF NOT EXISTS idx_transfer_eksik_cozumleri ON transfer_eksik_cozumleri (eksik_id);

  CREATE TABLE IF NOT EXISTS transfer_karekodlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    transfer_id INTEGER NOT NULL REFERENCES transferler(id) ON DELETE CASCADE,
    kalem_id INTEGER NOT NULL REFERENCES transfer_kalemleri(id) ON DELETE CASCADE,
    gtin TEXT NOT NULL,
    seri_no TEXT NOT NULL,
    parti_no TEXT,
    skt TEXT,
    durum TEXT NOT NULL DEFAULT 'yolda' CHECK (durum IN ('yolda', 'geldi', 'eksik', 'gonderende', 'kayip', 'iptal')),
    cozum_id INTEGER REFERENCES transfer_eksik_cozumleri(id) ON DELETE SET NULL,
    son_hareket_id INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_transfer_karekodlari ON transfer_karekodlari (transfer_id);
  CREATE INDEX IF NOT EXISTS idx_transfer_karekod_seri ON transfer_karekodlari (gtin, seri_no, id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_transfer_acik_seri ON transfer_karekodlari (gtin, seri_no) WHERE durum IN ('yolda', 'eksik');
`);

// Ilac karti bilgileri: tablet gorunumu (ilac tespit), ATC/endikasyon, kamu fiyatlari, SUT/KUB/KT notlari.
// Veriyi eczane girer veya CSV ile iceri aktarir; hazir bir ilac veritabani paketlenmez.
db.exec(`
  CREATE TABLE IF NOT EXISTS ilac_bilgi (
    ilac_id INTEGER PRIMARY KEY REFERENCES ilaclar(id) ON DELETE CASCADE,
    atc_kodu TEXT,
    endikasyon TEXT,
    tablet_renk TEXT,
    tablet_sekil TEXT,
    tablet_yazi TEXT,
    tablet_centik TEXT,
    tablet_seffaf INTEGER NOT NULL DEFAULT 0,
    imalatci_fiyati REAL,
    depocu_fiyati REAL,
    kamu_fiyati REAL,
    kamu_odenecek REAL,
    kurum_iskontosu REAL,
    sgk_kapsaminda INTEGER NOT NULL DEFAULT 0,
    sut_notu TEXT,
    kub_url TEXT,
    kt_url TEXT,
    guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS fiyat_hareketleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
    tarih TEXT NOT NULL,
    isf REAL, dsf REAL, psf REAL, kf REAL, ko REAL, ki REAL,
    kaynak TEXT NOT NULL DEFAULT 'kayit'
  );
  CREATE INDEX IF NOT EXISTS idx_fiyat_hareketleri ON fiyat_hareketleri (ilac_id, tarih);
  -- TITCK (SKRS e-recete) resmi ilac listesi: barkod, ATC, firma, recete turu, aktif/pasif durumu
  CREATE TABLE IF NOT EXISTS titck_ilaclar (
    barkod TEXT PRIMARY KEY,
    ad TEXT NOT NULL,
    atc_kodu TEXT,
    atc_adi TEXT,
    firma TEXT,
    recete_turu TEXT,
    durum TEXT NOT NULL CHECK (durum IN ('aktif', 'pasif', 'pasife_alinacak')),
    temel_ilac INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_titck_atc ON titck_ilaclar (atc_kodu);
  -- Yuklenen fiyat listesindeki butun PSF'ler (SEMA_SURUMU 46): katalogda olmayan urun acilirken satis fiyati buradan gelir
  CREATE TABLE IF NOT EXISTS liste_fiyatlari (
    barkod TEXT PRIMARY KEY,
    psf REAL NOT NULL,
    tarih TEXT NOT NULL
  );
`);
// Hasta takibi: raporlu ilac (rapor bitis uyarisi) ve musteri olcumleri (tansiyon, seker...)
db.exec(`
  CREATE TABLE IF NOT EXISTS hasta_raporlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    musteri_id INTEGER NOT NULL REFERENCES musteriler(id) ON DELETE CASCADE,
    sube_id INTEGER REFERENCES subeler(id),
    rapor_no TEXT,
    tani TEXT,
    ilac TEXT,
    doktor TEXT,
    baslangic TEXT,
    bitis TEXT NOT NULL,
    notlar TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_hasta_raporlari_bitis ON hasta_raporlari (bitis);
  CREATE TABLE IF NOT EXISTS musteri_olcumleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    musteri_id INTEGER NOT NULL REFERENCES musteriler(id) ON DELETE CASCADE,
    sube_id INTEGER REFERENCES subeler(id),
    tip TEXT NOT NULL CHECK (tip IN ('tansiyon', 'seker', 'nabiz', 'ates', 'spo2', 'kilo', 'kolesterol')),
    deger1 REAL NOT NULL,
    deger2 REAL,
    aclik TEXT CHECK (aclik IN ('ac', 'tok')),
    notlar TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_musteri_olcumleri ON musteri_olcumleri (musteri_id, tip, tarih);
`);
// Depoya iade: miadi yaklasan partilerin tedarikciye iadesi (iade formu icin kalemleriyle)
db.exec(`
  CREATE TABLE IF NOT EXISTS depo_iadeleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    tedarikci_id INTEGER REFERENCES tedarikciler(id) ON DELETE SET NULL,
    belge_no TEXT,
    toplam REAL NOT NULL DEFAULT 0,
    aciklama TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS depo_iade_kalemleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    iade_id INTEGER NOT NULL REFERENCES depo_iadeleri(id) ON DELETE CASCADE,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id),
    parti_id INTEGER REFERENCES ilac_partileri(id) ON DELETE SET NULL,
    parti_no TEXT,
    skt TEXT,
    adet INTEGER NOT NULL,
    birim_maliyet REAL NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS e_arsiv_faturalari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    satis_id INTEGER NOT NULL UNIQUE REFERENCES satislar(id) ON DELETE CASCADE,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    fatura_no TEXT NOT NULL UNIQUE,
    ettn TEXT NOT NULL,
    tarih TEXT NOT NULL,
    alici_ad TEXT,
    alici_kimlik TEXT,
    kdv_haric REAL NOT NULL DEFAULT 0,
    kdv REAL NOT NULL DEFAULT 0,
    toplam REAL NOT NULL DEFAULT 0,
    xml TEXT NOT NULL,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    olusturma_tarihi TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);
// Depoya iade ve imhayı geri alma (SEMA_SURUMU 35): kayıt silinmez, bu alanlarla işaretlenir (NULL = geçerli kayıt).
// cari_hareket_id: iadenin depo hesabındaki satırı (NULL = hesaba işlenmemiş ya da satır silinmiş)
for (const tablo of ['depo_iadeleri', 'imhalar']) {
  sutunEkleGerekirse(tablo, 'geri_alma_tarihi', 'TEXT');
  sutunEkleGerekirse(tablo, 'geri_alma_nedeni', 'TEXT');
  sutunEkleGerekirse(tablo, 'geri_alan_kullanici_id', 'INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL');
}
sutunEkleGerekirse('depo_iadeleri', 'cari_hareket_id', 'INTEGER REFERENCES tedarikci_hareketleri(id) ON DELETE SET NULL');
depoIadeCariBagiKur();
sutunEkleGerekirse('kullanicilar', 'push_tercihleri', 'TEXT');
db.exec(`
  CREATE TABLE IF NOT EXISTS bildirim_cihazlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kullanici_id INTEGER NOT NULL REFERENCES kullanicilar(id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK (platform IN ('ios', 'android')),
    belirtec TEXT NOT NULL,
    guncelleme TEXT NOT NULL,
    son_gun_sonu TEXT,
    son_kritik_stok TEXT,
    son_ilac_hatirlatma TEXT,
    UNIQUE (platform, belirtec)
  );
  CREATE INDEX IF NOT EXISTS idx_bildirim_cihazlari_kullanici ON bildirim_cihazlari (kullanici_id);
`);
// Telefon eslestirme: telefon yerel agda bilgisayari bulur, bilgisayardaki oturum acik kullanici "Izin ver" der;
// telefon o kullanicinin hesabiyla sifre sormadan girer. Telefonun anahtari sunucuda yalnizca ozet (SHA-256) olarak tutulur.
db.exec(`
  CREATE TABLE IF NOT EXISTS mobil_cihazlar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE CASCADE,
    ad TEXT NOT NULL,
    anahtar_ozet TEXT NOT NULL UNIQUE,
    kod TEXT NOT NULL,
    ip TEXT,
    durum TEXT NOT NULL DEFAULT 'bekliyor' CHECK (durum IN ('bekliyor', 'onaylandi', 'reddedildi')),
    iki_adim INTEGER NOT NULL DEFAULT 0,
    olusturma TEXT NOT NULL DEFAULT (datetime('now')),
    karar_zamani TEXT,
    son_kullanim TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_mobil_cihazlar_kullanici ON mobil_cihazlar (kullanici_id);
`);
// SGK SUT ilac listeleri (resmi dosyadan yuklenir, yeniden yuklenebilir oldugu icin yedege girmez)
db.exec(`
  CREATE TABLE IF NOT EXISTS sgk_ek4a (
    barkod TEXT PRIMARY KEY,
    kamu_no TEXT,
    ad TEXT NOT NULL,
    eski_barkodlar TEXT,
    esdeger_grup TEXT,
    referans_grup TEXT,
    giris_tarihi TEXT,
    aktif_tarihi TEXT,
    pasif_tarihi TEXT,
    durum TEXT,
    isk1 REAL,
    isk2 REAL,
    isk3 REAL,
    isk4 REAL,
    ozel_iskonto TEXT,
    eczaci_iskonto TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_sgk_ek4a_esdeger ON sgk_ek4a (esdeger_grup);
  CREATE TABLE IF NOT EXISTS sgk_ek4d_gruplar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kod TEXT,
    ana TEXT,
    baslik TEXT NOT NULL,
    araliklar TEXT,
    ortak_not TEXT
  );
  CREATE TABLE IF NOT EXISTS sgk_ek4d_icd (
    grup_id INTEGER NOT NULL REFERENCES sgk_ek4d_gruplar(id) ON DELETE CASCADE,
    icd TEXT NOT NULL,
    ad TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_sgk_ek4d_icd ON sgk_ek4d_icd (icd);
  CREATE TABLE IF NOT EXISTS sgk_ek4d_ilaclar (
    grup_id INTEGER NOT NULL REFERENCES sgk_ek4d_gruplar(id) ON DELETE CASCADE,
    no TEXT,
    ad TEXT NOT NULL,
    endikasyon INTEGER NOT NULL DEFAULT 0,
    kosul TEXT
  );
  CREATE TABLE IF NOT EXISTS sgk_kurallar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    liste TEXT NOT NULL CHECK (liste IN ('EK-4E', 'EK-4F')),
    grup TEXT,
    no TEXT,
    baslik TEXT,
    metin TEXT NOT NULL
  );
`);
// Dermokozmetik kategori agaci (ana kategori / alt kategori)
sutunEkleGerekirse('ilac_bilgi', 'derma_ana', 'TEXT');
sutunEkleGerekirse('ilac_bilgi', 'derma_alt', 'TEXT');

require('./ornekVeri').ornekVeriyiYukle({ db, ayarOku, ayarYaz, hashPassword });
// Ornek urunler eklendikten sonra FTS5 dizinini tek seferde doldur (ilk acilista tekrarli tetikleyici yukunu onler).
ilacAramaFtsKur();

// Urun rehberi: ne icin kullanilir, nasil kullanilir, uyarilar, oneriler (yapay zeka ya da eczaci yazar)
db.exec(`CREATE TABLE IF NOT EXISTS urun_rehberi (
  ilac_id INTEGER PRIMARY KEY REFERENCES ilaclar(id) ON DELETE CASCADE,
  veri TEXT NOT NULL,
  kaynak TEXT NOT NULL DEFAULT 'yapay-zeka' CHECK (kaynak IN ('yapay-zeka', 'eczaci', 'ornek')),
  olusturan TEXT,
  guncelleyen_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
  guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
)`);
require('./urunRehberi').ornekleriYukle({ db, ayarOku, ayarYaz });

db.exec(`CREATE TABLE IF NOT EXISTS mobil_istekler (
  kullanici_id INTEGER NOT NULL REFERENCES kullanicilar(id) ON DELETE CASCADE,
  anahtar TEXT NOT NULL, ozet TEXT NOT NULL, durum INTEGER NOT NULL, yanit TEXT NOT NULL,
  PRIMARY KEY (kullanici_id, anahtar)
)`);

veriProfiliCheckGocunuYap();
db.exec(`
  CREATE TABLE IF NOT EXISTS veri_tasima_profilleri (
    kullanici_id INTEGER NOT NULL REFERENCES kullanicilar(id) ON DELETE CASCADE,
    baslik_imzasi TEXT NOT NULL,
    ad TEXT NOT NULL,
    tur TEXT NOT NULL CHECK (tur IN ('urun', 'musteri', 'tedarikci', 'gecmis_satis')),
    eslestirme TEXT NOT NULL,
    PRIMARY KEY (kullanici_id, baslik_imzasi)
  );
  CREATE INDEX IF NOT EXISTS idx_vt_ilac_adi ON ilaclar (lower(ad));
  CREATE INDEX IF NOT EXISTS idx_vt_musteri_adi ON musteriler (lower(ad_soyad));
  CREATE INDEX IF NOT EXISTS idx_vt_musteri_tc ON musteriler (tc_no);
  CREATE INDEX IF NOT EXISTS idx_vt_musteri_tel ON musteriler (telefon);
  CREATE INDEX IF NOT EXISTS idx_vt_tedarikci_adi ON tedarikciler (lower(firma_adi));
  CREATE INDEX IF NOT EXISTS idx_vt_tedarikci_vergi ON tedarikciler (vergi_no);
`);

sutunEkleGerekirse('istekler', 'kaynak', "TEXT NOT NULL DEFAULT 'personel'");
sutunEkleGerekirse('istekler', 'hasta_onay_zamani', 'TEXT');
db.exec(`
  CREATE TABLE IF NOT EXISTS hasta_istek_baglantilari (
    sube_id INTEGER PRIMARY KEY REFERENCES subeler(id) ON DELETE CASCADE,
    baglanti TEXT NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS hasta_istek_takip (
    istek_id INTEGER PRIMARY KEY REFERENCES istekler(id) ON DELETE CASCADE,
    kod_ozeti TEXT NOT NULL UNIQUE,
    aydinlatma_surumu TEXT NOT NULL
  );
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS sicaklik_sensorleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    ad TEXT NOT NULL,
    belirtec_ozeti TEXT UNIQUE,
    alt_esik REAL NOT NULL DEFAULT 2,
    ust_esik REAL NOT NULL DEFAULT 8,
    iptal_zamani TEXT
  );
`);
sutunEkleGerekirse('sicaklik_kayitlari', 'sensor_id', 'INTEGER REFERENCES sicaklik_sensorleri(id)');
sutunEkleGerekirse('sicaklik_kayitlari', 'nem', 'REAL');
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_sicaklik_sensor_tarih
  ON sicaklik_kayitlari (sensor_id, tarih) WHERE sensor_id IS NOT NULL`);

db.exec(`
  CREATE TABLE IF NOT EXISTS aylik_rapor_gonderimleri (
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    ay TEXT NOT NULL,
    durum TEXT NOT NULL CHECK (durum IN ('gonderiliyor', 'gonderildi', 'hata', 'simule')),
    son_deneme INTEGER NOT NULL,
    PRIMARY KEY (sube_id, ay)
  );
`);

// Cek ve senet takibi: alinan (musteriden/kurumdan) ve verilen (depoya) belgeler, vade ve durum
db.exec(`
  CREATE TABLE IF NOT EXISTS cek_senetler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    tur TEXT NOT NULL CHECK (tur IN ('cek', 'senet')),
    yon TEXT NOT NULL CHECK (yon IN ('alinan', 'verilen')),
    taraf TEXT NOT NULL,
    tedarikci_id INTEGER REFERENCES tedarikciler(id) ON DELETE SET NULL,
    musteri_id INTEGER REFERENCES musteriler(id) ON DELETE SET NULL,
    belge_no TEXT,
    banka TEXT,
    tutar REAL NOT NULL CHECK (tutar > 0),
    duzenleme_tarihi TEXT,
    vade_tarihi TEXT NOT NULL,
    durum TEXT NOT NULL DEFAULT 'portfoyde'
      CHECK (durum IN ('portfoyde', 'tahsil_edildi', 'odendi', 'ciro_edildi', 'karsiliksiz', 'iade')),
    durum_tarihi TEXT,
    aciklama TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    olusturma TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_cek_senet_vade ON cek_senetler (sube_id, durum, vade_tarihi);
`);
// Çek/senedin hesaba işlenmesi (SEMA_SURUMU 32): hesap satırı hangi belgeden geldiğini gösterir (NULL = belgeyle ilgisiz)
sutunEkleGerekirse('cari_hareketler', 'cek_senet_id', 'INTEGER REFERENCES cek_senetler(id) ON DELETE SET NULL');
sutunEkleGerekirse('tedarikci_hareketleri', 'cek_senet_id', 'INTEGER REFERENCES cek_senetler(id) ON DELETE SET NULL');
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_cari_hareketler_sube_tarih ON cari_hareketler (sube_id, tarih);
  CREATE INDEX IF NOT EXISTS idx_cari_cek_senet ON cari_hareketler (cek_senet_id) WHERE cek_senet_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_tedarikci_cek_senet ON tedarikci_hareketleri (cek_senet_id) WHERE cek_senet_id IS NOT NULL;
`);

// Ileri tarihli fiyat: belirtilen gun gelince satis fiyati kendiliginden degisir
db.exec(`
  CREATE TABLE IF NOT EXISTS ileri_fiyatlar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
    yeni_fiyat REAL NOT NULL CHECK (yeni_fiyat > 0),
    gecerlilik_tarihi TEXT NOT NULL,
    durum TEXT NOT NULL DEFAULT 'bekliyor' CHECK (durum IN ('bekliyor', 'uygulandi', 'iptal')),
    kaynak TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    olusturma TEXT NOT NULL DEFAULT (datetime('now')),
    uygulama_zamani TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_ileri_fiyat_bekleyen ON ileri_fiyatlar (durum, gecerlilik_tarihi);
`);

// Kamu baglantilari: Medula'dan aktarilan receteler (ayni recete iki kez satis olmasin) ve ITS bildirim kuyrugu
db.exec(`
  CREATE TABLE IF NOT EXISTS belgeler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    tur TEXT NOT NULL CHECK (tur IN ('recete', 'rapor')),
    satis_id INTEGER REFERENCES satislar(id) ON DELETE CASCADE,
    hasta_rapor_id INTEGER REFERENCES hasta_raporlari(id) ON DELETE CASCADE,
    dosya_adi TEXT NOT NULL, mime TEXT NOT NULL, boyut INTEGER NOT NULL, sha256 TEXT NOT NULL,
    ekleyen_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    zaman TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK ((tur = 'recete' AND satis_id IS NOT NULL AND hasta_rapor_id IS NULL)
      OR (tur = 'rapor' AND hasta_rapor_id IS NOT NULL AND satis_id IS NULL))
  );
  CREATE INDEX IF NOT EXISTS idx_belgeler_satis ON belgeler (satis_id);
  CREATE INDEX IF NOT EXISTS idx_belgeler_rapor ON belgeler (hasta_rapor_id);
  CREATE TABLE IF NOT EXISTS belge_erisimleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    belge_id INTEGER NOT NULL REFERENCES belgeler(id) ON DELETE CASCADE,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    zaman TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS sgk_donemleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    donem TEXT NOT NULL,
    durum TEXT NOT NULL DEFAULT 'acik' CHECK (durum IN ('acik', 'kontrol', 'kapandi')),
    recete_sayisi INTEGER NOT NULL DEFAULT 0,
    toplam REAL NOT NULL DEFAULT 0,
    odenecek REAL NOT NULL DEFAULT 0,
    katilim_payi REAL NOT NULL DEFAULT 0,
    eczane_indirimi REAL NOT NULL DEFAULT 0,
    kapatan_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    kapanis TEXT,
    karar_gerekcesi TEXT,
    anlik_kayit TEXT,
    UNIQUE (sube_id, donem)
  );
  CREATE TABLE IF NOT EXISTS medula_receteler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    recete_no TEXT NOT NULL,
    recete_tarihi TEXT,
    alim_tarihi TEXT,
    recete_turu TEXT,
    kapsam_turu INTEGER,
    toplam REAL NOT NULL DEFAULT 0,
    odenecek REAL NOT NULL DEFAULT 0,
    katilim_payi REAL NOT NULL DEFAULT 0,
    eczane_indirimi REAL NOT NULL DEFAULT 0,
    satis_id INTEGER REFERENCES satislar(id) ON DELETE SET NULL,
    silindi INTEGER NOT NULL DEFAULT 0,
    aktarma TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (sube_id, recete_no)
  );
  CREATE TABLE IF NOT EXISTS sgk_mali_tahsilatlar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    donem TEXT NOT NULL,
    kalem TEXT NOT NULL CHECK (kalem IN ('majistral_tutar', 'muayene_ucreti', 'kamu_fiyat_farki')),
    tutar REAL NOT NULL,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    tarih TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (sube_id, donem, kalem)
  );
  CREATE TABLE IF NOT EXISTS its_bildirimleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    tip TEXT NOT NULL CHECK (tip IN ('alim', 'satis', 'satis_iptal', 'iade', 'devir', 'deaktivasyon')),
    gtin TEXT NOT NULL,
    seri_no TEXT NOT NULL,
    parti_no TEXT,
    skt TEXT,
    satis_id INTEGER REFERENCES satislar(id) ON DELETE SET NULL,
    togln TEXT,
    ds TEXT,
    belge TEXT,
    karekod_hareket_id INTEGER,
    durum TEXT NOT NULL DEFAULT 'bekliyor' CHECK (durum IN ('bekliyor', 'gonderildi', 'hata', 'reddedildi')),
    deneme INTEGER NOT NULL DEFAULT 0,
    sonraki_deneme TEXT,
    uyari_kodu TEXT,
    son_hata TEXT,
    bildirim_no TEXT,
    olusturma TEXT NOT NULL DEFAULT (datetime('now')),
    gonderim TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_its_bildirim_durum ON its_bildirimleri (sube_id, durum, id);
`);
// Deneme modunda olusan kayitlar gercek bildirimlerden ayri tutulur; canliya gecince gonderilmez
sutunEkleGerekirse('medula_receteler', 'majistral_tutar', 'REAL');
sutunEkleGerekirse('medula_receteler', 'muayene_ucreti', 'REAL');
sutunEkleGerekirse('medula_receteler', 'kamu_fiyat_farki', 'REAL');
sutunEkleGerekirse('satis_kalemleri', 'kamu_fiyati', 'REAL');
sutunEkleGerekirse('medula_receteler', 'donem_id', 'INTEGER REFERENCES sgk_donemleri(id) ON DELETE SET NULL');
sutunEkleGerekirse('its_bildirimleri', 'deneme_kaydi', 'INTEGER NOT NULL DEFAULT 0');
// Istek gonderildi ama yanit alinamadi (zaman asimi, baglanti koptu): bildirim ITS'ye ulasmis olabilir
sutunEkleGerekirse('its_bildirimleri', 'belirsiz', 'INTEGER NOT NULL DEFAULT 0');

sutunEkleGerekirse('ilaclar', 'guncelleme', 'TEXT');
sutunEkleGerekirse('satislar', 'cevrimdisi_ozet', 'TEXT');
// Hediye ceki: satilan cek musteriden onceden alinan paradir (ciro degil); kasada odeme olarak kullanilir.
// Kullanilan tutar satisin cirosunu degistirmez, yalnizca kasaya giren nakit/kart o kadar az beklenir.
db.exec(`
  CREATE TABLE IF NOT EXISTS hediye_cekleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    kod TEXT NOT NULL UNIQUE,
    tutar REAL NOT NULL CHECK (tutar > 0),
    bakiye REAL NOT NULL CHECK (bakiye >= 0),
    odeme_tipi TEXT NOT NULL CHECK (odeme_tipi IN ('nakit', 'kredi_karti')),
    alici_adi TEXT,
    son_kullanma TEXT,
    durum TEXT NOT NULL DEFAULT 'aktif' CHECK (durum IN ('aktif', 'iptal')),
    iptal_tarihi TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    olusturma TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_hediye_cekleri_sube ON hediye_cekleri (sube_id, olusturma);
  CREATE TABLE IF NOT EXISTS hediye_ceki_hareketleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cek_id INTEGER NOT NULL REFERENCES hediye_cekleri(id) ON DELETE CASCADE,
    satis_id INTEGER REFERENCES satislar(id) ON DELETE SET NULL,
    iade_id INTEGER REFERENCES iadeler(id) ON DELETE SET NULL,
    tutar REAL NOT NULL,
    aciklama TEXT,
    tarih TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_hediye_ceki_hareketleri_cek ON hediye_ceki_hareketleri (cek_id);
`);
sutunEkleGerekirse('satislar', 'hediye_ceki_id', 'INTEGER REFERENCES hediye_cekleri(id) ON DELETE SET NULL');
sutunEkleGerekirse('satislar', 'hediye_ceki_tutari', 'REAL NOT NULL DEFAULT 0');
sutunEkleGerekirse('iadeler', 'hediye_ceki_tutari', 'REAL NOT NULL DEFAULT 0');
// Satis iptali (SEMA_SURUMU 25): satis satiri kalir; tersine cevirme satis_iptali = 1 olan tam iadeyle yazilir
// (routes/iadeler.js). Raporlar iptal edilen satisi ve onun iade satirini birlikte disarida birakir.
sutunEkleGerekirse('satislar', 'iptal_tarihi', 'TEXT');
sutunEkleGerekirse('satislar', 'iptal_eden_id', 'INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL');
sutunEkleGerekirse('satislar', 'iptal_nedeni', 'TEXT');
sutunEkleGerekirse('iadeler', 'satis_iptali', 'INTEGER NOT NULL DEFAULT 0');
// SEMA_SURUMU 45: ciddi uyariya ragmen onaylanan satista onaylayan ve onay ani (UTC). NULL = onay gerekmedi ya da eski satis
sutunEkleGerekirse('satislar', 'etkilesim_onaylayan_id', 'INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL');
sutunEkleGerekirse('satislar', 'etkilesim_onay_tarihi', 'TEXT');
// Anlasmali ozel/tamamlayici sigorta: satisin bir kismini kurum oder (alacak), kalani hasta nakit/kartla oder.
// Kurum payi ciroya dahildir, kasaya girmez; kurumdan tahsil edilince alacak kapanir.
db.exec(`
  CREATE TABLE IF NOT EXISTS sigorta_kurumlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    ad TEXT NOT NULL,
    vergi_no TEXT,
    odeme_vadesi_gun INTEGER,
    aktif INTEGER NOT NULL DEFAULT 1,
    olusturma TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_sigorta_kurumlari_ad ON sigorta_kurumlari (sube_id, ad);
  CREATE TABLE IF NOT EXISTS sigorta_tahsilatlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    kurum_id INTEGER NOT NULL REFERENCES sigorta_kurumlari(id) ON DELETE CASCADE,
    tutar REAL NOT NULL CHECK (tutar > 0),
    tarih TEXT NOT NULL,
    aciklama TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    olusturma TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_sigorta_tahsilatlari_kurum ON sigorta_tahsilatlari (kurum_id, tarih);
`);
sutunEkleGerekirse('satislar', 'sigorta_kurum_id', 'INTEGER REFERENCES sigorta_kurumlari(id) ON DELETE SET NULL');
sutunEkleGerekirse('satislar', 'sigorta_provizyon', 'TEXT');
sutunEkleGerekirse('satislar', 'sigorta_tutari', 'REAL NOT NULL DEFAULT 0');
sutunEkleGerekirse('iadeler', 'sigorta_tutari', 'REAL NOT NULL DEFAULT 0');
// SEMA_SURUMU 42: veresiye satisin iadesinde borctan dusmeyip kasadan nakit geri verilen kisim (routes/iadeler.js).
// Eski iadelerde 0'dir: onlarin tamami borctan dusulmustur.
sutunEkleGerekirse('iadeler', 'nakit_iade', 'REAL NOT NULL DEFAULT 0');
// Dovizli nakit tahsilat: musteri nakdi yabanci parayla oder, para ustu TL verilir.
// Satis TL'dir; dovizin TL karsiligi (satistaki kurla) nakit icindedir, kasada ayrica doviz olarak beklenir.
sutunEkleGerekirse('satislar', 'doviz_cinsi', 'TEXT');
sutunEkleGerekirse('satislar', 'doviz_tutari', 'REAL');
sutunEkleGerekirse('satislar', 'doviz_kuru', 'REAL');
// Banka mutabakati: ekstre hareketleri ice aktarilir, programdaki kayitlarla (POS gunu, tedarikci odemesi,
// gider, cek/senet, ozel sigorta tahsilati) eslestirilir ya da aciklama yazilip kapatilir.
db.exec(`
  CREATE TABLE IF NOT EXISTS banka_hesaplari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    ad TEXT NOT NULL,
    iban TEXT,
    aktif INTEGER NOT NULL DEFAULT 1,
    olusturma TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS banka_hareketleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    hesap_id INTEGER NOT NULL REFERENCES banka_hesaplari(id) ON DELETE CASCADE,
    tarih TEXT NOT NULL,
    aciklama TEXT,
    tutar REAL NOT NULL,
    bakiye REAL,
    referans TEXT,
    anahtar TEXT NOT NULL,
    durum TEXT NOT NULL DEFAULT 'bekliyor' CHECK (durum IN ('bekliyor', 'eslesti', 'aciklandi')),
    eslesme_tip TEXT,
    eslesme_ref TEXT,
    eslesme_notu TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    olusturma TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (hesap_id, anahtar)
  );
  CREATE INDEX IF NOT EXISTS idx_banka_hareketleri_hesap ON banka_hareketleri (hesap_id, tarih);
`);
// UTS (Urun Takip Sistemi) bildirim defteri: medikal urun satislari tuketiciye verme bildirimi icin izlenir.
// Bildirim ÜTS'ye bu programdan canli yapilmaz; satir bildirildi/gerekmez olarak isaretlenir, lot/seri yazilir.
db.exec(`
  CREATE TABLE IF NOT EXISTS uts_bildirimleri (
    satis_kalem_id INTEGER PRIMARY KEY REFERENCES satis_kalemleri(id) ON DELETE CASCADE,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    durum TEXT NOT NULL CHECK (durum IN ('bildirildi', 'gerekmez')),
    lot TEXT,
    seri TEXT,
    uts_no TEXT,
    notlar TEXT,
    bildirim_tarihi TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Veresiye odeme plani (taksit): musterinin borcu esit taksitlere bolunur.
// Odenen tutar, plan kurulduktan sonraki (id > baslangic_hareket_id) tahsilat
// ve iadelerden hesaplanir ve en eski taksitten baslanarak dagitilir.
db.exec(`
  CREATE TABLE IF NOT EXISTS odeme_planlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    musteri_id INTEGER NOT NULL REFERENCES musteriler(id) ON DELETE CASCADE,
    toplam REAL NOT NULL CHECK (toplam > 0),
    taksit_sayisi INTEGER NOT NULL CHECK (taksit_sayisi BETWEEN 2 AND 24),
    baslangic_hareket_id INTEGER NOT NULL DEFAULT 0,
    durum TEXT NOT NULL DEFAULT 'aktif' CHECK (durum IN ('aktif', 'iptal')),
    notlar TEXT,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    olusturma TEXT NOT NULL DEFAULT (datetime('now')),
    iptal_tarihi TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_odeme_planlari_musteri ON odeme_planlari (musteri_id, durum);
  CREATE TABLE IF NOT EXISTS odeme_plani_taksitleri (
    plan_id INTEGER NOT NULL REFERENCES odeme_planlari(id) ON DELETE CASCADE,
    sira INTEGER NOT NULL,
    vade TEXT NOT NULL,
    tutar REAL NOT NULL CHECK (tutar > 0),
    PRIMARY KEY (plan_id, sira)
  );
  -- SEMA_SURUMU 44: kart birlestirilirken obur karttan gelen hareketler; planin borcu ya da odemesi sayilmaz (odemePlani.js)
  CREATE TABLE IF NOT EXISTS odeme_plani_disi_hareketler (
    hareket_id INTEGER NOT NULL REFERENCES cari_hareketler(id) ON DELETE CASCADE,
    plan_id INTEGER NOT NULL REFERENCES odeme_planlari(id) ON DELETE CASCADE,
    PRIMARY KEY (hareket_id, plan_id)
  ) WITHOUT ROWID;
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS katalog_degisiklikleri (
    sira INTEGER PRIMARY KEY AUTOINCREMENT,
    ilac_id INTEGER NOT NULL,
    sube_id INTEGER,
    zaman TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX IF NOT EXISTS idx_katalog_zaman ON katalog_degisiklikleri(zaman);
  CREATE TRIGGER IF NOT EXISTS trg_katalog_ilac_insert AFTER INSERT ON ilaclar
  WHEN NOT EXISTS (SELECT 1 FROM ayarlar WHERE anahtar = 'katalog_geri_yukleniyor') BEGIN
    INSERT INTO katalog_degisiklikleri (ilac_id) VALUES (NEW.id);
    UPDATE ilaclar SET guncelleme = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_katalog_ilac_update AFTER UPDATE OF ad, barkod, satis_fiyati, raf_konumu, kritik_stok, etken_madde, kategori, receteli, urun_tipi ON ilaclar
  WHEN NOT EXISTS (SELECT 1 FROM ayarlar WHERE anahtar = 'katalog_geri_yukleniyor') BEGIN
    INSERT INTO katalog_degisiklikleri (ilac_id) VALUES (NEW.id);
    UPDATE ilaclar SET guncelleme = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_katalog_ilac_delete AFTER DELETE ON ilaclar
  WHEN NOT EXISTS (SELECT 1 FROM ayarlar WHERE anahtar = 'katalog_geri_yukleniyor') BEGIN
    INSERT INTO katalog_degisiklikleri (ilac_id) VALUES (OLD.id);
  END;
  CREATE TRIGGER IF NOT EXISTS trg_katalog_stok_insert AFTER INSERT ON ilac_stok
  WHEN NOT EXISTS (SELECT 1 FROM ayarlar WHERE anahtar = 'katalog_geri_yukleniyor') BEGIN
    INSERT INTO katalog_degisiklikleri (ilac_id, sube_id) VALUES (NEW.ilac_id, NEW.sube_id);
  END;
  CREATE TRIGGER IF NOT EXISTS trg_katalog_stok_update AFTER UPDATE OF stok ON ilac_stok
  WHEN NOT EXISTS (SELECT 1 FROM ayarlar WHERE anahtar = 'katalog_geri_yukleniyor') BEGIN
    INSERT INTO katalog_degisiklikleri (ilac_id, sube_id) VALUES (NEW.ilac_id, NEW.sube_id);
  END;
  CREATE TRIGGER IF NOT EXISTS trg_katalog_stok_delete AFTER DELETE ON ilac_stok
  WHEN NOT EXISTS (SELECT 1 FROM ayarlar WHERE anahtar = 'katalog_geri_yukleniyor') BEGIN
    INSERT INTO katalog_degisiklikleri (ilac_id, sube_id) VALUES (OLD.ilac_id, OLD.sube_id);
  END;
`);
if (!ayarOku('katalog_seri')) ayarYaz('katalog_seri', crypto.randomUUID());

// Recete kontrol: eczacinin duzenledigi kurallar, kontrol edilen receteler ve notlari.
// Hasta adi/TC saklanmaz; yalnizca yas ve cinsiyet (kural icin gerekli).
db.exec(`
  CREATE TABLE IF NOT EXISTS recete_kurallari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kod TEXT UNIQUE,
    ad TEXT NOT NULL,
    anahtar TEXT NOT NULL,
    rapor_gerekli INTEGER NOT NULL DEFAULT 0,
    branslar TEXT,
    icd TEXT,
    max_gunluk_doz REAL,
    doz_birimi TEXT,
    min_yas INTEGER,
    max_yas INTEGER,
    cinsiyet TEXT CHECK (cinsiyet IN ('K', 'E')),
    aciklama TEXT,
    aktif INTEGER NOT NULL DEFAULT 1,
    kaynak TEXT NOT NULL DEFAULT 'eczaci' CHECK (kaynak IN ('baslangic', 'eczaci')),
    duzenlendi INTEGER NOT NULL DEFAULT 0,
    guncelleyen_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS recete_kontrolleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    recete_no TEXT,
    recete_tarihi TEXT,
    hasta_yas INTEGER,
    hasta_cinsiyet TEXT,
    tanilar TEXT NOT NULL DEFAULT '[]',
    rapor TEXT NOT NULL DEFAULT '{}',
    kalemler TEXT NOT NULL DEFAULT '[]',
    recete_nedenleri TEXT NOT NULL DEFAULT '[]',
    sonuc TEXT CHECK (sonuc IN ('hata_yok', 'incele', 'hatali')),
    elle_sonuc TEXT CHECK (elle_sonuc IN ('hata_yok', 'incele', 'hatali')),
    kendim_kontrol INTEGER NOT NULL DEFAULT 0,
    kontrol_eden_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    kontrol_zamani TEXT,
    olusturan_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    olusturma TEXT NOT NULL DEFAULT (datetime('now')),
    guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_recete_kontrolleri_sube ON recete_kontrolleri (sube_id, olusturma);
  CREATE TABLE IF NOT EXISTS recete_kontrol_notlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kontrol_id INTEGER NOT NULL REFERENCES recete_kontrolleri(id) ON DELETE CASCADE,
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    metin TEXT NOT NULL,
    zaman TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);
  baslangicReceteKurallari();

  // Recete Kontrol basvuru sayfalari: Medula uyarilari ve "hangi brans hangi raporu yazar".
  // Genel bilgiden yazildi; eczaci dogrulayana kadar "dogrulanmadi" rozetiyle gosterilir.
  db.exec(`
    CREATE TABLE IF NOT EXISTS recete_basvuru (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tur TEXT NOT NULL CHECK (tur IN ('medula_uyari', 'brans_rapor')),
      kod TEXT,
      baslik TEXT NOT NULL,
      metin TEXT,
      kaynak TEXT NOT NULL DEFAULT 'eczaci' CHECK (kaynak IN ('baslangic', 'eczaci')),
      baslangic_kod TEXT UNIQUE,
      dogrulandi INTEGER NOT NULL DEFAULT 0,
      guncelleyen_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  // Gorev etiketleri (SGK ret, Rapor bitiyor, ...) ve gorevin acildigi recete kontrolu
  sutunEkleGerekirse('gorevler', 'etiketler', "TEXT NOT NULL DEFAULT '[]'");
  sutunEkleGerekirse('gorevler', 'recete_kontrol_id', 'INTEGER REFERENCES recete_kontrolleri(id) ON DELETE SET NULL');

  baslangicBasvuru();

  // Capraz satis kurallari: tani / etken madde / sikayet / kronik hastaliga gore katalogdan oneri ya da kacinma.
  // Hazir kurallar genel bilgiden yazildi; eczaci dogrulayana kadar "dogrulanmadi" rozetiyle gosterilir.
  db.exec(`
    CREATE TABLE IF NOT EXISTS capraz_satis_kurallari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tur TEXT NOT NULL CHECK (tur IN ('oneri', 'kacinma')),
      tetik_tur TEXT NOT NULL CHECK (tetik_tur IN ('tani', 'etken', 'sikayet', 'kronik')),
      tetik TEXT NOT NULL,
      urun_anahtar TEXT NOT NULL,
      gerekce TEXT NOT NULL,
      yas_gruplari TEXT,
      cinsiyet TEXT CHECK (cinsiyet IN ('K', 'E')),
      aktif INTEGER NOT NULL DEFAULT 1,
      kaynak TEXT NOT NULL DEFAULT 'eczaci' CHECK (kaynak IN ('baslangic', 'eczaci')),
      baslangic_kod TEXT UNIQUE,
      dogrulandi INTEGER NOT NULL DEFAULT 0,
      guncelleyen_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  baslangicCaprazSatis();

// Bildirim merkezindeki sube, durum ve tarih sayimlari.
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_bm_parti_skt ON ilac_partileri (sube_id, skt) WHERE miktar > 0;
  CREATE INDEX IF NOT EXISTS idx_bm_istek ON istekler (sube_id, durum);
  CREATE INDEX IF NOT EXISTS idx_bm_vardiya ON vardiya_notlari (sube_id, tamamlandi);
  CREATE INDEX IF NOT EXISTS idx_bm_fatura ON faturalar (sube_id, durum, mal_kabul_id, guncelleme);
  CREATE INDEX IF NOT EXISTS idx_bm_tedarikci ON tedarikci_hareketleri (sube_id, tedarikci_id);
  CREATE INDEX IF NOT EXISTS idx_bm_transfer ON transferler (hedef_sube_id, durum);
  CREATE INDEX IF NOT EXISTS idx_bm_siparis ON siparisler (sube_id, durum, olusturma_tarihi);
  CREATE INDEX IF NOT EXISTS idx_bm_emanet ON emanetler (sube_id, durum);
  CREATE INDEX IF NOT EXISTS idx_bm_sayim ON sayimlar (sube_id, durum);
  CREATE INDEX IF NOT EXISTS idx_bm_its_reddedilen ON its_bildirimleri (sube_id, gonderim) WHERE deneme_kaydi = 0 AND durum = 'reddedildi';
  CREATE INDEX IF NOT EXISTS idx_ilaclar_kronik ON ilaclar (kutu_gun) WHERE kutu_gun > 0;
  CREATE INDEX IF NOT EXISTS idx_mal_kabul_kalemleri_ilac_parti ON mal_kabul_kalemleri (ilac_id, parti_no, mal_kabul_id, birim_maliyet);
`);

// Veri tasima gecmisi ve geri alma kayitlari: her uygulanan aktarim ozetiyle saklanir;
// eklenen ve guncellenen kayitlarin eski degerleri geri alma icin kaydedilir.
db.exec(`
  CREATE TABLE IF NOT EXISTS veri_aktarimlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    dosya_adi TEXT NOT NULL,
    dosya_ozeti TEXT NOT NULL,
    sayilar TEXT NOT NULL DEFAULT '{}',
    karsilastirma TEXT,
    yedek_dosyasi TEXT,
    durum TEXT NOT NULL DEFAULT 'tamamlandi' CHECK (durum IN ('tamamlandi', 'geri_alindi', 'kismi_geri_alindi', 'hatali')),
    zaman TEXT NOT NULL DEFAULT (datetime('now')),
    geri_alma_zamani TEXT,
    geri_alan_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
    geri_alma_ozeti TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_veri_aktarimlari_ozet ON veri_aktarimlari (dosya_ozeti, durum);
  CREATE INDEX IF NOT EXISTS idx_veri_aktarimlari_zaman ON veri_aktarimlari (zaman);

  CREATE TABLE IF NOT EXISTS veri_aktarim_kayitlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    aktarim_id INTEGER NOT NULL REFERENCES veri_aktarimlari(id) ON DELETE CASCADE,
    tablo TEXT NOT NULL,
    kayit_id TEXT NOT NULL,
    islem TEXT NOT NULL CHECK (islem IN ('ekle', 'guncelle')),
    eski_deger TEXT,
    yeni_deger TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_veri_aktarim_kayitlari_aktarim ON veri_aktarim_kayitlari (aktarim_id, id);
  CREATE INDEX IF NOT EXISTS idx_veri_aktarim_kayitlari_kayit ON veri_aktarim_kayitlari (aktarim_id, tablo, kayit_id);

  -- Eski programdan alinan satislar yalniz goruntulenir; satis, stok, kasa ve rapor sorgulari bu tablolari okumaz.
  -- Yalniz durum = 'tamam' olan aktarimin satirlari gosterilir (yarim kalan ve silinen gorunmez).
  CREATE TABLE IF NOT EXISTS gecmis_satis_aktarimlari (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    aktarim_id INTEGER NOT NULL REFERENCES veri_aktarimlari(id) ON DELETE CASCADE,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    kaynak TEXT NOT NULL,
    tablo_ozeti TEXT NOT NULL,
    eslestirme_ozeti TEXT NOT NULL,
    durum TEXT NOT NULL DEFAULT 'yaziliyor' CHECK (durum IN ('yaziliyor', 'tamam', 'siliniyor')),
    satir_sayisi INTEGER NOT NULL DEFAULT 0,
    atlanan_satir INTEGER NOT NULL DEFAULT 0,
    ilk_tarih TEXT,
    son_tarih TEXT,
    zaman TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_gecmis_satis_aktarimlari_aktarim ON gecmis_satis_aktarimlari (aktarim_id);

  CREATE TABLE IF NOT EXISTS gecmis_satislar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    gecmis_aktarim_id INTEGER NOT NULL REFERENCES gecmis_satis_aktarimlari(id) ON DELETE CASCADE,
    sube_id INTEGER NOT NULL REFERENCES subeler(id),
    tarih TEXT NOT NULL,
    ilac_id INTEGER REFERENCES ilaclar(id) ON DELETE SET NULL,
    barkod TEXT,
    urun_adi TEXT,
    adet INTEGER NOT NULL,
    tutar_kurus INTEGER,
    musteri_id INTEGER REFERENCES musteriler(id) ON DELETE SET NULL,
    odeme_tipi TEXT,
    fis_no TEXT,
    ozet TEXT NOT NULL,
    sira INTEGER NOT NULL DEFAULT 1,
    CHECK (barkod IS NOT NULL OR urun_adi IS NOT NULL),
    UNIQUE (sube_id, ozet, sira)
  );
  CREATE INDEX IF NOT EXISTS idx_gecmis_satislar_aktarim ON gecmis_satislar (gecmis_aktarim_id);
  CREATE INDEX IF NOT EXISTS idx_gecmis_satislar_ilac ON gecmis_satislar (ilac_id, sube_id, tarih) WHERE ilac_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_gecmis_satislar_barkod ON gecmis_satislar (barkod, sube_id, tarih) WHERE ilac_id IS NULL;
  CREATE INDEX IF NOT EXISTS idx_gecmis_satislar_musteri ON gecmis_satislar (musteri_id, tarih) WHERE musteri_id IS NOT NULL;
`);
// Fatura paketi 14: ay sonu alış raporu arşivi (şartname 22, 35). Sürüm satırı değiştirilemez; düzeltme yeni
// sürüm olarak eklenir. Kuyruk, raporu etkileyen her yazımda ilgili (şube, ay) satırının sayacını artırır.
// Açılışta yalnız IF NOT EXISTS ifadeleri çalışır; veri taşıma ya da tarama yoktur.
db.exec(`
  CREATE TABLE IF NOT EXISTS alis_rapor_surumleri (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    ay TEXT NOT NULL,
    surum INTEGER NOT NULL CHECK (surum >= 1),
    durum TEXT NOT NULL CHECK (durum IN ('kesin', 'kontrol_bekliyor')),
    neden TEXT NOT NULL,
    aciklama TEXT,
    kullanici_id INTEGER,
    ozet TEXT NOT NULL,
    veri TEXT NOT NULL CHECK (json_valid(veri)),
    fark TEXT CHECK (fark IS NULL OR json_valid(fark)),
    olusturma TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (sube_id, ay, surum)
  );
  CREATE TRIGGER IF NOT EXISTS trg_alis_rapor_surumu_degismez BEFORE UPDATE ON alis_rapor_surumleri BEGIN
    SELECT RAISE(ABORT, 'Arşivlenmiş rapor sürümü değiştirilemez; düzeltme yeni sürüm olarak eklenir.');
  END;
  CREATE TABLE IF NOT EXISTS alis_rapor_kuyrugu (
    sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
    ay TEXT NOT NULL,
    degisim INTEGER NOT NULL DEFAULT 1,
    eklenme TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (sube_id, ay)
  ) WITHOUT ROWID;
`);
{
  // Belge tarihi takvim günüdür. Kayıt zamanı UTC'dir; yerel ay -12..+14 saat içindeki iki aydan biridir.
  const gunAyi = (x) => [`substr(${x}, 1, 7)`];
  const damgaAyi = (x) => [`substr(date(${x}, '-12 hours'), 1, 7)`, `substr(date(${x}, '+14 hours'), 1, 7)`];
  const kaynaklar = {
    faturalar: (r) => ({ sube: `${r}.sube_id`, aylar: [...gunAyi(`${r}.tarih`), ...damgaAyi(`${r}.olusturma`)] }),
    mal_kabulleri: (r) => ({ sube: `${r}.sube_id`, aylar: [...gunAyi(`${r}.fatura_tarihi`), ...damgaAyi(`${r}.tarih`)] }),
    tedarikci_hareketleri: (r) => ({ sube: `${r}.sube_id`, aylar: [...gunAyi(`${r}.belge_tarihi`), ...damgaAyi(`${r}.tarih`)] }),
    giderler: (r) => ({ sube: `${r}.sube_id`, aylar: gunAyi(`${r}.tarih`) })
  };
  const isaretle = ({ sube, aylar }, kaynak = '') => `INSERT INTO alis_rapor_kuyrugu (sube_id, ay)
    SELECT s, a FROM (${aylar.map((a) => `SELECT ${sube} AS s, ${a} AS a${kaynak}`).join(' UNION ')})
    WHERE s IS NOT NULL AND a GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'
    ON CONFLICT (sube_id, ay) DO UPDATE SET degisim = degisim + 1;`;
  const tetikleyiciler = [];
  const olayAdi = { INSERT: 'ekle', DELETE: 'sil', UPDATE: 'guncelle' };
  const ekle = (tablo, olay, govde) => tetikleyiciler.push(
    `CREATE TRIGGER IF NOT EXISTS trg_alis_rapor_kuyrugu_${tablo}_${olayAdi[olay]} AFTER ${olay} ON ${tablo} BEGIN ${govde} END;`);
  for (const [tablo, kaynak] of Object.entries(kaynaklar)) {
    ekle(tablo, 'INSERT', isaretle(kaynak('NEW')));
    ekle(tablo, 'DELETE', isaretle(kaynak('OLD')));
    ekle(tablo, 'UPDATE', isaretle(kaynak('OLD')) + isaretle(kaynak('NEW')));
  }
  const kalem = (r) => isaretle(kaynaklar.faturalar('f'), ` FROM faturalar f WHERE f.id = ${r}.fatura_id`);
  ekle('fatura_kalemleri', 'INSERT', kalem('NEW'));
  ekle('fatura_kalemleri', 'DELETE', kalem('OLD'));
  ekle('fatura_kalemleri', 'UPDATE', kalem('OLD') + kalem('NEW'));
  db.exec(tetikleyiciler.join('\n'));
}
  // Fatura paketi 27: fatura bildirimleri (şartname 29). Her olay şube ve kalıcı anahtarla tek satırdır; aynı olay
  // ikinci kez yazılmaz, aşaması (vade eşiği, rapor sürümü) değişince güncellenir, çözülünce durumu değişir.
  // Başlık, seviye ve bağlantı türden türetilir. Okunma kullanıcı başınadır. Göç semaKur() içindedir (SEMA_SURUMU 4).
  db.exec(`
    CREATE TABLE IF NOT EXISTS fatura_bildirimleri (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
      anahtar TEXT NOT NULL,
      tur TEXT NOT NULL,
      esik INTEGER,
      kesinlik TEXT NOT NULL DEFAULT 'kesin' CHECK (kesinlik IN ('kesin', 'kontrol')),
      aciklama TEXT NOT NULL,
      fatura_id INTEGER,
      veri TEXT CHECK (veri IS NULL OR json_valid(veri)),
      durum TEXT NOT NULL DEFAULT 'acik' CHECK (durum IN ('acik', 'cozuldu', 'arsiv')),
      olusturma TEXT NOT NULL DEFAULT (datetime('now')),
      guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
      bildirim TEXT NOT NULL DEFAULT (datetime('now')),
      cozulme TEXT,
      push_durum TEXT CHECK (push_durum IS NULL OR push_durum IN ('gonderildi', 'gonderilmedi')),
      UNIQUE (sube_id, anahtar)
    );
    CREATE INDEX IF NOT EXISTS idx_fatura_bildirimleri_liste ON fatura_bildirimleri (sube_id, durum, bildirim);
    CREATE TABLE IF NOT EXISTS fatura_bildirim_okunmalari (
      bildirim_id INTEGER NOT NULL REFERENCES fatura_bildirimleri(id) ON DELETE CASCADE,
      kullanici_id INTEGER NOT NULL REFERENCES kullanicilar(id) ON DELETE CASCADE,
      zaman TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (bildirim_id, kullanici_id)
    ) WITHOUT ROWID;
  `);
  // Kullanıcının fatura bildirimi tercihleri (tür açık/kapalı, vade eşikleri); boşsa varsayılanlar geçerlidir.
  sutunEkleGerekirse('kullanicilar', 'fatura_bildirim_tercihleri', 'TEXT');

  // Karekodla raf sayımı (SEMA_SURUMU 5). Telefon sayımı raf/bölüm adıyla yürütür; her okuma telefonda
  // kimlik alır ve ağ kesilse de bir kez yazılır: seri numaralı kutu (sayım, GTIN, seri) ile, seri numarasız
  // barkod okuması (sayım, okuma kimliği) ile tekildir. Elle adet düzeltmesi gerekçesiyle saklanır; stok yalnız
  // eczacı/yönetici onayıyla (onaylayan, onay zamanı) değişir.
  db.exec(`
    CREATE TABLE IF NOT EXISTS sayim_bolumleri (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sayim_id INTEGER NOT NULL REFERENCES sayimlar(id) ON DELETE CASCADE,
      istemci_id TEXT NOT NULL,
      ad TEXT NOT NULL,
      durum TEXT NOT NULL DEFAULT 'acik' CHECK (durum IN ('atanmis', 'acik', 'duraklatildi', 'bitti', 'iptal', 'cevrimdisi_bekleyen')),
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      baslangic TEXT NOT NULL DEFAULT (datetime('now')),
      guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (sayim_id, istemci_id)
    );
    CREATE TABLE IF NOT EXISTS sayim_barkod_okumalari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sayim_id INTEGER NOT NULL REFERENCES sayimlar(id) ON DELETE CASCADE,
      okuma_id TEXT NOT NULL,
      bolum_id INTEGER REFERENCES sayim_bolumleri(id) ON DELETE SET NULL,
      barkod TEXT NOT NULL,
      ilac_id INTEGER REFERENCES ilaclar(id) ON DELETE SET NULL,
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      zaman TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (sayim_id, okuma_id)
    );
    CREATE INDEX IF NOT EXISTS idx_sayim_barkod_okumalari_urun ON sayim_barkod_okumalari (sayim_id, ilac_id);
    CREATE TABLE IF NOT EXISTS sayim_duzeltmeleri (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sayim_id INTEGER NOT NULL REFERENCES sayimlar(id) ON DELETE CASCADE,
      ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
      onceki INTEGER,
      yeni INTEGER NOT NULL,
      gerekce TEXT NOT NULL,
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      zaman TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sayim_duzeltmeleri_urun ON sayim_duzeltmeleri (sayim_id, ilac_id);
  `);
  sutunEkleGerekirse('sayim_karekodlari', 'bolum_id', 'INTEGER REFERENCES sayim_bolumleri(id) ON DELETE SET NULL');
  sutunEkleGerekirse('sayim_karekodlari', 'okuma_id', 'TEXT');
  // SEMA_SURUMU 40: seri numarası taşımayan karekodun lotu ve SKT'si (ÜTS'de lotla izlenen tıbbi cihazlar)
  sutunEkleGerekirse('sayim_barkod_okumalari', 'parti_no', 'TEXT');
  sutunEkleGerekirse('sayim_barkod_okumalari', 'skt', 'TEXT');
  db.exec(`CREATE INDEX IF NOT EXISTS idx_sayim_karekodlari_bolum ON sayim_karekodlari (bolum_id);
    CREATE INDEX IF NOT EXISTS idx_sayim_barkod_okumalari_bolum ON sayim_barkod_okumalari (bolum_id);`);
  sutunEkleGerekirse('sayimlar', 'onaylayan_id', 'INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL');
  sutunEkleGerekirse('sayimlar', 'onay_zamani', 'TEXT');

  // SEMA_SURUMU 41: asistanın yaptığı işler, eski ve yeni değerleriyle ("geri al" için). Hasta ve müşteri bilgisi yazılmaz.
  db.exec(`
    CREATE TABLE IF NOT EXISTS asistan_islemleri (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id),
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      arac TEXT NOT NULL,
      hedef TEXT NOT NULL,
      fark TEXT,
      geri TEXT,
      otomatik INTEGER NOT NULL DEFAULT 0 CHECK (otomatik IN (0, 1)),
      durum TEXT NOT NULL DEFAULT 'yapildi' CHECK (durum IN ('yapildi', 'geri_alindi')),
      tarih TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_asistan_islemleri_sube ON asistan_islemleri (sube_id, id);
  `);

  // Fatura paketi 16 (SEMA_SURUMU 6): özgün belge kayıtları. Dosya baytı "fatura-ozgun/s<şube>/<sha256>.<uzantı>"
  // altında değiştirilmeden durur (faturaBelge.js); kayıt şube, boyut ve özetle bağlanır. PDF metin katmanı
  // (sayfa ve konumla) ve okuma yolu (xml, pdf_metin, ocr) burada saklanır.
  db.exec(`
    CREATE TABLE IF NOT EXISTS fatura_ozgun_belgeleri (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fatura_id INTEGER NOT NULL REFERENCES faturalar(id) ON DELETE CASCADE,
      sube_id INTEGER NOT NULL REFERENCES subeler(id),
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      ad TEXT NOT NULL,
      uzanti TEXT NOT NULL CHECK (uzanti IN ('pdf', 'jpg', 'png', 'webp', 'xml', 'zip')),
      mime TEXT NOT NULL,
      boyut INTEGER NOT NULL CHECK (boyut > 0),
      sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
      sayfa_sayisi INTEGER,
      metin_durumu TEXT NOT NULL DEFAULT 'yok' CHECK (metin_durumu IN ('yok', 'metinli', 'metinsiz', 'karma')),
      okuma_yolu TEXT CHECK (okuma_yolu IS NULL OR okuma_yolu IN ('xml', 'pdf_metin', 'ocr')),
      metin_katmani TEXT,
      olusturma TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (fatura_id, sha256)
    );
    CREATE INDEX IF NOT EXISTS idx_fatura_ozgun_sube_ozet ON fatura_ozgun_belgeleri (sube_id, sha256);
  `);

  // Fatura paketi 17 (SEMA_SURUMU 7): çok belgeli yükleme kuyruğu (faturaKuyrugu.js). İş, belge ve grup
  // durumu kalıcıdır; program yeniden başlarsa kuyruk kaldığı yerden sürer. Belge dosyası geçici olarak
  // "fatura-kuyrugu/i<iş>/<belge>.<uzantı>" altında durur, taslak açılınca silinir.
  db.exec(`
    CREATE TABLE IF NOT EXISTS fatura_kuyruk_isleri (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id),
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      kip TEXT NOT NULL CHECK (kip IN ('ayri', 'sayfalar', 'otomatik')),
      belge_sayisi INTEGER NOT NULL CHECK (belge_sayisi BETWEEN 1 AND 60),
      durum TEXT NOT NULL DEFAULT 'acik' CHECK (durum IN ('acik', 'tamamlandi', 'iptal')),
      istek_anahtari TEXT,
      olusturma TEXT NOT NULL DEFAULT (datetime('now')),
      guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (kullanici_id, istek_anahtari)
    );
    CREATE INDEX IF NOT EXISTS idx_fatura_kuyruk_isleri_sube ON fatura_kuyruk_isleri (sube_id, durum, id);
    CREATE TABLE IF NOT EXISTS fatura_kuyruk_gruplari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      is_id INTEGER NOT NULL REFERENCES fatura_kuyruk_isleri(id) ON DELETE CASCADE,
      sube_id INTEGER NOT NULL REFERENCES subeler(id),
      sira INTEGER NOT NULL,
      durum TEXT NOT NULL CHECK (durum IN ('oneri', 'kontrol', 'onaylandi', 'taslak', 'tekrar', 'hata')),
      puan INTEGER,
      gerekceler TEXT,
      secim TEXT,
      fatura_id INTEGER REFERENCES faturalar(id) ON DELETE SET NULL,
      hata TEXT,
      olusturma TEXT NOT NULL DEFAULT (datetime('now')),
      guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_fatura_kuyruk_gruplari_is ON fatura_kuyruk_gruplari (is_id, durum);
    CREATE TABLE IF NOT EXISTS fatura_kuyruk_belgeleri (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      is_id INTEGER NOT NULL REFERENCES fatura_kuyruk_isleri(id) ON DELETE CASCADE,
      sube_id INTEGER NOT NULL REFERENCES subeler(id),
      sira INTEGER NOT NULL CHECK (sira >= 1),
      ad TEXT NOT NULL,
      uzanti TEXT NOT NULL CHECK (uzanti IN ('pdf', 'jpg', 'png', 'webp')),
      boyut INTEGER NOT NULL CHECK (boyut > 0),
      sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
      dosya_var INTEGER NOT NULL DEFAULT 1,
      ocr_metin TEXT,
      qr TEXT,
      durum TEXT NOT NULL DEFAULT 'bekliyor' CHECK (durum IN ('bekliyor', 'isleniyor', 'okundu', 'hata', 'yeniden_tara', 'tekrar', 'taslak', 'cikarildi')),
      deneme INTEGER NOT NULL DEFAULT 0,
      hata TEXT,
      sayfa_sayisi INTEGER,
      okuma_yolu TEXT,
      sinyaller TEXT,
      tekrar_belge_id INTEGER REFERENCES fatura_kuyruk_belgeleri(id) ON DELETE SET NULL,
      tekrar_fatura_id INTEGER REFERENCES faturalar(id) ON DELETE SET NULL,
      grup_id INTEGER REFERENCES fatura_kuyruk_gruplari(id) ON DELETE SET NULL,
      grup_sira INTEGER,
      olusturma TEXT NOT NULL DEFAULT (datetime('now')),
      guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (is_id, sira)
    );
    CREATE INDEX IF NOT EXISTS idx_fatura_kuyruk_belgeleri_durum ON fatura_kuyruk_belgeleri (durum, id);
    CREATE INDEX IF NOT EXISTS idx_fatura_kuyruk_belgeleri_ozet ON fatura_kuyruk_belgeleri (sube_id, sha256);
    CREATE INDEX IF NOT EXISTS idx_fatura_kuyruk_belgeleri_grup ON fatura_kuyruk_belgeleri (grup_id);
  `);
  sutunEkleGerekirse('fatura_kuyruk_isleri', 'otomatik_stok', 'INTEGER NOT NULL DEFAULT 0');

  // Fatura paketi 18 (SEMA_SURUMU 8): alan kaynakları, belge bazında dış aktarım onayı ve okuma işlem kaydı.
  // Alan kaynağı değişmez kayıttır (güncelleme tetikleyiciyle engellenir): yeniden okuma ve kullanıcı düzeltmesi
  // eski satırı silmeden yeni satır ekler; revizyon, değişiklik geçmişindeki olayın revizyonudur. Satır yalnız
  // fatura silinince gider. Okuma işlem kaydında belge metni, numara, VKN ya da tutar tutulmaz.
  db.exec(`
    CREATE TABLE IF NOT EXISTS fatura_alan_kaynaklari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fatura_id INTEGER NOT NULL REFERENCES faturalar(id) ON DELETE CASCADE,
      sube_id INTEGER NOT NULL REFERENCES subeler(id),
      revizyon INTEGER,
      alan TEXT NOT NULL,
      kalem_sira INTEGER,
      kalem_id INTEGER,
      deger TEXT,
      orijinal_metin TEXT,
      yol TEXT NOT NULL CHECK (yol IN ('xml', 'pdf_metin', 'qr', 'ocr', 'yapay_zeka', 'elle')),
      ozgun_belge_id INTEGER,
      xml_yolu TEXT,
      sayfa INTEGER,
      x REAL,
      y REAL,
      genislik REAL,
      yukseklik REAL,
      guven REAL CHECK (guven IS NULL OR (guven >= 0 AND guven <= 100)),
      secili INTEGER NOT NULL DEFAULT 1 CHECK (secili IN (0, 1)),
      kontrol INTEGER NOT NULL DEFAULT 0 CHECK (kontrol IN (0, 1)),
      gerekce TEXT,
      kullanici_id INTEGER,
      olusturma TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_fatura_alan_kaynaklari_fatura ON fatura_alan_kaynaklari (fatura_id, id);
    CREATE TRIGGER IF NOT EXISTS trg_fatura_alan_kaynagi_degismez BEFORE UPDATE ON fatura_alan_kaynaklari
    BEGIN SELECT RAISE(ABORT, 'Alan kaynağı değiştirilemez; düzeltme yeni kaynak olarak eklenir'); END;
    CREATE TABLE IF NOT EXISTS fatura_dis_aktarim_onaylari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fatura_id INTEGER NOT NULL REFERENCES faturalar(id) ON DELETE CASCADE,
      sube_id INTEGER NOT NULL REFERENCES subeler(id),
      kullanici_id INTEGER,
      hedef TEXT NOT NULL DEFAULT 'yapay_zeka' CHECK (hedef IN ('yapay_zeka')),
      sayfa_sayisi INTEGER,
      kullanildi INTEGER NOT NULL DEFAULT 0 CHECK (kullanildi IN (0, 1)),
      olusturma TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_fatura_dis_aktarim_onaylari_fatura ON fatura_dis_aktarim_onaylari (fatura_id, id);
    CREATE TABLE IF NOT EXISTS fatura_okuma_kayitlari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fatura_id INTEGER REFERENCES faturalar(id) ON DELETE SET NULL,
      sube_id INTEGER NOT NULL REFERENCES subeler(id),
      kullanici_id INTEGER,
      yol TEXT NOT NULL CHECK (yol IN ('xml', 'pdf_metin', 'qr', 'ocr', 'yapay_zeka')),
      motor TEXT,
      durum TEXT NOT NULL CHECK (durum IN ('tamam', 'bos', 'hata', 'onay_yok')),
      hata_kodu TEXT,
      sayfa_sayisi INTEGER,
      alan_sayisi INTEGER,
      kontrol_sayisi INTEGER,
      celiski_sayisi INTEGER,
      sure_ms INTEGER,
      olusturma TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_fatura_okuma_kayitlari_sube ON fatura_okuma_kayitlari (sube_id, id);
  `);

  // Fatura paketi 19 (SEMA_SURUMU 9): şube kapsamlı ürün eşleştirme hafızası, eşleşme geçmişi ve tedarikçi şablonu.
  // Eski hafıza satırları silinmez. Tek şubeli kurulumda o şubeye, birden çok şubede şubesiz (aidiyeti belirsiz)
  // aktarılır; şubesiz satır kendiliğinden bağlamaz, yalnız öneri olur (faturaEslesme.js).
  if (!db.prepare('PRAGMA table_info(fatura_urun_hafizasi)').all().some((k) => k.name === 'sube_id')) {
    const subeler = db.prepare('SELECT id FROM subeler ORDER BY id LIMIT 2').all();
    const tekSube = subeler.length === 1 ? subeler[0].id : null;
    db.exec(`
      CREATE TABLE fatura_urun_hafizasi_yeni (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sube_id INTEGER REFERENCES subeler(id) ON DELETE CASCADE,
        tedarikci_anahtar TEXT NOT NULL,
        urun_anahtar TEXT NOT NULL,
        ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
        ornek_ad TEXT,
        kullanim INTEGER NOT NULL DEFAULT 1,
        kullanici_id INTEGER,
        olusturma TEXT NOT NULL DEFAULT (datetime('now')),
        guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (sube_id, tedarikci_anahtar, urun_anahtar)
      );
    `);
    db.prepare(`INSERT INTO fatura_urun_hafizasi_yeni (sube_id, tedarikci_anahtar, urun_anahtar, ilac_id, kullanim, olusturma, guncelleme)
      SELECT ?, tedarikci_anahtar, urun_anahtar, ilac_id, kullanim, guncelleme, guncelleme FROM fatura_urun_hafizasi`).run(tekSube);
    db.exec(`
      DROP TABLE fatura_urun_hafizasi;
      ALTER TABLE fatura_urun_hafizasi_yeni RENAME TO fatura_urun_hafizasi;
    `);
  }
  sutunEkleGerekirse('fatura_kalemleri', 'urun_kodu', 'TEXT');
  sutunEkleGerekirse('faturalar', 'sablon_imzasi', 'TEXT');
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_fatura_urun_hafizasi_ilac ON fatura_urun_hafizasi (ilac_id);
    CREATE TABLE IF NOT EXISTS fatura_eslesme_gecmisi (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
      hafiza_id INTEGER,
      tedarikci_anahtar TEXT NOT NULL,
      urun_anahtar TEXT NOT NULL,
      ornek_ad TEXT,
      islem TEXT NOT NULL CHECK (islem IN ('ogren', 'duzelt', 'unut', 'geri_al')),
      onceki_ilac_id INTEGER,
      yeni_ilac_id INTEGER,
      fatura_id INTEGER,
      kullanici_id INTEGER,
      gerekce TEXT,
      kaynak_gecmis_id INTEGER,
      olusturma TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_fatura_eslesme_gecmisi_sube ON fatura_eslesme_gecmisi (sube_id, id);
    CREATE INDEX IF NOT EXISTS idx_fatura_eslesme_gecmisi_hafiza ON fatura_eslesme_gecmisi (hafiza_id);
    CREATE INDEX IF NOT EXISTS idx_fatura_eslesme_gecmisi_kaynak ON fatura_eslesme_gecmisi (kaynak_gecmis_id) WHERE kaynak_gecmis_id IS NOT NULL;
    CREATE TRIGGER IF NOT EXISTS trg_fatura_eslesme_gecmisi_degismez BEFORE UPDATE ON fatura_eslesme_gecmisi
    BEGIN SELECT RAISE(ABORT, 'Eşleşme geçmişi değiştirilemez'); END;
    CREATE TABLE IF NOT EXISTS fatura_tedarikci_sablonlari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
      tedarikci_anahtar TEXT NOT NULL,
      surum INTEGER NOT NULL,
      imza TEXT NOT NULL,
      sutunlar TEXT,
      durum TEXT NOT NULL DEFAULT 'aktif' CHECK (durum IN ('aktif', 'eski', 'kaldirildi')),
      fatura_id INTEGER REFERENCES faturalar(id) ON DELETE SET NULL,
      kullanici_id INTEGER,
      olusturma TEXT NOT NULL DEFAULT (datetime('now')),
      guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (sube_id, tedarikci_anahtar, surum)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_fatura_tedarikci_sablonu_aktif ON fatura_tedarikci_sablonlari (sube_id, tedarikci_anahtar) WHERE durum = 'aktif';
  `);

  // Fatura paketi 24 (SEMA_SURUMU 10): dijital arşiv araması, favori/etiket/OCR metin alanları ve arama indeksleri.
  // Ekleyici sütunlar faturalar tablosunda tutulduğu için mevcut yedekleme ve geri yükleme akışıyla korunur.
  sutunEkleGerekirse('faturalar', 'favori', 'INTEGER NOT NULL DEFAULT 0 CHECK (favori IN (0, 1))');
  sutunEkleGerekirse('faturalar', 'etiketler', "TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(etiketler) AND json_type(etiketler) = 'array')");
  sutunEkleGerekirse('faturalar', 'ocr_metin', 'TEXT');
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_faturalar_sube_vade ON faturalar (sube_id, vade_tarihi) WHERE vade_tarihi IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_faturalar_sube_toplam ON faturalar (sube_id, toplam);
    CREATE INDEX IF NOT EXISTS idx_faturalar_sube_favori ON faturalar (sube_id, favori) WHERE favori = 1;
    CREATE INDEX IF NOT EXISTS idx_faturalar_sube_vkn ON faturalar (sube_id, tedarikci_vkn) WHERE tedarikci_vkn IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_faturalar_sube_no ON faturalar (sube_id, fatura_no) WHERE fatura_no IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_fatura_kalemleri_parti ON fatura_kalemleri (parti_no) WHERE parti_no IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_fatura_kalemleri_urun_kodu ON fatura_kalemleri (urun_kodu) WHERE urun_kodu IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_fatura_kalemleri_barkod ON fatura_kalemleri (barkod) WHERE barkod IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_fatura_kalemleri_ilac ON fatura_kalemleri (ilac_id) WHERE ilac_id IS NOT NULL;
  `);
  // Paket 29: liste ve arşivin tarih sırası, sayfa başına kalem sayımı ve kalem sırası.
  db.exec(`
    DROP INDEX IF EXISTS idx_faturalar_sube_liste_tarih;
    CREATE INDEX IF NOT EXISTS idx_faturalar_sube_liste_gun
      ON faturalar (sube_id, COALESCE(tarih, date(olusturma, '+3 hours')), id); -- sqlYerelGun ile aynı ifade
    CREATE INDEX IF NOT EXISTS idx_fatura_kalemleri_liste_sayim
      ON fatura_kalemleri (fatura_id, ilac_kaynak);
    CREATE INDEX IF NOT EXISTS idx_fatura_kalemleri_liste_sira
      ON fatura_kalemleri (fatura_id, sira, id);
  `);
  // Raf paketleri: her okumanın ilk sonucu, kabul edilmeyen kutular dahil, kapanışa kadar doğrulanabilir.
  sutunEkleGerekirse('sayim_bolumleri', 'paket_surumu', 'INTEGER');
  db.exec(`
    CREATE TABLE IF NOT EXISTS sayim_okuma_yanitlari (
      bolum_id INTEGER NOT NULL REFERENCES sayim_bolumleri(id) ON DELETE CASCADE,
      sira INTEGER NOT NULL CHECK (sira > 0),
      okuma_id TEXT NOT NULL,
      sonuc TEXT NOT NULL,
      PRIMARY KEY (bolum_id, sira),
      UNIQUE (bolum_id, okuma_id)
    );
  `);
  // Karekod P0-6/7 (SEMA_SURUMU 13): sayım sürümü, katılan cihazlar, atanmış/iptal/çevrimdışı raflar,
  // kontrol kayıtları, hareket belirsizliği yeniden sayım bayrağı ve değiştirilemez işlem geçmişi.
  sutunEkleGerekirse('sayimlar', 'surum', 'INTEGER NOT NULL DEFAULT 1');
  sutunEkleGerekirse('sayim_kalemleri', 'yeniden_sayim', 'INTEGER NOT NULL DEFAULT 0');
  sutunEkleGerekirse('sayim_kalemleri', 'yeniden_sayim_nedeni', 'TEXT');
  sutunEkleGerekirse('sayim_bolumleri', 'cihaz_id', 'TEXT');
  sutunEkleGerekirse('sayim_bolumleri', 'cihaz_adi', 'TEXT');
  sutunEkleGerekirse('sayim_bolumleri', 'atanan_kullanici_id', 'INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL');
  sutunEkleGerekirse('sayim_bolumleri', 'atanmis', 'INTEGER NOT NULL DEFAULT 0');
  sutunEkleGerekirse('sayim_bolumleri', 'cevrimdisi_taslak', 'INTEGER NOT NULL DEFAULT 0');
  sutunEkleGerekirse('sayim_bolumleri', 'beklenen_kayit', 'INTEGER');
  sutunEkleGerekirse('sayim_bolumleri', 'iptal_gerekce', 'TEXT');
  sutunEkleGerekirse('sayim_bolumleri', 'iptal_eden_id', 'INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL');
  sutunEkleGerekirse('sayim_bolumleri', 'iptal_zamani', 'TEXT');
  sutunEkleGerekirse('sayim_bolumleri', 'yeniden_atama_kaynak_id', 'INTEGER REFERENCES sayim_bolumleri(id) ON DELETE SET NULL');
  sutunEkleGerekirse('sayim_duzeltmeleri', 'bolum_id', 'INTEGER REFERENCES sayim_bolumleri(id) ON DELETE SET NULL');
  sutunEkleGerekirse('sayim_duzeltmeleri', 'tur', "TEXT NOT NULL DEFAULT 'duzeltme'");
  db.exec(`
    CREATE TABLE IF NOT EXISTS sayim_cihazlari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sayim_id INTEGER NOT NULL REFERENCES sayimlar(id) ON DELETE CASCADE,
      sube_id INTEGER NOT NULL REFERENCES subeler(id),
      cihaz_id TEXT NOT NULL,
      cihaz_adi TEXT,
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      durum TEXT NOT NULL DEFAULT 'aktif' CHECK (durum IN ('aktif', 'kayip', 'arizali', 'ayrildi')),
      gerekce TEXT,
      katilim_zamani TEXT NOT NULL DEFAULT (datetime('now')),
      son_gorulme TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (sayim_id, cihaz_id)
    );
    CREATE INDEX IF NOT EXISTS idx_sayim_cihazlari_sayim ON sayim_cihazlari (sayim_id, durum);
  `);
  // Karekod P2 (SEMA_SURUMU 14): çok telefonlu ortak sayım ve canlı takip alanları.
  sutunEkleGerekirse('sayim_cihazlari', 'bekleyen_sayisi', 'INTEGER NOT NULL DEFAULT 0');
  sutunEkleGerekirse('sayim_cihazlari', 'gonderim_durumu', "TEXT NOT NULL DEFAULT 'hazir'");
  sutunEkleGerekirse('sayim_cihazlari', 'son_senkron_zamani', 'TEXT');
  sutunEkleGerekirse('sayim_cihazlari', 'aktif_bolum_id', 'INTEGER REFERENCES sayim_bolumleri(id) ON DELETE SET NULL');
  sutunEkleGerekirse('sayim_cihazlari', 'son_hata', 'TEXT');
  sutunEkleGerekirse('sayim_bolumleri', 'bekleyen_sayisi', 'INTEGER NOT NULL DEFAULT 0');
  sutunEkleGerekirse('sayim_bolumleri', 'son_senkron_zamani', 'TEXT');
  db.exec(`
    CREATE TABLE IF NOT EXISTS sayim_kontrol_kayitlari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sayim_id INTEGER NOT NULL REFERENCES sayimlar(id) ON DELETE CASCADE,
      bolum_id INTEGER REFERENCES sayim_bolumleri(id) ON DELETE SET NULL,
      ilac_id INTEGER REFERENCES ilaclar(id) ON DELETE SET NULL,
      okuma_id TEXT,
      kod TEXT,
      tur TEXT NOT NULL CHECK (tur IN ('katalogda_yok', 'kapsam_disi', 'bozuk', 'skt_belirsiz', 'hareket_belirsiz', 'cevrimdisi_taslak')),
      durum TEXT NOT NULL DEFAULT 'acik' CHECK (durum IN ('acik', 'cozuldu', 'yeniden_sayildi', 'yoksayildi')),
      aciklama TEXT,
      cozum_gerekce TEXT,
      cozen_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      cozum_zamani TEXT,
      olusturma TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (sayim_id, tur, okuma_id)
    );
    CREATE INDEX IF NOT EXISTS idx_sayim_kontrol_sayim ON sayim_kontrol_kayitlari (sayim_id, durum);
    CREATE TABLE IF NOT EXISTS sayim_islem_gecmisi (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sayim_id INTEGER NOT NULL REFERENCES sayimlar(id) ON DELETE CASCADE,
      sube_id INTEGER NOT NULL REFERENCES subeler(id),
      bolum_id INTEGER REFERENCES sayim_bolumleri(id) ON DELETE SET NULL,
      ilac_id INTEGER REFERENCES ilaclar(id) ON DELETE SET NULL,
      islem TEXT NOT NULL CHECK (islem IN (
        'sayim_baslat', 'cihaz_katil', 'raf_ata', 'raf_esle', 'raf_kapat',
        'raf_iptal', 'raf_yeniden_ata', 'duzeltme', 'geri_al',
        'kontrol_coz', 'hareket_uyarisi', 'stok_onay', 'sayim_iptal'
      )),
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      onaylayan_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      onceki_miktar INTEGER,
      yeni_miktar INTEGER,
      neden TEXT,
      detay TEXT,
      zaman TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sayim_islem_gecmisi_sayim ON sayim_islem_gecmisi (sayim_id, id);
    CREATE TRIGGER IF NOT EXISTS trg_sayim_islem_gecmisi_degismez BEFORE UPDATE ON sayim_islem_gecmisi
    BEGIN SELECT RAISE(ABORT, 'Sayım işlem geçmişi değiştirilemez'); END;
    CREATE TRIGGER IF NOT EXISTS trg_sayim_islem_gecmisi_silinmez BEFORE DELETE ON sayim_islem_gecmisi
    WHEN (SELECT durum FROM sayimlar WHERE id = OLD.sayim_id) = 'tamamlandi'
      AND COALESCE((SELECT deger FROM ayarlar WHERE anahtar = 'katalog_geri_yukleniyor'), '0') != '1'
    BEGIN SELECT RAISE(ABORT, 'Onaylanmış sayımın işlem geçmişi silinemez'); END;
    CREATE TRIGGER IF NOT EXISTS trg_sayim_onayli_silinmez BEFORE DELETE ON sayimlar
    WHEN OLD.durum = 'tamamlandi'
      AND COALESCE((SELECT deger FROM ayarlar WHERE anahtar = 'katalog_geri_yukleniyor'), '0') != '1'
    BEGIN SELECT RAISE(ABORT, 'Onaylanmış sayım kaydı silinemez'); END;
    CREATE TRIGGER IF NOT EXISTS trg_sayim_kalem_onayli_silinmez BEFORE DELETE ON sayim_kalemleri
    WHEN (SELECT durum FROM sayimlar WHERE id = OLD.sayim_id) = 'tamamlandi'
      AND COALESCE((SELECT deger FROM ayarlar WHERE anahtar = 'katalog_geri_yukleniyor'), '0') != '1'
    BEGIN SELECT RAISE(ABORT, 'Onaylanmış sayımın kalemleri silinemez'); END;
    CREATE TRIGGER IF NOT EXISTS trg_sayim_duzeltme_onayli_silinmez BEFORE DELETE ON sayim_duzeltmeleri
    WHEN (SELECT durum FROM sayimlar WHERE id = OLD.sayim_id) = 'tamamlandi'
      AND COALESCE((SELECT deger FROM ayarlar WHERE anahtar = 'katalog_geri_yukleniyor'), '0') != '1'
    BEGIN SELECT RAISE(ABORT, 'Onaylanmış sayımın düzeltme geçmişi silinemez'); END;
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS raf_etiketleri (
      id TEXT PRIMARY KEY NOT NULL,
      sube_id INTEGER NOT NULL REFERENCES subeler(id) ON DELETE CASCADE,
      ad TEXT NOT NULL,
      ad_anahtari TEXT NOT NULL,
      UNIQUE (sube_id, ad_anahtari)
    );
  `);
  sutunEkleGerekirse('sayim_bolumleri', 'raf_etiketi_id', 'TEXT REFERENCES raf_etiketleri(id) ON DELETE SET NULL');
  // Karekod SKT ve fark analizi (SEMA_SURUMU 16): yalnız fark çıkan ürünlere ikinci sayım ve karşılaştırma.
  db.exec(`
    CREATE TABLE IF NOT EXISTS sayim_ikinci_sayimlar (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sayim_id INTEGER NOT NULL REFERENCES sayimlar(id) ON DELETE CASCADE,
      ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
      durum TEXT NOT NULL DEFAULT 'acik' CHECK (durum IN ('acik', 'tamamlandi', 'onaylandi', 'iptal')),
      birinci_sayilan INTEGER NOT NULL,
      birinci_sistem_stok INTEGER NOT NULL,
      birinci_sonraki INTEGER NOT NULL DEFAULT 0,
      birinci_fark INTEGER NOT NULL,
      ikinci_sayilan INTEGER NOT NULL DEFAULT 0,
      ikinci_hareket_sinir INTEGER,
      karar TEXT CHECK (karar IN ('ikinci', 'birinci')),
      baslatan_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      tamamlayan_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      onaylayan_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      gerekce TEXT,
      baslangic TEXT NOT NULL DEFAULT (datetime('now')),
      bitis TEXT,
      UNIQUE (sayim_id, ilac_id)
    );
    CREATE INDEX IF NOT EXISTS idx_sayim_ikinci_sayimlar_sayim ON sayim_ikinci_sayimlar (sayim_id, durum);
    CREATE TABLE IF NOT EXISTS sayim_ikinci_sayim_okumalari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sayim_id INTEGER NOT NULL REFERENCES sayimlar(id) ON DELETE CASCADE,
      ikinci_sayim_id INTEGER NOT NULL REFERENCES sayim_ikinci_sayimlar(id) ON DELETE CASCADE,
      ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
      okuma_id TEXT NOT NULL,
      gtin TEXT,
      seri_no TEXT,
      parti_no TEXT,
      skt TEXT,
      barkod TEXT,
      bolum_id INTEGER REFERENCES sayim_bolumleri(id) ON DELETE SET NULL,
      kullanici_id INTEGER REFERENCES kullanicilar(id) ON DELETE SET NULL,
      zaman TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (sayim_id, okuma_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sayim_ikinci_okuma_seri
      ON sayim_ikinci_sayim_okumalari (sayim_id, gtin, seri_no)
      WHERE seri_no IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_sayim_ikinci_okuma_urun
      ON sayim_ikinci_sayim_okumalari (sayim_id, ilac_id);
  `);
  // Karekod performans ve büyük sayım indeksleri (SEMA_SURUMU 17): 5.000–10.000 kutuda okuma, özet, SKT ve kontrol sorgularını hızlandırır.
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sayim_karekodlari_okuma
      ON sayim_karekodlari (sayim_id, okuma_id) WHERE okuma_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_sayim_karekodlari_skt
      ON sayim_karekodlari (sayim_id, skt) WHERE skt IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_sayim_karekodlari_bolum_ilac
      ON sayim_karekodlari (bolum_id, ilac_id);
    CREATE INDEX IF NOT EXISTS idx_sayim_barkod_bolum_ilac
      ON sayim_barkod_okumalari (bolum_id, ilac_id);
    CREATE INDEX IF NOT EXISTS idx_sayim_kontrol_bolum_durum
      ON sayim_kontrol_kayitlari (bolum_id, durum);
    CREATE INDEX IF NOT EXISTS idx_sayim_gecmis_bolum_islem
      ON sayim_islem_gecmisi (sayim_id, bolum_id, islem);
    CREATE INDEX IF NOT EXISTS idx_sayim_bolumleri_sayim_durum
      ON sayim_bolumleri (sayim_id, durum);
  `);
  // Sayım başlamadan hemen önceki şube stoğu. Eski sayımlar için geriye dönük değer üretilmez.
  db.exec(`CREATE TABLE IF NOT EXISTS sayim_baslangic_stoklari (
    sayim_id INTEGER NOT NULL REFERENCES sayimlar(id) ON DELETE CASCADE,
    ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE,
    stok INTEGER NOT NULL,
    PRIMARY KEY (sayim_id, ilac_id)
  )`);
  // Karekod P0-2 (SEMA_SURUMU 19): sayım içinde normalleştirilmiş GTIN + seri ve okuma kimliği
  // veritabanı düzeyinde tekil olsun (başındaki sıfır farklıysa da aynı kutu ikinci kez eklenmez).
  db.exec(`
    DELETE FROM sayim_karekodlari
    WHERE id IN (
      SELECT k1.id
      FROM sayim_karekodlari k1
      JOIN sayim_karekodlari k2
        ON k2.sayim_id = k1.sayim_id
       AND ltrim(trim(k2.gtin), '0') = ltrim(trim(k1.gtin), '0')
       AND k2.seri_no = k1.seri_no
       AND (
         (k2.ilac_id IS NOT NULL AND k1.ilac_id IS NULL)
         OR ((k2.ilac_id IS NOT NULL) = (k1.ilac_id IS NOT NULL) AND k2.id < k1.id)
       )
    );
    UPDATE sayim_karekodlari
    SET gtin = ltrim(trim(gtin), '0')
    WHERE gtin != ltrim(trim(gtin), '0')
      AND ltrim(trim(gtin), '0') != '';
    UPDATE sayim_karekodlari
    SET okuma_id = NULL
    WHERE okuma_id IS NOT NULL
      AND id IN (
        SELECT k1.id
        FROM sayim_karekodlari k1
        JOIN sayim_karekodlari k2
          ON k2.sayim_id = k1.sayim_id
         AND k2.okuma_id = k1.okuma_id
         AND k2.id < k1.id
      );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_sayim_karekodlari_norm_gtin_seri
      ON sayim_karekodlari (sayim_id, ltrim(trim(gtin), '0'), seri_no);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_sayim_karekodlari_okuma
      ON sayim_karekodlari (sayim_id, okuma_id) WHERE okuma_id IS NOT NULL;
  `);
  // Fatura ödeme şekli (SEMA_SURUMU 20): peşin / vadeli / haftalık / belirsiz, tespitin kaynağı ve dayanağı.
  // Eski kayıtlar: vade tarihi olan 'vadeli', olmayan 'belirsiz'. Tedarikçiye varsayılan ödeme şekli ve haftalık ödeme günü.
  sutunEkleGerekirse('faturalar', 'odeme_sekli', "TEXT CHECK (odeme_sekli IS NULL OR odeme_sekli IN ('pesin', 'vadeli', 'haftalik', 'belirsiz'))");
  sutunEkleGerekirse('faturalar', 'odeme_sekli_kaynak', "TEXT CHECK (odeme_sekli_kaynak IS NULL OR odeme_sekli_kaynak IN ('ubl', 'ocr', 'tedarikci_varsayilan', 'kullanici'))");
  sutunEkleGerekirse('faturalar', 'odeme_sekli_dayanak', 'TEXT');
  sutunEkleGerekirse('faturalar', 'odeme_araci', "TEXT CHECK (odeme_araci IS NULL OR odeme_araci IN ('nakit', 'kredi_karti'))");
  // 1: vade_tarihi belgede yazmıyor, ödeme şeklinden hesaplandı (yeniden tespitte yeniden hesaplanır)
  sutunEkleGerekirse('faturalar', 'vade_hesaplanan', 'INTEGER NOT NULL DEFAULT 0');
  sutunEkleGerekirse('tedarikciler', 'varsayilan_odeme_sekli', "TEXT CHECK (varsayilan_odeme_sekli IS NULL OR varsayilan_odeme_sekli IN ('pesin', 'vadeli', 'haftalik', 'belirsiz'))");
  sutunEkleGerekirse('tedarikciler', 'haftalik_odeme_gunu', 'INTEGER CHECK (haftalik_odeme_gunu IS NULL OR haftalik_odeme_gunu BETWEEN 1 AND 7)');
  db.exec(`
    UPDATE faturalar SET odeme_sekli = CASE WHEN vade_tarihi IS NOT NULL AND vade_tarihi <> '' THEN 'vadeli' ELSE 'belirsiz' END
      WHERE odeme_sekli IS NULL;
    CREATE INDEX IF NOT EXISTS idx_faturalar_sube_odeme_sekli ON faturalar (sube_id, odeme_sekli);
  `);
  // Öğrenen fatura okuma (SEMA_SURUMU 21): depo (VKN) bazında öğrenme durumu, sayaçlar ve kurallar.
  // Kişisel veri tutulmaz: yalnız şube, depo VKN'si, ürün adı/etiket kuralları ve sayaçlar.
  db.exec(`
    CREATE TABLE IF NOT EXISTS fatura_ogrenme_depolari (
      sube_id INTEGER NOT NULL REFERENCES subeler(id),
      vkn TEXT NOT NULL CHECK (length(vkn) BETWEEN 10 AND 11),
      durum TEXT NOT NULL DEFAULT 'ogreniyor' CHECK (durum IN ('ogreniyor', 'ogrenildi')),
      ardisik_uyum INTEGER NOT NULL DEFAULT 0,
      karsilastirma INTEGER NOT NULL DEFAULT 0,
      yz_cagrisi INTEGER NOT NULL DEFAULT 0,
      yerel_okuma INTEGER NOT NULL DEFAULT 0,
      kullanici_duzeltmesi INTEGER NOT NULL DEFAULT 0,
      son_fark_sayisi INTEGER,
      odeme_sekli TEXT CHECK (odeme_sekli IS NULL OR odeme_sekli IN ('pesin', 'vadeli', 'haftalik')),
      odeme_kaynak TEXT CHECK (odeme_kaynak IS NULL OR odeme_kaynak IN ('yapay_zeka', 'kullanici')),
      odeme_ardisik INTEGER NOT NULL DEFAULT 0,
      odeme_dayanak TEXT,
      guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (sube_id, vkn)
    );
    CREATE TABLE IF NOT EXISTS fatura_ogrenme_kurallari (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id),
      vkn TEXT NOT NULL,
      tur TEXT NOT NULL CHECK (tur IN ('metin', 'etiket')),
      kaynak TEXT NOT NULL CHECK (kaynak IN ('yapay_zeka', 'kullanici')),
      anahtar TEXT NOT NULL,
      deger TEXT NOT NULL,
      sayac INTEGER NOT NULL DEFAULT 1,
      guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (sube_id, vkn, tur, anahtar)
    );
  `);
  sutunEkleGerekirse('fatura_ogrenme_depolari', 'ogrenilme_tarihi', 'TEXT');
  sutunEkleGerekirse('fatura_ogrenme_kurallari', 'kapali', 'INTEGER NOT NULL DEFAULT 0');
  sutunEkleGerekirse('fatura_ogrenme_kurallari', 'faturalar', "TEXT NOT NULL DEFAULT '[]'");
  db.exec(`
    CREATE TABLE IF NOT EXISTS fatura_ogrenme_yedegi (
      sube_id INTEGER PRIMARY KEY REFERENCES subeler(id), vkn TEXT NOT NULL, durum TEXT NOT NULL,
      olusturma TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS fatura_yz_kullanimi (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fatura_id INTEGER REFERENCES faturalar(id) ON DELETE SET NULL,
      sube_id INTEGER NOT NULL REFERENCES subeler(id),
      model TEXT, saglayici TEXT NOT NULL, giris INTEGER, cikis INTEGER,
      onbellek_okuma INTEGER, onbellek_yazma INTEGER,
      basarili INTEGER NOT NULL, olusturma TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_fatura_yz_kullanimi_sube ON fatura_yz_kullanimi (sube_id, olusturma, fatura_id);
  `);
  // E-postadan fatura alma (SEMA_SURUMU 26): işlenen iletiler (UIDVALIDITY + UID). Konu ve metin tutulmaz.
  // epostadan: gönderen taklit edilebildiği için bu fatura eczacı onayı olmadan stoğa ya da borca girmez.
  sutunEkleGerekirse('faturalar', 'epostadan', 'INTEGER NOT NULL DEFAULT 0');
  db.exec(`
    CREATE TABLE IF NOT EXISTS fatura_eposta_iletileri (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sube_id INTEGER NOT NULL REFERENCES subeler(id),
      kutu TEXT NOT NULL,
      uid_gecerlik INTEGER NOT NULL,
      uid INTEGER NOT NULL,
      sonuc TEXT NOT NULL CHECK (sonuc IN ('isleniyor', 'alindi', 'hatali', 'belge_yok', 'izinsiz')),
      deneme INTEGER NOT NULL DEFAULT 0,
      gonderen TEXT,
      belgeler TEXT,
      kuyruk_is_id INTEGER REFERENCES fatura_kuyruk_isleri(id) ON DELETE SET NULL,
      guncelleme TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (sube_id, kutu, uid_gecerlik, uid)
    );
    CREATE INDEX IF NOT EXISTS idx_fatura_eposta_iletileri_sube ON fatura_eposta_iletileri (sube_id, guncelleme);
  `);
  require('./kronikTakvimSema').kur(db);
  require('./itsSabahSema')(db);
  require('./sgkAlacakSema').kur(db);
} // semaKur() sonu

// Eksik hazir kurallari ekler (eczacinin duzelttikleri korunur); eski bir yedek geri yuklenince de cagrilir
function baslangicReceteKurallari() {
  const ekle = db.prepare(
    `INSERT OR IGNORE INTO recete_kurallari (kod, ad, anahtar, rapor_gerekli, branslar, icd, max_gunluk_doz, doz_birimi, aciklama, kaynak)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'baslangic')`
  );
  for (const k of require('./receteKontrol').BASLANGIC_KURALLARI) {
    ekle.run(k.kod, k.ad, k.anahtar, k.rapor_gerekli || 0, k.branslar || null, k.icd || null, k.max_gunluk_doz ?? null, k.doz_birimi || null, k.aciklama || null);
  }
}

function baslangicBasvuru() {
  const ekle = db.prepare("INSERT OR IGNORE INTO recete_basvuru (tur, baslik, metin, kaynak, baslangic_kod) VALUES (?, ?, ?, 'baslangic', ?)");
  for (const k of require('./receteBasvuru').BASLANGIC) ekle.run(k.tur, k.baslik, k.metin, k.kod);
}

function baslangicCaprazSatis() {
  const ekle = db.prepare(
    `INSERT OR IGNORE INTO capraz_satis_kurallari (tur, tetik_tur, tetik, urun_anahtar, gerekce, yas_gruplari, kaynak, baslangic_kod)
     VALUES (?, ?, ?, ?, ?, ?, 'baslangic', ?)`
  );
  for (const k of require('./caprazSatisVeri').BASLANGIC) ekle.run(k.tur, k.tetik_tur, k.tetik, k.urun_anahtar, k.gerekce, k.yas_gruplari || null, k.kod);
}

// Geri alma izleri, işlem geçmişinden daha kısa süre saklanır.
const { sqlYerelGun, yerelGun } = require('./zaman');
const aktarimGuncelMiSql = (alan) => sqlYerelGun(alan) + ' >= ?';
function aktarimIzleriniTemizle() {
  db.prepare(
    "DELETE FROM veri_aktarim_kayitlari WHERE aktarim_id IN (SELECT id FROM veri_aktarimlari WHERE durum IN ('geri_alindi', 'kismi_geri_alindi') OR NOT (" +
    aktarimGuncelMiSql('zaman') + '))'
  ).run(yerelGun(-90));
}

const ornekVeri = require('./ornekVeri');
ornekVeri.baglamiAyarla({ db, ayarOku, ayarYaz, hashPassword });

const satisOzeti = require('./satisOzeti');
let satisOzetiBekleyen;
const mevcutSemaSurumu = db.prepare('PRAGMA user_version').get().user_version;
// Sema 34 iki dalda ayri yazildi: geri cagirma sutunlari olmayan 34 surumlu gelistirici kopyasi da tamamlanir
const semaYarim = !db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'idx_geri_cagirma_acik'").get();
if (mevcutSemaSurumu !== SEMA_SURUMU || semaYarim) {
  siparisCheckGocunuYap();
  sayimBolumleriCheckGocunuYap();
  bildirimCihaziCheckGocunuYap();
  db.exec('BEGIN IMMEDIATE');
  try {
    // Sıfırdan kurulum: son şemanın tablo/dizinleri tek seferde kurulur, semaKur() eksik kalanı tamamlar.
    // Varsayılan hesapların parola özetleri bu sırada işçide hesaplanır.
    if (mevcutSemaSurumu === 0 && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
      if (require('node:worker_threads').isMainThread) require('./sifreOnHesap').onHesapla(ornekVeri.VARSAYILAN_KULLANICILAR.map((k) => k.sifre));
      require('./semaAnligi').bosVeritabaninaUygula(baseDb);
    }
    semaKur();
    satisOzetiBekleyen = satisOzeti.kur(db).bekleyen;
    db.exec(`PRAGMA user_version = ${SEMA_SURUMU}`);
    db.exec('COMMIT');
  } catch (err) {
    if (db.isTransaction !== false) db.exec('ROLLBACK');
    throw err;
  }
} else {
  // Mevcut veritabani guncel sema surumunde: yalnizca eksik FTS5 veya satis ozeti denetimi yapilir.
  ilacAramaFtsKur();
  satisOzetiBekleyen = satisOzeti.kur(db).bekleyen;
}

if (db.prepare('SELECT 1 FROM veri_aktarim_kayitlari LIMIT 1').get()) aktarimIzleriniTemizle();
if (satisOzetiBekleyen > 0 && require('node:worker_threads').isMainThread) satisOzeti.arkaPlandaDoldur(baseDb);

// WAL ve boş alan bakımı. Açılışta yalnız journal_size_limit kurulur; geri kalanı zamanlayıcıyla çalışır.
// Denetim noktası bekleme yapmaz (busy_timeout 0), böylece uzun okuyucu varken olay döngüsü durmaz.
const WAL_TIPIK_BAYT = 16 * 1024 * 1024;
const WAL_YOGUN_BAYT = 64 * 1024 * 1024;
const BOS_SAYFA_ORANI = 0.2;
const BOS_SAYFA_EN_AZ = 2048;
const BAKIM_SAATLERI = [3, 4];

function walBayti(dosya = dbPath) {
  if (dosya === ':memory:') return 0;
  try {
    return fs.statSync(dosya + '-wal').size;
  } catch {
    return 0;
  }
}

function vtDurumu(baglanti = baseDb, dosya = dbPath) {
  const s = baglanti.prepare('SELECT * FROM pragma_page_count, pragma_freelist_count, pragma_page_size, pragma_cache_size').get();
  return {
    sayfa: s.page_count, bos_sayfa: s.freelist_count, bos_oran: s.page_count ? s.freelist_count / s.page_count : 0,
    db_bayt: s.page_count * s.page_size, wal_bayt: walBayti(dosya), cache_size: s.cache_size
  };
}

function walBakimi(baglanti = baseDb, dosya = dbPath) {
  const once = walBayti(dosya);
  if (dosya === ':memory:' || baglanti.isTransaction || once <= WAL_TIPIK_BAYT) return { once, wal_bayt: once, islem: 'yok' };
  const pasif = baglanti.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
  let islem = pasif.busy || pasif.log !== pasif.checkpointed ? 'okuyucu_bekliyor' : 'pasif';
  if (islem === 'pasif') {
    baglanti.exec('PRAGMA busy_timeout = 0');
    try {
      if (!baglanti.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy) islem = 'kisaltildi';
    } finally {
      baglanti.exec('PRAGMA busy_timeout = 5000');
    }
  }
  return { once, wal_bayt: walBayti(dosya), islem };
}

// Yalnız değişen tablolar ve en çok 400 satırlık örnekle istatistik (sqlite_stat1) güncellenir.
function vtOptimize(baglanti = baseDb) {
  if (baglanti.isTransaction) return false;
  baglanti.exec('PRAGMA analysis_limit = 400; PRAGMA optimize');
  return true;
}

// Boş sayfa oranı eşiği aşarsa VACUUM gece penceresinde ayrı bağlantıda (işçi) yapılır.
function bosAlanBakimiGerekli(durum) {
  return durum.bos_sayfa >= BOS_SAYFA_EN_AZ && durum.bos_oran >= BOS_SAYFA_ORANI;
}

function bosAlanBakimi({ dosya = dbPath, baglanti = baseDb, saat = require('./zaman').yerelSimdi().getUTCHours(), zorla = false } = {}) {
  if (dosya === ':memory:') return Promise.resolve({ yapildi: false, sebep: 'bellek' });
  const durum = vtDurumu(baglanti, dosya);
  if (!bosAlanBakimiGerekli(durum)) return Promise.resolve({ yapildi: false, sebep: 'esik_alti', durum });
  if (!zorla && !BAKIM_SAATLERI.includes(saat)) return Promise.resolve({ yapildi: false, sebep: 'pencere_disi', durum });
  try {
    const { bavail, bsize } = fs.statfsSync(path.dirname(dosya));
    if (bavail * bsize < 2 * durum.db_bayt + WAL_YOGUN_BAYT) return Promise.resolve({ yapildi: false, sebep: 'disk_dolu', durum });
  } catch { /* statfs desteklenmezse VACUUM kendi hatasını verir */ }
  const { Worker } = require('node:worker_threads');
  const kod = `const { workerData, parentPort } = require('node:worker_threads');
    const vt = new (require('node:sqlite').DatabaseSync)(workerData.dosya);
    try {
      vt.exec('PRAGMA busy_timeout = 2000; VACUUM');
      parentPort.postMessage({ busy: vt.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy });
    } finally { vt.close(); }`;
  return new Promise((tamam) => {
    const isci = new Worker(kod, { eval: true, workerData: { dosya } });
    let mesaj = null;
    isci.once('message', (m) => { mesaj = m; });
    isci.once('error', (hata) => tamam({ yapildi: false, sebep: 'hata', hata: hata.message, durum }));
    isci.once('exit', () => { if (mesaj) tamam({ yapildi: true, once: durum, durum: vtDurumu(baglanti, dosya) }); });
  });
}

let bakimZamanlayicilari = [];
function bakimiBaslat() {
  if (bakimZamanlayicilari.length || dbPath === ':memory:' || !require('node:worker_threads').isMainThread) return false;
  const guvenli = (ad, is) => () => {
    try {
      const sonuc = is();
      if (sonuc && typeof sonuc.then === 'function') sonuc.catch((hata) => console.error(`Veritabanı bakımı (${ad}):`, hata.message));
    } catch (hata) {
      console.error(`Veritabanı bakımı (${ad}):`, hata.message);
    }
  };
  bakimZamanlayicilari = [
    setTimeout(guvenli('optimize', () => vtOptimize()), 2 * 60 * 1000),
    setInterval(guvenli('optimize', () => vtOptimize()), 6 * 60 * 60 * 1000),
    setInterval(guvenli('wal', () => walBakimi()), 60 * 1000),
    setInterval(guvenli('bos alan', () => (require('./yazmaKilidi').bakimda() ? null : bosAlanBakimi())), 60 * 60 * 1000),
  ];
  for (const z of bakimZamanlayicilari) z.unref();
  return true;
}
function bakimiDurdur() {
  for (const z of bakimZamanlayicilari) clearTimeout(z);
  bakimZamanlayicilari = [];
}
if (process.env.ECZAM_VT_BAKIMI !== '0') bakimiBaslat();

module.exports = { SEMA_SURUMU, WAL_TIPIK_BAYT, WAL_YOGUN_BAYT, walBayti, vtDurumu, walBakimi, vtOptimize, bosAlanBakimiGerekli, bosAlanBakimi, bakimiBaslat, bakimiDurdur, aktarimIzleriniTemizle, aktarimGuncelMiSql, baseDb, dbContext, db, hashPassword, verifyPassword, ayarOku, ayarYaz, ayarIstekBaglami, ekstreIzlemeDeposu, baslangicReceteKurallari, baslangicBasvuru, baslangicCaprazSatis, depoIadeCariBagiKur, demoMetinleriniDuzelt: require('./ornekVeri').demoMetinleriniDuzelt };
