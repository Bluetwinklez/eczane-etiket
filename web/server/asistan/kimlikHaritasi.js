// Dış hizmete giden her metinde kişi adı [KİŞİ-1] gibi bir yer tutucuyla değiştirilir, dönen yanıtta bu bilgisayarda geri konur.
// Harita yalnız tek istek için kurulur ve hiçbir yere yazılmaz: bir oturumun yer tutucusu ötekinde çözülmez.
const { db } = require('../db');
const { sohbetMetniGizle } = require('../kisiselVeriMaske');
const { adDizini, adlariBul, adKelimeleri, duz } = require('./dil');

const YER = /\[K[İIi]Ş[İIi]-(\d+)\]/gu;
const GORUNMEZ = /[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu;

function kisiler() {
  return [
    ...db.prepare("SELECT id AS musteri_id, ad_soyad AS ad FROM musteriler WHERE anonimlestirme_tarihi IS NULL AND ad_soyad <> ''").all(),
    ...db.prepare("SELECT ad_soyad AS ad FROM kullanicilar WHERE ad_soyad <> ''").all(),
    ...db.prepare("SELECT yetkili AS ad FROM tedarikciler WHERE yetkili <> ''").all(),
  ];
}

function kimlikHaritasi() {
  const dizin = adDizini(kisiler());
  const urunler = db.prepare('SELECT 1 FROM ilaclar WHERE ad LIKE ? LIMIT 1');
  const anahtarla = new Map();
  const sirayla = [];

  function belirtec(ad, kayitlar = []) {
    const anahtar = adKelimeleri(ad).join(' ') || duz(ad);
    if (!anahtarla.has(anahtar)) {
      const [tek] = kayitlar.length === 1 ? kayitlar : [];
      sirayla.push({ ad: String(ad).trim(), musteri_id: tek?.musteri_id });
      anahtarla.set(anahtar, `[KİŞİ-${sirayla.length}]`);
    }
    return anahtarla.get(anahtar);
  }

  function maskele(metin) {
    const s = String(metin).normalize('NFKC').replace(GORUNMEZ, '');
    let sonuc = '';
    let bas = 0;
    for (const b of adlariBul(s, dizin)) {
      // "Gül Suyu" gibi aynı zamanda ürün adı olan söz ürün sayılır.
      if (urunler.get(s.slice(b.bas, b.son).replace(/[%_]/g, '') + '%')) continue;
      sonuc += s.slice(bas, b.bas) + belirtec(b.kayitlar[0].ad, b.kayitlar);
      bas = b.son;
    }
    return sohbetMetniGizle(sonuc + s.slice(bas), new Map());
  }

  function kisi(ad) {
    if (!ad || ad === '—') return ad;
    const [b] = adlariBul(ad, dizin);
    return belirtec(ad, b?.kayitlar);
  }

  const maskeleDeger = (deger) => (typeof deger === 'string' ? maskele(deger)
    : Array.isArray(deger) ? deger.map(maskeleDeger)
      : deger && typeof deger === 'object' ? Object.fromEntries(Object.entries(deger).map(([k, v]) => [k, maskeleDeger(v)])) : deger);

  // Haritada olmayan yer tutucu null döner: araç girdisindeyse adım reddedilir, yanıtta ad uydurulmaz.
  const coz = (metin) => {
    let bilinmeyen = false;
    const cozulen = String(metin).replace(YER, (_y, n) => sirayla[n - 1]?.ad ?? (bilinmeyen = true, 'bir kişi'));
    return { metin: cozulen, bilinmeyen };
  };
  const musteri = (yer) => {
    const m = /^\[K[İIi]Ş[İIi]-(\d+)\]$/u.exec(String(yer).trim());
    return m ? sirayla[m[1] - 1]?.musteri_id : undefined;
  };
  return { maskele, maskeleDeger, kisi, coz, musteri, sayisi: () => sirayla.length };
}

module.exports = { kimlikHaritasi, YER };
