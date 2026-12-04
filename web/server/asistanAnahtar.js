// Yapay zeka saglayicisi ve API anahtari: yonetici web panelinden girer.
// Saglayici: 'anthropic' (Claude) ya da 'openai' (ChatGPT). Abonelik (claude.ai / ChatGPT Plus) kullanilamaz;
// her ikisi de kullandikca odenen gelistirici hesabi ve anahtari ister.
// Anahtar veritabanina YAZILMAZ (yedeklere, bulut kopyasina ve disa aktarmaya girmesin diye);
// veritabaniyla ayni klasorde, yalnizca sunucu kullanicisinin okuyabildigi ayri bir dosyada (JSON) durur.
// Ortam degiskeni (ANTHROPIC_API_KEY, sonra OPENAI_API_KEY) varsa o onceliklidir.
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

const SAGLAYICILAR = ['anthropic', 'openai'];
const BICIM = {
  anthropic: /^sk-ant-[A-Za-z0-9_-]{20,300}$/,
  openai: /^sk-(?!ant-)[A-Za-z0-9_-]{20,300}$/
};
const bicimUygunMu = (saglayici, a) => Boolean(BICIM[saglayici]) && typeof a === 'string' && BICIM[saglayici].test(a.trim());
const MODEL_BICIMI = /^[A-Za-z0-9._:-]{1,100}$/;

function anahtarBilgisi() {
  const anthropicOrtam = String(process.env.ANTHROPIC_API_KEY || '').trim();
  if (anthropicOrtam) return { saglayici: 'anthropic', anahtar: anthropicOrtam, kaynak: 'ortam', model: null };
  const openaiOrtam = String(process.env.OPENAI_API_KEY || '').trim();
  if (openaiOrtam) return { saglayici: 'openai', anahtar: openaiOrtam, kaynak: 'ortam', model: process.env.ECZAM_OPENAI_MODEL || null };
  try {
    const metin = fs.readFileSync(dosyaYolu(), 'utf8').trim();
    if (metin) {
      // Eski surum dosyayi duz Anthropic anahtari olarak yaziyordu
      if (!metin.startsWith('{')) return { saglayici: 'anthropic', anahtar: metin, kaynak: 'panel', model: null };
      const v = JSON.parse(metin);
      if (SAGLAYICILAR.includes(v.saglayici) && typeof v.anahtar === 'string' && v.anahtar) {
        return { saglayici: v.saglayici, anahtar: v.anahtar, kaynak: 'panel', model: typeof v.model === 'string' ? v.model : null };
      }
    }
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('Yapay zeka anahtar dosyasi okunamadi:', err.code || err.name);
  }
  return { saglayici: null, anahtar: null, kaynak: null, model: null };
}

function anahtarKaydet({ saglayici, anahtar, model = null }) {
  const yol = dosyaYolu();
  fs.mkdirSync(path.dirname(yol), { recursive: true });
  const gecici = yol + '.tmp';
  fs.writeFileSync(gecici, JSON.stringify({ saglayici, anahtar: anahtar.trim(), model }), { mode: 0o600 });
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
const anahtarIzi = (a) => (a ? `${a.startsWith('sk-ant-') ? 'sk-ant-' : 'sk-'}…${a.slice(-4)}` : null);

// OpenAI hesabinda erisilebilen modellerden genel amacli olani sec (yonetici isterse kendisi yazar)
const OPENAI_TERCIH = ['gpt-5.5', 'gpt-5.4', 'gpt-5.2', 'gpt-5.1', 'gpt-5'];
const openaiModelSec = (mevcut) => OPENAI_TERCIH.find((m) => mevcut.includes(m)) || null;

module.exports = { SAGLAYICILAR, MODEL_BICIMI, anahtarBilgisi, anahtarKaydet, anahtarSil, bicimUygunMu, anahtarIzi, dosyaYolu, openaiModelSec };
