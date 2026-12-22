// SGK yanıtının yalnız yapısı: bilinen etiketlerin sayısı. Değer, ad, numara ya da bilinmeyen etiketin kendisi alınmaz.
const { guvenliBaslik } = require('../medulaSozluk');

const BILINEN = new Set(['gunlukStokBilgisiSorgulamaResponse', 'gunlukStokBilgisiSorgulamaReturn', 'sonucKodu', 'sonucMesaji', 'uyariMesaji', 'receteListesi', 'receteIlacListesi',
  'receteMajistralIlacListesi', 'receteKarekodListesi', 'receteSilinenListesi', 'receteNo', 'receteTarihi', 'ilacAlimTarihi', 'receteTuru', 'kapsamTuru', 'toplamTutar', 'odenecekTutar',
  'ilacKatilimPayiTutari', 'eczaneIndirimTutari', 'muayeneKatilimPayiTutari', 'muayeneUcreti', 'ilacFiyatFarkiTutari', 'barkod', 'ilacAdi', 'adet', 'raporlu', 'genelTutar', 'gtin', 'sn', 'bn', 'xd', 'karekodVar',
  'Envelope', 'Header', 'Body', 'Fault', 'faultcode', 'faultstring', 'html', 'body', 'title', 'form', 'table']);

function yapiOzeti(ham) {
  const xml = String(ham ?? '').slice(0, 2000000);
  const etiketler = {};
  const digerleri = new Set();
  let bilinmeyen = 0;
  for (const m of xml.matchAll(/<(?:[\w.-]{1,40}:)?([A-Za-z][\w.-]{0,80})(?=[\s>/])/g)) {
    if (BILINEN.has(m[1])) etiketler[m[1]] = (etiketler[m[1]] || 0) + 1;
    else {
      bilinmeyen++;
      const ad = guvenliBaslik(m[1].replace(/([a-z])([A-Z])/g, '$1 $2'));
      if (ad && digerleri.size < 20) digerleri.add(ad);
    }
  }
  const bicim = !xml.trim() ? 'bos' : /<html[\s>]|<!doctype html/i.test(xml.slice(0, 2000)) ? 'html' : /^\s*</.test(xml) ? 'xml' : 'diger';
  return { bicim, kb: Math.ceil(xml.length / 1024), etiketler, bilinmeyen, digerleri: [...digerleri] };
}

module.exports = { yapiOzeti, BILINEN };
