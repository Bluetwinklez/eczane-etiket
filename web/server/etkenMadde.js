// Etken madde adini eslestirme anahtarina indirger: "DICLOFENAC SODIUM", "diklofenak sodyum 50 mg" -> ayni anahtar.
// Anahtar yalnizca karsilastirma icindir; ekranda her zaman kayitli ad gosterilir.
// Yalniz yazim bilgisidir, tibbi kural icermez. Kural: iki farkli ilac asla ayni anahtara dusmemeli;
// kuskulu tuz/ester (flutikazon furoat, disoproksil, benzatin, butilbromur...) bu yuzden bilerek listeye alinmadi.
const { sadelestir } = require('./ilacBilgi');

// Turkce / Ingilizce / Latince yazimi tek bicime getirir: "ciprofloxacin" = "siprofloksasin"
function sesBicimi(metin) {
  return sadelestir(metin)
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/ph/g, 'f').replace(/th/g, 't').replace(/ch/g, 'k').replace(/qu?/g, 'k').replace(/x/g, 'ks')
    .replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/y/g, 'i').replace(/z/g, 's').replace(/w/g, 'v')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/([a-z]{4,})e\b/g, '$1')
    .trim();
}

const kume = (metin) => new Set(metin.split(/\s+/).filter(Boolean).map(sesBicimi));

// Harf kuraliyla cozulmeyen yazimlar ve ayni maddenin iki adi (ayni ATC kodu altindaki asit / tuz adlari)
const ESADLAR = [
  ['acid', 'asit'], ['hydroxide', 'hidroksit'], ['oxide', 'oksit'], ['peroxide', 'peroksit'],
  ['chloride', 'klorür'], ['klorid', 'klorür'], ['bromide', 'bromür'], ['iodide', 'iyodür'], ['fluoride', 'florür'],
  ['hidrojen karbonat', 'bikarbonat'], ['hydrogen carbonate', 'bikarbonat'],
  ['natrium', 'sodyum'], ['kalium', 'potasyum'], ['aluminum', 'alüminyum'],
  ['çinko', 'zinc'], ['iron', 'demir'], ['ferrous', 'demir'], ['ferröz', 'demir'], ['ferric', 'ferrik'],
  ['aspirin', 'asetilsalisilik asit'], ['asetilsalisilat', 'asetilsalisilik asit'], ['acetaminophen', 'parasetamol'],
  ['valproik asit', 'valproat'], ['divalproeks', 'valproat'], ['semisodyum valproat', 'valproat'], ['valproat semisodyum', 'valproat'],
  ['klavulanat', 'klavulanik asit'], ['fusidat', 'fusidik asit'],
  ['alendronat', 'alendronik asit'], ['risedronat', 'risedronik asit'], ['ibandronat', 'ibandronik asit'], ['zoledronat', 'zoledronik asit'],
  ['mikofenolat mofetil', 'mikofenolik asit'], ['mikofenolat', 'mikofenolik asit'],
  ['thiocolchicoside', 'tiyokolşikosid'], ['colchicine', 'kolşisin'], ['pseudoephedrine', 'psödoefedrin']
].map(([a, b]) => [new RegExp(`\\b${sesBicimi(a)}\\b`, 'g'), sesBicimi(b)]);
const adlariBirlestir = (ses) => ESADLAR.reduce((m, [desen, yeni]) => m.replace(desen, yeni), ses);

// Kendisi ilac olabilen mineraller: ad bunlardan biriyle basliyorsa anyonu atilmaz ("potasyum klorur", "demir sulfat")
const MINERALLER = kume('sodyum potasyum kalsiyum magnezyum alüminyum zinc demir ferrik bizmut amonyum baryum gümüş selenyum stronsiyum bakır mangan krom disodyum dipotasyum trisodyum trikalsiyum');
// Organik bir ilacin yanina yazilinca tuz sayilan katyonlar
const KATYONLAR = kume('sodyum potasyum kalsiyum magnezyum zinc disodyum dipotasyum trisodyum');
const ONDE_KATYON = kume('sodyum potasyum disodyum dipotasyum');
// Kalsiyum ve magnezyum one yazildiginda yalniz bu adlarda tuzdur; digerlerinde ("kalsiyum glukonat") ilacin kendisidir
const KALSIYUMLU = kume('valproat folinat levofolinat dobesilat pantotenat esomeprazol atorvastatin rosuvastatin');
const ANYONLAR = kume(`klorür bromür iyodür iyodat florür bikarbonat karbonat hidroksit oksit peroksit sülfat bisülfat fosfat bifosfat hidrojen dihidrojen
  monobazik dibazik tribazik nitrat sitrat asetat laktat glukonat laktoglukonat glukoheptonat aspartat orotat malat maleat tartrat süksinat fumarat benzoat
  silikat trisilikat pidolat bisglisinat glisinat treonat taurat polistiren`);
const TUZLAR = kume(`hidroklorür hidroklorid hcl klorhidrat dihidroklorür dihidroklorid monohidroklorür monohidroklorid klorür bromür hidrobromür hidrobromid iyodür
  sülfat bisülfat sulphate fosfat bifosfat nitrat karbonat hidrojen sitrat disitrat asetat laktat laktobiyonat glukonat malat maleat hidrojenmaleat tartrat tartarat bitartrat
  süksinat hemisüksinat fumarat hemifumarat benzoat oksalat mesilat mesylate besilat besylate tosilat ditosilat esilat edisilat napsilat kamsilat
  pamoat embonat ksinafoat trifenatat aspartat trometamol trometamin meglumin lizin arginin olamin epolamin dietilamin dietilamonyum erbumin terbutilamin
  propiyonat dipropiyonat valerat bütirat palmitat stearat estolat etilsüksinat dekanoat enantat undekanoat kaproat sipiyonat pivalat asetonid furoat
  aksetil proksetil pivoksil medoksomil sileksetil eteksilat na tuzu tuz salt baz`);
const HIDRAT = /^((mono|di|tri|tetra|penta|heksa|hepta|hemi|seski|an)?hidrat|anhidr|anhidrus|anhidros|susus)$/;
const BICIMLER = kume(`film kaplı kaplanmış tablet tb tab draje kapsül kap şurup süspansiyon solüsyon çözelti çözeltisi ampul amp flakon fl krem pomad merhem jel losyon damla damlası
  sprey fitil supozituvar ovül toz granül saşe efervesan çiğneme çiğnenebilir inhaler inhalasyon enjeksiyon enjeksiyonluk enjektabl infüzyon oral topikal pediatrik retard
  tablets capsule capsules syrup suspension solution cream ointment gel drops spray injection powder coated olarak`);
// Tuzu atilinca anlamsiz bir kok kalan adlar bozulmaz ("dimetil fumarat", "benzil benzoat")
const EKSIK_KOK = kume('dimetil monometil metil etil benzil ringer');
// Sondaki birimsiz sayi bunlarda gucu degil maddeyi anlatir ("omega 3", "makrogol 4000", "vitamin b12")
const NUMARALI = kume('omega makrogol polietilen polisorbat poloksamer interferon faktör vitamin koenzim iyot sodyum lutesyum galyum');

const BIRIM = '(?:%|mg|miligram|mcg|mikrogram|microgram|[uμ]g|ng|kg|gram|gr|g|ml|mililitre|cc|dl|l|iu|i\\.\\s?u\\.?|ui|u|unite|units?|mmol|meq|mbq|gbq|ppm)(?![a-z0-9])';
const SAYI = '\\d+(?:[.,]\\s?\\d+)*';
const GUC = new RegExp(`%\\s*${SAYI}|${SAYI}\\s*(?:(?:milyon|mio|bin)\\s*)?${BIRIM}(?:\\s*/\\s*(?:${SAYI}\\s*)?(?:${BIRIM}|doz|tablet|saat))?`, 'g');
const YALNIZ_BIRIM = new RegExp(`^(?:${BIRIM}|doz|saat)$`);
const PARANTEZ = /\([^()]*\)|\[[^[\]]*\]/g;

const COZELTI = kume('klorür bikarbonat karbonat');
const FLUTIKAZON = sesBicimi('flutikazon'); // furoat ve propiyonat ayri ATC kodludur

const kokBul = (ses) => {
  let k = ses.split(' ').filter((s) => s && !BICIMLER.has(s));
  if (!k.length) return '';
  const temizle = (atilir) => {
    const kalan = k.filter((s, i) => i === 0 || !atilir(s, i));
    if (!(kalan.length === 1 && EKSIK_KOK.has(kalan[0]))) k = kalan;
  };
  temizle((s) => HIDRAT.test(s));
  const [ilk, ikinci] = k;
  if (MINERALLER.has(ilk)) {
    const tuzOnde = ikinci && !ANYONLAR.has(ikinci) && !MINERALLER.has(ikinci) &&
      ((ONDE_KATYON.has(ilk) && ikinci.length >= 5 && !NUMARALI.has(ikinci)) || KALSIYUMLU.has(ikinci));
    if (!tuzOnde) return k.join(' ');
    k = k.slice(1);
  }
  temizle((s, i) => {
    // "glukoz sodyum klorur" bir tuz degil, iki maddeli cozeltidir
    if (KATYONLAR.has(s)) return !COZELTI.has(k[i + 1]);
    if (s === 'furoat' && k[0] === FLUTIKAZON) return false;
    return TUZLAR.has(s) && !(COZELTI.has(s) && KATYONLAR.has(k[i - 1]));
  });
  if (k.length > 1 && /^\d{2,}$/.test(k[k.length - 1]) && !NUMARALI.has(k[0])) k.pop();
  return k.join(' ');
};

function anahtarHesapla(metin) {
  const sade = sadelestir(metin).normalize('NFKC').replace(/µ/g, 'μ');
  const parantezsiz = sade.replace(PARANTEZ, ' ').trim() || sade;
  const gucsuz = parantezsiz.replace(GUC, ' ').trim();
  if (!gucsuz || YALNIZ_BIRIM.test(gucsuz)) return '';
  return kokBul(adlariBirlestir(sesBicimi(gucsuz)));
}

// Her sepet degisiminde ayni adlar yeniden sorulur; sonuclar bellekte tutulur (sinirli)
const onbellekli = (hesapla) => {
  const bellek = new Map();
  return (metin) => {
    const m = String(metin || '');
    let sonuc = bellek.get(m);
    if (sonuc === undefined) {
      sonuc = hesapla(m);
      if (bellek.size >= 5000) bellek.clear();
      bellek.set(m, sonuc);
    }
    return sonuc;
  };
};

// Tek bir etken maddenin eslestirme anahtari; ad yalniz guc ya da bicim yazisiysa ''
const etkenAnahtari = onbellekli(anahtarHesapla);
// Tuzu atilmamis, yalniz yazimi birlestirilmis metin ("icinde geciyor mu" aramalari icin)
const etkenSesi = onbellekli((m) => adlariBirlestir(sesBicimi(m)));

// "2,5 mg" ondaliktir ("2, 5 mg" olarak da kayitli olabilir), ayirici sayilmaz
const AYIRICI = /[+;/]|(?<!\d),|,(?!\s*\d)/;
// ATC (TITCK) adlarindaki adsiz gruplar: "ibuprofen, combinations", "losartan and diuretics"
const ADSIZ_GRUP = /^(in )?(combinations?|kombinasyon\w*)\b|\b(inhibitors?|diuretics?|blockers?|antagonists?|agents?|others?)$/;

// Birlesik urunu maddelerine ayirir: [{ ad: kayitli yazim, anahtar }]
function etkenleriAyir(etkenMadde) {
  const kayitli = String(etkenMadde || '').toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();
  // Parantez icindeki virgul yalniz tuz/guc yaziyorsa ayirici degildir: "amoksisilin (trihidrat, susuz)"
  const saklanan = [];
  const metin = kayitli.replace(PARANTEZ, (p) => {
    const ic = p.slice(1, -1).split(AYIRICI);
    if (ic.length > 1 && ic.some((x) => maddeMi(etkenAnahtari(x)))) return `,${p.slice(1, -1)},`;
    saklanan.push(p);
    return `\uE000${saklanan.length - 1}\uE001`;
  });
  const sonuc = [];
  const adsiz = [];
  for (const parca of metin.split(AYIRICI)) {
    // TITCK listesinin ATC adi sutunu Ingilizcedir: "codeine and paracetamol"
    for (const alt of parca.split(/ and /)) {
      const ad = alt.replace(/\uE000(\d+)\uE001/g, (_, n) => saklanan[n]).trim();
      const anahtar = ad && etkenAnahtari(ad);
      if (anahtar) (ADSIZ_GRUP.test(sadelestir(ad)) ? adsiz : sonuc).push({ ad, anahtar });
    }
  }
  return sonuc.length ? sonuc : adsiz;
}
const maddeMi = (anahtar) => anahtar.split(' ').some((s) => s && !TUZLAR.has(s) && !HIDRAT.test(s) && !MINERALLER.has(s) && !/^\d+$/.test(s));

module.exports = { etkenAnahtari, etkenSesi, etkenleriAyir };
