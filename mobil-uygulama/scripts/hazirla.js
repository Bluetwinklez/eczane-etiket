// web/public altindaki ortak varliklari (logo, yazi tipleri) kabugun www klasorune kopyalar.
// "npm run senkron" bunu otomatik calistirir; elle: node scripts/hazirla.js
const fs = require('fs');
const path = require('path');

const kaynak = path.join(__dirname, '..', '..', 'web', 'public');
const hedef = path.join(__dirname, '..', 'www');

const acilis = process.env.ECZAM_MOBIL_ACILIS || 'eczane';
if (!['eczane', 'demo'].includes(acilis)) {
  throw new Error('ECZAM_MOBIL_ACILIS: eczane veya demo olmalı.');
}
const baglan = path.join(hedef, 'baglan.js');
const baglanKod = fs.readFileSync(baglan, 'utf8');
const acilisAyari = /const DOGRUDAN_DEMO = (?:true|false);/;
if (!acilisAyari.test(baglanKod)) throw new Error('Mobil açılış ayarı bulunamadı.');
fs.writeFileSync(baglan, baglanKod.replace(acilisAyari, `const DOGRUDAN_DEMO = ${acilis === 'demo'};`));

fs.mkdirSync(path.join(hedef, 'fonts'), { recursive: true });
fs.copyFileSync(path.join(kaynak, 'img', 'logo-isaret.svg'), path.join(hedef, 'logo-isaret.svg'));
for (const f of fs.readdirSync(path.join(kaynak, 'fonts')).filter((x) => x.endsWith('.woff2') || x.startsWith('OFL'))) {
  fs.copyFileSync(path.join(kaynak, 'fonts', f), path.join(hedef, 'fonts', f));
}
console.log('www hazır:', fs.readdirSync(hedef).join(', '));
