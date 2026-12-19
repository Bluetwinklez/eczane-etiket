// CHANGELOG.md'den "Bu sürümde ne değişti" listesi. Yalnızca düz metin üretir:
// başlıklar, madde ve alt madde ayrıştırılır; kalın işareti yalnızca maddenin başındaki
// kalın bölümü ayırmak için okunur. HTML üretilmez; tarayıcı metni textContent ile yazar.
const fs = require('node:fs');
const path = require('node:path');

// Git kurulumunda ve kurulum sihirbazında CHANGELOG.md, web klasörünün bir üstündedir.
const DOSYA = path.join(__dirname, '..', '..', 'CHANGELOG.md');
const EN_COK_SURUM = 5;
const EN_UZUN_METIN = 800;
const SURUM = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const BASLIK = /^##\s+\[(\d+\.\d+\.\d+)\]/;

function surumKarsilastir(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

function duzMetin(metin) {
  return metin
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, EN_UZUN_METIN);
}

function ayristir(metin) {
  const surumler = [];
  let surum = null;
  let madde = null;
  for (const satir of String(metin ?? '').split(/\r?\n/)) {
    const baslik = BASLIK.exec(satir);
    if (baslik) {
      surum = SURUM.test(baslik[1]) ? { surum: baslik[1], maddeler: [] } : null;
      madde = null;
      if (surum) surumler.push(surum);
      continue;
    }
    if (/^#{1,2}\s/.test(satir)) { surum = null; madde = null; continue; }
    if (!surum) continue;
    const m = /^(\s*)[-*]\s+(.+)$/.exec(satir);
    if (!m) continue;
    const girinti = m[1].replace(/\t/g, '  ').length;
    const ham = m[2];
    const duz = duzMetin(ham);
    if (!duz) continue;
    if (girinti >= 2 && madde) {
      madde.alt.push(duz);
      continue;
    }
    madde = { baslik: duz, alt: [] };
    const kalin = /^\*\*([^*]+)\*\*/.exec(ham);
    if (kalin) {
      const k = duzMetin(kalin[1]);
      if (k && duz.startsWith(k)) madde.kalin = k;
    }
    surum.maddeler.push(madde);
  }
  return surumler.filter((s) => s.maddeler.length);
}

let onbellek = { mtime: -1, liste: [] };
function tumu() {
  try {
    const mtime = fs.statSync(DOSYA).mtimeMs;
    if (mtime !== onbellek.mtime) onbellek = { mtime, liste: ayristir(fs.readFileSync(DOSYA, 'utf8')) };
    return onbellek.liste;
  } catch {
    return [];
  }
}

// sonra verilmişse yalnızca ondan yeni sürümler; en yeni en üstte, en çok EN_COK_SURUM tane.
function yenilikler(sonra) {
  return tumu()
    .filter((s) => !sonra || surumKarsilastir(s.surum, sonra) > 0)
    .sort((a, b) => surumKarsilastir(b.surum, a.surum))
    .slice(0, EN_COK_SURUM);
}

module.exports = { ayristir, yenilikler, duzMetin, surumGecerliMi: (s) => SURUM.test(String(s)) };
