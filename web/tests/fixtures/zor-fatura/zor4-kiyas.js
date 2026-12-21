// web/ içinden: node tests/fixtures/zor-fatura/zor4-kiyas.js <sentetik kökü>
// Görevdeki yerel betikleri çalıştırır; yalnız sentetik görseller ve beklenenler okunur.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');
const { kurus, para, bolYuvarla } = require('../../../server/faturaMaliyet');
const kok = process.argv[2];
if (!kok) throw new Error('Sentetik kökü gerekli');
const bekler = Object.fromEntries(['zor', 'zor2', 'zor3', 'zor4'].map((d) => [d, JSON.parse(fs.readFileSync(path.join(kok, d, 'beklenen.json'), 'utf8'))]));
const isler = [
  ...['duz', 'yan'].map((ad) => ({ tur: 'zor', ad })),
  ...['B', 'C', 'D'].flatMap((ad) => ['', '-temiz'].map((ek) => ({ tur: 'zor2', ad: ad + ek }))),
  ...['E', 'F', 'G'].flatMap((ad) => ['', '-temiz'].map((ek) => ({ tur: 'zor3', ad: ad + ek }))),
  { tur: 'zor4', ad: 'H', dosyalar: ['zor-H-s1.jpg', 'zor-H-s2.jpg'] },
  { tur: 'zor4', ad: 'I' }, { tur: 'zor4', ad: 'I-temiz', dosyalar: ['zor-I-temiz.png'] }
];
const baslikMap = { fatura_no: 'no', vkn: 'vkn', tarih: 'tarih', vade_tarihi: 'vade', odeme: 'odeme', tur: 'tur', kdv_haric: 'kh', kdv: 'kdv', toplam: 't' };
const belgeler = [];
for (const is of isler) {
  const yeni = is.tur === 'zor4';
  const dosyalar = (is.dosyalar || [`zor-${is.ad}.jpg`]).map((d) => path.join(kok, is.tur, d));
  const betik = yeni ? path.join(kok, 'zor4/yerel-coklu.js') : path.join(kok, 'zor/yerel-zor.js');
  const cikti = execFileSync(process.execPath, [betik, ...dosyalar], { cwd: path.resolve(__dirname, '../../..'), encoding: 'utf8', windowsHide: true, timeout: 300000 });
  const satirlar = cikti.split(/\r?\n/);
  const h = satirlar.find((s) => yeni ? /^\{/.test(s) : /^###/.test(s));
  if (!h) throw new Error(`Başlık çıktısı yok: ${is.ad}`);
  const baslik = JSON.parse(h.slice(h.indexOf('{')));
  const kalemler = satirlar.filter((s) => /^\s+.+ \| /.test(s)).map((s) => s.trim().split(/\s*\|\s*/).map((v, i) => i === 0 ? v : v === '' ? null : Number(v)));
  const bek = is.tur === 'zor' ? bekler.zor : bekler[is.tur][is.ad[0]];
  const alanlar = [];
  const ekle = (alan, beklenen, okunan, sozlesme = beklenen) => alanlar.push({ alan, beklenen, ...(isDeepStrictEqual(beklenen, sozlesme) ? {} : { sozlesme_beklenen: sozlesme }), okunan, esit: isDeepStrictEqual(sozlesme, okunan) });
  for (const [a, m] of Object.entries(baslikMap)) if (Object.hasOwn(bek, a)) ekle(a, bek[a], baslik[m] ?? null);
  ekle('kalem_sayisi', bek.kalem.length, kalemler.length);
  const alanAdlari = yeni ? ['urun_adi', 'miktar', 'mf', 'birim_fiyat', 'kdv_orani', 'tutar'] : ['urun_adi', 'miktar', 'mf', 'birim_fiyat', 'iskonto_orani', 'kdv_orani', 'tutar', 'psf'];
  const indisler = is.tur === 'zor' ? [0, 1, 2, 3, 4, 5, 6, 7] : is.tur === 'zor2' ? [0, 1, 2, 3, 5, 6] : yeni ? [0, 1, 3, 4, 5] : [0, 1, 5, 6];
  const isimle = kalemler.every((k) => bek.kalem.some((s) => s[0] === k[0]));
  bek.kalem.forEach((satir, i) => {
    const okunan = isimle ? kalemler.find((k) => k[0] === satir[0]) : kalemler[i];
    satir.forEach((v, j) => {
      const a = alanAdlari[indisler[j]];
      let sozlesme = v;
      if (is.ad.startsWith('E') && a === 'tutar') sozlesme = para(bolYuvarla(kurus(v) * 100n, BigInt(100 + satir[2])));
      if (yeni && is.ad.startsWith('I') && i === 1 && a === 'miktar') sozlesme = 0;
      ekle(`kalem[${i + 1}].${a}`, v, okunan?.[indisler[j]] ?? null, sozlesme);
    });
    if (yeni && is.ad.startsWith('I')) ekle(`kalem[${i + 1}].mf`, i === 1 ? 2 : 0, okunan?.[2] ?? null);
  });
  const eslesen = alanlar.filter((a) => a.esit).length;
  const belge = { gorseller: dosyalar.map((d) => `${is.tur}/${path.basename(d)}`), alan_sayisi: alanlar.length, eslesen, fark: alanlar.length - eslesen, alanlar };
  belgeler.push(belge);
  console.log(`${is.tur}/${is.ad}: ${eslesen}/${alanlar.length}; fark ${belge.fark}`);
  for (const a of alanlar.filter((a) => !a.esit)) console.log(JSON.stringify(a));
}
const say = (a) => belgeler.reduce((t, b) => t + b[a], 0);
fs.writeFileSync(path.join(__dirname, 'zor4-alan-kiyasi.json'), JSON.stringify({
  aciklama: 'Her beklenen.json alan alan karşılaştırıldı. E tutarları KDV hariç sözleşmeye, I bedelsiz adedi miktar=0 / MF=2 sözleşmesine çevrilir; ham hedef ayrıca korunur. I MF alanları ek kontrol olarak sayılır. Eksik kalemler karşılaştırmaya dahildir.',
  gorsel_sayisi: belgeler.reduce((t, b) => t + b.gorseller.length, 0), belge_sayisi: belgeler.length,
  alan_sayisi: say('alan_sayisi'), eslesen: say('eslesen'), fark: say('fark'), belgeler
}, null, 2) + '\n');
