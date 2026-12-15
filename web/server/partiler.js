const { db, ayarOku, ayarYaz } = require('./db');

const PARTI_ESITLEME_AYARI = 'parti_esitleme_son';

// Partiler FEFO (ilk son kullanma tarihi ilk cikar) sirasiyla tuketilir:
// SKT'si en yakin olan once, SKT'siz partiler en son.
const FEFO_SIRASI = 'ORDER BY (skt IS NULL), skt, id';

function partiGiris(ilacId, subeId, adet, { parti_no, skt, kaynak } = {}) {
  const miktar = Number(adet);
  if (!(miktar > 0)) return null;

  const partiNo = parti_no ? String(parti_no).trim() || null : null;
  // Tarih disinda bir metin partiye yazilmaz (ekranda ve SKT siralamasinda sorun cikarir)
  let sonSkt = typeof skt === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(skt) ? skt : null;
  if (!sonSkt) {
    const ilac = db.prepare('SELECT skt FROM ilaclar WHERE id = ?').get(ilacId);
    sonSkt = ilac ? ilac.skt : null;
  }

  // Ayni parti numarasi ve SKT ile tekrar giris yapilirsa mevcut partiye eklenir
  if (partiNo) {
    const mevcut = db
      .prepare('SELECT id FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND parti_no = ? AND skt IS ?')
      .get(ilacId, subeId, partiNo, sonSkt);
    if (mevcut) {
      db.prepare('UPDATE ilac_partileri SET miktar = miktar + ?, giris_miktari = giris_miktari + ? WHERE id = ?').run(
        miktar,
        miktar,
        mevcut.id
      );
      return mevcut.id;
    }
  }

  const info = db
    .prepare(
      `INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar, kaynak)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(ilacId, subeId, partiNo, sonSkt, miktar, miktar, kaynak || null);
  return Number(info.lastInsertRowid);
}

// Verilen miktari partilerden duser ve hangi partiden ne kadar dusuldugunu
// doner. parti_id verilirse sadece o partiden duser.
function partiCikis(ilacId, subeId, adet, partiId, { enErkenSkt } = {}) {
  let kalan = Number(adet);
  const dagilim = [];
  const partiler = partiId
    ? db
        .prepare('SELECT id, miktar FROM ilac_partileri WHERE id = ? AND ilac_id = ? AND sube_id = ? AND miktar > 0')
        .all(partiId, ilacId, subeId)
    : db
        .prepare(`SELECT id, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND miktar > 0
          ${enErkenSkt ? 'AND (skt IS NULL OR skt >= ?)' : ''} ${FEFO_SIRASI}`)
        .all(ilacId, subeId, ...(enErkenSkt ? [enErkenSkt] : []));

  const guncelle = db.prepare('UPDATE ilac_partileri SET miktar = miktar - ? WHERE id = ?');
  for (const parti of partiler) {
    if (kalan <= 0) break;
    const dus = Math.min(parti.miktar, kalan);
    guncelle.run(dus, parti.id);
    dagilim.push({ parti_id: parti.id, adet: dus });
    kalan -= dus;
  }
  return dagilim;
}

// Iade gibi durumlarda miktari belirli bir partiye geri ekler
function partiyeGeriEkle(partiId, adet) {
  const sonuc = db.prepare('UPDATE ilac_partileri SET miktar = miktar + ? WHERE id = ?').run(Number(adet), partiId);
  return sonuc.changes > 0;
}

function partiMiktariniKontrolEt(partiId, ilacId, subeId) {
  return db.prepare('SELECT * FROM ilac_partileri WHERE id = ? AND ilac_id = ? AND sube_id = ?').get(partiId, ilacId, subeId);
}

function sonPartiEsitleme() {
  const ham = ayarOku(PARTI_ESITLEME_AYARI);
  if (!ham) return null;
  try {
    return JSON.parse(ham);
  } catch {
    return null;
  }
}

// ilac_stok ile parti toplamlari arasindaki farki kapatir. Partiler eklenmeden
// once olusmus stok (veya parti icermeyen bir yedekten geri yukleme) icin
// ilacin varsayilan SKT'si ile bir "acilis" partisi olusturulur.
function partileriEsitle({ detay = false } = {}) {
  const farklar = db
    .prepare(
      `WITH parti_ozet AS (
         SELECT ilac_id, sube_id, SUM(miktar) AS parti_toplam
         FROM ilac_partileri
         GROUP BY ilac_id, sube_id
       )
       SELECT s.ilac_id, s.sube_id, s.stok, COALESCE(p.parti_toplam, 0) AS parti_toplam, i.skt
       FROM ilac_stok s
       LEFT JOIN parti_ozet p ON p.ilac_id = s.ilac_id AND p.sube_id = s.sube_id
       JOIN ilaclar i ON i.id = s.ilac_id
       WHERE s.stok != COALESCE(p.parti_toplam, 0)`
    )
    .all();

  if (farklar.length === 0) {
    return detay
      ? { farkSayisi: 0, eklenenSatir: 0, guncellenenSatir: 0, etkilenenSatir: 0, eklenenMiktar: 0, dusulenMiktar: 0 }
      : 0;
  }

  let eklenenSatir = 0;
  let guncellenenSatir = 0;
  let eklenenMiktar = 0;
  let dusulenMiktar = 0;

  // SAVEPOINT hem tek basina islem baslatir hem yedek geri yukleme isleminin icinde guvenle calisir.
  db.exec('SAVEPOINT sp_partileri_esitle');
  try {
    const acilisEkle = db.prepare(
      `INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar, kaynak)
       VALUES (?, ?, NULL, ?, ?, ?, 'acilis')`
    );
    for (const f of farklar) {
      if (f.stok > f.parti_toplam) {
        const artis = f.stok - f.parti_toplam;
        const sonSkt = typeof f.skt === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(f.skt) ? f.skt : null;
        acilisEkle.run(f.ilac_id, f.sube_id, sonSkt, artis, artis);
        eklenenSatir++;
        eklenenMiktar += artis;
      } else {
        const dagilim = partiCikis(f.ilac_id, f.sube_id, f.parti_toplam - f.stok);
        guncellenenSatir += dagilim.length;
        for (const d of dagilim) dusulenMiktar += d.adet;
      }
    }
    const ozet = {
      tarih: new Date().toISOString(),
      farkSayisi: farklar.length,
      eklenenSatir,
      guncellenenSatir,
      etkilenenSatir: eklenenSatir + guncellenenSatir,
      eklenenMiktar,
      dusulenMiktar
    };
    ayarYaz(PARTI_ESITLEME_AYARI, JSON.stringify(ozet));
    db.exec('RELEASE SAVEPOINT sp_partileri_esitle');
    return detay ? ozet : farklar.length;
  } catch (err) {
    db.exec('ROLLBACK TO SAVEPOINT sp_partileri_esitle');
    db.exec('RELEASE SAVEPOINT sp_partileri_esitle');
    throw err;
  }
}

module.exports = {
  partiGiris,
  partiCikis,
  partiyeGeriEkle,
  partiMiktariniKontrolEt,
  partileriEsitle,
  sonPartiEsitleme,
  FEFO_SIRASI
};
