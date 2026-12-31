// Gölge satış özeti: şube / yerel gün (/ ürün / kategori) bazında satış toplamları.
// İptal edilen satış (satislar.iptal_tarihi dolu) özete girmez. Ürün ve kategori tutarı fişteki indirim ve puan düşülmüş
// tutardır (netCiro.js). İadeler özette yoktur: az oldukları için okuyan yer iade defterinden düşer.
// Ham defter (satislar + satis_kalemleri) tek doğru kaynaktır. Tetikleyiciler her yazmada özetleri
// aynı işlem içinde günceller; geri alınan işlem özeti de geri alır. Özet yalnızca okuma hızı içindir:
// bayrak kapalıysa, saat farkı değiştiyse, doldurma sürüyorsa ya da şubede biçimi standart olmayan
// tarih varsa rapor ham sorguya döner.
const { iptalsizSatis } = require('./satisIptali');
const { netCiro } = require('./netCiro');
const { saatFarki } = require('./zaman');

// Tetikleyici veya tablo tanımı değişirse artırılır; açılışta özet yeniden kurulur.
const SURUM = 3;
// Bir doldurma adımı (satış sayısı): büyük dosyada olay döngüsünü onlarca ms'den uzun tutmasın.
const ADIM_SATIS = 500;
// Bu kadar satışa kadar ilk kurulum açılışta tek seferde biter, üstü arka planda parça parça dolar.
const ESZAMANLI_SINIR = 2000;
const TETIKLEYICILER = [
  'trg_satis_ozeti_satis_ekle',
  'trg_satis_ozeti_satis_ekle_kalem',
  'trg_satis_ozeti_satis_sil',
  'trg_satis_ozeti_satis_guncelle',
  'trg_satis_ozeti_kalem_ekle',
  'trg_satis_ozeti_kalem_sil_once',
  'trg_satis_ozeti_kalem_sil',
  'trg_satis_ozeti_kalem_guncelle_once',
  'trg_satis_ozeti_kalem_guncelle',
  'trg_satis_ozeti_ilac_ekle',
  'trg_satis_ozeti_ilac_sil',
  'trg_satis_ozeti_ilac_guncelle'
];

const farkMetni = (fark) => `${fark >= 0 ? '+' : ''}${fark} hours`;
// Yalnızca 'YYYY-AA-GG SS:DD:ss' biçimindeki geçerli UTC damgaları güne bağlanır. Bu biçimde metin
// karşılaştırması zaman sırasıyla aynıdır. Diğer kayıtlar '' gününe düşer ve o şubede ham sorgu kullanılır.
const gunIfadesi = (t, fark) => `(CASE WHEN datetime(${t}) = ${t} THEN COALESCE(date(${t}, '${farkMetni(fark)}'), '') ELSE '' END)`;
// Satırın özete giren tutarı; sa: satışın sorgudaki adı (tetikleyicide NEW / OLD)
const kalemCirosu = (k, sa) => `COALESCE(${netCiro(k, sa)}, 0)`;
const kategoriIfadesi = (k) => `COALESCE(NULLIF(TRIM(${k}), ''), 'Diğer')`;
// Doldurma sürerken (islenen, kesim] aralığındaki satışlara tetikleyici dokunmaz; doldurma onları
// sırası geldiğinde güncel halleriyle okur.
const izlenir = (id) => `(${id} <= d.islenen OR ${id} > d.kesim)`;

const gunEkle = (isaret) => `ON CONFLICT (sube_id, gun) DO UPDATE SET
    satis_adedi = satis_adedi ${isaret} excluded.satis_adedi, toplam_tutar = toplam_tutar ${isaret} excluded.toplam_tutar`;
const urunEkle = (isaret) => `ON CONFLICT (sube_id, gun, ilac_id) DO UPDATE SET
    kalem_sayisi = kalem_sayisi ${isaret} excluded.kalem_sayisi, adet = adet ${isaret} excluded.adet, ciro = ciro ${isaret} excluded.ciro`;
const kategoriEkle = (isaret) => `ON CONFLICT (sube_id, gun, kategori) DO UPDATE SET
    kalem_sayisi = kalem_sayisi ${isaret} excluded.kalem_sayisi, ciro = ciro ${isaret} excluded.ciro`;
// Sayacı sıfıra inen satırlar tetikleyicide silinmez (anahtar başına ek arama gerekirdi); okuyucular
// sayacı sıfır olan satırları yok sayar, yeniden kurma bunları temizler.

function tablolariOlustur(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS satis_ozet_durum (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      surum INTEGER NOT NULL,
      saat_farki INTEGER NOT NULL,
      kesim INTEGER NOT NULL,
      islenen INTEGER NOT NULL,
      guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS satis_ozet_gun (
      sube_id INTEGER NOT NULL,
      gun TEXT NOT NULL,
      satis_adedi INTEGER NOT NULL DEFAULT 0,
      toplam_tutar REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (sube_id, gun)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS satis_ozet_urun (
      sube_id INTEGER NOT NULL,
      gun TEXT NOT NULL,
      ilac_id INTEGER NOT NULL,
      kalem_sayisi INTEGER NOT NULL DEFAULT 0,
      adet INTEGER NOT NULL DEFAULT 0,
      ciro REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (sube_id, gun, ilac_id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS satis_ozet_kategori (
      sube_id INTEGER NOT NULL,
      gun TEXT NOT NULL,
      kategori TEXT NOT NULL,
      kalem_sayisi INTEGER NOT NULL DEFAULT 0,
      ciro REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (sube_id, gun, kategori)
    ) WITHOUT ROWID;
  `);
}

// Bir satışın kalemlerini (varsa) ürün ve kategori özetine ekler/çıkarır.
function kalemleriYansit(satis, gun, isaret) {
  const satisId = `${satis}.id`;
  const subeId = `${satis}.sube_id`;
  return `
    INSERT INTO satis_ozet_urun (sube_id, gun, ilac_id, kalem_sayisi, adet, ciro)
      SELECT ${subeId}, ${gun}, sk.ilac_id, COUNT(*), SUM(COALESCE(sk.adet, 0)), SUM(${kalemCirosu('sk', satis)})
      FROM satis_kalemleri sk WHERE sk.satis_id = ${satisId} GROUP BY sk.ilac_id
    ${urunEkle(isaret)};
    INSERT INTO satis_ozet_kategori (sube_id, gun, kategori, kalem_sayisi, ciro)
      SELECT ${subeId}, ${gun}, ${kategoriIfadesi('i.kategori')}, COUNT(*), SUM(${kalemCirosu('sk', satis)})
      FROM satis_kalemleri sk JOIN ilaclar i ON i.id = sk.ilac_id WHERE sk.satis_id = ${satisId} GROUP BY 3
    ${kategoriEkle(isaret)};`;
}

// Verilen satışların bütün kalemleri; ebeveyn satış yoksa (kademeli silme, yetim kalem) hiçbir şey yazmaz.
function satislariYansit(idler, isaret, fark) {
  const kaynak = `satis_kalemleri sk ON sk.satis_id = sa.id`;
  const kosul = `sa.id IN (${idler}) AND ${iptalsizSatis('sa')} AND ${izlenir('sa.id')}`;
  return `
    INSERT INTO satis_ozet_urun (sube_id, gun, ilac_id, kalem_sayisi, adet, ciro)
      SELECT sa.sube_id, ${gunIfadesi('sa.tarih', fark)}, sk.ilac_id, COUNT(*), SUM(COALESCE(sk.adet, 0)), SUM(${kalemCirosu('sk', 'sa')})
      FROM satis_ozet_durum d CROSS JOIN satislar sa JOIN ${kaynak} WHERE ${kosul} GROUP BY 1, 2, 3
    ${urunEkle(isaret)};
    INSERT INTO satis_ozet_kategori (sube_id, gun, kategori, kalem_sayisi, ciro)
      SELECT sa.sube_id, ${gunIfadesi('sa.tarih', fark)}, ${kategoriIfadesi('i.kategori')}, COUNT(*), SUM(${kalemCirosu('sk', 'sa')})
      FROM satis_ozet_durum d CROSS JOIN satislar sa JOIN ${kaynak} JOIN ilaclar i ON i.id = sk.ilac_id WHERE ${kosul} GROUP BY 1, 2, 3
    ${kategoriEkle(isaret)};`;
}

// Eklenen tek kalemin özete etkisi; ebeveyn satış yoksa (yetim kalem) ham sorgudaki JOIN gibi sayılmaz.
function kalemYansit(k, isaret, fark) {
  return `
    INSERT INTO satis_ozet_urun (sube_id, gun, ilac_id, kalem_sayisi, adet, ciro)
      SELECT sa.sube_id, ${gunIfadesi('sa.tarih', fark)}, ${k}.ilac_id, 1, COALESCE(${k}.adet, 0), ${kalemCirosu(k, 'sa')}
      FROM satislar sa, satis_ozet_durum d WHERE sa.id = ${k}.satis_id AND ${iptalsizSatis('sa')} AND ${izlenir('sa.id')}
    ${urunEkle(isaret)};
    INSERT INTO satis_ozet_kategori (sube_id, gun, kategori, kalem_sayisi, ciro)
      SELECT sa.sube_id, ${gunIfadesi('sa.tarih', fark)}, ${kategoriIfadesi('i.kategori')}, 1, ${kalemCirosu(k, 'sa')}
      FROM satislar sa, ilaclar i, satis_ozet_durum d WHERE sa.id = ${k}.satis_id AND ${iptalsizSatis('sa')} AND i.id = ${k}.ilac_id AND ${izlenir('sa.id')}
    ${kategoriEkle(isaret)};`;
}

// Ürünün kategorisi değişince (ya da ürün silinip eklenince) o ürünün izlenen kalemlerini kategoriler arasında
// taşır. Ham kalemler mevcut ilac_id dizininden okunur; özet tablosuna ayrıca dizin gerekmez.
function ilacYansit(ilac, isaret, fark) {
  return `
    INSERT INTO satis_ozet_kategori (sube_id, gun, kategori, kalem_sayisi, ciro)
      SELECT sa.sube_id, ${gunIfadesi('sa.tarih', fark)}, ${kategoriIfadesi(ilac + '.kategori')}, COUNT(*), SUM(${kalemCirosu('sk', 'sa')})
      FROM satis_kalemleri sk JOIN satislar sa ON sa.id = sk.satis_id, satis_ozet_durum d
      WHERE sk.ilac_id = ${ilac}.id AND ${iptalsizSatis('sa')} AND ${izlenir('sa.id')} GROUP BY 1, 2
    ${kategoriEkle(isaret)};`;
}

function tetikleyicileriOlustur(db, fark) {
  const gun = (t) => gunIfadesi(t, fark);
  db.exec(`
    CREATE TRIGGER trg_satis_ozeti_satis_ekle AFTER INSERT ON satislar
    WHEN ${iptalsizSatis('NEW')} AND EXISTS (SELECT 1 FROM satis_ozet_durum d WHERE ${izlenir('NEW.id')}) BEGIN
      INSERT INTO satis_ozet_gun (sube_id, gun, satis_adedi, toplam_tutar)
        VALUES (NEW.sube_id, ${gun('NEW.tarih')}, 1, COALESCE(NEW.toplam_tutar, 0))
      ${gunEkle('+')};
    END;

    -- Yalnızca kalemi satıştan önce yazılmış (yabancı anahtar kapalıyken) kayıtlar için çalışır.
    CREATE TRIGGER trg_satis_ozeti_satis_ekle_kalem AFTER INSERT ON satislar
    WHEN ${iptalsizSatis('NEW')} AND EXISTS (SELECT 1 FROM satis_kalemleri WHERE satis_id = NEW.id)
      AND EXISTS (SELECT 1 FROM satis_ozet_durum d WHERE ${izlenir('NEW.id')}) BEGIN
      ${kalemleriYansit('NEW', gun('NEW.tarih'), '+')}
    END;

    -- BEFORE: kademeli silmede kalemler satıştan önce gider, sonra satış satırı artık görünmez.
    CREATE TRIGGER trg_satis_ozeti_satis_sil BEFORE DELETE ON satislar
    WHEN ${iptalsizSatis('OLD')} AND EXISTS (SELECT 1 FROM satis_ozet_durum d WHERE ${izlenir('OLD.id')}) BEGIN
      INSERT INTO satis_ozet_gun (sube_id, gun, satis_adedi, toplam_tutar)
        VALUES (OLD.sube_id, ${gun('OLD.tarih')}, 1, COALESCE(OLD.toplam_tutar, 0))
      ${gunEkle('-')};
      ${kalemleriYansit('OLD', gun('OLD.tarih'), '-')}
    END;

    CREATE TRIGGER trg_satis_ozeti_satis_guncelle AFTER UPDATE OF id, sube_id, tarih, toplam_tutar, iptal_tarihi, ara_toplam, kampanya_indirimi ON satislar
    WHEN OLD.id IS NOT NEW.id OR OLD.sube_id IS NOT NEW.sube_id OR OLD.tarih IS NOT NEW.tarih
      OR OLD.toplam_tutar IS NOT NEW.toplam_tutar OR OLD.ara_toplam IS NOT NEW.ara_toplam OR OLD.kampanya_indirimi IS NOT NEW.kampanya_indirimi OR (OLD.iptal_tarihi IS NULL) <> (NEW.iptal_tarihi IS NULL) BEGIN
      INSERT INTO satis_ozet_gun (sube_id, gun, satis_adedi, toplam_tutar)
        SELECT OLD.sube_id, ${gun('OLD.tarih')}, 1, COALESCE(OLD.toplam_tutar, 0) FROM satis_ozet_durum d WHERE ${iptalsizSatis('OLD')} AND ${izlenir('OLD.id')}
      ${gunEkle('-')};
      INSERT INTO satis_ozet_gun (sube_id, gun, satis_adedi, toplam_tutar)
        SELECT NEW.sube_id, ${gun('NEW.tarih')}, 1, COALESCE(NEW.toplam_tutar, 0) FROM satis_ozet_durum d WHERE ${iptalsizSatis('NEW')} AND ${izlenir('NEW.id')}
      ${gunEkle('+')};
      INSERT INTO satis_ozet_urun (sube_id, gun, ilac_id, kalem_sayisi, adet, ciro)
        SELECT OLD.sube_id, ${gun('OLD.tarih')}, sk.ilac_id, COUNT(*), SUM(COALESCE(sk.adet, 0)), SUM(${kalemCirosu('sk', 'OLD')})
        FROM satis_kalemleri sk, satis_ozet_durum d WHERE sk.satis_id = OLD.id AND ${iptalsizSatis('OLD')} AND ${izlenir('OLD.id')} GROUP BY sk.ilac_id
      ${urunEkle('-')};
      INSERT INTO satis_ozet_kategori (sube_id, gun, kategori, kalem_sayisi, ciro)
        SELECT OLD.sube_id, ${gun('OLD.tarih')}, ${kategoriIfadesi('i.kategori')}, COUNT(*), SUM(${kalemCirosu('sk', 'OLD')})
        FROM satis_kalemleri sk JOIN ilaclar i ON i.id = sk.ilac_id, satis_ozet_durum d
        WHERE sk.satis_id = OLD.id AND ${iptalsizSatis('OLD')} AND ${izlenir('OLD.id')} GROUP BY 3
      ${kategoriEkle('-')};
      INSERT INTO satis_ozet_urun (sube_id, gun, ilac_id, kalem_sayisi, adet, ciro)
        SELECT NEW.sube_id, ${gun('NEW.tarih')}, sk.ilac_id, COUNT(*), SUM(COALESCE(sk.adet, 0)), SUM(${kalemCirosu('sk', 'NEW')})
        FROM satis_kalemleri sk, satis_ozet_durum d WHERE sk.satis_id = NEW.id AND ${iptalsizSatis('NEW')} AND ${izlenir('NEW.id')} GROUP BY sk.ilac_id
      ${urunEkle('+')};
      INSERT INTO satis_ozet_kategori (sube_id, gun, kategori, kalem_sayisi, ciro)
        SELECT NEW.sube_id, ${gun('NEW.tarih')}, ${kategoriIfadesi('i.kategori')}, COUNT(*), SUM(${kalemCirosu('sk', 'NEW')})
        FROM satis_kalemleri sk JOIN ilaclar i ON i.id = sk.ilac_id, satis_ozet_durum d
        WHERE sk.satis_id = NEW.id AND ${iptalsizSatis('NEW')} AND ${izlenir('NEW.id')} GROUP BY 3
      ${kategoriEkle('+')};
    END;

    CREATE TRIGGER trg_satis_ozeti_kalem_ekle AFTER INSERT ON satis_kalemleri
    WHEN EXISTS (SELECT 1 FROM satis_ozet_durum d WHERE ${izlenir('NEW.satis_id')}) BEGIN
      ${kalemYansit('NEW', '+', fark)}
    END;

    -- Silinen ya da değişen kalem sonrakilerin kuruş payını da değiştirir: satışın kalemleri önce çıkarılır, sonra yeniden eklenir.
    CREATE TRIGGER trg_satis_ozeti_kalem_sil_once BEFORE DELETE ON satis_kalemleri BEGIN
      ${satislariYansit('OLD.satis_id', '-', fark)}
    END;
    CREATE TRIGGER trg_satis_ozeti_kalem_sil AFTER DELETE ON satis_kalemleri BEGIN
      ${satislariYansit('OLD.satis_id', '+', fark)}
    END;
    CREATE TRIGGER trg_satis_ozeti_kalem_guncelle_once BEFORE UPDATE OF satis_id, ilac_id, adet, ara_toplam ON satis_kalemleri BEGIN
      ${satislariYansit('OLD.satis_id, NEW.satis_id', '-', fark)}
    END;
    CREATE TRIGGER trg_satis_ozeti_kalem_guncelle AFTER UPDATE OF satis_id, ilac_id, adet, ara_toplam ON satis_kalemleri BEGIN
      ${satislariYansit('OLD.satis_id, NEW.satis_id', '+', fark)}
    END;

    CREATE TRIGGER trg_satis_ozeti_ilac_ekle AFTER INSERT ON ilaclar
    WHEN EXISTS (SELECT 1 FROM satis_kalemleri WHERE ilac_id = NEW.id) BEGIN
      ${ilacYansit('NEW', '+', fark)}
    END;

    CREATE TRIGGER trg_satis_ozeti_ilac_sil AFTER DELETE ON ilaclar
    WHEN EXISTS (SELECT 1 FROM satis_kalemleri WHERE ilac_id = OLD.id) BEGIN
      ${ilacYansit('OLD', '-', fark)}
    END;

    CREATE TRIGGER trg_satis_ozeti_ilac_guncelle AFTER UPDATE OF id, kategori ON ilaclar
    WHEN OLD.id IS NOT NEW.id OR ${kategoriIfadesi('OLD.kategori')} IS NOT ${kategoriIfadesi('NEW.kategori')} BEGIN
      ${ilacYansit('OLD', '-', fark)}
      ${ilacYansit('NEW', '+', fark)}
    END;
  `);
}

function tetikleyicileriKaldir(db) {
  for (const ad of TETIKLEYICILER) db.exec(`DROP TRIGGER IF EXISTS ${ad}`);
}

function durumOku(db) {
  return db.prepare('SELECT surum, saat_farki, kesim, islenen FROM satis_ozet_durum WHERE id = 1').get();
}

// Tablo henüz yoksa (eski sürüm dosyası) null.
function durumOkuYoksaBos(db) {
  try {
    return durumOku(db) || null;
  } catch {
    return null;
  }
}

function tetikleyicilerTamMi(db) {
  const { n } = db.prepare(
    `SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name IN (${TETIKLEYICILER.map(() => '?').join(', ')})`
  ).get(...TETIKLEYICILER);
  return n === TETIKLEYICILER.length;
}

function islemIcinde(db, fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const sonuc = fn();
    db.exec('COMMIT');
    return sonuc;
  } catch (hata) {
    db.exec('ROLLBACK');
    throw hata;
  }
}

// (islenen, bitis] aralığındaki satışları özete ekler ve işlenen sınırını ilerletir.
function araligiDoldur(db, bas, bitis, fark) {
  const gun = gunIfadesi('sa.tarih', fark);
  db.prepare(`
    INSERT INTO satis_ozet_gun (sube_id, gun, satis_adedi, toplam_tutar)
      SELECT sa.sube_id, ${gun}, COUNT(*), SUM(COALESCE(sa.toplam_tutar, 0))
      FROM satislar sa WHERE sa.id > ? AND sa.id <= ? AND ${iptalsizSatis('sa')} GROUP BY 1, 2
    ${gunEkle('+')}`).run(bas, bitis);
  db.prepare(`
    INSERT INTO satis_ozet_urun (sube_id, gun, ilac_id, kalem_sayisi, adet, ciro)
      SELECT sa.sube_id, ${gun}, sk.ilac_id, COUNT(*), SUM(COALESCE(sk.adet, 0)), SUM(${kalemCirosu('sk', 'sa')})
      FROM satislar sa JOIN satis_kalemleri sk ON sk.satis_id = sa.id WHERE sa.id > ? AND sa.id <= ? AND ${iptalsizSatis('sa')} GROUP BY 1, 2, 3
    ${urunEkle('+')}`).run(bas, bitis);
  db.prepare(`
    INSERT INTO satis_ozet_kategori (sube_id, gun, kategori, kalem_sayisi, ciro)
      SELECT sa.sube_id, ${gun}, ${kategoriIfadesi('i.kategori')}, COUNT(*), SUM(${kalemCirosu('sk', 'sa')})
      FROM satislar sa JOIN satis_kalemleri sk ON sk.satis_id = sa.id JOIN ilaclar i ON i.id = sk.ilac_id
      WHERE sa.id > ? AND sa.id <= ? AND ${iptalsizSatis('sa')} GROUP BY 1, 2, 3
    ${kategoriEkle('+')}`).run(bas, bitis);
  db.prepare("UPDATE satis_ozet_durum SET islenen = ?, guncelleme = datetime('now') WHERE id = 1").run(bitis);
}

// Bir parça doldurur. Bitmişse ya da kurulum yoksa false döner.
function doldurmaAdimi(db, adimSatis = ADIM_SATIS) {
  return islemIcinde(db, () => {
    const durum = durumOku(db);
    if (!durum || durum.islenen >= durum.kesim) return false;
    const bitis = Math.min(durum.kesim, durum.islenen + adimSatis);
    araligiDoldur(db, durum.islenen, bitis, durum.saat_farki);
    return bitis < durum.kesim;
  });
}

function tumunuDoldur(db) {
  while (doldurmaAdimi(db, 50000));
}

// Özeti sıfırdan kurar: tetikleyiciler güncel saat farkıyla yazılır, tablolar boşaltılır ve doldurma sınırı
// o anki son satışa çekilir. Sonraki satışlar tetikleyiciyle, öncekiler doldurmayla özete girer.
function sifirdanKur(db, fark) {
  islemIcinde(db, () => {
    tablolariOlustur(db);
    tetikleyicileriKaldir(db);
    db.exec('DELETE FROM satis_ozet_gun; DELETE FROM satis_ozet_urun; DELETE FROM satis_ozet_kategori; DELETE FROM satis_ozet_durum;');
    const { kesim } = db.prepare('SELECT COALESCE(MAX(id), 0) AS kesim FROM satislar').get();
    db.prepare('INSERT INTO satis_ozet_durum (id, surum, saat_farki, kesim, islenen) VALUES (1, ?, ?, ?, 0)').run(SURUM, fark, kesim);
    tetikleyicileriOlustur(db, fark);
  });
}

// Açılış göçü. Kurulu ve güncel özet için yalnızca iki küçük okuma yapar.
// Döner: { kuruldu, bekleyen } — bekleyen > 0 ise arka planda doldurulmalı.
function kur(db, { hemen = false, eszamanliSinir = ESZAMANLI_SINIR } = {}) {
  const fark = saatFarki();
  let kuruldu = false;
  let durum = durumOkuYoksaBos(db);
  if (!durum || durum.surum !== SURUM || durum.saat_farki !== fark || !tetikleyicilerTamMi(db)) {
    sifirdanKur(db, fark);
    durum = durumOku(db);
    kuruldu = true;
  }
  if (durum.islenen < durum.kesim && (hemen || durum.kesim - durum.islenen <= eszamanliSinir)) {
    tumunuDoldur(db);
    durum = durumOku(db);
  }
  return { kuruldu, bekleyen: durum.kesim - durum.islenen };
}

// Sunucu açıldıktan sonra olay döngüsünü kısa parçalarla bölüşerek doldurur.
function arkaPlandaDoldur(db, { aralikMs = 25, adimSatis = ADIM_SATIS } = {}) {
  let zamanlayici = null;
  const adim = () => {
    zamanlayici = null;
    let devam;
    try {
      devam = doldurmaAdimi(db, adimSatis);
    } catch (hata) {
      // Kilitte tekrar denenir. Başka hatada durur; raporlar ham defterden sürer, sonraki açılış kaldığı yerden devam eder.
      if (!/locked|busy/i.test(String(hata?.message))) {
        console.warn('Satış özeti doldurulamadı:', hata?.message);
        return;
      }
      devam = true;
    }
    if (devam) {
      zamanlayici = setTimeout(adim, aralikMs);
      zamanlayici.unref?.();
    }
  };
  zamanlayici = setTimeout(adim, aralikMs);
  zamanlayici.unref?.();
  return () => zamanlayici && clearTimeout(zamanlayici);
}

// Bayrak: ECZAM_SATIS_OZETI=0 rapor okumasını ham deftere döndürür (yazma tarafı tetikleyicilerle sürer).
function bayrakAcik() {
  return process.env.ECZAM_SATIS_OZETI !== '0';
}

// Bu şube için özet okunabilir mi?
function okunabilir(db, subeId) {
  if (!bayrakAcik()) return false;
  const durum = durumOkuYoksaBos(db);
  if (!durum || durum.surum !== SURUM || durum.saat_farki !== saatFarki() || durum.islenen < durum.kesim) return false;
  return !db.prepare("SELECT 1 FROM satis_ozet_gun WHERE sube_id = ? AND gun = '' AND satis_adedi <> 0").get(subeId);
}

// Ham defterden beklenen özetle gölge tabloları karşılaştırır. fark: kuruş altı (1e-6) toleransla eşit olmayan satırlar.
function denetle(db, { ornekSayisi = 20 } = {}) {
  const durum = durumOku(db);
  if (!durum) return { hazir: false, fark_sayisi: null, farklar: [] };
  const fark = durum.saat_farki;
  const gun = gunIfadesi('sa.tarih', fark);
  const karsilastir = (beklenen, tablo, anahtarlar, degerler) => {
    const esit = anahtarlar.map((a) => `b.${a} = o.${a}`).join(' AND ');
    const degerFarki = degerler.map((v) => `ABS(COALESCE(b.${v}, 0) - COALESCE(o.${v}, 0)) > 1e-6`).join(' OR ');
    const secim = [...anahtarlar, ...degerler];
    // Sayacı sıfır olan özet satırları okuyucular gibi yok sayılır.
    const ozet = `(SELECT * FROM ${tablo} WHERE ${degerler[0]} <> 0)`;
    return db.prepare(`
      WITH b AS (${beklenen})
      SELECT '${tablo}' AS tablo, ${secim.map((a) => `b.${a} AS ${a}`).join(', ')}, ${degerler.map((v) => `o.${v} AS ozet_${v}`).join(', ')}
      FROM b LEFT JOIN ${ozet} o ON ${esit} WHERE o.${anahtarlar[0]} IS NULL OR ${degerFarki}
      UNION ALL
      SELECT '${tablo}', ${secim.map((a) => (degerler.includes(a) ? 'NULL' : `o.${a}`)).join(', ')}, ${degerler.map((v) => `o.${v}`).join(', ')}
      FROM ${ozet} o LEFT JOIN b ON ${esit} WHERE b.${anahtarlar[0]} IS NULL
    `).all();
  };
  // Doldurulmamış aralık henüz özette olmamalı; beklenen küme yalnızca izlenen satışları sayar.
  const kapsam = `WHERE ${iptalsizSatis('sa')} AND (sa.id <= ${Number(durum.islenen)} OR sa.id > ${Number(durum.kesim)})`;
  const farklar = [];
  const gunBeklenen = `SELECT sa.sube_id, ${gun} AS gun, COUNT(*) AS satis_adedi, SUM(COALESCE(sa.toplam_tutar, 0)) AS toplam_tutar
    FROM satislar sa ${kapsam} GROUP BY 1, 2`;
  farklar.push(...karsilastir(gunBeklenen, 'satis_ozet_gun', ['sube_id', 'gun'], ['satis_adedi', 'toplam_tutar']));
  const urunBeklenen = `SELECT sa.sube_id, ${gun} AS gun, sk.ilac_id, COUNT(*) AS kalem_sayisi, SUM(COALESCE(sk.adet, 0)) AS adet,
      SUM(${kalemCirosu('sk', 'sa')}) AS ciro
    FROM satislar sa JOIN satis_kalemleri sk ON sk.satis_id = sa.id ${kapsam} GROUP BY 1, 2, 3`;
  farklar.push(...karsilastir(urunBeklenen, 'satis_ozet_urun', ['sube_id', 'gun', 'ilac_id'], ['kalem_sayisi', 'adet', 'ciro']));
  const kategoriBeklenen = `SELECT sa.sube_id, ${gun} AS gun, ${kategoriIfadesi('i.kategori')} AS kategori, COUNT(*) AS kalem_sayisi,
      SUM(${kalemCirosu('sk', 'sa')}) AS ciro
    FROM satislar sa JOIN satis_kalemleri sk ON sk.satis_id = sa.id JOIN ilaclar i ON i.id = sk.ilac_id
    ${kapsam} GROUP BY 1, 2, 3`;
  farklar.push(...karsilastir(kategoriBeklenen, 'satis_ozet_kategori', ['sube_id', 'gun', 'kategori'], ['kalem_sayisi', 'ciro']));
  return {
    hazir: durum.islenen >= durum.kesim && durum.saat_farki === saatFarki() && durum.surum === SURUM,
    bekleyen: durum.kesim - durum.islenen,
    fark_sayisi: farklar.length,
    farklar: farklar.slice(0, ornekSayisi).map((r) => ({ ...r }))
  };
}

// Denetim tüm defteri toplar (büyük dosyada saniyeler). Dosya veritabanında ayrı iş parçacığında salt okunur
// bağlantı ve tek anlık görüntüyle çalışır; kasa beklemez. Bellek içi veritabanında aynı bağlantıda çalışır.
function denetleArkaPlanda(db, secenekler = {}) {
  const yol = typeof db.location === 'function' ? db.location() : null;
  if (!yol) return Promise.resolve(denetle(db, secenekler));
  const { Worker } = require('node:worker_threads');
  const kod = `
    const { parentPort, workerData } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite');
    const { denetle } = require(workerData.modul);
    const baglanti = new DatabaseSync(workerData.yol, { readOnly: true });
    try {
      baglanti.exec('PRAGMA busy_timeout = 5000; BEGIN');
      parentPort.postMessage(denetle(baglanti, workerData.secenekler));
    } finally {
      baglanti.close();
    }`;
  return new Promise((resolve, reject) => {
    const isci = new Worker(kod, { eval: true, workerData: { modul: __filename, yol, secenekler } });
    isci.once('message', resolve);
    isci.once('error', reject);
    isci.once('exit', (kod) => kod !== 0 && reject(new Error(`Satış özeti denetimi ${kod} koduyla bitti`)));
  });
}

// Toplu yazım (fikstür, yedekten geri yükleme): satır başına tetikleyici yerine iş bitince ham defterden
// baştan doldurulur. Tetikleyiciler yokken SQLite tablo boşaltmayı tek adımda yapar ve büyük işlemde
// ifade günlüğü tutmaz. Süreç yarıda kalırsa açılıştaki kur() eksik tetikleyiciyi görüp özeti yeniden kurar.
// Açık bir işlemin içinde çağrılırsa geri almada tetikleyiciler ve özet eski haline döner.
function askiyaAl(db) {
  if (!durumOkuYoksaBos(db)) return () => {};
  tetikleyicileriKaldir(db);
  return () => yenidenKur(db);
}

function topluYaz(db, fn) {
  const bitir = askiyaAl(db);
  try {
    return fn();
  } finally {
    bitir();
  }
}

// Özeti baştan kurar. arkaPlanda: geçmiş, olay döngüsünü bölüşerek doldurulur (yönetici yolu).
function yenidenKur(db, { arkaPlanda = false } = {}) {
  sifirdanKur(db, saatFarki());
  if (arkaPlanda && !db.isTransaction) arkaPlandaDoldur(db);
  else tumunuDoldur(db);
  return durumOku(db);
}

module.exports = {
  SURUM,
  TETIKLEYICILER,
  kur,
  arkaPlandaDoldur,
  doldurmaAdimi,
  tumunuDoldur,
  yenidenKur,
  topluYaz,
  askiyaAl,
  tetikleyicileriKaldir,
  tetikleyicilerTamMi,
  okunabilir,
  bayrakAcik,
  denetle,
  denetleArkaPlanda,
  durumOku
};
