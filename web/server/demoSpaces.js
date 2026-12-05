// Each demo session gets a private copy of the seeded sample database.
// Connections are request scoped; files live only for this server process.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { baseDb, dbContext } = require('./db');
let directory;
// Bir adres saatte en fazla bu kadar yeni deneme alani acabilir (cerezsiz isteklerle havuz doldurulmasin)
const ADRES_BASI_ALAN = 10;
const acilanlar = new Map();
function alanAcabilir(ip, now) {
  const liste = (acilanlar.get(ip) || []).filter((t) => t > now - 3600000);
  if (liste.length >= ADRES_BASI_ALAN) return false;
  liste.push(now);
  if (acilanlar.size > 5000) acilanlar.clear();
  acilanlar.set(ip, liste);
  return true;
}
module.exports = function demoSpaces(req, res, next) {
  // Express yollari buyuk/kucuk harf ayirmaz; /API/... de ayni kurala girmeli
  const yol = req.path.toLowerCase();
  if (process.env.ECZAM_DEMO !== '1' || !yol.startsWith('/api/') || yol === '/api/health') return next();
  if (!directory) {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-demo-'));
    baseDb.exec(`VACUUM INTO '${path.join(directory, 'template.db').replace(/'/g, "''")}'`);
  }
  const now = Date.now();
  // Reclaim expired sessions and cap disk use instead of growing indefinitely.
  for (const file of fs.readdirSync(directory)) {
    if (/^[a-f0-9]{32}\.db$/.test(file) && fs.statSync(path.join(directory, file)).mtimeMs < now - 8 * 3600000) {
      fs.unlinkSync(path.join(directory, file));
      for (const alt of ['belgeler', 'gorseller', 'faturalar']) fs.rmSync(path.join(directory, alt, file), { recursive: true, force: true });
    }
  }
  let id = req.session.demoSpace;
  if (!/^[a-f0-9]{32}$/.test(id || '')) id = crypto.randomBytes(16).toString('hex');
  const filename = path.join(directory, id + '.db');
  if (!fs.existsSync(filename)) {
    if (!alanAcabilir(req.ip, now)) return res.status(429).json({ error: 'Çok fazla deneme alanı açıldı. Daha sonra tekrar deneyin.' });
    if (fs.readdirSync(directory).length > 100) return res.status(503).json({ error: 'Deneme alanları dolu. Daha sonra tekrar deneyin.' });
    fs.copyFileSync(path.join(directory, 'template.db'), filename);
  }
  req.session.demoSpace = id;
  fs.utimesSync(filename, new Date(), new Date());
  const database = new DatabaseSync(filename);
  database.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  res.once('close', () => setImmediate(() => database.close()));
  dbContext.run(database, next);
};
