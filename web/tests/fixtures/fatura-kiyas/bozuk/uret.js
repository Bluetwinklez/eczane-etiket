'use strict';
// Sentetik zor-fatura/zor-duz.jpg görselinin bilerek küçültülmüş ve bulanıklaştırılmış sürümleri.
// Görseller bellekte üretilir (dosya olarak saklanmaz). `node tests/fixtures/fatura-kiyas/bozuk/uret.js` (web/ içinden)
// her sürümü sunucudaki yerel OCR ile okuyup <ad>.txt dosyasını yazar; hızlı test bu metinleri kullanır.
// Yalnız sentetik veri; ağ, yapay zekâ ve veritabanı yok.
const fs = require('node:fs');
const path = require('node:path');
const { jpegGri } = require('../../../../server/jpegGri');

const KAYNAK = path.join(__dirname, '..', '..', 'zor-fatura', 'zor-duz.jpg');

// olcek: en/boy oranı (alan ortalaması). bulanik: kutu bulanıklığının yarıçapı (piksel), üç geçiş.
const SURUMLER = [
  { ad: 'kucuk-70', olcek: 0.7 },
  { ad: 'kucuk-50', olcek: 0.5 },
  { ad: 'bulanik-1', bulanik: 1 },
  { ad: 'bulanik-2', bulanik: 2 }
];

function kucultGri({ genislik, yukseklik, gri }, olcek) {
  const w = Math.round(genislik * olcek);
  const h = Math.round(yukseklik * olcek);
  const cikti = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * yukseklik) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * yukseklik) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * genislik) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * genislik) / w));
      let t = 0;
      for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) t += gri[v * genislik + u];
      cikti[y * w + x] = Math.round(t / ((y1 - y0) * (x1 - x0)));
    }
  }
  return { genislik: w, yukseklik: h, gri: cikti };
}

function bulanikGri({ genislik: w, yukseklik: h, gri }, r, gecis = 3) {
  let a = Uint8Array.from(gri);
  let b = new Uint8Array(w * h);
  const tur = (yatay) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let t = 0;
        for (let k = -r; k <= r; k++) {
          t += yatay ? a[y * w + Math.min(w - 1, Math.max(0, x + k))] : a[Math.min(h - 1, Math.max(0, y + k)) * w + x];
        }
        b[y * w + x] = Math.round(t / (2 * r + 1));
      }
    }
    [a, b] = [b, a];
  };
  for (let i = 0; i < gecis; i++) { tur(true); tur(false); }
  return { genislik: w, yukseklik: h, gri: a };
}

function surumUret(surum, kaynak = jpegGri(fs.readFileSync(KAYNAK))) {
  const g = surum.olcek ? kucultGri(kaynak, surum.olcek) : kaynak;
  return surum.bulanik ? bulanikGri(g, surum.bulanik) : g;
}

async function yaz() {
  process.env.ECZANEM_DB_PATH = ':memory:';
  const M = require('../../../../server/faturaKisiselMaske');
  const kaynak = jpegGri(fs.readFileSync(KAYNAK));
  for (const surum of SURUMLER) {
    const png = M.griPngYaz(surumUret(surum, kaynak));
    const { metin } = await M.gorselleriMaskele([{ tur: 'image/png', veri: png }]);
    fs.writeFileSync(path.join(__dirname, `${surum.ad}.txt`), `${metin || ''}\n`);
    console.log(surum.ad, 'yazildi');
  }
}

if (require.main === module) yaz().then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); });

module.exports = { SURUMLER, surumUret, kucultGri, bulanikGri };
