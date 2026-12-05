// Urun fotograflari: eczanenin kendi cektigi/yukledigi gorseller (telifli katalog gorseli kullanilmaz).
// Dosyalar veritabani klasorunde "urun-gorselleri/<ilac_id>.<uzanti>" olarak durur; veritabaninda
// yalnizca gorsel_surum (degisince onbellek yenilensin diye zaman damgasi) tutulur.
const fs = require('fs');
const os = require('os');
const path = require('path');

const EN_BUYUK = 2 * 1024 * 1024; // istemci kucultup gonderir; 2 MB ust sinir
const TURLER = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

function klasor() {
  // Demo: her ziyaretcinin kendi veritabani var, dosyalar da ayri klasorde durur
  const alan = process.env.ECZAM_DEMO === '1' && require('./db').dbContext.getStore();
  if (alan) {
    const { file } = alan.prepare("SELECT file FROM pragma_database_list WHERE name = 'main'").get();
    return path.join(path.dirname(file), 'gorseller', path.basename(file));
  }
  if (process.env.ECZAM_GORSEL_KLASORU) return process.env.ECZAM_GORSEL_KLASORU;
  const db = process.env.ECZANEM_DB_PATH;
  if (db === ':memory:') return path.join(os.tmpdir(), `eczam-gorsel-${process.pid}`);
  return path.join(db ? path.dirname(db) : path.join(__dirname, '..', 'data'), 'urun-gorselleri');
}

// Dosya turu icerikten (sihirli baytlar) anlasilir; Content-Type'a guvenilmez
function turBul(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

const dosyaAdi = (id, uzanti) => path.join(klasor(), `${Number(id)}.${uzanti}`);

function bul(id) {
  for (const u of Object.keys(TURLER)) {
    const yol = dosyaAdi(id, u);
    if (fs.existsSync(yol)) return { yol, tur: TURLER[u] };
  }
  return null;
}

function sil(id) {
  for (const u of Object.keys(TURLER)) fs.rmSync(dosyaAdi(id, u), { force: true });
}

function kaydet(id, veri) {
  const uzanti = turBul(veri);
  if (!uzanti) {
    const e = new Error('Yalnızca JPEG, PNG veya WebP fotoğraf yüklenebilir.');
    e.kod = 415;
    throw e;
  }
  fs.mkdirSync(klasor(), { recursive: true });
  sil(id);
  const yol = dosyaAdi(id, uzanti);
  fs.writeFileSync(yol + '.tmp', veri);
  fs.renameSync(yol + '.tmp', yol);
  return uzanti;
}

module.exports = { EN_BUYUK, bul, sil, kaydet, turBul, klasor };
