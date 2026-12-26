const { isDeepStrictEqual } = require('node:util');
const { db } = require('./db');

// Partiler FEFO (ilk son kullanma tarihi ilk cikar) sirasiyla tuketilir:
// SKT'si en yakin olan once, SKT'siz partiler en son.
const FEFO_SIRASI = 'ORDER BY (skt IS NULL), skt, id';

function partiGiris(ilacId, subeId, adet, { parti_no, skt, kaynak, karttanSkt = true } = {}) {
  const miktar = Number(adet);
  if (!(miktar > 0)) return null;

  const partiNo = parti_no ? String(parti_no).trim() || null : null;
  // Tarih disinda bir metin partiye yazilmaz (ekranda ve SKT siralamasinda sorun cikarir)
  let sonSkt = typeof skt === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(skt) ? skt : null;
  // karttanSkt: false ise boş SKT ürün kartından doldurulmaz (mal kabulde kullanıcıya sorulur)
  if (!sonSkt && karttanSkt) {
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
// doner. parti_id verilirse sadece o partiden duser. haric: atlanacak parti kimlikleri (Set).
function partiCikis(ilacId, subeId, adet, partiId, { enErkenSkt, haric } = {}) {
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
    if (haric?.has(parti.id)) continue;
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

// Bir stok düzeltmesinin tam tersi için partilerin o anki dökümü ve son hareketin numarası.
function partiDokumu(ilacId, subeId) {
  return {
    hareket: db.prepare('SELECT MAX(id) AS n FROM stok_hareketleri WHERE ilac_id = ? AND sube_id = ?').get(ilacId, subeId).n ?? 0,
    partiler: Object.fromEntries(db.prepare('SELECT id, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND miktar > 0').all(ilacId, subeId).map((p) => [p.id, p.miktar]))
  };
}

// Partileri "once" dökümüne döndürür. "sonra" dökümünden beri hareket olduysa dokunmaz ve false döner.
function partiDokumuneDon(ilacId, subeId, once, sonra) {
  if (!isDeepStrictEqual(partiDokumu(ilacId, subeId), sonra)) return false;
  for (const id of new Set([...Object.keys(once.partiler), ...Object.keys(sonra.partiler)])) {
    // Düzeltmenin açtığı parti başka hiçbir kayda girmeden kalkar.
    if (once.partiler[id] == null) db.prepare('DELETE FROM ilac_partileri WHERE id = ?').run(id);
    else if (once.partiler[id] !== sonra.partiler[id]) db.prepare('UPDATE ilac_partileri SET miktar = ? WHERE id = ?').run(once.partiler[id], id);
  }
  return true;
}

function partiMiktariniKontrolEt(partiId, ilacId, subeId) {
  return db.prepare('SELECT * FROM ilac_partileri WHERE id = ? AND ilac_id = ? AND sube_id = ?').get(partiId, ilacId, subeId);
}

// ilac_stok ile parti toplamlari arasindaki farki kapatir. Partiler eklenmeden
// once olusmus stok (veya parti icermeyen bir yedekten geri yukleme) icin
// ilacin varsayilan SKT'si ile bir "acilis" partisi olusturulur.
function partileriEsitle() {
  // Yedek geri yükleme kendi işleminin içinden de çağırır. Açılışta tüm farklar
  // birlikte kaydedilir, herhangi bir satır hata verirse önceki düzeltmeler geri alınır.
  db.exec('SAVEPOINT parti_esitleme');
  try {
    // Eksik partiler (stok > parti toplami): tek toplu INSERT...SELECT ile acilis partisi eklenir.
    // ilaclar.skt yalnizca eksik satirlar icin alt sorguyla okunur (esit satirlar ilaclar tablosuna dokunmaz).
    const eklenen = db.prepare(
      `INSERT INTO ilac_partileri (ilac_id, sube_id, skt, giris_miktari, miktar, kaynak)
       SELECT f.ilac_id, f.sube_id, (SELECT skt FROM ilaclar WHERE id = f.ilac_id), f.fark, f.fark, 'acilis'
       FROM (
         SELECT s.ilac_id, s.sube_id, s.stok - COALESCE(SUM(p.miktar), 0) AS fark
         FROM ilac_stok s
         LEFT JOIN ilac_partileri p ON p.ilac_id = s.ilac_id AND p.sube_id = s.sube_id
         GROUP BY s.ilac_id, s.sube_id
         HAVING fark > 0
       ) f`
    ).run().changes;

    // Yukaridaki ekleme sonrasi her (ilac, sube) icin parti toplami >= stok olur.
    // Dolayisiyla genel parti toplami stok toplamini asmiyorsa (ve negatif parti yoksa) fazla parti olamaz.
    const partiOzet = db.prepare('SELECT COALESCE(SUM(miktar), 0) AS toplam, COALESCE(MIN(miktar), 0) AS en_kucuk FROM ilac_partileri').get();
    const stokToplam = db.prepare('SELECT COALESCE(SUM(stok), 0) AS toplam FROM ilac_stok').get().toplam;
    let fazlaAdedi = 0;
    if (partiOzet.en_kucuk < 0 || partiOzet.toplam > stokToplam) {
      const fazlalar = db.prepare(
        `SELECT s.ilac_id, s.sube_id, COALESCE(SUM(p.miktar), 0) - s.stok AS fazla
         FROM ilac_stok s
         JOIN ilac_partileri p ON p.ilac_id = s.ilac_id AND p.sube_id = s.sube_id
         GROUP BY s.ilac_id, s.sube_id
         HAVING fazla > 0`
      ).all();
      for (const { ilac_id, sube_id, fazla } of fazlalar) {
        require('./geriCagirma').saglamOnceCikis(sube_id, ilac_id, fazla);
      }
      fazlaAdedi = fazlalar.length;
    }
    db.exec('RELEASE parti_esitleme');
    return eklenen + fazlaAdedi;
  } catch (hata) {
    if (db.isTransaction !== false) db.exec('ROLLBACK TO parti_esitleme; RELEASE parti_esitleme');
    throw hata;
  }
}

module.exports = { partiDokumu, partiDokumuneDon, partiGiris, partiCikis, partiyeGeriEkle, partiMiktariniKontrolEt, partileriEsitle, FEFO_SIRASI };
