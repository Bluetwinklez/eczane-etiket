// Kurulum paketinde onnxruntime-web'i küçültür (paket-hazirla.ps1, npm ci sonrasında çalışır).
// Tarayıcıdaki yerel fatura OCR yalnız tek WASM çekirdeğini ve onu yükleyen modülü ister (web/server/statik.js
// PADDLE_ORT_DOSYALARI) ile sunucudaki PP-OCR'ın Node'da yüklediği çekirdek modülü (PADDLE_ORT_SUNUCU_DOSYALARI) ister; paketin geri kalanı (~145 MB) ile yalnız onnxruntime-web için kurulan alt paketler silinir.
//   node ocr-paket-kucult.js <web klasörü>
'use strict';
const fs = require('fs');
const path = require('path');

const PAKET = 'onnxruntime-web';
const KORU = ['package.json', 'README.md', 'LICENSE', 'dist'];

// package-lock.json (v2/v3) "packages" haritasında bağımlılık çözümü: önce iç içe node_modules, sonra üst klasörler
function coz(paketler, kimden, ad) {
  let taban = kimden;
  for (;;) {
    const aday = `${taban ? taban + '/' : ''}node_modules/${ad}`;
    if (paketler[aday]) return aday;
    if (!taban) return null;
    const i = taban.lastIndexOf('/node_modules/');
    taban = i >= 0 ? taban.slice(0, i) : '';
  }
}

function ulasilanlar(paketler, haric) {
  const kok = paketler[''] || {};
  const gorulen = new Set();
  const yigin = Object.keys(kok.dependencies || {}).filter((ad) => ad !== haric).map((ad) => coz(paketler, '', ad)).filter(Boolean);
  while (yigin.length) {
    const yol = yigin.pop();
    if (gorulen.has(yol)) continue;
    gorulen.add(yol);
    const p = paketler[yol] || {};
    for (const ad of [...Object.keys(p.dependencies || {}), ...Object.keys(p.optionalDependencies || {})]) {
      const alt = coz(paketler, yol, ad);
      if (alt && !gorulen.has(alt)) yigin.push(alt);
    }
  }
  return gorulen;
}

function kucult(web, tut) {
  const kilit = JSON.parse(fs.readFileSync(path.join(web, 'package-lock.json'), 'utf8'));
  const paketler = kilit.packages || {};
  const ortYol = `node_modules/${PAKET}`;
  if (!paketler[ortYol]) throw new Error(`${PAKET} package-lock.json içinde yok`);
  // Yalnız onnxruntime-web üzerinden ulaşılan alt paketler silinir; başka bir üretim paketinin de kullandığına dokunulmaz
  const digerleri = ulasilanlar(paketler, PAKET);
  const hepsi = ulasilanlar(paketler, null);
  const silinen = [];
  for (const yol of hepsi) {
    if (yol === ortYol || digerleri.has(yol) || !paketler[yol] || paketler[yol].dev) continue;
    const tam = path.join(web, ...yol.split('/'));
    if (fs.existsSync(tam)) {
      fs.rmSync(tam, { recursive: true, force: true });
      silinen.push(yol.replace(/^node_modules\//, ''));
      // Boş kalan kapsam klasörü (@protobufjs) de silinir
      const ust = path.dirname(tam);
      if (path.basename(ust).startsWith('@') && !fs.readdirSync(ust).length) fs.rmdirSync(ust);
    }
  }
  const ort = path.join(web, ...ortYol.split('/'));
  for (const ad of fs.readdirSync(ort)) {
    if (!KORU.includes(ad)) fs.rmSync(path.join(ort, ad), { recursive: true, force: true });
  }
  const dist = path.join(ort, 'dist');
  for (const ad of fs.readdirSync(dist)) {
    if (!tut.includes(ad)) fs.rmSync(path.join(dist, ad), { recursive: true, force: true });
  }
  for (const ad of tut) {
    if (!fs.existsSync(path.join(dist, ad))) throw new Error(`${PAKET}/dist/${ad} eksik`);
  }
  return { silinen };
}

// Kurulumda tutulacak dist dosyaları: tarayıcıya sunulanlar + sunucudaki Node PP-OCR'ın yüklediği çekirdek modül
function tutulacaklar(statik) {
  return [...statik.PADDLE_ORT_DOSYALARI, ...statik.PADDLE_ORT_SUNUCU_DOSYALARI];
}

module.exports = { kucult, ulasilanlar, coz, tutulacaklar };

if (require.main === module) {
  const web = path.resolve(process.argv[2] || '.');
  const tutulan = tutulacaklar(require(path.join(web, 'server', 'statik.js')));
  const { silinen } = kucult(web, tutulan);
  console.log(`[paket] ${PAKET} küçültüldü; tutulan: ${tutulan.join(', ')}; silinen alt paketler: ${silinen.join(', ') || '-'}`);
}
