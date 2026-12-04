// Yapay zeka (Anthropic) API anahtari: yonetici web panelinden girer.
// Anahtar veritabanina YAZILMAZ (yedeklere, bulut kopyasina ve disa aktarmaya girmesin diye);
// veritabaniyla ayni klasorde, yalnizca sunucu kullanicisinin okuyabildigi ayri bir dosyada durur.
// ANTHROPIC_API_KEY ortam degiskeni varsa o onceliklidir (Render gibi barindirmalar icin).
const fs = require('fs');
const os = require('os');
const path = require('path');

function dosyaYolu() {
  if (process.env.ECZAM_AI_ANAHTAR_DOSYASI) return process.env.ECZAM_AI_ANAHTAR_DOSYASI;
  const db = process.env.ECZANEM_DB_PATH;
  if (db === ':memory:') return path.join(os.tmpdir(), `eczam-ai-anahtar-${process.pid}`);
  const klasor = db ? path.dirname(db) : path.join(__dirname, '..', 'data');
  return path.join(klasor, '.anthropic-anahtar');
}

const BICIM = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;
const bicimUygunMu = (a) => typeof a === 'string' && BICIM.test(a.trim());

function anahtarBilgisi() {
  const ortam = String(process.env.ANTHROPIC_API_KEY || '').trim();
  if (ortam) return { anahtar: ortam, kaynak: 'ortam' };
  try {
    const dosya = fs.readFileSync(dosyaYolu(), 'utf8').trim();
    if (dosya) return { anahtar: dosya, kaynak: 'panel' };
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('Yapay zeka anahtar dosyasi okunamadi:', err.code);
  }
  return { anahtar: null, kaynak: null };
}

function anahtarKaydet(anahtar) {
  const yol = dosyaYolu();
  fs.mkdirSync(path.dirname(yol), { recursive: true });
  const gecici = yol + '.tmp';
  fs.writeFileSync(gecici, anahtar.trim(), { mode: 0o600 });
  fs.renameSync(gecici, yol);
}

function anahtarSil() {
  try {
    fs.unlinkSync(dosyaYolu());
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

// Ekranda gosterilecek iz: anahtarin kendisi hicbir yanitta donmez
const anahtarIzi = (a) => (a ? `sk-ant-…${a.slice(-4)}` : null);

module.exports = { anahtarBilgisi, anahtarKaydet, anahtarSil, bicimUygunMu, anahtarIzi, dosyaYolu };
