'use strict';

// web/ içinden node tests/fixtures/zor-fatura/kiyas.js; yalnız sentetik dosyalar.
// --metin model çalıştırmadan kayıtlı OCR metinlerini karşılaştırır.
const fs = require('node:fs');
const path = require('node:path');
const M = require('../../../server/faturaKisiselMaske');
const { metindenFaturaCoz } = require('../../../server/faturaMetinCoz');
const beklenen = require('./beklenen.json');
const alanlar = ['urun_adi', 'miktar', 'mf', 'birim_fiyat', 'iskonto_orani', 'kdv_orani', 'tutar', 'psf'];

async function calistir() {
  const rapor = [];
  for (const ad of ['duz', 'yan']) {
    const dosya = `zor-${ad}.jpg`;
    const baslangic = Date.now();
    const metin = process.argv.includes('--metin') ? fs.readFileSync(path.join(__dirname, `${ad}.txt`), 'utf8')
      : (await M.gorselleriMaskele([{ tur: 'image/jpeg', veri: fs.readFileSync(path.join(__dirname, dosya)) }])).metin;
    const r = metindenFaturaCoz(metin);
    const alanlarSonucu = [];
    const ekle = (alan, beklenen, okunan, mevcut = true) => alanlarSonucu.push({ alan, beklenen, okunan: okunan ?? null, esit: mevcut && beklenen === okunan });
    for (const [alan, kaynak] of Object.entries({ fatura_no: 'fatura_no', vkn: 'tedarikci_vkn', tarih: 'tarih', odeme: 'odeme_sekli', kdv_haric: 'kdv_haric', kdv: 'kdv', toplam: 'toplam' })) {
      ekle(alan, beklenen[alan], r.baslik[kaynak]);
    }
    beklenen.kalem.forEach((satir, i) => {
      const k = r.kalemler.find((k) => k.urun_adi.split(' ')[0] === satir[0].split(' ')[0]);
      alanlar.forEach((alan, j) => ekle(`kalem_${i + 1}.${alan}`, satir[j], k?.[alan], Boolean(k)));
    });
    rapor.push({ dosya, kaynak: process.argv.includes('--metin') ? 'kayitli_ocr' : 'sunucu_ocr', sure_ms: Date.now() - baslangic,
      okunan_kalem: r.kalemler.length, esit: alanlarSonucu.filter((a) => a.esit).length, toplam: alanlarSonucu.length, alanlar: alanlarSonucu });
  }
  if (process.argv.includes('--yaz')) fs.writeFileSync(path.join(__dirname, 'alan-kiyasi.json'), JSON.stringify(rapor, null, 2) + '\n');
  console.log(JSON.stringify(rapor, null, 2));
}
calistir().then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); });
