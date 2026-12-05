// Veritabaninin durdugu disk sifreli mi (Windows BitLocker)? Bilgisayar calinirsa hasta bilgileri okunmasin diye
// Sistem ekraninda uyari gosterilir. Yonetici yetkisi gerektirmeyen kabuk ozelligi okunur; sonuc onbellekte tutulur.
const { execFile } = require('node:child_process');
const path = require('node:path');

const ONBELLEK_MS = 30 * 60 * 1000;
let sonuc = null; // true: sifreli, false: sifresiz, null: bilinmiyor
let zaman = 0;
let suruyor = false;

// 1: acik, 3: sifreleniyor, 6: acik ve kilitli -> sifreli; 2: kapali, 4: cozuluyor, 5: askida -> sifresiz
function kodCoz(metin) {
  const kod = Number(String(metin).trim());
  if ([1, 3, 6].includes(kod)) return true;
  if ([2, 4, 5].includes(kod)) return false;
  return null;
}

function surucu() {
  const db = process.env.ECZANEM_DB_PATH;
  const yol = path.resolve(db && db !== ':memory:' ? db : path.join(__dirname, '..', 'data'));
  const m = /^([A-Za-z]):/.exec(yol);
  return m ? m[1].toUpperCase() : null;
}

function yenile() {
  const harf = surucu();
  if (process.platform !== 'win32' || !harf || suruyor) return;
  suruyor = true;
  execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command',
    `(New-Object -ComObject Shell.Application).NameSpace('${harf}:').Self.ExtendedProperty('System.Volume.BitLockerProtection')`],
  { timeout: 15000, windowsHide: true }, (err, cikti) => {
    suruyor = false;
    zaman = Date.now();
    sonuc = err ? null : kodCoz(cikti);
  });
}

// Bekletmez: bilinen son durumu doner, eskidiyse arka planda yeniler
function diskSifreliMi() {
  if (process.env.ECZANEM_DB_PATH === ':memory:') return null;
  if (Date.now() - zaman > ONBELLEK_MS) yenile();
  return sonuc;
}

module.exports = { diskSifreliMi, kodCoz };
