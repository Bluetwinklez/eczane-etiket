// Programla gelen barkod-ad listesini üretir: node tool/ilac-rehberi-yap.js names.json 2026-12-29
// Kaynak: https://github.com/muratyasar7/titck-ilac-listesi (MIT); TİTCK'nin herkese açık ruhsatlı ürün ve e-reçete listelerinden derlenir.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const [dosya, tarih] = process.argv.slice(2);
if (!dosya || !/^\d{4}-\d{2}-\d{2}$/.test(tarih || '')) throw new Error('Kullanım: node tool/ilac-rehberi-yap.js names.json YYYY-AA-GG');
const satirlar = Object.entries(JSON.parse(fs.readFileSync(dosya, 'utf8')))
  .map(([gtin, ad]) => [String(gtin).replace(/^0(?=\d{13}$)/, ''), String(ad).replace(/\s+/g, ' ').trim()])
  .filter(([barkod, ad]) => /^\d{13,14}$/.test(barkod) && ad.length > 1 && ad.length <= 250)
  .sort(([a], [b]) => (a < b ? -1 : 1));
const hedef = path.join(__dirname, '..', 'web', 'server', 'veri', 'ilac-rehberi.tsv.gz');
fs.writeFileSync(hedef, zlib.gzipSync(Buffer.from([tarih, ...satirlar.map((s) => s.join('\t'))].join('\n')), { level: 9 }));
console.log(`${satirlar.length} ürün, ${fs.statSync(hedef).size} bayt`);
