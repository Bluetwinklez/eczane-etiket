const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function satirSayilari(db) {
  const tablolar = db.prepare(
    "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT GLOB 'sqlite_*' ORDER BY name"
  ).all();
  return JSON.stringify(tablolar.map(({ name }) => {
    const tablo = '"' + name.replaceAll('"', '""') + '"';
    const { adet } = db.prepare(`SELECT count(*) AS adet FROM main.${tablo}`).get();
    return [name, adet];
  }));
}

function veritabaniAc(dosya) {
  if (!fs.statSync(dosya).size) throw new Error('Veritabanı dosyası boş.');
  const { DatabaseSync } = require('node:sqlite');
  return new DatabaseSync(dosya, { readOnly: true });
}

function denetle(dosya, beklenen) {
  const db = veritabaniAc(dosya);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const sonuc = db.prepare('PRAGMA integrity_check').all();
    if (sonuc.length !== 1 || sonuc[0].integrity_check !== 'ok') {
      throw new Error('Veritabanı bütünlük denetimini geçmedi.');
    }
    if (satirSayilari(db) !== beklenen) {
      throw new Error('Tabloların satır sayıları kaynakla eşleşmedi.');
    }
  } finally {
    db.close();
  }
}

function kaynagiDogrula(db, surum) {
  if (db.prepare('PRAGMA data_version').get().data_version !== surum) {
    throw new Error('Denetim sırasında kaynak veritabanı değişti. Sunucuyu durdurup yeniden deneyin.');
  }
}

function yedekAl(db, hedef, beklenen, surum) {
  const dizin = path.dirname(hedef);
  fs.mkdirSync(dizin, { recursive: true });
  const gecici = fs.mkdtempSync(path.join(dizin, '.eczam-yedek-'));
  try {
    const dosya = path.join(gecici, 'eczane.db');
    db.prepare('VACUUM INTO ?').run(dosya);
    denetle(dosya, beklenen);
    kaynagiDogrula(db, surum);
    // Yalnızca doğrulanmış kopyayı yayımla; var olan dosyanın üzerine yazma. Kopya diske işlenir ve adını tek adımda
    // alır: yarıda kesilirse hedefte sağlam görünen yarım dosya kalmaz.
    const fd = fs.openSync(dosya, 'r+');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.linkSync(dosya, hedef);
    } catch (hata) {
      if (hata.code === 'EEXIST' || fs.existsSync(hedef)) throw hata;
      fs.renameSync(dosya, hedef); // diskin dosya sistemi ikinci adı desteklemiyor
    }
  } finally {
    fs.rmSync(gecici, { recursive: true, force: true });
  }
}

try {
  const [islem, kaynak, konum] = process.argv.slice(2);
  if (!['yedek', 'tasi', 'denetle'].includes(islem) || !kaynak || !konum) {
    throw new Error('Kullanım: guncelleme-yedegi.js yedek|tasi|denetle kaynak hedef');
  }
  const db = veritabaniAc(kaynak);
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL');
    const surum = db.prepare('PRAGMA data_version').get().data_version;
    const beklenen = satirSayilari(db);
    if (islem === 'denetle') {
      denetle(konum, beklenen);
      kaynagiDogrula(db, surum);
      console.log('Veritabanı denetimi geçti.');
    } else {
      const zaman = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
      const hedef = islem === 'tasi' ? path.resolve(konum) :
        path.resolve(konum, `guncelleme-oncesi-${zaman}-${randomUUID()}.db`);
      // Satır sayımı ve VACUUM sırasında kaynak değişirse kopyayı kullanma.
      yedekAl(db, hedef, beklenen, surum);
      console.log(`Doğrulanan yedek: ${hedef}`);
    }
  } finally {
    db.close();
  }
} catch (hata) {
  console.error(`Eczam: Yedek alınamadı veya doğrulanamadı. ${hata.message}`);
  process.exitCode = 1;
}
