// Test dosyaları aynı anda ayrı süreçlerde koşar ve os.tmpdir() ortaktır. Geçici klasörleri sayan dosyalar bunu
// en başta yükler: sürecin (ve başlattıklarının) geçici klasörü yalnız kendisinindir, çıkışta silinir.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const klasor = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-test-gecici-')));
for (const ad of ['TMPDIR', 'TEMP', 'TMP']) process.env[ad] = klasor;
process.on('exit', () => {
  try { fs.rmSync(klasor, { recursive: true, force: true, maxRetries: 3 }); } catch { /* Windows'ta açık kalan dosya */ }
});
