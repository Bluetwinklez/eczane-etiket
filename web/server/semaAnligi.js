// Boş veritabanında ilk açılışı hızlandıran şema anlığı.
// semaKur() eski kurulumları adım adım günceller; sıfırdan kurulumda bu, yüzlerce "ALTER TABLE ADD COLUMN" demektir
// ve her biri SQLite'ın bütün şemayı yeniden okumasına yol açar. Anlık, son şemanın tablo, dizin ve görünümlerini
// tek seferde kurar; ardından semaKur() her zamanki gibi çalışır (eksik kalanı ekler, tetikleyicileri ve başlangıç
// verisini yazar). Anlık eskiyse yalnız yavaşlar: eski bir sürümün şeması gibi davranır ve semaKur() onu günceller.
// Yenilemek için: cd web && npm run sema-anligi
const fs = require('node:fs');
const path = require('node:path');

const ANLIK_YOLU = path.join(__dirname, 'semaAnligi.json');

// Tetikleyiciler ve sanal tablolar (FTS5) anlığa girmez: semaKur() bunları başlangıç verisinden önce ya da sonra,
// sırası veri içeriğini etkileyecek biçimde kurar (örn. katalog değişiklik günlüğü, arama dizini).
function anlikNesneleri(vt) {
  const sanallar = vt.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL TABLE%'")
    .all().map((s) => s.name);
  const golge = (ad) => sanallar.some((sanal) => ad.startsWith(sanal + '_'));
  const satirlar = vt.prepare(`
    SELECT type, name, sql FROM sqlite_schema
    WHERE sql IS NOT NULL AND type IN ('table', 'index', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
    ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END, rowid
  `).all();
  return satirlar
    .filter((s) => !sanallar.includes(s.name) && !(s.type === 'table' && golge(s.name)))
    .map((s) => s.sql);
}

function anligiOku() {
  try {
    const anlik = JSON.parse(fs.readFileSync(ANLIK_YOLU, 'utf8'));
    return Array.isArray(anlik?.nesneler) ? anlik : null;
  } catch {
    return null;
  }
}

// Yalnız hiç nesnesi olmayan veritabanında ve açık bir işlem içinde çağrılır. Uygulandıysa true döner.
function bosVeritabaninaUygula(vt) {
  if (module.exports.kapali) return false;
  if (vt.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) return false;
  const anlik = anligiOku();
  if (!anlik || !anlik.nesneler.length) return false;
  vt.exec(anlik.nesneler.join(';\n'));
  return true;
}

// Anlık kapalıyken (adım adım semaKur ile) ECZANEM_DB_PATH veritabanını kuran tek satırlık betik.
const ANLIKSIZ_KUR = "require('./server/semaAnligi').kapali = true; require('./server/db').baseDb.close()";

// Anlığı gerçek kurulum yolundan üretir: geçici boş veritabanını anlık kapalıyken açar ve son şemayı yazar.
function anligiUret(hedef = ANLIK_YOLU) {
  const os = require('node:os');
  const { execFileSync } = require('node:child_process');
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-sema-anligi-'));
  try {
    const dbYolu = path.join(dizin, 'eczane.db');
    execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', ANLIKSIZ_KUR], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZAM_DEMO: '' },
      stdio: ['ignore', 'ignore', 'inherit']
    });
    const { DatabaseSync } = require('node:sqlite');
    const vt = new DatabaseSync(dbYolu, { readOnly: true });
    let anlik;
    try {
      anlik = { semaSurumu: vt.prepare('PRAGMA user_version').get().user_version, nesneler: anlikNesneleri(vt) };
    } finally {
      vt.close();
    }
    fs.writeFileSync(hedef, JSON.stringify(anlik, null, 1) + '\n');
    return anlik;
  } finally {
    fs.rmSync(dizin, { recursive: true, force: true });
  }
}

if (require.main === module && process.argv.includes('--yaz')) {
  const anlik = anligiUret();
  console.log(`Şema anlığı yazıldı: sürüm ${anlik.semaSurumu}, ${anlik.nesneler.length} nesne`);
}

module.exports = { kapali: false, ANLIKSIZ_KUR, ANLIK_YOLU, anlikNesneleri, anligiOku, bosVeritabaninaUygula, anligiUret };
