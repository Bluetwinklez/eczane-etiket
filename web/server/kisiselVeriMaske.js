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

// Dış sağlayıcı sınırı: serbest metin için ek, ihtiyatlı kurallar.
// Bunlar NER/anonymizasyon garantisi değildir; bağlamsız bilinmeyen adlar kalabilir.
const AD_BAGLAMI = [
  /(?<![\p{L}\p{N}_])(?:hasta|m[üu][şs]ter[iİıI]|doktor|yetk[iİıI]l[iİıI]|ad[ıi]?[_ \t]+soyad[ıi]?)(?:[_ \t]+ad[ıi](?:[_ \t]+soyad[ıi])?)?[ \t]*[:=][ \t]*[^\r\n,;|]+/giu,
  /(?<!\p{L})\p{L}+(?:[ \t]+\p{L}+){0,2}[ \t]+(?:han[ıi]m|bey)(?!\p{L})(?:['’]\p{L}+)?/giu,
];
const GIZLI_ALANLAR = new Map([
  ['tc', '[TC]'], ['tckn', '[TC]'], ['tc_kimlik_no', '[TC]'], ['hasta_tc', '[TC]'],
  ['telefon', '[TELEFON]'], ['telefon_no', '[TELEFON]'], ['telefon_numarasi', '[TELEFON]'],
  ['cep_telefonu', '[TELEFON]'], ['hasta_telefon', '[TELEFON]'], ['musteri_telefon', '[TELEFON]'],
  ['email', '[E-POSTA]'], ['e_posta', '[E-POSTA]'], ['iban', '[IBAN]'],
  ['ad_soyad', '[HASTA]'], ['ad_soyadi', '[HASTA]'], ['hasta_adi', '[HASTA]'],
  ['hasta_ad_soyad', '[HASTA]'], ['musteri_adi', '[HASTA]'], ['musteri_ad_soyad', '[HASTA]'],
  ['doktor_adi', '[HASTA]'], ['yetkili', '[HASTA]'], ['adres', '[KISISEL-VERI]'],
  ['musteri_id', '[KISISEL-VERI]'], ['hasta_id', '[KISISEL-VERI]'], ['recete_no', '[KISISEL-VERI]'],
]);
const alanAnahtari = (s) => s.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
  .replace(/ı/g, 'i').replace(/[-\s]+/gu, '_');

function saglayiciMetniGizle(metin, adlar = new Map()) {
  let s = String(metin).normalize('NFKC')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu, '')
    .replace(/[\u0660-\u0669\u06f0-\u06f9]/gu, (rakam) => String(rakam.charCodeAt(0) & 15));
  // Etiketli, ayrılmış kimlik numarası (ayraçsız olanı mevcut kurallar gizler).
  s = s.replace(/(?<![\p{L}\p{N}])(?:T\.?C\.?|TCKN|kimlik(?:[ \t]+no(?:su)?)?)[ \t]*[:=]?[ \t]*[1-9](?:[ \t.-]?\d){10}(?!\d)/giu, '[TC]');
  // Önce kayıtlı adları ve mevcut kişisel veri biçimlerini maskele.
  s = metniGizle(s, adlar);
  // Kayıtsız kişiler için etiket/unvan bağlamında belirsiz kısmı tümüyle gizle.
  for (const kural of AD_BAGLAMI) s = s.replace(kural, '[HASTA]');
  return s;
}

function saglayiciDegeriGizle(deger, adlar = new Map()) {
  if (typeof deger === 'string') return saglayiciMetniGizle(deger, adlar);
  if (typeof deger === 'number' || typeof deger === 'bigint') {
    const metin = String(deger);
    const gizli = saglayiciMetniGizle(metin, adlar);
    if (gizli !== metin) return gizli;
    // Hassasiyet kaybı ve JSON'da temsil edilemeyen sayılar dışarı çıkmasın.
    if (typeof deger === 'bigint' || !Number.isFinite(deger) ||
        (Number.isInteger(deger) && !Number.isSafeInteger(deger))) return '[SAYI]';
    return deger;
  }
  if (Array.isArray(deger)) return deger.map((oge) => saglayiciDegeriGizle(oge, adlar));
  if (deger && typeof deger === 'object') {
    return Object.fromEntries(Object.entries(deger).flatMap(([alan, icerik]) => {
      // Dinamik anahtar da veri olabilir; maskeleme çakışması yerine alanı çıkar.
      if (saglayiciMetniGizle(alan, adlar) !== alan) return [];
      const maske = GIZLI_ALANLAR.get(alanAnahtari(alan));
      return [[alan, maske || saglayiciDegeriGizle(icerik, adlar)]];
    }));
  }
  return deger;
}

// Claude penceresinin kesin veri sınırı. Genel maske bir ad tanıyıcı değildir.
// Yalnızca aşağıdaki raporların sabit şeması dışarıya aktarılabilir; başka araç,
// serbest metin, dinamik anahtar veya beklenmeyen alan sağlayıcıya ulaşamaz.
const RAPOR_ODEMELERI = ['nakit', 'kredi_karti', 'karma'];
const RAPOR_PARA_BIRIMLERI = ['TRY', 'USD', 'EUR', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD'];
const kayitMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(v));
const kendi = (v, k) => kayitMi(v) && Object.hasOwn(v, k) ? v[k] : undefined;
function raporSayisi(v) {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER) return null;
  const gizli = saglayiciDegeriGizle(v);
  return typeof gizli === 'number' ? gizli : ['[TC]', '[TELEFON]', '[SAYI]'].includes(gizli) ? gizli : '[SAYI]';
}
function raporTarihi(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const t = Date.parse(v + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? v : null;
}
const sayilar = (v, alanlar) => Object.fromEntries(alanlar.map((k) => [k, raporSayisi(kendi(v, k))]));
const sabitSec = (v, degerler) => degerler.find((d) => d === v) ?? null;
function raporSatirlari(v, alan, secenekler, sayisalAlanlar) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 25).flatMap((r) => {
    const secim = sabitSec(kendi(r, alan), secenekler);
    return secim === null ? [] : [{ [alan]: secim, ...sayilar(r, sayisalAlanlar) }];
  });
}
function saglayiciRaporu(ad, sonuc, rol) {
  switch (ad) {
  case 'stok.ozet':
    return sayilar(sonuc, ['toplam', 'kritik_stok', 'skt_yaklasan']);
  case 'satis.ozet':
    return {
      ...sayilar(sonuc, ['donem_gun', 'satis_adedi', 'ciro']),
      bitis: raporTarihi(kendi(sonuc, 'bitis')),
      ...(['admin', 'eczaci'].includes(rol) && { tahmini_kar: raporSayisi(kendi(sonuc, 'tahmini_kar')) }),
      odeme_dagilimi: raporSatirlari(kendi(sonuc, 'odeme_dagilimi'), 'odeme_tipi', RAPOR_ODEMELERI, ['adet', 'tutar']),
      // Ürün adları ve diğer metinler yalnızca yerel detay ekranında kalır.
    };
  case 'fatura.ozet':
    return raporSatirlari(sonuc, 'para_birimi', RAPOR_PARA_BIRIMLERI, ['adet', 'tutari_bilinen', 'toplam']);
  default:
    throw new Error('Bu araç için dış sağlayıcı veri şeması yok.');
  }
}

// Sorgularda satislar tablosunun sabit "sa" takma adı kullanılır.
const ASISTAN_SATIS_KOSULU = `AND sa.odeme_tipi NOT IN ('veresiye', 'sgk', 'ozel_sigorta')
  AND sa.musteri_id IS NULL AND sa.sgk_recete = 0 AND COALESCE(sa.sigorta_tutari, 0) = 0
  AND NULLIF(sa.recete_no, '') IS NULL AND NULLIF(sa.recete_turu, '') IS NULL
  AND NULLIF(sa.recete_tarihi, '') IS NULL AND NULLIF(sa.doktor_adi, '') IS NULL
  AND NULLIF(sa.hasta_tc, '') IS NULL`;

// ---- Serbest sohbet (yönetici izniyle dış hizmete giden soru) ----
const ADRES = /(?:[\p{L}\d.]+[ \t]+){0,3}(?:mah(?:allesi)?|mh|cad(?:desi)?|cd|sok(?:ak|a[ğg][ıi])?|sk|bulvar[ıi]|blv|apt|apartman[ıi])(?![\p{L}\d])\.?[^\r\n]*/giu;
const sohbetMetniGizle = (metin, adlar) => saglayiciMetniGizle(metin, adlar).replace(ADRES, '[ADRES]');

// Hasta, reçete ya da tanı anlatan soru maskelenerek de gönderilmez. Kurallar bilerek geniştir: şüphede soru yerelde kalır.
const KISISEL_KONU = new RegExp('(?<!\\p{L})(?:hasta(?!l|ne)|hastal[ıi][ğg][ıi]|m[üu][şs]teri|re[çc]ete|veresiye|protokol|rapor(?:lu|u var)|' +
  'te[şs]his|tan[ıi](?:s[ıi]|l[ıi])?(?!\\p{L})|icd|ameliyat|tahlil|gebe|hamile|emzir|kanser|kemoterapi|epilepsi|sara hastas|' +
  '[şs]izofren|bipolar|depresyon|hiv|aids|hepatit|diyabet|[şs]eker hastas|tansiyon hastas|astım hastas|verem(?!\\p{L})|t[üu]berk[üu]loz|' +
  'komşu(?:m|nun)|annem|babam|e[şs]im|o[ğg]lum|k[ıi]z[ıi]m|amca|teyze)', 'iu');
// Yaygın ön adlar: programda kayıtlı olmayan kişiyi tanımaya yardım eder, güvence değildir (ayar ekranı bunu söyler).
const ON_ADLAR = new Set(('ahmet mehmet mustafa hüseyin hasan ibrahim ismail osman yusuf murat ömer ramazan halil süleyman abdullah ' +
  'mahmut recep salih fatih kadir emre hakan adem kemal bekir musa serkan orhan burak furkan selim cemal tuncay ' +
  'ayşe fatma emine hatice zeynep elif şerife zehra hanife havva zeliha esra fadime özlem hacer meryem yasemin hülya leyla nurcan ' +
  'songül rukiye kübra merve büşra gülsüm aysel gülay nurten sevim sibel filiz tuğba').split(' '));
const AD_EKI = /^(?:['’].*|(?:y?[ıiuüae]|n?[ıiuü]n|[dt][ae]n?|l[ae]|yl[ae]))?$/u;
// Aynı kurallar Türkçe harfsiz yazımda da geçerlidir ("aysenin", "sekerim cikti"). Metin önce harfsizleştirilir.
const harfsiz = (s) => kucuk(s).normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i').replace(/['’`´]/g, '').replace(/[^\p{L}\d]+/gu, ' ').trim();
const ON_ADLAR_HARFSIZ = new Set([...ON_ADLAR].map(harfsiz));
const RAHATSIZLIK = 'tansiyon|seker|ates|alerji|agri|migren|kolesterol|astim|reflu|ulser|nabiz|grip|nezle|oksuruk|egzama|guatr|tiroid|romatizma|diyabet|kanser|depresyon|hastalig|hastalik|kalp kriz|felc|enfeksiyon|iltihap|kasinti|bulanti|ishal|kabizlik|uykusuzluk|ameliyat|tedavi|ilac|recete|tahlil|doktor';
const YAKIN = 'kardes|abi|abla|dede|nine|anne|baba|anneanne|babaanne|hala|teyze|dayi|amca|yegen|torun|koca|kari|es|ogl|ogul|kiz|cocug|cocuk|bebeg|bebek|nisanli|sevgili|kayinvalide|kaynana|kayinpeder|gelin|damad|komsu|arkadas|patron|eleman';
const KENDI_SAGLIGI = [
  // "tansiyonum", "midem", "başım ağrıyor"; "başım", "gözüm" tek başına sağlık sözü sayılmaz.
  /(?<![a-z])(?:tansiyonu|sekeri|atesi|alerji|agri|agrilari|migreni|kolesterolu|astimi|reflu|ulseri|nabzi|gribi|nezle|oksurugu|egzama|guatri|tiroidi|romatizma|hastaligi|depresyonu|tahlili|tahlilleri|recete|ameliyati|iltihabi)m(?:i|u|a|e|da|de|dan|den|in|un)?(?![a-z])/,
  /(?<![a-z])(?:basi|mide|karni|bogazi|disi|beli|sirti|dizi|kulagi|gozu|kalbi|bobregi|bobrekleri|cigeri|karacigeri|bacagi|kolu|ayagi|cildi|eli|burnu|genzi)m? (?:[a-z]+ ){0,3}(?:agri(?:yor|di|r)|kasin|kana|sis|yan(?:iyor|di)|bulan|sizl|tutul|tikan|ak(?:iyor|ti)|carp|don)[a-z]*(?![a-z])/,
  /(?<![a-z])(?:hastayim|hastayiz|hastalandi[mk]|hamileyim|gebeyim|atesliyim|usuttum|oksuruyorum|kusuyorum|uyuyamiyorum|bayildim|zehirlendim|diyabetliyim|alerjiyim|(?:grip|nezle|ameliyat|hasta|hamile|kanser|kovid|covid|astim|alerjik) (?:oldum|olduk|oldu|olmus|olmusum|olacagim|kaldi|kalmis))(?![a-z])/,
  /(?<![a-z])(?:kullaniyorum|iciyorum|kullanmaya basladim|icebilir miyim|kullanabilir miyim|icsem|kullansam|iceyim|kullanayim|icmeli miyim|kullanmali miyim)(?![a-z])/,
  new RegExp(`(?<![a-z])(?:ben|bende|benim|bana|bize|bizde|kendim[a-z]*) (?:[a-z\\d]+ ){0,4}(?:${RAHATSIZLIK})[a-z]* (?:[a-z]+ ){0,2}(?:var|cikti|yuksek|dusuk|dustu|yukseldi|tuttu|azdi|geldi)(?![a-z])`),
];
// Yakını ya da başka bir kişiyi iyelikle anan söz ("kocamın", "oğlunun", "adamın") ve ardından rahatsızlık.
const YAKIN_SAGLIGI = new RegExp(`(?<![a-z])(?:(?:${YAKIN})(?:m|im|um|mi[nz]|imi[nz]|umu[nz]|imin|umun|min|mun|si|u|i|sinin|inin|unun|nin|in|un)(?:[ae]|da|de)?|adam(?:in|da)|kadin(?:in|da)|birinin|kisinin|birisinin) (?:[a-z\\d]+ ){0,4}(?:${RAHATSIZLIK}|hasta|hamile|agri)[a-z]*`);
const saglikSozuMu = (metin) => { const d = harfsiz(String(metin).normalize('NFC')); return KENDI_SAGLIGI.some((k) => k.test(d)) || YAKIN_SAGLIGI.test(d); };

function kisiselSoruMu(metin) {
  const s = kucuk(String(metin).normalize('NFC'));
  if (KISISEL_KONU.test(s) || saglikSozuMu(s)) return true;
  return (s.match(/[\p{L}'’]+/gu) || []).some((k) => {
    for (let n = Math.min(k.length, 9); n >= 4; n--) if (ON_ADLAR.has(k.slice(0, n)) && AD_EKI.test(k.slice(n))) return true;
    const h = harfsiz(k);
    for (let n = Math.min(h.length, 9); n >= 4; n--) if (ON_ADLAR_HARFSIZ.has(h.slice(0, n)) && AD_EKI.test(h.slice(n))) return true;
    return false;
  });
}

// Sohbet mesajlarinin hepsi gizlenir; musteri listesi istek basina bir kez okunur
function mesajlariGizle(mesajlar) {
  const adlar = musteriAdlari();
  return mesajlar.map((m) => (typeof m.content === 'string' ? { ...m, content: metniGizle(m.content, adlar) } : m));
}

module.exports = { metniGizle, degeriGizle, saglayiciMetniGizle, saglayiciDegeriGizle, saglayiciRaporu, mesajlariGizle, sohbetMetniGizle, kisiselSoruMu, ON_ADLAR, musteriAdlari, ASISTAN_SATIS_KOSULU };
