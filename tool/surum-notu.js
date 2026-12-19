#!/usr/bin/env node
'use strict';
// Sürüm notu ve otomatik sürüm yardımcısı (paket gerektirmez).
//
//   node tool/surum-notu.js 1.14.53        -> CHANGELOG'daki [1.14.53] bölümünü yazdırır
//   node tool/surum-notu.js v1.14.53       -> (baştaki v yok sayılır)
//   node tool/surum-notu.js --durum        -> bekleyen madde sayısını yazdırır (degisiklikler/*.md parçaları
//                                            + eski usul [Yayınlanmamış] bölümü)
//   node tool/surum-notu.js --artir patch  -> bekleyen madde varsa yeni sürümü yazar, sürüm dosyalarını günceller,
//                                            parçaları CHANGELOG'a işleyip siler ve yeni sürümü yazdırır;
//                                            madde yoksa hiçbir dosyaya dokunmaz, boş çıktı verir.
//   --zorla                                -> madde olmasa da sürüm çıkarır (bakım sürümü)
//
// .github/workflows/surum-yayinla.yml ve release.yml bu betiği kullanır.

const fs = require('node:fs');
const path = require('node:path');

const YAYINLANMAMIS = /^##\s+\[Yayınlanmamış\]\s*$/;
const SURUM_BASLIGI = /^##\s+\[(\d+\.\d+\.\d+)\]/;
const SURUM = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const MADDE = /^\s*(?:[-*+]|\d+[.)])\s+\S/;
const PARCA_KLASORU = 'degisiklikler';
const BOLUM_ETIKETI = /^\s*<!--\s*bolum\s*:\s*(.*?)\s*-->\s*$/i;
const BAKIM_NOTU = '- Bakım sürümü: küçük düzeltmeler ve iyileştirmeler.';

function satirlar(metin) {
  return String(metin).split(/\r?\n/);
}

function satirSonu(metin) {
  return String(metin).includes('\r\n') ? '\r\n' : '\n';
}

// "## ..." ile başlayan satırdan bir sonraki "## " başlığına (ya da dosya sonuna) kadar olan bölüm.
function bolumAraligi(liste, baslikEsler) {
  const bas = liste.findIndex(baslikEsler);
  if (bas < 0) return null;
  let son = liste.length;
  for (let i = bas + 1; i < liste.length; i++) {
    if (/^##\s/.test(liste[i])) { son = i; break; }
  }
  return { bas, son };
}

function kirp(liste) {
  let a = 0;
  let b = liste.length;
  while (a < b && !liste[a].trim()) a++;
  while (b > a && !liste[b - 1].trim()) b--;
  return liste.slice(a, b);
}

// degisiklikler/<ad>.md parçaları (README.md hariç), dosya adına göre sabit sırada.
function parcalariOku(kok) {
  const klasor = path.join(kok, PARCA_KLASORU);
  let adlar;
  try { adlar = fs.readdirSync(klasor); } catch (e) { return []; }
  return adlar
    .filter((ad) => /\.md$/i.test(ad) && ad.toLowerCase() !== 'readme.md')
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((ad) => {
      let bolum = '';
      const maddeler = [];
      for (const satir of satirlar(fs.readFileSync(path.join(klasor, ad), 'utf8'))) {
        const b = BOLUM_ETIKETI.exec(satir);
        if (b) { if (!bolum) bolum = b[1].trim(); continue; }
        if (MADDE.test(satir)) maddeler.push(satir.replace(/\s+$/, ''));
      }
      return { ad, yol: path.join(klasor, ad), bolum, maddeler };
    });
}

// Eski usul bölüm gövdesi + parçalar -> yeni sürüm bölümünün gövde satırları (başlıksız).
function bolumGovdesi(eskiGovde, parcalar) {
  const duz = [];
  const gruplar = new Map();
  for (const p of parcalar) {
    if (!p.maddeler.length) continue;
    if (!p.bolum) { duz.push(...p.maddeler); continue; }
    if (!gruplar.has(p.bolum)) gruplar.set(p.bolum, []);
    gruplar.get(p.bolum).push(...p.maddeler);
  }
  const parcaListe = [];
  const ekle = (blok) => { if (blok.length) { if (parcaListe.length) parcaListe.push(''); parcaListe.push(...blok); } };
  ekle(duz);
  ekle(kirp(eskiGovde));
  for (const [bolum, maddeler] of gruplar) ekle([`### ${bolum}`, '', ...maddeler]);
  return parcaListe;
}

function bekleyen(changelog, parcalar = []) {
  const eski = yayinlanmamis(changelog);
  const parcaMadde = parcalar.reduce((t, p) => t + p.maddeler.length, 0);
  const madde = eski.madde + parcaMadde;
  return { var: eski.var, parca: parcalar.length, madde, bekliyor: madde > 0 || parcalar.length > 0 };
}

function surumNotu(changelog, surum) {
  const s = String(surum || '').replace(/^v/, '');
  if (!SURUM.test(s)) throw new Error(`Geçersiz sürüm: ${surum}`);
  const liste = satirlar(changelog);
  const aralik = bolumAraligi(liste, (l) => { const m = SURUM_BASLIGI.exec(l); return Boolean(m && m[1] === s); });
  if (!aralik) return null;
  return kirp(liste.slice(aralik.bas + 1, aralik.son)).join('\n');
}

function yayinlanmamis(changelog) {
  const liste = satirlar(changelog);
  const aralik = bolumAraligi(liste, (l) => YAYINLANMAMIS.test(l));
  if (!aralik) return { var: false, madde: 0 };
  const govde = liste.slice(aralik.bas + 1, aralik.son);
  return { var: true, madde: govde.filter((l) => MADDE.test(l)).length };
}

function sonrakiSurum(surum, artir = 'patch') {
  const m = SURUM.exec(String(surum));
  if (!m) throw new Error(`Geçersiz sürüm: ${surum}`);
  const [maj, min, yama] = m.slice(1).map(Number);
  if (artir === 'patch') return `${maj}.${min}.${yama + 1}`;
  if (artir === 'minor') return `${maj}.${min + 1}.0`;
  throw new Error(`Geçersiz artırma türü: ${artir} (patch ya da minor)`);
}

// Yeni [X.Y.Z] bölümünü kurar: eski usul [Yayınlanmamış] bölümü (varsa) + parçalar. Eski bölüm kaldırılır;
// yoksa en üstteki sürümün üstüne eklenir. Hiç madde yoksa yalnız zorla ile bakım notu yazılır.
function changelogSurumYap(changelog, yeni, zorla = false, parcalar = []) {
  const eol = satirSonu(changelog);
  const liste = satirlar(changelog);
  const aralik = bolumAraligi(liste, (l) => YAYINLANMAMIS.test(l));
  const eskiGovde = aralik ? liste.slice(aralik.bas + 1, aralik.son) : [];
  const govde = bolumGovdesi(eskiGovde, parcalar);
  const maddeVar = govde.some((l) => MADDE.test(l));
  if (!maddeVar && !zorla) {
    throw new Error(aralik ? '[Yayınlanmamış] bölümünde madde yok' : 'CHANGELOG.md içinde yayınlanacak madde yok');
  }
  const bolum = maddeVar ? govde : [...govde, ...(govde.length ? [''] : []), BAKIM_NOTU];
  const yeniBolum = [`## [${yeni}]`, '', ...bolum, ''];
  if (aralik) {
    liste.splice(aralik.bas, aralik.son - aralik.bas, ...yeniBolum);
  } else {
    const ilk = liste.findIndex((l) => SURUM_BASLIGI.test(l));
    liste.splice(ilk < 0 ? liste.length : ilk, 0, ...yeniBolum);
  }
  return liste.join(eol);
}

function tekDegistir(metin, desen, yeni, ad) {
  let sayi = 0;
  // Desenlerin üç grubu var: (önü)(eski sürüm)(arkası)
  const sonuc = metin.replace(desen, (tam, on, eski, son) => { sayi++; return on + yeni + son; });
  if (sayi !== 1) throw new Error(`${ad}: sürüm satırı bulunamadı ya da birden fazla`);
  return sonuc;
}

// Sürüm dosyaları: [göreli yol, eski sürümü okuyan, yeni sürümü yazan]
const DOSYALAR = [
  ['web/package.json', (m) => JSON.parse(m).version,
    (m, eski, yeni) => tekDegistir(m, /^(\s{2}"version":\s*")([^"]+)(",?\r?)$/m, yeni, 'web/package.json')],
  ['web/package-lock.json', (m) => {
    const j = JSON.parse(m);
    if (j.version !== (j.packages && j.packages[''] && j.packages[''].version)) throw new Error('web/package-lock.json: kök sürümler farklı');
    return j.version;
  }, (m, eski, yeni) => {
    let s = tekDegistir(m, /^(\s{2}"version":\s*")([^"]+)(",?\r?)$/m, yeni, 'web/package-lock.json');
    s = tekDegistir(s, /(\n\s{4}"":\s*\{\r?\n(?:\s{6}"name":[^\n]*\n)?\s{6}"version":\s*")([^"]+)(",?)/, yeni, 'web/package-lock.json packages[""]');
    const j = JSON.parse(s);
    if (j.version !== yeni || j.packages[''].version !== yeni) throw new Error('web/package-lock.json güncellenemedi');
    return s;
  }],
  ['eczane_etiket/__init__.py', (m) => (/^__version__\s*=\s*"([^"]+)"/m.exec(m) || [])[1],
    (m, eski, yeni) => tekDegistir(m, /^(__version__\s*=\s*")([^"]+)(")/m, yeni, 'eczane_etiket/__init__.py')],
  ['pyproject.toml', (m) => (/^version\s*=\s*"([^"]+)"/m.exec(m) || [])[1],
    (m, eski, yeni) => tekDegistir(m, /^(version\s*=\s*")([^"]+)(")/m, yeni, 'pyproject.toml')]
];

function surumArtir(kok, artir = 'patch', zorla = false) {
  const changelogYolu = path.join(kok, 'CHANGELOG.md');
  const changelog = fs.readFileSync(changelogYolu, 'utf8');
  const parcalar = parcalariOku(kok);
  if (!bekleyen(changelog, parcalar).bekliyor && !zorla) return null;

  const okunan = DOSYALAR.map(([yol, oku]) => {
    const tam = path.join(kok, yol);
    const metin = fs.readFileSync(tam, 'utf8');
    return { yol, tam, metin, surum: oku(metin) };
  });
  const surumler = [...new Set(okunan.map((d) => d.surum))];
  if (surumler.length !== 1 || !SURUM.test(surumler[0])) {
    throw new Error('Sürüm dosyaları uyuşmuyor: ' + okunan.map((d) => `${d.yol}=${d.surum}`).join(', '));
  }
  const eski = surumler[0];
  const yeni = sonrakiSurum(eski, artir);
  if (satirlar(changelog).some((l) => { const m = SURUM_BASLIGI.exec(l); return m && m[1] === yeni; })) {
    throw new Error(`CHANGELOG.md içinde [${yeni}] zaten var`);
  }

  const yazilacak = okunan.map((d, i) => ({ tam: d.tam, metin: DOSYALAR[i][2](d.metin, eski, yeni) }));
  yazilacak.push({ tam: changelogYolu, metin: changelogSurumYap(changelog, yeni, zorla, parcalar) });
  for (const d of yazilacak) fs.writeFileSync(d.tam, d.metin);
  for (const p of parcalar) fs.unlinkSync(p.yol);
  return { eski, yeni, silinen: parcalar.map((p) => `${PARCA_KLASORU}/${p.ad}`) };
}

function calistir(argv, kok = path.join(__dirname, '..'), cikti = process.stdout) {
  const args = argv.slice();
  const zorla = args.includes('--zorla');
  if (args[0] === '--durum') {
    const d = bekleyen(fs.readFileSync(path.join(kok, 'CHANGELOG.md'), 'utf8'), parcalariOku(kok));
    cikti.write(`${d.madde || d.parca}\n`);
    return 0;
  }
  if (args[0] === '--artir') {
    const artir = args[1] && !args[1].startsWith('--') ? args[1] : 'patch';
    const sonuc = surumArtir(kok, artir, zorla);
    if (sonuc) cikti.write(`${sonuc.yeni}\n`);
    return 0;
  }
  if (!args[0] || args[0].startsWith('--')) {
    throw new Error('Kullanım: node tool/surum-notu.js <sürüm> | --durum | --artir [patch|minor] [--zorla]');
  }
  const not = surumNotu(fs.readFileSync(path.join(kok, 'CHANGELOG.md'), 'utf8'), args[0]);
  if (not === null) throw new Error(`CHANGELOG.md içinde [${String(args[0]).replace(/^v/, '')}] bölümü yok`);
  cikti.write(`${not}\n`);
  return 0;
}

module.exports = { surumNotu, yayinlanmamis, parcalariOku, bekleyen, sonrakiSurum, changelogSurumYap, surumArtir, calistir };

if (require.main === module) {
  try {
    process.exitCode = calistir(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`surum-notu: ${e.message}\n`);
    process.exitCode = 1;
  }
}
