// Ayar dosyasi (web/.env): kurulumda ortam degiskeni tanimlamak zor oldugu icin sifreler bu dosyaya
// yazilir. Sunucu acilirken okunur. Dosya depoya ve yedeklere girmez (.gitignore; yedek yalnizca veritabani).
// Bicim: her satirda AD=deger. # ile baslayan satir aciklamadir. Deger tirnak icinde olabilir.
// Onceden tanimli ortam degiskeni degistirilmez (bulut sunucudaki ayar dosyadan once gelir).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const VARSAYILAN = path.join(__dirname, '..', '.env');

function coz(metin) {
  const sonuc = {};
  let tum = String(metin);
  if (tum.charCodeAt(0) === 0xfeff) tum = tum.slice(1); // BOM
  for (const ham of tum.split(/\r?\n/)) {
    const satir = ham.trim();
    if (!satir || satir.startsWith('#')) continue;
    const esit = satir.indexOf('=');
    if (esit < 1) continue;
    const ad = satir.slice(0, esit).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(ad)) continue;
    let deger = satir.slice(esit + 1).trim();
    const tirnak = deger[0];
    if (deger.length >= 2 && (tirnak === '"' || tirnak === "'") && deger.endsWith(tirnak)) deger = deger.slice(1, -1);
    sonuc[ad] = deger;
  }
  return sonuc;
}

// Okunan ayar adlarini dondurur (degerleri degil); dosya yoksa bos liste
function yukle(yol = VARSAYILAN, ortam = process.env) {
  let metin;
  try {
    metin = fs.readFileSync(yol, 'utf8');
  } catch {
    return [];
  }
  const eklenen = [];
  for (const [ad, deger] of Object.entries(coz(metin))) {
    if (ortam[ad] !== undefined && ortam[ad] !== '') continue;
    if (deger === '') continue;
    ortam[ad] = deger;
    eklenen.push(ad);
  }
  // Windows: dosyada sifre var, yalnizca bu kullanici okuyabilsin
  if (process.platform === 'win32' && ortam === process.env) {
    try {
      require('node:child_process').execFileSync('icacls', [yol, '/inheritance:r', '/grant:r', `${os.userInfo().username}:F`], { stdio: 'ignore', windowsHide: true });
    } catch { /* izin ayarlanamadiysa sunucu yine calisir */ }
  } else if (ortam === process.env) {
    try {
      fs.chmodSync(yol, 0o600);
    } catch { /* izin ayarlanamadiysa sunucu yine calisir */ }
  }
  return eklenen;
}

module.exports = { coz, yukle, VARSAYILAN };
