// Calisan surum: package.json surumu + git commit (kurulum git ile yapildiysa).
// git programi gerekmez; .git klasoru dogrudan okunur.
const fs = require('fs');
const path = require('path');
const paket = require('../package.json');
const { duzMetin } = require('./surumNotlari');

const KOK = path.join(__dirname, '..', '..');
const KARARLI_ETIKET = /^v(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const COMMIT = /^[0-9a-f]{40}$/;

function etiketKarsilastir(uzak, yerel) {
  const u = KARARLI_ETIKET.exec(uzak).slice(1).map(Number);
  const y = KARARLI_ETIKET.exec(yerel).slice(1).map(Number);
  return u[0] - y[0] || u[1] - y[1] || u[2] - y[2];
}

function tamKurulumPaketi(surum) {
  if (!surum || surum.draft !== false || surum.prerelease !== false ||
      !Number.isFinite(Date.parse(surum.published_at)) || !KARARLI_ETIKET.test(surum.tag_name) ||
      !Array.isArray(surum.assets)) return false;
  return ['Eczam-Kurulum.exe', 'Eczam-Kurulum.exe.sha256'].every((ad) => {
    const eslesen = surum.assets.filter((asset) => asset && asset.name === ad);
    return eslesen.length === 1 && eslesen[0].state === 'uploaded' &&
      Number.isSafeInteger(eslesen[0].size) && eslesen[0].size > 0;
  });
}

function gitCommit() {
  try {
    const gitDir = path.join(KOK, '.git');
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    if (/^[0-9a-f]{40}$/.test(head)) return head;
    const ref = (head.match(/^ref: (.+)$/) || [])[1];
    if (!ref) return null;
    const refYolu = path.join(gitDir, ref);
    if (fs.existsSync(refYolu)) return fs.readFileSync(refYolu, 'utf8').trim();
    const packed = fs.readFileSync(path.join(gitDir, 'packed-refs'), 'utf8');
    const satir = packed.split('\n').find((s) => s.endsWith(' ' + ref));
    return satir ? satir.split(' ')[0] : null;
  } catch {
    return null;
  }
}

// Kurulum sihirbaziyla kurulan programda .git klasoru yoktur; surum bilgisi kurulumun yazdigi
// surum.json dosyasindan okunur. Etiket yalnizca kararli git etiketiyle derlenen pakette olur.
function kurulumBilgisi(kok = KOK) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(kok, 'surum.json'), 'utf8'));
    if (!v || typeof v !== 'object' || !COMMIT.test(String(v.commit))) return null;
    return {
      commit: v.commit,
      tarih: typeof v.tarih === 'string' ? v.tarih.slice(0, 40) : null,
      kurulum: v.kurulum === 'sihirbaz' ? 'sihirbaz' : null,
      etiket: v.kurulum === 'sihirbaz' && KARARLI_ETIKET.test(v.yayinEtiketi) ? v.yayinEtiketi : null
    };
  } catch {
    return null;
  }
}

function surumBilgisi() {
  const git = gitCommit();
  const dosya = git ? null : kurulumBilgisi();
  const commit = git || (dosya && dosya.commit) || null;
  return {
    surum: paket.version,
    commit,
    kisa: commit ? commit.slice(0, 7) : null,
    // 'git': PowerShell betigiyle kurulum (Eczam Guncelle git ile ceker); 'sihirbaz': Eczam-Kurulum.exe
    kurulum: git ? 'git' : dosya?.kurulum || null,
    etiket: dosya?.etiket || null
  };
}

// Git kaynak kurulumlari main'i, sihirbaz kurulumlari indirilebilir kararli paketi izler.
const DEPO = 'Bluetwinklez/eczane-etiket';
const EN_COK_NOT = 30;
const EN_COK_ALT = 10;

// Yayın açıklaması (CHANGELOG bölümü) yalnızca düz metin maddelere çevrilir; HTML üretilmez.
function notMaddeleri(govde) {
  if (typeof govde !== 'string') return [];
  const maddeler = [];
  let son = null;
  for (const satir of govde.slice(0, 20000).split(/\r?\n/)) {
    const m = /^(\s*)[-*]\s+(.+)$/.exec(satir);
    if (!m) continue;
    const metin = duzMetin(m[2]);
    if (!metin) continue;
    if (m[1].replace(/\t/g, '  ').length >= 2 && son) {
      if (son.alt.length < EN_COK_ALT) son.alt.push(metin);
      continue;
    }
    if (maddeler.length >= EN_COK_NOT) break;
    son = { baslik: metin, alt: [] };
    maddeler.push(son);
  }
  return maddeler;
}
async function guncellemeKontrol(fetchFn = fetch, yerel = surumBilgisi()) {
  const sihirbaz = yerel.kurulum === 'sihirbaz';
  if ((!sihirbaz && (yerel.kurulum !== 'git' || !COMMIT.test(yerel.commit))) ||
      (sihirbaz && !KARARLI_ETIKET.test(yerel.etiket))) {
    return { durum: 'bilinmiyor', aciklama: sihirbaz
      ? 'Bu kurulumun kararlı sürüm etiketi yok; deneme paketine güncelleme önerilmez'
      : 'Kurulum sürümü bilinmiyor; güncelleme kontrol edilemiyor', yerel };
  }
  try {
    const hedef = sihirbaz ? 'releases/latest' : 'commits/main';
    const yanit = await fetchFn(`https://api.github.com/repos/${DEPO}/${hedef}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'eczam-guncelleme' },
      signal: AbortSignal.timeout(6000)
    });
    if (!yanit.ok) return { durum: 'kontrol_edilemedi', aciklama: `GitHub ${yanit.status} döndürdü`, yerel };
    const v = await yanit.json();
    if (sihirbaz) {
      if (!tamKurulumPaketi(v)) {
        return { durum: 'bilinmiyor', aciklama: 'Kararlı sürümde kurulum dosyası ve SHA-256 özeti birlikte bulunamadı', yerel };
      }
      const exe = v.assets.find((asset) => asset.name === 'Eczam-Kurulum.exe');
      const uzak = { etiket: v.tag_name, tarih: v.published_at, boyut: exe.size, notlar: notMaddeleri(v.body) };
      const dahaYeni = etiketKarsilastir(uzak.etiket, yerel.etiket) > 0;
      return { durum: dahaYeni ? 'yeni_surum_var' : 'guncel', yerel, uzak };
    }
    if (!v || !COMMIT.test(v.sha)) return { durum: 'kontrol_edilemedi', aciklama: 'GitHub geçerli commit döndürmedi', yerel };
    const mesaj = v.commit ? duzMetin(String(v.commit.message || '').split('\n')[0]).slice(0, 200) : '';
    const uzak = { commit: v.sha, kisa: String(v.sha || '').slice(0, 7), tarih: v.commit && v.commit.committer && v.commit.committer.date, mesaj,
      notlar: mesaj ? [{ baslik: mesaj, alt: [] }] : [] };
    return { durum: uzak.commit === yerel.commit ? 'guncel' : 'yeni_surum_var', yerel, uzak };
  } catch {
    return { durum: 'kontrol_edilemedi', aciklama: 'İnternet bağlantısı yok veya GitHub yanıt vermedi', yerel };
  }
}

module.exports = { surumBilgisi, guncellemeKontrol, gitCommit, kurulumBilgisi, etiketKarsilastir, notMaddeleri, DEPO, KARARLI_ETIKET, COMMIT };
