#!/usr/bin/env node
'use strict';
// Sürüm notu ve otomatik sürüm yardımcısı (paket gerektirmez).
//
//   node tool/surum-notu.js 1.14.53        -> CHANGELOG'daki [1.14.53] bölümünü yazdırır
//   node tool/surum-notu.js v1.14.53       -> (baştaki v yok sayılır)
//   node tool/surum-notu.js --durum        -> [Yayınlanmamış] bölümündeki madde sayısını yazdırır
//   node tool/surum-notu.js --artir patch  -> [Yayınlanmamış] maddeleri varsa yeni sürümü yazar,
//                                            sürüm dosyalarını günceller ve yeni sürümü yazdırır;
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

// [Yayınlanmamış] başlığını [X.Y.Z] yapar. Bölüm yoksa (yalnız zorla ile) en üstteki sürümün üstüne bakım notu ekler.
function changelogSurumYap(changelog, yeni, zorla = false) {
  const eol = satirSonu(changelog);
  const liste = satirlar(changelog);
  const durum = yayinlanmamis(changelog);
  const aralik = bolumAraligi(liste, (l) => YAYINLANMAMIS.test(l));
  if (aralik) {
    if (!durum.madde && !zorla) throw new Error('[Yayınlanmamış] bölümünde madde yok');
    liste[aralik.bas] = `## [${yeni}]`;
    if (!durum.madde) {
      const govde = kirp(liste.slice(aralik.bas + 1, aralik.son));
      liste.splice(aralik.bas + 1, aralik.son - aralik.bas - 1, '', ...govde, ...(govde.length ? [''] : []), BAKIM_NOTU, '');
    }
    return liste.join(eol);
  }
  if (!zorla) throw new Error('CHANGELOG.md içinde [Yayınlanmamış] bölümü yok');
  const ilk = liste.findIndex((l) => SURUM_BASLIGI.test(l));
  const yer = ilk < 0 ? liste.length : ilk;
  liste.splice(yer, 0, `## [${yeni}]`, '', BAKIM_NOTU, '');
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
  const durum = yayinlanmamis(changelog);
  if (!durum.madde && !zorla) return null;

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
  yazilacak.push({ tam: changelogYolu, metin: changelogSurumYap(changelog, yeni, zorla) });
  for (const d of yazilacak) fs.writeFileSync(d.tam, d.metin);
  return { eski, yeni };
}

function calistir(argv, kok = path.join(__dirname, '..'), cikti = process.stdout) {
  const args = argv.slice();
  const zorla = args.includes('--zorla');
  if (args[0] === '--durum') {
    const d = yayinlanmamis(fs.readFileSync(path.join(kok, 'CHANGELOG.md'), 'utf8'));
    cikti.write(`${d.madde}\n`);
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

module.exports = { surumNotu, yayinlanmamis, sonrakiSurum, changelogSurumYap, surumArtir, calistir };

if (require.main === module) {
  try {
    process.exitCode = calistir(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`surum-notu: ${e.message}\n`);
    process.exitCode = 1;
  }
}
