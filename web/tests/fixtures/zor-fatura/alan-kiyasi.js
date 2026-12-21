// Kullanım (web/): node tests/fixtures/zor-fatura/alan-kiyasi.js <sentetik kökü> <yerel-zor günlüğü> <son G günlüğü>
// Günlükler görevdeki yerel-zor.js çıktısıdır; veritabanı ya da gerçek belge okunmaz.
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { kurus, para, bolYuvarla } = require('../../../server/faturaMaliyet');
const [kok, gunluk, sonG] = process.argv.slice(2);
function metinOku(dosya) {
  const b = fs.readFileSync(dosya);
  return b[0] === 0xff && b[1] === 0xfe ? b.toString('utf16le').slice(1) : b.toString('utf8').replace(/^\uFEFF/, '');
}
function ciktiCoz(metin) {
  const sonuc = [];
  let belge;
  for (const satir of metin.split(/\r?\n/)) {
    const h = satir.match(/^###\s+(\S+)\s+(\{.*\})$/);
    if (h) { belge = { gorsel: h[1], baslik: JSON.parse(h[2]), kalemler: [] }; sonuc.push(belge); }
    else if (belge && /^\s+.+ \| /.test(satir)) {
      belge.kalemler.push(satir.trim().split(/\s*\|\s*/).map((s, i) => i === 0 ? s : s === '' ? null : Number(s)));
    }
  }
  return sonuc;
}
const belgeler = ciktiCoz(metinOku(gunluk));
if (sonG) {
  for (const g of ciktiCoz(metinOku(sonG))) {
    const i = belgeler.findIndex((b) => b.gorsel === g.gorsel);
    if (i < 0) throw new Error('Güncellenecek sentetik görsel bulunamadı');
    belgeler[i] = g;
  }
}
const baslikMap = { fatura_no: 'no', vkn: 'vkn', tarih: 'tarih', vade_tarihi: 'vade', odeme: 'odeme', tur: 'tur', kdv_haric: 'kh', kdv: 'kdv', toplam: 't' };
const kalemAlanlari = ['urun_adi', 'miktar', 'mf', 'birim_fiyat', 'iskonto_orani', 'kdv_orani', 'tutar', 'psf'];
const beklenenler = Object.fromEntries(['zor', 'zor2', 'zor3'].map((d) => [d, JSON.parse(metinOku(path.join(kok, d, 'beklenen.json')))]));
const sonuc = [];
for (const b of belgeler) {
  const ad = b.gorsel.match(/^zor-([A-Z])/u)?.[1];
  const tur = !ad ? 'zor' : ['B', 'C', 'D'].includes(ad) ? 'zor2' : 'zor3';
  const bek = ad ? beklenenler[tur][ad] : beklenenler.zor;
  const alanlar = [];
  const ekle = (alan, ham, okunan, standart = ham) => alanlar.push({ alan, beklenen: ham, ...(ham === standart ? {} : { kdv_haric_beklenen: standart }), okunan, esit: isDeepStrictEqual(okunan, standart), ham_esit: isDeepStrictEqual(okunan, ham) });
  for (const [alan, kaynak] of Object.entries(baslikMap)) if (Object.hasOwn(bek, alan)) ekle(alan, bek[alan], b.baslik[kaynak] ?? null);
  ekle('kalem_sayisi', bek.kalem.length, b.kalemler.length);
  const isimle = b.kalemler.every((k) => bek.kalem.some((s) => s[0] === k[0]));
  const indisler = tur === 'zor' ? [0, 1, 2, 3, 4, 5, 6, 7] : tur === 'zor2' ? [0, 1, 2, 3, 5, 6] : [0, 1, 5, 6];
  bek.kalem.forEach((k, i) => {
    const okunan = isimle ? b.kalemler.find((s) => s[0] === k[0]) : b.kalemler[i];
    k.forEach((deger, j) => {
      const alan = kalemAlanlari[indisler[j]];
      // Round 3 beklenen.json E satır tutarlarını belgedeki KDV dahil biçimde tutar.
      // Görev sözleşmesiyle karşılaştırmada kuruş tamsayısıyla KDV hariç değere çevrilir.
      const standart = ad === 'E' && alan === 'tutar' ? para(bolYuvarla(kurus(deger) * 100n, BigInt(100 + k[2]))) : deger;
      ekle(`kalem[${i + 1}].${alan}`, deger, okunan?.[indisler[j]] ?? null, standart);
    });
  });
  sonuc.push({ gorsel: `${tur}/${b.gorsel}`, alan_sayisi: alanlar.length, eslesen: alanlar.filter((a) => a.esit).length, fark: alanlar.filter((a) => !a.esit).length,
    ham_eslesen: alanlar.filter((a) => a.ham_esit).length, alanlar });
}
const say = (alan) => sonuc.reduce((t, b) => t + b[alan], 0);
const json = JSON.stringify({ aciklama: 'E satırları KDV hariç sözleşmeye çevrilerek karşılaştırılır; ham beklenen ve ham_esit ayrıca korunur. Eksik kalemler ve kalem sayısı karşılaştırmaya dahildir. Son G günlüğü nihai kodla tekrar çalıştırıldı.',
  gorsel_sayisi: sonuc.length, alan_sayisi: say('alan_sayisi'), eslesen: say('eslesen'), fark: say('fark'), ham_eslesen: say('ham_eslesen'), belgeler: sonuc }, null, 2);
if (process.argv[5]) fs.writeFileSync(process.argv[5], `${json}\n`, 'utf8');
else console.log(json);
