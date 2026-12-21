'use strict';

// Yalnız sentetik OCR + BEKLENEN dosyaları içindir; canlı veritabanı açılmaz.
process.env.ECZANEM_DB_PATH = ':memory:';
const fs = require('node:fs');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');
const { kritikFarklar } = require('../server/faturaOgrenme');

const ALANLAR = { m: 'miktar', f: 'birim_fiyat', i: 'iskonto_orani', isk: 'iskonto_orani', kdv: 'kdv_orani', t: 'tutar', psf: 'psf' };

function ornekOku(dosya) {
  const [metin, json] = fs.readFileSync(dosya, 'utf8').split('=====BEKLENEN=====');
  const veri = JSON.parse(json);
  return {
    metin,
    beklenen: {
      baslik: veri.b,
      kalemler: veri.k.map(k => Object.fromEntries(Object.entries(k).map(([alan, deger]) => [ALANLAR[alan] || alan, deger])))
    }
  };
}

function karsilastir(metin, beklenen) {
  const yerel = metindenFaturaCoz(metin);
  // Beklenen dosyada bulunmayan alanlar karşılaştırmaya katılmaz.
  const tamam = { baslik: { ...yerel.baslik, ...beklenen.baslik }, kalemler: beklenen.kalemler };
  const farklar = new Set(kritikFarklar(yerel, tamam));
  for (const [alan, deger] of Object.entries(beklenen.baslik)) {
    if (yerel.baslik[alan] !== deger) farklar.add(alan);
  }
  beklenen.kalemler.forEach((kalem, i) => {
    // Kısa JSON alanlarından çevrilen i (iskonto_orani) ve psf de karşılaştırılır.
    for (const [alan, deger] of Object.entries(kalem)) {
      if (yerel.kalemler[i]?.[alan] !== deger) farklar.add(`kalem_${i + 1}.${alan}`);
    }
  });
  return { yerel, beklenen: tamam, farklar: [...farklar] };
}

if (require.main === module) {
  const { metin, beklenen } = ornekOku(process.argv[2]);
  const { farklar } = karsilastir(metin, beklenen);
  if (farklar.length) process.stdout.write(farklar.join('\n') + '\n');
}

module.exports = { ornekOku, karsilastir };
