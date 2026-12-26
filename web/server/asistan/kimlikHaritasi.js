// Dış hizmete giden her metinde kişi adı [KİŞİ-1] gibi bir yer tutucuyla değiştirilir, dönen yanıtta bu bilgisayarda geri konur.
// Harita yalnız tek istek için kurulur ve hiçbir yere yazılmaz: bir oturumun yer tutucusu ötekinde çözülmez.
const { db } = require('../db');
const { sohbetMetniGizle, ON_ADLAR } = require('../kisiselVeriMaske');
const { globKalibi } = require('../aramaMetni');
const { adDizini, adlariBul, adKelimeleri, duz, kelimeAyir, sorgu } = require('./dil');

const YER = /\[K[İIi]Ş[İIi]-(\d+)\]/gu;
const GORUNMEZ = /[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu;

function kisiler() {
  return [
    ...db.prepare("SELECT id AS musteri_id, ad_soyad AS ad FROM musteriler WHERE anonimlestirme_tarihi IS NULL AND ad_soyad <> ''").all(),
    ...db.prepare("SELECT ad_soyad AS ad FROM kullanicilar WHERE ad_soyad <> ''").all(),
    ...db.prepare("SELECT yetkili AS ad FROM tedarikciler WHERE yetkili <> ''").all(),
  ];
}

// Yalnız ön ad ya da soyadı ("Nadire'nin", "nadireye", "Zeynebin"). Ad aynı zamanda sıradan bir söz, ürün ya da firma adı olsa da gizlenir;
// yalnız ürün ya da firma olduğu yanındaki sözden kanıtlanırsa kalır: "deniz ürünleri", "gül suyu", "selçuk ecza".
const AD_EKI = /^(?:n?[iu]n(?:ki)?|[ys]?[iu]|[yn]?[ae]|n?[dt][ae](?:n|ki)?|y?l[ae]|l[ae]r[a-z]{0,6}|gil[a-z]{0,6}|c[iu][gm][a-z]{0,4}|s[iu]n[a-z]{0,3})?$/;
const SIRADAN = new Set(('gul deniz yildiz cicek can umut baris sevgi ozgur savas toprak bahar yagmur gunes nur ipek inci doga ada kaya demir ates duru ece cem alp eren onur guven zafer ferah nazar mutlu sevinc nese ' +
  'huzur derya irmak lale menekse papatya yaprak mavi pembe beyaz altin gumus elmas arzu dilek umit hayat sefa sifa deva asya kumru esin ilham melek gurbet bulut ruzgar kader hakki temel sakin sirin ' +
  'aslan taner ozel bilge kurt sema uzun kisa sari kara guzel turk bal tas usta gunduz sen er ay').split(' '));
const KISI_DEGIL = new Set(('admin yonetici eczaci kasiyer kullanici kalfa stajyer teknisyen test demo deneme personel eczane doktor hasta musteri sistem satis depo firma muhasebe siparis bolge genel mudur temsilci plasiyer stok fatura ' +
  'perakende pesin nakit veresiye kurum belediye okul site apartman sayin bay bayan sirket yetkili destek teknik').split(' '));
const UNVAN = /^ ?(?:hanim|bey|abla|abi|teyze|amca|hoca)(?:[a-z]{0,4})(?![a-z])/;
const YAKINI = /^ (?:kocas|karis|esi|oglu|kizi|annes|babas|kardes|cocug|gelin|damad|torun)[a-z]*/;
const URUN_BAGLAMI = /^ (?:(?:ilac|urun|krem|surup|tablet|hap|kapsul|damla|vitamin|takviye|mineral|sabun|sampuan|losyon|serum|merhem|eksikli[kg]|alerji|ecza|depo|firma)[a-z]*|su|suyu[a-z]*|(?:yag|cay|jel|tuz)[iu]?|sure|sureli?|boylu|vadeli)(?![a-z])/;
const STOK_SOZU = /^ (?:fiyat|sto[kg]|raf|barkod|miad|miat|kac |var ?mi|\d)/;
const urunSozu = sorgu("SELECT 1 FROM ilaclar WHERE ' ' || arama_metni || ' ' LIKE ? LIMIT 1");
const urunSozuYaninda = sorgu("SELECT 1 FROM ilaclar WHERE ' ' || arama_metni LIKE ? LIMIT 1");
// Kayıtlı ürünün adı cümlede baştan yazıldığı gibi geçiyorsa ("kara mürver" ↔ "Kara Mürver Şurubu") ürün olduğu kesindir. Bir kişinin o ürünle
// ilgisini anlatabilecek en küçük sözde ("kara mürver istedi", "ayşe kara mürver") ya da önündeki söz tanınmıyorsa gizlemeye devam edilir.
const urunAdlari = sorgu('SELECT ad FROM ilaclar WHERE ad GLOB ? LIMIT 200');
const KISI_SUPHESI = /\b(?:(?:al|iste|kullan|ode|getir|sor|ara|bekle|iade et|birak|begen|sikayet|soyle|ver|gel|git|ic|kaybet|unut)(?:di|du|ti|tu|mis|mus|iyor|uyor|yor|ecek|acak|yecek|yacak|meli|mali|ir|er|ar)\w*|bor[cg]\w*|veresiye\w*|hesab\w*|bakiye\w*|recete\w*|hasta\w*|musteri\w*|telefon\w*|numara\w*|hanim\w*|bey\w*|abla\w*|abi\w*|amca\w*|teyze\w*|hoca\w*|kocas\w*|karis\w*|esi\w*|oglu\w*|kizi\w*|annes\w*|babas\w*|kardes\w*|cocug\w*|adina|icin|onun|ona|kendisi\w*|yas\w*|dogum\w*|tc|adres\w*)\b/;
const ONCE_GELEN = /^(?:bizde|bizdeki|elimizde|elimizdeki|stokta|stoktaki|rafta|raftaki|depoda|depodaki|eczanede|peki|acaba|bana|bu|su|hangi|ve|veya|ile|ya|bir|tane|kutu|adet|hic|en|cok|ucuz|yeni|urun|urunu|bitkisel|takviye)$/;
const ON_AD_SOZLERI = new Set([...ON_ADLAR].map(duz));
const YUMUSAR = { p: 'b', t: 'd', k: 'g', c: 'c' };

function onAdBulucu(liste, sayfalar) {
  const adlar = new Map();
  const sayfaSozleri = new Set(sayfalar.flatMap(([, baslik]) => adKelimeleri(baslik)));
  for (const { ad } of liste) {
    // Soyadı da tek başına kişiyi gösterir: "Öztürk'ün kızı", "çelik için".
    const sozler = adKelimeleri(ad);
    if (sozler.length > 1) for (const s of sozler) if (s.length >= 3 && !KISI_DEGIL.has(s) && !sayfaSozleri.has(s)) adlar.set(s, s);
  }
  const firmalar = adlar.size ? db.prepare('SELECT firma_adi AS ad FROM tedarikciler').all().map(({ ad }) => ` ${adKelimeleri(ad).join(' ')} `) : [];
  function urunAdiMi(kelimeler, i, d) {
    for (let j = Math.max(0, i - 2); j <= i; j++) {
      if (kelimeler[j].k.length < 3 || (j > 0 && !ONCE_GELEN.test(kelimeler[j - 1].k) && !/^\d+$/.test(kelimeler[j - 1].k))) continue;
      for (const { ad } of urunAdlari.all(globKalibi(kelimeler[j].k).slice(1))) {
        const urun = adKelimeleri(ad);
        let n = 0;
        // Yalnız son sözün eki olabilir ("kara mürverin"); aradaki sözler aynen geçmelidir.
        while (n < urun.length && kelimeler[j + n]?.k === urun[n]) n++;
        const [soz, sonraki] = [urun[n], kelimeler[j + n]?.k];
        if (soz?.length >= 4 && sonraki?.startsWith(soz) && AD_EKI.test(sonraki.slice(soz.length))) n++;
        if (n < 2 || i >= j + n) continue;
        const parca = kelimeler.slice(j, j + n);
        // En az bir söz kimsenin adı olmamalı: yalnız kişi adlarından oluşan ürün adı kanıt değildir.
        if (!parca.some(({ k }) => k.length >= 3 && !adlar.has(k) && !SIRADAN.has(k) && !ON_AD_SOZLERI.has(k))) continue;
        const geriye = `${d.slice(0, parca[0].bas)} ${d.slice(parca.at(-1).son)}`;
        if (!KISI_SUPHESI.test(geriye) && !(geriye.match(/[a-z]{3,}/g) ?? []).some((k) => ON_AD_SOZLERI.has(k) || adlar.has(k))) return true;
      }
    }
    return false;
  }
  // Dönüş: [{ bas, son, ad }] (son: adın kendisinin bittiği yer; ek yerinde kalır).
  return (metin) => {
    if (!adlar.size) return [];
    const d = duz(metin);
    return kelimeAyir(metin).flatMap(({ k, bas, son }, i, kelimeler) => {
      let ad;
      for (let n = k.length; n >= 3 && !ad; n--) {
        const kok = k.slice(0, n);
        const ek = k.slice(n);
        if (!AD_EKI.test(ek)) continue;
        ad = adlar.has(kok) ? kok : ek && [...'ptk'].map((h) => (YUMUSAR[h] === kok.at(-1) ? kok.slice(0, -1) + h : '')).find((a) => adlar.has(a));
      }
      if (!ad) return [];
      const [once, yan] = [kelimeler[i - 1]?.k, kelimeler[i + 1]?.k];
      const ikili = [yan && `${ad} ${yan.slice(0, 5)}`, once?.length >= 3 && `${once} ${ad}`].filter(Boolean);
      const adinda = ikili.some((soz) => urunSozuYaninda.get(`% ${soz}%`) || firmalar.some((f) => f.includes(` ${soz}`)));
      const urunMu = urunSozu.get(`% ${ad} %`);
      const sonra = d.slice(son);
      // Kesme işaretli ya da ekli ad ("Demir'in ilacı", "karanın") kişidir; eksiz söz ancak ürün ya da firma sözüyle yan yanaysa serbesttir.
      const sozVar = urunMu || SIRADAN.has(ad) || firmalar.some((f) => f.includes(` ${ad} `));
      const kanitli = k === ad && !/^['’`´]/.test(sonra) && (adinda
        || (!UNVAN.test(sonra) && !YAKINI.test(sonra) && ((sozVar && URUN_BAGLAMI.test(sonra)) || (urunMu && STOK_SOZU.test(sonra)))));
      if (kanitli || urunAdiMi(kelimeler, i, d)) return [];
      return [{ bas, son: bas + ad.length, ad }];
    });
  };
}

// sayfalar: ekran listesi; ekran adındaki söz ("Kasa", "Rapor") kişi adı sayılmaz.
function kimlikHaritasi({ sayfalar = [] } = {}) {
  const liste = kisiler();
  const dizin = adDizini(liste);
  const onAdlariBul = onAdBulucu(liste, sayfalar);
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

  function maskele(metin, { onAd = true } = {}) {
    const s = String(metin).normalize('NFKC').replace(GORUNMEZ, '');
    let sonuc = '';
    let bas = 0;
    for (const b of adlariBul(s, dizin)) {
      // "Gül Suyu" gibi aynı zamanda ürün adı olan söz ürün sayılır.
      if (urunler.get(s.slice(b.bas, b.son).replace(/[%_]/g, '') + '%')) continue;
      sonuc += s.slice(bas, b.bas) + belirtec(b.kayitlar[0].ad, b.kayitlar);
      bas = b.son;
    }
    sonuc += s.slice(bas);
    if (onAd) {
      // Sondan başa: yer tutucu öndeki yerleri kaydırmasın. Tek ad bir kişiyi kesin göstermez; müşteri numarasına bağlanmaz.
      for (const b of onAdlariBul(sonuc.replace(YER, (y) => '-'.repeat(y.length))).reverse()) sonuc = sonuc.slice(0, b.bas) + belirtec(sonuc.slice(b.bas, b.son)) + sonuc.slice(b.son);
    }
    return sohbetMetniGizle(sonuc, new Map());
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
