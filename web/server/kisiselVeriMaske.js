// Yapay zekaya giden serbest metinden kisisel veriyi gizler (KVKK).
// Fikir OpenMed'in PII gizleme ozelliginden (github.com/maziyarpanahi/openmed); burada model yerine
// Turkiye bicimlerine gore kurallarla ve eczanenin kendi musteri listesiyle calisir: ek paket,
// indirilecek model ya da internet gerekmez.
// Gizlenenler: TC kimlik no, telefon, e-posta, IBAN ve kayitli musterilerin ad soyadi.
// Siniri: kayitli olmayan bir kisinin adini (ornegin "Ayse hanim") taniyamaz.
// db yalnizca musteri adlari gerektiginde yuklenir: hata gunlugu gibi erken yuklenen moduller de kurallari kullanir
const vt = () => require('./db').db;

// toLocaleLowerCase('tr-TR') cok yavas; Turkce I/İ elle cevrilip hizli donusum kullanilir
const kucuk = (s) => s.replace(/I/g, 'ı').replace(/İ/g, 'i').toLowerCase();
// Kelimeyi karsilastirmaya hazirlar: kucuk harf, kesme isaretinden sonraki ek ("Kaya'nin") ve bastaki/sondaki noktalama atilir
const HARF_DISI = /[^\p{L}]/u;
const yalinKucuk = (k) => (HARF_DISI.test(k) ? k.replace(/['’].*$/u, '').replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '') : k);
const yalin = (kelime) => yalinKucuk(kucuk(kelime));

const KURALLAR = [
  ['[E-POSTA]', /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu],
  ['[IBAN]', /\bTR\s?\d{2}(?:\s?\d){22}(?!\d)/gi],
  // 11 haneli, 0 ile baslamayan sayi TC sayilir (barkodlar 8, 12, 13 ya da 14 hanedir)
  ['[TC]', /(?<!\d)[1-9]\d{10}(?!\d)/g],
  // Cep ve sabit hat: +90 / 0 onekli ya da oneksiz, bosluk, nokta, tire ya da parantezli yazimlar
  ['[TELEFON]', /(?<![\d+])(?:\+?90[\s.-]?)?\(?0?[2-5]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)/g],
];

// Kayitli musteri adlari, ilk kelimeye gore gruplanir (her mesajda tum listeyi taramamak icin).
// Adlar tek metin olarak okunur (hizli); metin degismediyse onceki harita kullanilir, boylece
// ekleme, silme ve ad duzeltmesi ("Ayse" -> "Ayşe") hemen yansir.
const AYRAC = '\u001f';
let onbellek = { adlar: null, harita: new Map() };
function musteriAdlari() {
  const { adlar } = vt()
    .prepare(
      `SELECT group_concat(ad_soyad, char(31)) AS adlar FROM musteriler
       WHERE ad_soyad LIKE '% %' AND length(trim(ad_soyad)) >= 5 AND anonimlestirme_tarihi IS NULL`
    )
    .get();
  if (onbellek.adlar !== adlar) onbellek = { adlar, harita: adHaritasiKur(adlar || '') };
  return onbellek.harita;
}
function adHaritasiKur(adlar) {
  const harita = new Map();
  if (!adlar) return harita;
  for (const ad of kucuk(adlar).split(AYRAC)) {
    const kelimeler = ad.split(/\s+/).map(yalinKucuk).filter(Boolean);
    if (kelimeler.length < 2) continue;
    if (!harita.has(kelimeler[0])) harita.set(kelimeler[0], []);
    harita.get(kelimeler[0]).push(kelimeler);
  }
  // Uzun ad once denenir ("Ali Veli Kaya", "Ali Veli"den once)
  for (const liste of harita.values()) liste.sort((a, b) => b.length - a.length);
  return harita;
}

function adlariGizle(metin, adlar) {
  if (!adlar.size) return metin;
  // split(/(\s+)/): kelimeler cift, bosluklar tek sirada durur; bosluklar oldugu gibi korunur
  const parcalar = metin.split(/(\s+)/);
  const yalinlar = parcalar.map((p, i) => (i % 2 === 0 ? yalin(p) : null));
  const sonuc = [];
  for (let i = 0; i < parcalar.length; i++) {
    const adaylar = i % 2 === 0 ? adlar.get(yalinlar[i]) : null;
    const ad = adaylar && adaylar.find((kelimeler) => kelimeler.every((k, j) => yalinlar[i + j * 2] === k));
    if (!ad) {
      sonuc.push(parcalar[i]);
      continue;
    }
    const ilk = parcalar[i];
    const son = parcalar[i + (ad.length - 1) * 2];
    const onEk = (ilk.match(/^[^\p{L}]+/u) || [''])[0];
    // "Ayşe Kaya'nın," -> "[HASTA]'nın,"
    const sonEk = (son.match(/['’].*$/u) || son.match(/[^\p{L}]+$/u) || [''])[0];
    sonuc.push(onEk + '[HASTA]' + sonEk);
    i += (ad.length - 1) * 2;
  }
  return sonuc.join('');
}

function metniGizle(metin, adlar = new Map()) {
  let s = String(metin).normalize('NFC').replace(/[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu, '');
  for (const [yer, kural] of KURALLAR) s = s.replace(kural, yer);
  return adlariGizle(s, adlar);
}

function degeriGizle(deger, adlar) {
  if (typeof deger === 'string') return metniGizle(deger, adlar);
  if (Array.isArray(deger)) return deger.map((oge) => degeriGizle(oge, adlar));
  if (deger && typeof deger === 'object') {
    return Object.fromEntries(Object.entries(deger).map(([alan, icerik]) => [alan, degeriGizle(icerik, adlar)]));
  }
  return deger;
}

// Sorgularda satislar tablosunun sabit "sa" takma adı kullanılır.
const ASISTAN_SATIS_KOSULU = `AND sa.odeme_tipi NOT IN ('veresiye', 'sgk', 'ozel_sigorta')
  AND sa.musteri_id IS NULL AND sa.sgk_recete = 0 AND COALESCE(sa.sigorta_tutari, 0) = 0
  AND NULLIF(sa.recete_no, '') IS NULL AND NULLIF(sa.recete_turu, '') IS NULL
  AND NULLIF(sa.recete_tarihi, '') IS NULL AND NULLIF(sa.doktor_adi, '') IS NULL
  AND NULLIF(sa.hasta_tc, '') IS NULL`;

// Sohbet mesajlarinin hepsi gizlenir; musteri listesi istek basina bir kez okunur
function mesajlariGizle(mesajlar) {
  const adlar = musteriAdlari();
  return mesajlar.map((m) => (typeof m.content === 'string' ? { ...m, content: metniGizle(m.content, adlar) } : m));
}

module.exports = { metniGizle, degeriGizle, mesajlariGizle, musteriAdlari, ASISTAN_SATIS_KOSULU };
