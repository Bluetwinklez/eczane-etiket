// Yerel OCR (PP-OCRv5; yedek: Tesseract) metninden Turkce eczane deposu alis/iade/fiyat farki faturasi ayristirici.
// Dis AI saglayici kapaliyken cevrimdisi calisir; sonuc faturaOku.normalize ile dogrulanir.
const { sayiCoz, normalize, satirTutariUyusuyor } = require('./faturaOku');
const { FATURA_ILERI_GUN, gecerliGun, yerelGun } = require('./zaman');
const { gtinGecerli } = require('../public/js/barkod');
const { satirMaliyeti, kurus, para } = require('./faturaMaliyet');
const { metindenOdemeSekli } = require('./odemeSekli');
const SH = require('./faturaSatirHesap');

const y2 = (n) => para(kurus(n));
const buyukTr = (m) => String(m || '').toLocaleUpperCase('tr-TR');

// Eczanenin kendi VKN/TCKN'leri (satıcı VKN'si sayılmaz). Ayrıştırıcı veritabanına bağlı değildir; kaynağı sunucu
// tarafı kaydeder (faturaOgrenme.kendiVknleri). Kaydedilmemişse boş liste.
let haricVknFn = () => [];
function haricVknKaynagi() {
  try {
    return haricVknFn() || [];
  } catch {
    return [];
  }
}
function haricVknKaynagiKaydet(fn) {
  haricVknFn = typeof fn === 'function' ? fn : () => [];
}

// Türkçe harfleri katlayarak büyük ASCII'ye çevirir ("Aidiyet İsk." -> "AIDIYET ISK."); anahtar kelime eşleştirmesi içindir.
const KATLAMA = { Ç: 'C', Ğ: 'G', İ: 'I', I: 'I', Ö: 'O', Ş: 'S', Ü: 'U', Â: 'A', Î: 'I', Û: 'U' };
const katla = (m) => buyukTr(m).replace(/[ÇĞİÖŞÜÂÎÛ]/g, (h) => KATLAMA[h] || h);

// Özet / toplam / vergi / iskonto / üst bilgi satırları hiçbir zaman ürün kalemi olmaz.
// Güçlü kelimeler satırın herhangi bir yerinde geçerse yeter; KDV/İSK gibi kalem içinde etiketli oran olarak da yazılan
// kelimeler yalnız satırın başında (önündeki 1-2 harflik OCR kırıntısı atlanarak) özet sayılır.
const OZET_GUCLU = new Set([
  'TOPLAM', 'TOPLAMI', 'GENEL', 'MATRAH', 'MATRAHI', 'MTR', 'AIDIYET', 'VADE', 'VADESI', 'YALNIZ', 'YALNIZCA', 'ODENECEK',
  'TASIMA', 'VKN', 'TCKN', 'MERSIS', 'ETTN', 'IBAN', 'FATURA', 'SAATI', 'ORTALAMA', 'YEKUN', 'NAKLI', 'DEVREDEN', 'HESAPLANAN'
]);
const OZET_BAS = new Set(['KDV', 'KDV.', 'ISK', 'ISK.', 'ISKONTO', 'TOPLAM', 'ARA', 'NET', 'BRUT', 'TUTAR', 'GENEL']);
// Toplamların solundaki iskonto özeti: "MF isk. Top. 0,00", "Web. Isk. Top.", "Anlaşma Cp. 621,00"
const ISKONTO_OZETI = /(?:^|\s)[I1L]SK(?:ONTO)?\.?\s*TOP(?:LAM[I]?)?(?=[\s.:]|$)|^ANLA[SŞ]MA\s+CP(?=[\s.:%]|$)/;
// İletişim, adres, kimlik ve ödeme satırları. Tek sözcükle değil bağlamla tanınır: etiketin ardında telefon, plaka ya da numara
// olmalı ("TEL SUTUR NO 2", "KIRSCHNER TELI 1.5 MM", "CEP TERMOMETRESI" ürün kalır). RAKAM: telefonda 0/1 yerine harf okunabilir.
const [RAKAM, AYRAC] = ['[0-9OIL]', '[\\s./()-]*'];
const TAM_TELEFON = `(?:\\+?\\s*90|0090)?${AYRAC}[0O]?${AYRAC}[2-58]${RAKAM}{2}${AYRAC}${RAKAM}{3}${AYRAC}${RAKAM}{2}${AYRAC}${RAKAM}{2}(?![\\d.,])`;
const BILGI_SATIRLARI = [
  new RegExp(`(?:^|[^A-Z0-9])(?:T[E3][L1I](?:EFON)?|FA(?:X|KS)|GSM|CEP|WHATSAPP|CAGRI\\s+MERKEZI|MUSTERI\\s+HATTI)\\.?\\s*(?:(?:NO|NUMARASI|HATTI)\\.?)?\\s*[:=]?\\s*(?:${TAM_TELEFON}|${RAKAM}{3}[\\s-]?${RAKAM}{2}[\\s-]?${RAKAM}{2}\\s*$)`),
  /(?:^|\s)(?:\+90\s*\(?|\(?0)[2-58]\d{2}\)?[\s-]\d{3}[\s-]\d{2}[\s-]?\d{2}\s*$/,
  /[^\s@]+@[^\s@]+\.[A-Z]{2,}|(?:^|\s)WWW\.\S+\.\S+/,
  /(?:^|\s)TR\s?\d{2}(?:\s?\d{4}){3}/,
  /^(?:VERG[I1L]|BELGE|FATURA|S[I1L]PAR[I1L]S|MUSTER[I1L]|SAYFA|S[I1L]C[I1L]L|T[I1L]CARET\s+S[I1L]C[I1L]L|(?:BANKA\s+)?HESAP|[I1L]RSAL[I1L]YE|PROTOKOL)\s*(?:NO|NU|NUMARASI)(?=[\s.:]|$)/,
  /^(?:VERG[I1L]\s+DA[I1L]RES[I1L]|V\.\s?D\.?|VD\s*:)(?=[\s.:]|$)/,
  /^SAYFA\s*:?\s*\d/,
  /^(?:E-?|SEVK\s+)?[I1L]RSAL[I1L]YE(?:S[I1L])?(?=[\s.:]|$)/,
  /^PLAKA(?:\s+NO)?\s*:?\s*\d{2}\s*[A-Z]{1,3}\s*\d{2}/,
  /^(?:ODEME|ODENEN|NAK[I1L]T|KRED[I1L]\s+KART[I1L]|HAVALE|BAK[I1L]YE)(?=[\s.:]|$)/
];
const ADRES_SATIRI = /(?:^|\s)(?:MAH|MAHALLES[I1L]|CAD|CADDES[I1L]|SOK|SK|SOKAK|SOKAG[I1L]|BULV|BLV|BULVAR[I1L])[.\s].*(?:^|\s)NO(?=[\s.:]|$)/;
function bilgiSatiriMi(satir) {
  const k = katla(satir).trim();
  return BILGI_SATIRLARI.some((d) => d.test(k)) || (ADRES_SATIRI.test(k) && !/\d[.,]\d{2}(?!\d)/.test(k));
}
const ozetSatiriMi = (satir) => bilgiSatiriMi(satir) || ozetSozcuguMu(satir);
function ozetSozcuguMu(satir) {
  if (/^(?:KDV|KY)\s+HARIC(?=\s|:|$)/.test(katla(satir))) return true;
  if (ISKONTO_OZETI.test(katla(satir))) return true;
  if (/^(?:TARIH\s*\/\s*SAAT|MAL\s+BEDELI)(?=\s|:|$)/.test(katla(satir))) return true;
  const kelimeler = katla(satir).split(/[^A-Z0-9.]+/).map((k) => k.replace(/^\.+|\.+$/g, '')).filter(Boolean);
  if (kelimeler.some((k) => OZET_GUCLU.has(k))) return true;
  // Baştaki OCR kırıntısını ("x", "S", "ve") atla; rakam içeren kelimede dur
  let i = 0;
  while (i < kelimeler.length - 1 && i < 2 && kelimeler[i].length <= 2 && !/\d/.test(kelimeler[i])) i++;
  const ilk = kelimeler[i] || '';
  if (!OZET_BAS.has(ilk)) return false;
  // "KDV %10 125,00" gibi etiketli oranla başlayan gerçek kalem satırı yoktur; yine de barkod varsa kalem sayılır
  return !/\d{8,14}/.test(satir);
}

// OCR'ın binlik ayırıcı çevresine koyduğu boşlukları kapatır: "2. 494,05", "2 .494,05" -> "2.494,05".
// Yalnız arkasında kuruşlu (",dd") Türk biçimli sayı varsa birleştirir; sıra numarası ya da miktar yutulmaz.
function ocrSayiBirlestir(satir) {
  // "©,00" gibi sayı içinde 0 yerine okunan © düzeltilir
  let s = String(satir || '').replace(/©(?=[\d.,])|(?<=[\d.,])©/g, '0');
  for (let k = 0; k < 3; k++) {
    const yeni = s.replace(/(?<![\d.,])(\d{1,3}(?:\.\d{3})*)(?:\s+\.\s*|\.\s+)(\d{3}(?:\.\d{3})*,\d{1,2})(?![\d])/g, '$1.$2');
    if (yeni === s) break;
    s = yeni;
  }
  return s;
}

// Yalnizca barkod ve sayisal parcalarda OCR'da sik karisan harfleri rakama cevirir
function ocrSayiDuzelt(metin) {
  return String(metin || '')
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/S/g, '5');
}

// Çok sayfalı faturada sayfa sonu/başı taşıma satırları ("Nakli yekün", "Devreden") kalem ya da toplam değildir.
const NAKLI_DESENI = /NAKL[İI]\s*YEK[ÜU]N|SONRAK[İI]\s*SAYFAYA/u;
const DEVREDEN_DESENI = /DEVREDEN|[ÖO]NCEK[İI]\s*SAYFADAN|\bDEV[İI]R\b/u;
function devirSatiriMi(satir) {
  const ust = buyukTr(satir);
  return (NAKLI_DESENI.test(ust) || DEVREDEN_DESENI.test(ust)) && !/\d{8,14}/.test(ust);
}

// OCR'ın okuyamadığı rakam hücresi ("??", "1?,50", "***"): değer uydurulmaz, alan boş ve kontrol gerekli kalır.
const BELIRSIZ_RAKAM = /^(?=.*[?*#_])[\d.,?*#_]+$/;
// Tutar hücresinde rakam yerine okunan O/o ve I/l harfleri ("3OO,O0"): en az bir gerçek rakam ve ondalık ayırıcı gerekir.
const HARFLI_TUTAR = /^-?(?=[^.,]*[0-9])(?=.*[OoIl])[0-9OoIl]+(?:[.,][0-9OoIl]+)+$/;
function tutarHucresiCoz(tok) {
  if (BELIRSIZ_RAKAM.test(tok)) return { deger: null, belirsiz: true, ham: tok };
  if (HARFLI_TUTAR.test(tok)) {
    const duz = tok.replace(/[Oo]/g, '0').replace(/[Il]/g, '1');
    const deger = sayiCoz(duz);
    if (deger !== null) return { deger, duzeltildi: true, ham: tok, yeni: duz };
  }
  const deger = sayiCoz(tok);
  return deger === null ? null : { deger, ham: tok };
}
const sayisalHucreMi = (p) => /^-?\d[\d.,]*$/.test(p) || BELIRSIZ_RAKAM.test(p) || HARFLI_TUTAR.test(p);

// Zincir iskonto ("%10+5", "İSK %10+%5"): oranlar art arda uygulanır, birleşik oran tek sütuna yazılır.
const ZINCIR_ISKONTO = /(?<=^|[\s(,;])(?:[İIıi]SK(?:ONTO)?\.?\s*[:=]?\s*)?%\s*(\d+(?:[.,]\d+)?)((?:\s*\+\s*%?\s*\d+(?:[.,]\d+)?)+)(?=$|[\s,;)\]])/gi;
function zincirIskontoCoz(ilk, devam) {
  const oranlar = [ilk, ...devam.match(/\d+(?:[.,]\d+)?/g)].map((x) => sayiCoz(x));
  if (oranlar.some((o) => o === null || o < 0 || o >= 100)) return null;
  return { oranlar, birlesik: SH.birlesikOran(oranlar) };
}

const BELGE_TIPI_ETIKET = '(?:BELGE|FATURA)\\s*(?:T[İI]P[İI]|T[ÜU]R[ÜU])\\s*(?:[:=-]\\s*|\\s+)';
const BELGE_TIPI_SONRASI = '(?:$|\\s*[.,;/()\\[\\]-]|\\s+[A-ZÇĞİÖŞÜ0-9]+(?:\\s+[A-ZÇĞİÖŞÜ0-9]+){0,2}\\s*[:=])';
const BELGE_ON_EK = '(?:(?:E-?\\s*(?:FATURA|AR[ŞS][İI]V)|T[İI]CAR[İI]|TEMEL|MATBU)(?:\\s*FATURA(?:S[İI])?)?(?:\\s*[-–—/|]\\s*|\\s+))?';
const BELGE_ARKA_EK = '(?:\\s*[-–—/|]\\s*(?:E-?\\s*(?:FATURA|AR[ŞS][İI]V)|T[İI]CAR[İI]|TEMEL|MATBU)(?:\\s*FATURA(?:S[İI])?)?)?';
const IADE_ON_NITELEYICI = '(?:SAT[İI][ŞS]TAN|AL[İI][ŞS](?:TAN)?|AL[İI]NAN)';
const BELGE_SUS_KENAR = /^[*#=\-–—•·|()[\]:.\s]+|[*#=\-–—•·|()[\]:.\s]+$/g;

const FIYAT_FARKI_ETIKETLI = new RegExp(
  `(?<![A-ZÇĞİÖŞÜ0-9])${BELGE_TIPI_ETIKET}F[İI]YAT[\\s_-]*FARK[İI](?:\\s+(?:E-?\\s*)?(?:FATURA(?:S[İI])?|BELGE(?:S[İI])?))?(?![A-ZÇĞİÖŞÜ0-9])${BELGE_TIPI_SONRASI}`
);
const IADE_ETIKETLI = new RegExp(
  `(?<![A-ZÇĞİÖŞÜ0-9])${BELGE_TIPI_ETIKET}(?:${IADE_ON_NITELEYICI}\\s+)?[İI]ADE(?:\\s+(?:E-?\\s*)?(?:FATURA(?:S[İI])?|BELGE(?:S[İI])?))?(?![A-ZÇĞİÖŞÜ0-9])${BELGE_TIPI_SONRASI}`
);
const FIYAT_FARKI_TEKIL_SATIR = new RegExp(
  `^${BELGE_ON_EK}F[İI]YAT[\\s_-]*FARK[İI](?:\\s+(?:E-?\\s*)?(?:FATURA(?:S[İI])?|BELGE(?:S[İI])?))?${BELGE_ARKA_EK}$`
);
const IADE_TEKIL_SATIR = new RegExp(
  `^${BELGE_ON_EK}(?:${IADE_ON_NITELEYICI}\\s+)?[İI]ADE(?:\\s+(?:E-?\\s*)?(?:FATURA(?:S[İI])?|BELGE(?:S[İI])?))?${BELGE_ARKA_EK}$`
);
const FIYAT_FARKI_ACIK_BASLIK = new RegExp(
  `^(?:${BELGE_ON_EK}F[İI]YAT[\\s_-]*FARK[İI]\\s+(?:E-?\\s*)?(?:FATURA(?:S[İI])?|BELGE(?:S[İI])?)|(?:E-?\\s*(?:FATURA|AR[ŞS][İI]V)|T[İI]CAR[İI]|TEMEL|MATBU)(?:\\s*FATURA(?:S[İI])?)?(?:\\s*[-–—/|]\\s*|\\s+)F[İI]YAT[\\s_-]*FARK[İI](?:\\s+(?:E-?\\s*)?(?:FATURA(?:S[İI])?|BELGE(?:S[İI])?))?)${BELGE_ARKA_EK}$`
);
const IADE_ACIK_BASLIK = new RegExp(
  `^(?:${BELGE_ON_EK}(?:${IADE_ON_NITELEYICI}\\s+)?[İI]ADE\\s+(?:E-?\\s*)?(?:FATURA(?:S[İI])?|BELGE(?:S[İI])?)|${BELGE_ON_EK}${IADE_ON_NITELEYICI}\\s+[İI]ADE|(?:E-?\\s*(?:FATURA|AR[ŞS][İI]V)|T[İI]CAR[İI]|TEMEL|MATBU)(?:\\s*FATURA(?:S[İI])?)?(?:\\s*[-–—/|]\\s*|\\s+)(?:${IADE_ON_NITELEYICI}\\s+)?[İI]ADE(?:\\s+(?:E-?\\s*)?(?:FATURA(?:S[İI])?|BELGE(?:S[İI])?))?)${BELGE_ARKA_EK}$`
);

function belgeTipiSatirEslesir(hamSatir, etiketliDesen, tekilDesen, acikBaslikDeseni) {
  const ustHam = buyukTr(hamSatir).trim();
  if (!ustHam) return false;
  const tekil = ustHam.replace(BELGE_SUS_KENAR, '').replace(/\s+/g, ' ');
  if (tekil && tekilDesen.test(tekil)) return true;

  const parcalar = ustHam
    .split(/\s{2,}|\s*\|\s*/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  // OCR sağdaki başlığı firma unvanıyla tek satırda birleştirir: "... DEPOSU A.Ş. İADE FATURASI"
  const unvanArkasi = ustHam.match(/^.*(?<!\p{L})(?:A\.?\s?[ŞS]\.?|LTD\.?(?:\s*[ŞS]T[İI]\.?)?|DEPOSU|KOOPERAT[İI]F[İI])(?!\p{L})\s+(.+)$/u);
  if (unvanArkasi) parcalar.push(unvanArkasi[1].replace(/\s+/g, ' '));

  for (const parca of parcalar) {
    if (etiketliDesen.test(parca)) return true;
    const temizParca = parca.replace(BELGE_SUS_KENAR, '');
    if (temizParca && acikBaslikDeseni.test(temizParca)) return true;
  }
  return false;
}

function belgeTipiBul(metin) {
  const satirlar = String(metin || '').split(/\r?\n/).slice(0, 20);
  for (const satir of satirlar) {
    if (belgeTipiSatirEslesir(satir, FIYAT_FARKI_ETIKETLI, FIYAT_FARKI_TEKIL_SATIR, FIYAT_FARKI_ACIK_BASLIK)) {
      return 'fiyat_farki';
    }
  }
  for (const satir of satirlar) {
    if (belgeTipiSatirEslesir(satir, IADE_ETIKETLI, IADE_TEKIL_SATIR, IADE_ACIK_BASLIK)) {
      return 'iade';
    }
  }
  // Başlığı kadraj dışında kalmış iadede iki açık etiket birlikte aranır.
  if (iadeBilgileri(metin).iade_nedeni && iadeBilgileri(metin).kaynak_fatura_no) return 'iade';
  return 'alis';
}

function iadeBilgileri(metin) {
  const satirlar = String(metin || '').split(/\r?\n/);
  const neden = satirlar.map((s) => s.match(/^\s*[İIılL]ade\s+Nedeni\s*:\s*(.+)$/iu)).find(Boolean);
  const ilgili = satirlar.map((s) => katla(s).match(/^\s*[IL][IL]GILI\s+FATURA\s*:\s*([A-Z0-9]{3}\d{4}\d{9})(?![A-Z0-9])/)).find(Boolean);
  return { iade_nedeni: neden?.[1]?.trim().slice(0, 500) || null, kaynak_fatura_no: ilgili?.[1] || null };
}

// OCR'ın bozduğu "Fatura" sözcüğü (Feture, Fatur, Fa tura): yalnız ardından No/Tarih gelirse etiket sayılır
const FATURA_SOZ = 'F[AEI]\\s?T\\s?[UÜ]\\s?R\\s?[AEI]?';
const IRSALIYE_TARIHI = /[İI]RSAL[İI]YE\s*TAR[İI]H[İI]?\s*[:=-]?\s*/;
const TARIH_ISO_DESEN = '(?<iso>\\d{4}-\\d{2}-\\d{2})';
const TARIH_TR_DESEN = '(?<gun>\\d{1,2})[./-]\\s*(?<ay>\\d{1,2})[./-]\\s*(?<yil>\\d{4})';
const TARIH_ADAYI = new RegExp(`(?<![\\d./-])\\b(?:${TARIH_ISO_DESEN}|${TARIH_TR_DESEN})\\b`);
const TEKIL_TARIH_SATIR = new RegExp(`^(?:${TARIH_ISO_DESEN}|${TARIH_TR_DESEN})$`);
const TARIH_ETIKETI = /(?:(?<vade_tarihi>FATURA\s*VADES[İI]|VADE\s*TAR[İI]H[İI]?|(?:SON\s*)?[ÖO]DEME\s*TAR[İI]H[İI]?|SON\s*ÖDEME|\bVADE\b)|(?<tarih>(?:FATURA|F[AEI]\s?T\s?[UÜ]\s?R\s?[AEI]?)\s*TAR[İI]H[İI]?|BELGE\s*TAR[İI]H[İI]?|DÜZENLEME\s*TAR[İI]H[İI]?|^\s*TAR[İI]H[İI]?\b))/g;
const SKT_AY_YIL_DESEN = '(?<sktAy>\\d{1,2})[./-](?<sktYil>20\\d{2})';
const PARTI_ETIKET_DESEN = '(?:PART[İIıi](?:\\s*(?:NUMARAS[İIıi]|NO\\.?))?|LOT(?:\\s*NO\\.?)?)';
const PARTI_DEGER_DESEN = '[A-Z0-9][A-Z0-9/_-]{0,99}';
const PARTI_ETIKETLI = new RegExp(`(?:^|\\s)${PARTI_ETIKET_DESEN}\\s*[:=]\\s*(${PARTI_DEGER_DESEN})(?=\\s|$)`, 'gi');
const SKT_ETIKET_DESEN = '(?:SKT|SON\\s*KULLANMA\\s*TAR[İIıi]H[İIıi])';
const SKT_DEGER_DESEN = `(?:${TARIH_ADAYI.source}|${SKT_AY_YIL_DESEN})`;
const SKT_ETIKETLI = new RegExp(
  `(?:^|\\s)${SKT_ETIKET_DESEN}(?:\\s*[:=]\\s*|\\s+)(${SKT_DEGER_DESEN})(?=\\s|$)`,
  'gi'
);
const DEVAM_PARTI_BAS = new RegExp(
  `^${PARTI_ETIKET_DESEN}(?:\\s*[:=]\\s*|\\s+)(?!${SKT_ETIKET_DESEN}(?=$|[\\s:=])|${PARTI_ETIKET_DESEN}(?=$|[\\s:=]))(${PARTI_DEGER_DESEN})(?=$|[\\s,;|])`,
  'i'
);
const DEVAM_SKT_BAS = new RegExp(
  `^${SKT_ETIKET_DESEN}(?:\\s*[:=]\\s*|\\s+)(${SKT_DEGER_DESEN})(?=$|[\\s,;|])`,
  'i'
);
const DEVAM_AYIRICI_BAS = /^(?:\s*[,;|·•]\s*|\s+[-–—/]\s+|\s+)/;

function tarihBul(parca, ocr = false) {
  let metin = String(parca || '');
  const aylar = ['OCAK', 'SUBAT', 'MART', 'NISAN', 'MAYIS', 'HAZIRAN', 'TEMMUZ', 'AGUSTOS', 'EYLUL', 'EKIM', 'KASIM', 'ARALIK'];
  metin = katla(metin).replace(/\b(\d{1,2})\s+([A-Z]+)\s+(\d{4})\b/g, (ham, gun, ay, yil) => {
    const kisalar = ['OCA', 'SUB', 'MAR', 'NIS', 'MAY', 'HAZ', 'TEM', 'AGU', 'EYL', 'EKI', 'KAS', 'ARA'];
    const n = (aylar.includes(ay) ? aylar.indexOf(ay) : kisalar.indexOf(ay)) + 1;
    return n ? `${gun}.${String(n).padStart(2, '0')}.${yil}` : ham;
  });
  if (ocr) {
    // Yalnız etiketli tarihlerde eksik ikinci nokta veya gün içindeki fazladan nokta.
    metin = metin.replace(/(?<![\d./-])(?:\d{1,2}\.\d{1,2} +\d{4}|\d\.\d\.\d{1,2}\.\d{4})(?![\d./-])/g, (ham) => {
      const duz = ham.includes(' ') ? ham.replace(/ +/, '.') : ham.replace('.', '');
      const [gun, ay, yil] = duz.split('.');
      return gecerliGun(`${yil}-${ay.padStart(2, '0')}-${gun.padStart(2, '0')}`) ? duz : ham;
    });
  }
  const m = metin.match(TARIH_ADAYI);
  if (!m) return null;
  const iso = m.groups.iso || `${m.groups.yil}-${m.groups.ay.padStart(2, '0')}-${m.groups.gun.padStart(2, '0')}`;
  return gecerliGun(iso) ? iso : null;
}

function sktTarihBul(parca) {
  const tam = tarihBul(parca);
  if (tam) return tam;
  const m = String(parca || '').trim().match(/^(\d{1,2})[./-](20\d{2})$/);
  if (!m) return null;
  const ay = Number(m[1]);
  const yil = Number(m[2]);
  if (ay < 1 || ay > 12) return null;
  return new Date(Date.UTC(yil, ay, 0)).toISOString().slice(0, 10);
}

function etiketDilimleriniBul(ust, etiketDeseni) {
  const eslesmeler = Array.from(ust.matchAll(etiketDeseni), (m) => ({
    alan: Object.keys(m.groups).find((k) => m.groups[k] !== undefined),
    etiket: m[0],
    baslangic: m.index,
    bitis: m.index + m[0].length
  }));
  return eslesmeler.map((e, i) => ({
    alan: e.alan,
    etiket: e.etiket,
    onEk: ust.slice(0, e.baslangic),
    parca: ust.slice(e.bitis, i + 1 < eslesmeler.length ? eslesmeler[i + 1].baslangic : ust.length)
  }));
}

// Tek harfi yanlış okunan tarih etiketi ("Fatura Taribi", "Fatura Tarih1", "Fatuna Tarihi") düzeltilir. Bir etikette en çok bir
// harf düzelir; ikinci sözcük tanınmıyorsa (irsaliye, üretim...) satır olduğu gibi kalır.
const TARIH_ON_SOZ = ['FATURA', 'BELGE', 'DUZENLEME', 'VADE', 'ODEME'];
function tarihEtiketiDuzelt(ust) {
  return ust.replace(/(?:([\p{L}\d]{4,10})(\s*))?(?<![\p{L}\d])([\p{L}\d]{5,6})(?=\s*[:=;.-]?\s*\d)/gu, (ham, on, ara, soz, yer) => {
    const [o, t] = [katla(on || ''), katla(soz)];
    const tarihTam = t === 'TARIHI' || t === 'TARIH';
    const tarih = tarihTam ? soz : /[A-Z]{3}/.test(t) && SH.tekFark(t, 'TARIHI') ? 'TARİHİ' : null;
    if (!tarih) return ham;
    if (!on) return tarihTam || yer > 0 ? ham : tarih;
    if (TARIH_ON_SOZ.includes(o)) return `${on}${ara}${tarih}`;
    const onSoz = tarihTam ? TARIH_ON_SOZ.find((x) => SH.tekFark(o, x)) : null;
    return onSoz ? `${{ DUZENLEME: 'DÜZENLEME', ODEME: 'ÖDEME' }[onSoz] || onSoz}${ara || ' '}${tarih}` : ham;
  });
}

// Bir ayracı düşmüş ama günü, ayı ve yılı tam yazılmış tarih ("1412-2026", "14-122026"). Yalnız etiketin hemen ardında kullanılır.
const AYRACI_DUSUK_TARIH = /^\s*[:=.-]?\s*((\d{2})(?:(\d{2})\s?[./-]\s?|\s?[./-]\s?(\d{2}))(20\d{2}))(?![\d./-])/;
function ayraciDusukTarih(parca) {
  const m = String(parca || '').match(AYRACI_DUSUK_TARIH);
  if (!m) return null;
  const iso = `${m[5]}-${m[3] || m[4]}-${m[2]}`;
  return gecerliGun(iso) ? { iso, ham: m[1] } : null;
}

function satirTarihleriniAyristir(ust, sonrakiSatir = '') {
  const sonuc = { tarih: null, vade_tarihi: null, eksik: {} };
  const dilimler = etiketDilimleriniBul(tarihEtiketiDuzelt(ust).replace(/\bD[ÜU]ZENLENME\s*:/, 'TARIH:').replace(/(FATURA\s*VADES)(?=\d{4}\s?[./-]\s?20\d{2}(?!\d))/, '$1İ '), TARIH_ETIKETI);
  for (const { alan, onEk, parca } of dilimler) {
    let bulunan = tarihBul(parca, true);
    if (!bulunan && dilimler.length === 1 && !TARIH_ADAYI.test(parca)) {
      bulunan = tarihBul(onEk);
    }
    if (!bulunan && dilimler.length === 1 && !TARIH_ADAYI.test(parca) && sonrakiSatir) {
      const temizSonraki = String(sonrakiSatir).trim();
      if (TEKIL_TARIH_SATIR.test(temizSonraki)) bulunan = tarihBul(temizSonraki);
    }
    if (bulunan && !sonuc[alan]) sonuc[alan] = bulunan;
    if (!bulunan) sonuc.eksik[alan] ??= ayraciDusukTarih(parca);
  }
  return sonuc;
}

const BIRIMLER = new Set(['ADET', 'KUTU', 'ŞİŞE', 'SISE', 'FLK', 'FLAKON', 'AMP', 'AMPUL', 'KUT', 'KT', 'PKT', 'TÜP', 'TUP', 'AD', 'SAŞE', 'SASE', 'BLİSTER', 'BLISTER',
  'KOLİ', 'KOLI', 'KARTON', 'PAKET', 'PAK', 'PK']);
// Bu sözcükler ürün adının da sonunda olabilir ("EKONOMIK PAKET"); barkodsuz satırda yalnız sayıdan sonra birimdir
const AD_SONU_BIRIMI = /^(?:PAKET|PAK|PK|KARTON|KOL[Iİ])\.?$/;
const birimCoz = (tok) => {
  const temiz = buyukTr(tok).replace(/\.$/, '');
  return BIRIMLER.has(temiz) ? temiz : null;
};
const kuyrukBirimiMi = (tok, onceki) => Boolean(birimCoz(tok)) && (!AD_SONU_BIRIMI.test(buyukTr(tok)) || sayisalHucreMi(onceki || ''));
const KDV_ORANLARI = new Set([0, 1, 10, 20]);
const ETIKETLI_ORAN = /(?<=^|[\s(,;])(?:(?<kdv>K\.?D\.?V\.?)|(?<iskonto>[İIıi]SK(?:ONTO)?\.?))(?:\s*ORAN[İIıi])?\s*[:=]?\s*(?:%\s*(?<oran1>\d+(?:[.,]\d+)?)|(?<oran2>\d+(?:[.,]\d+)?)\s*%|\(\s*%\s*(?<oran3>\d+(?:[.,]\d+)?)\s*\))(?=$|[\s,;)\]])/gi;
const BOZUK_ETIKETLI_ORAN = /(?<=^|[\s(,;])(?:K\.?D\.?V\.?|[İIıi]SK(?:ONTO)?\.?)(?:\s*ORAN[İIıi])?\s*[:=]?\s*(?:%\s*(?<yuzde1>\d+(?:[.,]\d+)?)|(?<yuzde2>\d+(?:[.,]\d+)?)\s*%|(?<tamsayi>\d+))(?=$|[\s;)\]]|,(?!\d))/gi;
const ORAN_ETIKET_TOKEN = /^(?:K\.?D\.?V\.?|[İIıi]SK(?:ONTO)?\.?)(?:[:=](?:%?\d+(?:[.,]\d+)?%?)?)?$/i;
const ORAN_KELIME_TOKEN = /^ORAN[İIıi][:=]?$/i;
const META_SATIR = /^(?:SIRA\b|ÜRÜN\s*ADI|MAL\s*H[İI]ZMET|AÇIKLAMA\b|BARKOD\b|TOPLAM|ARA\s*TOPLAM|GENEL\s*TOPLAM|KDV\s*HAR[İI][ÇC]|KDV\s*MATRAH|KDV\s*TUTARI|MATRAH\s*TOPLAM|[İI]SKONTO\s*TOPLAM|HESAPLANAN\s*KDV|[ÖO]DENECEK|VERG[İI]LER\s*DAH[İI]L|YALNIZ\b|IBAN\b|MERS[İI]S\b|T[İI]CARET\s*S[İI]C[İI]L|E-?FATURA|ETTN\b|SAYFA\b|VERG[İI]\s*DA[İI]RES[İI]|(?:SAT[Iİ]C[Iİ]|TEDAR[İI]K[ÇC][İI]|ALICI|MÜŞTER[İI])(?:\s*[:/-]\s*|\s+)(?:VKN|TCKN|VERG[İI]\s*(?:K[İI]ML[İI]K\s*)?NO)|VKN\b|TCKN\b|TELEFON\b|TEL\s*:|FAX\s*:|ADRES\b|SAYIN\b|FATURA\s*NO|FATURA\s*TAR[İI]H|VADE\s*TAR[İI]H|[İI]ADE\s*FATURA|F[İI]YAT\s*FARKI)/;

// Yalnız tutarın sonundaki tam üçlü grupları birleştir. KDV yüzdesi tutara eklenmez.
function tutarMetni(parca) {
  return parca.replace(/(?:^|(?<=[\s:=₺€$]))(?<!%\s*)-?\d{1,3}(?: \d{3})+(?=(?:[.,]\d{1,2})?\s*(?:TL|TRY|EUR|USD|₺|€|\$)?\s*$)/i, grup => grup.replace(/ /g, ''));
}

function tutarDovizi(parca) {
  const m = parca.match(/(?:\d\s*(TL|TRY|USD|EUR|₺|€|\$)\s*$|([₺€$])\s*-?\d[\d.,]*\s*$)/i);
  if (!m) return null;
  const birim = (m[1] || m[2]).toUpperCase();
  return ({ TL: 'TRY', '₺': 'TRY', '€': 'EUR', '$': 'USD' })[birim] || birim;
}

const TUTAR_SON_SAYI = /(?:^|[\s:=₺€$])(?<!%\s*)(-?\d[\d.,]*)(?=\s*(?:TL|TRY|EUR|USD|₺|€|\$)?\s*$)/i;
const TEKIL_TUTAR_SATIR = /^(?:[₺€$]\s*)?(-?\d[\d.,]*)(?:\s*(?:TL|TRY|EUR|USD|₺|€|\$))?$/i;
// "KDV'siz Toplam" / "Toplam KDV'siz Tutar" KDV hariç toplamdır (KDV toplamı değil); "Hesaplanan Katma Değer Vergisi" KDV toplamıdır
const TUTAR_ETIKETI = /(?:(?<kdv_haric>KDV\s*MATRAH[İI]?|MAL\s*H[İI]ZMET\s*TOPLAM|ARA\s*TOPLAM|KDV\s*HAR[İI][ÇC]|MATRAH\s*TOPLAM|KDV\s*['’`´]?\s*S[İI]Z\s*(?:TOPLAM|TUTAR)|TOPLAM\s*KDV\s*['’`´]?\s*S[İI]Z)|(?<iskonto>TOPLAM\s*[İI]SKONTO|[İI]SKONTO\s*TOPLAM|^A[İI]D[İI]YET\s*[İI]SK(?:ONTO)?\.?)|(?<kdv>HESAPLANAN\s*(?:KDV|K\.\s*D\.\s*V\.?|KATMA\s*DE[ĞG]ER\s*VERG[İI]S[İI])|TOPLAM\s*KDV(?!\s*['’`´]?\s*S[İI]Z)|KDV\s*TUTARI|KDV\s*TOPLAM[İI]|^KDV(?=\s*\(?\s*%\s*\d)|^KDV(?=\s*[:=]?\s*[₺€$]?\s*-?\d[\d. ]*[.,]\d{2}(?:\s*(?:TL|TRY|₺))?\s*$))|(?<toplam>[ÖO]DENECEK\s*TUTAR|GENEL\s*TOPLAM|VERG[İI]LER\s*DAH[İI]L|^GENEL(?=\s*[:=]?\s*[₺€$]?\s*-?\d[\d. ]*[.,]\d{2}(?:\s*(?:TL|TRY|EUR|USD|₺|€|\$))?\s*$)))/g;
// Depo fişi alt tablosu: yalın "Toplam 2.267,32" (KDV öncesi) ve "%10 Kdv Mtr 2.267,32 Kdv 226,73" oran satırı
const CIPLAK_TOPLAM = /^TOPLAM\s*[:=]?\s*[₺€$]?\s*(-?\d[\d. ]*[.,]\d{2})(?:\s*(?:TL|TRY|₺))?\s*$/;
const ORAN_MATRAH_SATIRI = /^[%X×]\s*(\d{1,2})\s*KDV\s*(?:MTR|MATRAH[İI]?)\.?\s*[:=]?\s*(-?\d[\d.]*[.,]\d{2})(?:\s*KDV\s*[:=]?\s*(-?\d[\d.]*[.,]\d{2}))?/;

function parcadanTutarCek(parca) {
  const sayilar = tutarMetni(parca).match(TUTAR_SON_SAYI);
  if (!sayilar || TARIH_ADAYI.test(sayilar[1])) return null;
  return sayiCoz(sayilar[1]);
}

function satirTutarlariniAyristir(ust, sonrakiSatir = '') {
  const sonuc = { kdv_haric: null, iskonto: null, vergiler: [], toplam: null, oncelik: 0, doviz: null };
  // A4 özetleri: aynı satırdaki ödeme açıklamasında vergi ve matrah ayrı etiketlidir.
  const k = katla(ust);
  const malBedeli = k.match(/^MAL\s+BEDELI\s*[:=]?\s*(\d[\d.,]*)\s*(?:TL|TRY|₺)?$/);
  if (malBedeli) sonuc.kdv_haric = sayiCoz(malBedeli[1]);
  const odenecek = k.match(/^ODENECEK\s*[:=]?\s*(\d[\d.,]*)\s*(TL|TRY|₺)?$/);
  if (odenecek) {
    sonuc.toplam = sayiCoz(odenecek[1]);
    sonuc.oncelik = 3;
    sonuc.doviz = 'TRY';
  }
  // Yalın matrah ve belge indirimi, oran hücresinden bağımsız son tutarı kullanır.
  const matrah = k.match(/^(?:MATRAH(?:I)?|KDV\s+MATRAHI?|ARA\s+TOPLAM)\s*[:=]?\s*(-?\d[\d.,]*)\s*(?:TL|TRY|₺)?$/);
  if (matrah) sonuc.kdv_haric = sayiCoz(matrah[1]);
  const indirim = k.match(/^(?:GENEL\s+)?ISKONTO(?:\s*\(\s*%\s*\d+(?:[.,]\d+)?\s*\))?\s*[:=]?\s*(-?\d[\d.,]*)\s*(?:TL|TRY|₺)?$/);
  const indirimTutari = indirim ? sayiCoz(indirim[1]) : null;
  if (indirimTutari !== null) sonuc.iskonto = Math.abs(indirimTutari);
  const topkdv = k.match(/^TOPKDV\s*[:=]?\s*(\d[\d.,]*)\s*(?:TL|TRY|₺)?$/);
  if (topkdv) sonuc.vergiler.push({ oran: null, tutar: sayiCoz(topkdv[1]), toplam: true });
  const net = k.match(/(?:NET\s*TOPLAM|MATRAH\s*\(KDV\s*%\d+\s*\))\s*:?\s*([\d.,]+)\s*TL?$/);
  if (net) sonuc.kdv_haric = sayiCoz(net[1]);
  const vergi = k.match(/\bHESAPLANAN\s*:?\s*([\d.,]+)\s*TL?$/);
  if (vergi) sonuc.vergiler.push({ oran: null, tutar: sayiCoz(vergi[1]), toplam: false });
  const odeme = k.match(/ODEME\s*TARIHI:.*\(\s*([\d.,]+)\s*TL\s*=\s*KDV\s*:\s*([\d.,]+)\s*\+\s*MATRAH\s*:\s*([\d.,]+)\s*\)/);
  if (odeme) {
    sonuc.kdv_haric = sayiCoz(odeme[3]);
    sonuc.vergiler.push({ oran: null, tutar: sayiCoz(odeme[2]), toplam: false });
    sonuc.toplam = sayiCoz(odeme[1]);
    sonuc.oncelik = 1;
  }
  const faturaToplami = k.match(/\bFATURA\s*TOPLAMI\s*:?\s*([\d.,]+)\s*(?:TL)?$/);
  if (faturaToplami) {
    sonuc.toplam = sayiCoz(faturaToplami[1]);
    sonuc.oncelik = 1;
  }
  const dilimler = etiketDilimleriniBul(ust, TUTAR_ETIKETI);
  for (const { alan, etiket, parca } of dilimler) {
    let ham = tutarMetni(parca);
    let bulunan = parcadanTutarCek(ham);
    if (bulunan === null && dilimler.length === 1 && sonrakiSatir && !/\d/.test(parca.replace(/\(?%\s*\d+(?:[.,]\d+)?\)?/, ''))) {
      const alt = tutarMetni(sonrakiSatir.trim());
      const m = alt.match(TEKIL_TUTAR_SATIR);
      if (m && !TARIH_ADAYI.test(alt)) {
        bulunan = sayiCoz(m[1]);
        ham = alt;
      }
    }
    if (alan === 'kdv') {
      // Oran ve tutar yalnızca kendi etiketinin sınırları içinde okunur.
      if (/MATRAH/.test(parca)) continue;
      const oran = parca.match(/^\s*[:=]?\s*\(?\s*%\s*(\d+(?:[.,]\d+)?)/);
      // OCR yüzde işaretini rakam okuduğunda "(24610)" gibi parçalar genel toplam değildir.
      if (!oran && (parca.includes('%') || /\(\s*\d/.test(parca))) {
        sonuc.vergiler.push({ belirsiz: true });
        continue;
      }
      if (!oran && bulunan === null) continue;
      sonuc.vergiler.push({ oran: oran ? sayiCoz(oran[1]) : null, tutar: bulunan, toplam: /^TOPLAM/.test(etiket) });
      continue;
    }
    if (bulunan === null) continue;
    if (alan === 'toplam') {
      const oncelik = /^[ÖO]DENECEK/.test(etiket) ? 3 : /^GENEL/.test(etiket) ? 2 : 1;
      if (oncelik <= sonuc.oncelik) continue;
      sonuc.oncelik = oncelik;
      sonuc.doviz = tutarDovizi(ham);
      sonuc.toplam = bulunan;
    } else if (sonuc[alan] === null) sonuc[alan] = bulunan;
  }
  return sonuc;
}

// E-arşiv faturada "Fatura No" yerine yalnız "E-Arşiv No" yazabilir
const FNO_ETIKET = `(?:${FATURA_SOZ}\\s*NO|E-?\\s*AR[ŞS][İI]V\\s*NO|BELGE\\s*NO|SER[İI]\\s*[/-]?\\s*S[Iı]RA(?:\\s*NO)?)`;
const FATURA_NO_BOSLUKLU_GIB = new RegExp(`\\b${FNO_ETIKET}\\s*[:#-]\\s*([A-Z0-9]{3})(\\s*)(20\\d{2})(\\s*)(\\d{9})(?=$|\\s|[,;)\\]])`, 'i');
const FATURA_NO_ETIKETLI = new RegExp(`\\b${FNO_ETIKET}\\s*[:#-]\\s*([A-Z0-9-/]{4,24})`, 'i');
// Ayraçsız yazılmış ("Fatura No 1234567890"): değer en az 6 rakam içermeli, tarih ya da saat olmamalı
const FATURA_NO_AYRACSIZ = new RegExp(`\\b${FNO_ETIKET}\\s+([A-Z0-9-/]{6,24})(?=$|\\s)`, 'i');
const FATURA_NO_SADECE_ETIKET = new RegExp(`^${FNO_ETIKET}\\s*[:#-]?$`, 'i');
const TEKIL_FATURA_NO = /^[A-Z0-9][A-Z0-9-/]{3,23}$/i;

function satirdanFaturaNoCoz(satir, sonrakiSatir = '') {
  if (/^[IL][IL]GILI\s+FATURA/.test(katla(satir))) return null;
  // Türkçe önek yalnız açık Fatura No etiketiyle kabul edilir; etiketsiz arama genişlemez.
  const turkce = buyukTr(satir).match(/FATURA\s+NO\s*[:#-]?\s*([A-ZÇĞİÖŞÜ0-9]{3}20\d{11})(?![A-ZÇĞİÖŞÜ0-9])/u);
  if (turkce) return turkce[1];
  const boslukluGib = satir.match(FATURA_NO_BOSLUKLU_GIB);
  if (boslukluGib && (boslukluGib[2] || boslukluGib[4]) && !/^VKN$/i.test(boslukluGib[1])) {
    return `${boslukluGib[1]}${boslukluGib[3]}${boslukluGib[5]}`.toUpperCase();
  }
  const fm = satir.match(FATURA_NO_ETIKETLI);
  if (fm && !/^(?:TAR[İI]H|NO|VKN)$/i.test(fm[1])) {
    return fm[1].trim();
  }
  const ay = satir.match(FATURA_NO_AYRACSIZ);
  if (ay && (ay[1].match(/\d/g) || []).length >= 6 && !TARIH_ADAYI.test(ay[1])) return ay[1].trim();
  if (FATURA_NO_SADECE_ETIKET.test(String(satir).trim()) && sonrakiSatir) {
    const temizSonraki = String(sonrakiSatir).trim();
    if (TEKIL_FATURA_NO.test(temizSonraki) && /\d/.test(temizSonraki) && !TARIH_ADAYI.test(temizSonraki)) {
      return temizSonraki;
    }
  }
  const gib = satir.match(/\b([A-Z0-9]{3}20\d{11})\b/i);
  return gib ? gib[1].toUpperCase() : null;
}

const GIB_FATURA_NO = /^(?=[A-Z0-9]{0,2}[A-Z])[A-Z0-9]{3}20\d{11}$/i;
const GIB_ADAY = /(?<![A-Z0-9])((?=[A-Z0-9]{0,2}[A-Z])[A-Z0-9]{3}20\d{11})(?![A-Z0-9])/i;
const GIB_DISI_SATIR = /[İI]RSAL[İI]YE|S[İI]PAR[İI][ŞS]/;
// Satırlardaki ilk e-belge biçimli fatura numarası (en az bir harfli önek); "fatura" geçmeyen irsaliye/sipariş satırı atlanır
function gibFaturaNoBul(satirlar) {
  for (let i = 0; i < satirlar.length; i++) {
    const satir = String(satirlar[i] || '');
    const ust = buyukTr(satir);
    if ((GIB_DISI_SATIR.test(ust) && !/FATURA/.test(ust)) || /^[ILİ][ILİ]G[İI]L[İI]\s+FATURA/.test(ust)) continue;
    const m = satir.match(GIB_ADAY);
    if (m) return { no: m[1].toUpperCase(), i };
  }
  return null;
}

// Etiketinin yanında okunan ama 16 karakterlik biçimi tutmayan e-belge numarası ("SN2026007502604"): değer olarak alınmaz,
// tamamlanmaz; okunan yazı uyarıda gösterilir. Yılı olmayan ya da kısa belge numaraları (A-12, 1234567890) buraya girmez.
const FATURA_NO_YANI = new RegExp(`\\b${FNO_ETIKET}\\s*[:#-]?\\s*(.+)$`, 'i');
const BOZUK_GIB = /^(?=[A-Z0-9]{0,3}[A-Z])[A-Z0-9]{1,4}2[0O]\d{2}[0-9OIL]{7,11}(?![A-Z0-9/-])/;
function bozukFaturaNoBul(satirlar) {
  for (let i = 0; i < satirlar.length; i++) {
    const satir = String(satirlar[i] || '');
    if (/^[IL][IL]GILI\s+FATURA/.test(katla(satir)) || /[İI]ADE\s+FATURA/.test(buyukTr(satir))) continue;
    const deger = FATURA_NO_SADECE_ETIKET.test(satir.trim()) ? String(satirlar[i + 1] || '').trim() : satir.match(FATURA_NO_YANI)?.[1];
    if (!deger) continue;
    const ust = katla(deger);
    // Rakam öbeklerinin arasındaki boşluk ("SN2026 007502604") numaranın içindedir
    const bitisik = ust.replace(/^([A-Z0-9]{1,4}\s?2[0O]\d{2})\s(?=[0-9OIL]{7,11}(?:\s|$))/, (x) => x.replace(/\s/g, ''));
    const m = bitisik.match(BOZUK_GIB);
    if (m && m[0].length >= 14 && m[0].length <= 18 && !GIB_FATURA_NO.test(m[0])) return { ham: m[0], i };
  }
  return null;
}

// Etiketsiz e-belge numarası arama: harf O ya da araya giren boşlukla bozulmuş numara 3 harf/rakam + 13 rakama tek biçimde
// dönüyorsa onarılır ({ no, ham, i }); dönmüyorsa yalnız okunan yazı verilir ({ ham, i }). Eksik hane tamamlanmaz.
const GIB_ONEK_DEGIL = /^(?:VKN|TCK|TCKN|TEL|FAX|GSM|SIP|IRS|NO|SN|SAAT|MAH|CAD|KDV|TL)$/;
const GIB_BENZERI = /(?<![\p{L}\d])(?=[A-Z0-9]{0,3}[A-Z])([A-Z0-9]{1,4}) ?(2[0O][0-9OIL]{2}) ?([0-9OILSBZ?]{5,12})(?![\p{L}\d])/u;
const rakamHarfi = (s) => s.replace(/O/g, '0').replace(/[IL]/g, '1');
function gibOnar(satirlar) {
  let bozuk = null;
  // Etiketsiz satırda boşluk yalnız depo fişinde kapatılır: numara orada tek başına yazılır
  const fis = satirlar.some((s) => toptanciBaslikMi(s));
  for (let i = 0; i < satirlar.length; i++) {
    const satir = String(satirlar[i] || '');
    const tr = buyukTr(satir);
    if ((GIB_DISI_SATIR.test(tr) && !/FATURA/.test(tr)) || /^[ILİ][ILİ]G[İI]L[İI]\s+FATURA|[İI]ADE\s+FATURA|MERS[İI]S|IBAN/.test(tr)) continue;
    const ust = satir.replace(/ı/g, 'I').toUpperCase();
    // Satırın tamamı ya da etiketin karşısı numaraysa aradaki bütün boşluklar numaranın içindedir
    const etiketli = satir.match(FATURA_NO_YANI)?.[1];
    const deger = (etiketli || satir).replace(/ı/g, 'I').toUpperCase().trim();
    const bitisik = (fis || etiketli) && /^[A-Z0-9]{3,}(?: [0-9OIL]+)*$/.test(deger) ? deger.replace(/ /g, '') : ust.match(/(?<![\p{L}\d])[A-Z0-9]{3}2[0O][0-9OIL]{11}(?![\p{L}\d])/u)?.[0] || '';
    const no = bitisik.slice(0, 3) + rakamHarfi(bitisik.slice(3));
    const yil = (x) => Number(x) >= 2015 && Number(x) <= Number(yerelGun().slice(0, 4)) + 1;
    if (GIB_FATURA_NO.test(no) && yil(no.slice(3, 7)) && (bitisik.slice(3).match(/\d/g) || []).length >= 9 && !GIB_ONEK_DEGIL.test(no.slice(0, 3))) return { no, ham: deger.replace(/ /g, '') === bitisik ? deger : bitisik, i };
    const m = bozuk ? null : ust.match(GIB_BENZERI);
    if (m && !GIB_ONEK_DEGIL.test(m[1]) && yil(rakamHarfi(m[2])) && (m[3].match(/\d/g) || []).length >= 5) bozuk = { ham: m[0], i };
  }
  return bozuk;
}

// Numaranın yalnız başı okunmuş olabilir ("SNT20" ← SNT2026000000806): e-belge numarası gibi başlar ama 16 karakter değildir.
// Değer silinmez, yalnız kontrol istenir. Kâğıt faturanın kısa numarası (A-12, AB 123456) bu biçimde başlamaz; yılın ardında
// rakam da varsa ("ABC2024001") belgede e-belge izi aranır.
const KIRPIK_GIB = /^(?=\d{0,2}[A-Z])[A-Z0-9]{3}2[0O](?:\d{1,8})?$/;
const E_BELGE_IZI = /\bE\s?-?\s?(?:FATURA|ARSIV)|\bETTN\b|\bSENARYO\b|\bT(?:EMEL|ICARI)\s?FATURA/;
const kirpikFaturaNo = (no, metin) => KIRPIK_GIB.test(no || '') && (no.length <= 7 || E_BELGE_IZI.test(katla(metin)));

const ALICI_SATIR = /AL[İI]C[İI]|M[ÜU][ŞS]TER[İI]|SAYIN|ECZANES[İI]/;
const ALICI_BLOK_BASI = /^(?:SAYIN\b|AL[İI]C[İI](?=\W|$)|M[ÜU][ŞS]TER[İI](?=\W|$))/;
const ALICI_BLOK_SONU = /FATURA\s*(?:NO|TAR)|ETTN|E-?\s*FATURA|E-?\s*AR[ŞS][İI]V|^SIRA\b|ÜRÜN\s*ADI|SAT[Iİ]C[Iİ]|TEDAR[İI]K[ÇC][İI]|SENARYO|BELGE\s*NO/;
const ALICI_BLOK_SATIR = 7;
const ACIK_SATICI_AD = /^(?:SAT[Iİ]C[Iİ]|TEDAR[İI]K[ÇC][İI])(?:\s*(?:AD[İI]|ÜNVAN[İI]|UNVAN[İI]|F[İI]RMA(?:S[İI])?))?\s*[:=-]\s*(.+)$/;
const ACIK_SATICI_AD_SADECE_ETIKET = /^(?:SAT[Iİ]C[Iİ]|TEDAR[İI]K[ÇC][İI])(?:\s*(?:AD[İI]|ÜNVAN[İI]|UNVAN[İI]|F[İI]RMA(?:S[İI])?))?\s*[:=-]?$/;
const ACIK_SATICI_VKN = /(?<![A-ZÇĞİÖŞÜ0-9])(?:SAT[Iİ]C[Iİ]|TEDAR[İI]K[ÇC][İI])(?:\s*[:/-]\s*|\s+)(?:VKN(?:\s*\/\s*TCKN)?|TCKN(?:\s*\/\s*VKN)?|VERG[İI]\s*(?:K[İI]ML[İI]K\s*)?NO\.?)\s*[:-]?\s*([0-9OoIl|S]{10,11})\b/g;
const SEZGISEL_VKN = /(?<![A-ZÇĞİÖŞÜ0-9])(?:VKN(?:\s*\/\s*TCKN)?|TCKN(?:\s*\/\s*VKN)?|VERG[İI]\s*(?:K[İI]ML[İI]K\s*)?NO\.?)\s*[:-]?\s*([0-9OoIl|S]{10,11})\b/g;
const ACIK_SATICI_VKN_SADECE_ETIKET = /^(?:SAT[Iİ]C[Iİ]|TEDAR[İI]K[ÇC][İI])(?:\s*[:/-]\s*|\s+)(?:VKN(?:\s*\/\s*TCKN)?|TCKN(?:\s*\/\s*VKN)?|VERG[İI]\s*(?:K[İI]ML[İI]K\s*)?NO\.?)\s*[:-]?$/;
const SEZGISEL_VKN_SADECE_ETIKET = /^(?:VKN(?:\s*\/\s*TCKN)?|TCKN(?:\s*\/\s*VKN)?|VERG[İI]\s*(?:K[İI]ML[İI]K\s*)?NO\.?)\s*[:-]?$/;
const TEKIL_VKN_SATIR = /^([0-9OoIl|S]{10,11})$/;

// Eczane adı ya da eczacı satırı alıcı bölümünü başlatır ("ECZ. DEP." satıcı unvanıdır); oradaki VKN/TCKN satıcınınki değildir
const ECZANE_SATIRI = /ECZANES[İI]|(?<!\p{L})ECZ\.?\s+(?!DEP)(?=\p{L}{2})/u;
const ECZANE_BLOK_SATIR = 8;
const VKN_RAKAM = '[0-9OIL|S]';
const VD_VKN = new RegExp(`(?<!\\p{L})V\\.?\\s?D\\.?\\s*[:.-]?\\s*(${VKN_RAKAM}{3} ?${VKN_RAKAM}{3} ?${VKN_RAKAM}{4})(?![\\d\\p{L}])`, 'gu');
const VER_NO = new RegExp(`(?<!\\p{L})VER[GĞ]?[İI]?\\.?\\s*NO\\.?\\s*[:.-]?\\s*(${VKN_RAKAM}{3} ?${VKN_RAKAM}{3} ?${VKN_RAKAM}{4})(?![\\d\\p{L}])`, 'gu');
// Mersis no: 0 + 10 haneli VKN + 5 haneli sıra
const CIPLAK_MERSIS = /(?<![\d\p{L}])(0\d{10}000\d{2})(?![\d\p{L}])/gu;
const MERSIS_NO = new RegExp(`MERS[İI]S(?:\\s*(?:NO|NUMARASI))?\\s*[.:-]*\\s*((?:${VKN_RAKAM} ?){15}${VKN_RAKAM})(?![\\d\\p{L}])`, 'gu');
function vknGecerli(vkn) {
  if (!/^\d{10}$/.test(vkn)) return false;
  let t = 0;
  for (let i = 0; i < 9; i++) {
    const x = (Number(vkn[i]) + 9 - i) % 10;
    t += x === 9 ? 9 : (x * 2 ** (9 - i)) % 9;
  }
  return (10 - (t % 10)) % 10 === Number(vkn[9]);
}
const aralikliVkn = (ham) => ocrSayiDuzelt(ham.replace(/L/g, '1').replace(/ /g, ''));

function tekilVknCoz(satir) {
  const m = String(satir || '').trim().match(TEKIL_VKN_SATIR);
  if (!m) return null;
  const temiz = ocrSayiDuzelt(m[1]);
  return /^\d{10,11}$/.test(temiz) ? temiz : null;
}

function desendenVknleriBul(ust, desen) {
  const bulunanlar = [];
  for (const m of ust.matchAll(desen)) {
    const temiz = ocrSayiDuzelt(m[1]);
    if (/^\d{10,11}$/.test(temiz)) bulunanlar.push(temiz);
  }
  return bulunanlar;
}

const UUID_PARCA = '[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}';
const UUID_DESENI = new RegExp(`\\b(${UUID_PARCA})\\b`, 'g');
const UUID_SADECE_SATIR = new RegExp(`^(${UUID_PARCA})$`);
const ETTN_SATIR_ICI = new RegExp(`\\bETTN(?:\\s*(?:NO\\.?|NUMARASI|KODU))?\\s*(?:[:=#-]\\s*|\\s+)(${UUID_PARCA})\\b`, 'g');
const ETTN_SADECE_ETIKET = /^(?:(?:E-?)?FATURA\s+)?ETTN(?:\s*(?:NO\.?|NUMARASI|KODU))?\s*[:=#-]?$/;

function ettnAyristir(satirlar) {
  const etiketli = new Set();
  const tumUuidler = new Set();

  for (let i = 0; i < satirlar.length; i++) {
    const ust = buyukTr(satirlar[i]);

    for (const m of ust.matchAll(UUID_DESENI)) {
      tumUuidler.add(m[1].toLowerCase());
    }

    for (const m of ust.matchAll(ETTN_SATIR_ICI)) {
      etiketli.add(m[1].toLowerCase());
    }

    if (ETTN_SADECE_ETIKET.test(ust) && i + 1 < satirlar.length) {
      const sonraki = buyukTr(satirlar[i + 1]).match(UUID_SADECE_SATIR);
      if (sonraki) etiketli.add(sonraki[1].toLowerCase());
    }
  }

  if (etiketli.size === 1) return [...etiketli][0];
  if (etiketli.size > 1) return null;
  if (tumUuidler.size === 1) return [...tumUuidler][0];
  return null;
}


const MAL_HIZMET_TOPLAM = /MAL\s*H[İI]ZMET\s*(?:TOPLAM(?:[İI]|\s*TUTAR[İI])?)\s*[:=]?\s*[₺€$]?\s*(\d[\d. ]*[.,]\d{2})(?:\s*(?:TL|TRY|EUR|USD|₺|€|\$))?\s*$/;
const VADE_GUNU = /(?:\bVADE\s*(?:G[ÜU]N[ÜU]?|S[ÜU]RES[İI])\s*[:=]?\s*(\d{1,4})\b|\bVADE\s*[:=]?\s*(\d{1,3})\s*G[ÜU]N\b|\b(\d{1,3})\s*G[ÜU]N\s*VADE(?:L[İI])?\b)/;
const ODEME_GUNU = /^ODEME(?:\s+(?:SEKLI|KOSULU))?\s*[:=-]?\s*(?:[A-Z][A-Z .]*?\s+)?(\d{1,3})\s*GUN(?:\s+VADELI)?\s*[.;]?$/;

// ---- Etiketsiz satıcı unvanı ----
const SIRKET_EKI = /(?<!\p{L})A\.?\s?[ŞS]\.?(?![\p{L}\d])|(?<!\p{L})LTD(?!\p{L})|ECZA\s+DEPOSU(?!\p{L})|(?<!\p{L})KOOP/u;
const UNVAN_DEGIL = /(?<!\p{L})(?:BANK|KARGO|SAYIN|FATURA|BELGE|TAR[İI]H|VADE|[İI]RSAL[İI]YE|S[İI]PAR[İI][ŞS]|[ÖO]ZEL\s+ENTEGRAT[ÖO]R)|BANKASI|TARAFINDAN/u;
// Logodan gelen kırıntı ("fe ", "| ", "ie "): büyük harfli unvanın önündeki küçük harfli en çok üç harflik parça ya da işaret
function adBasiniTemizle(ad) {
  const toks = String(ad || '').trim().split(/\s+/);
  while (toks.length > 2) {
    const harfler = toks.slice(1).join('').match(/\p{L}/gu) || [];
    const buyuk = harfler.filter((h) => h === buyukTr(h)).length >= harfler.length * 0.8;
    if (/^[^\p{L}\d]+$/u.test(toks[0]) || (buyuk && /^[^\p{L}\d]*\p{Ll}{1,3}[^\p{L}\d]*$/u.test(toks[0]))) toks.shift();
    else break;
  }
  return toks.join(' ');
}
// Şirket eki taşıyan satırdaki unvan; aynı satırdaki vergi dairesi/numarası bölümü atılır
function unvanCek(satir) {
  const ust = buyukTr(satir);
  const son = ust.search(/(?<!\p{L})(?:VKN|TCKN|VERG[İI]\s|V\.?\s?D\.?(?=[\s:])|MERS[İI]S|TEL(?:EFON)?[\s.:]|FA(?:X|KS)[\s.:]|(?:[İI]ADE|F[İI]YAT\s+FARK[İI])\s+(?:E\s?-?\s?)?FATURA|(?:E\s?-?\s?)?FATURA|E\s?-?\s?AR[ŞS][İI]V)/u);
  const ad = adBasiniTemizle((son < 0 ? satir : satir.slice(0, son)).trim()).replace(/\s+[^\p{L}\d]+$/u, '');
  const adUst = buyukTr(ad);
  if (!SIRKET_EKI.test(adUst) || !/\p{L}{3}/u.test(ad) || META_SATIR.test(adUst) || UNVAN_DEGIL.test(adUst) || ALICI_SATIR.test(adUst) || bilgiSatiriMi(ad) || /\d[.,]\d{2}(?!\d)/.test(ad)) return null;
  return ad;
}
// Vergi numarasına en yakın unvan (üç satıra kadar; eşitlikte üstteki), yoksa ilk unvan
function unvanSatiriSec(adaylar, vknSatiri) {
  const uzaklik = (a) => Math.abs(a.i - vknSatiri);
  const yakinlar = vknSatiri === undefined ? [] : adaylar.filter((a) => uzaklik(a) <= 3).sort((a, b) => uzaklik(a) - uzaklik(b) || a.i - b.i);
  return yakinlar[0] || adaylar[0] || null;
}

// Etiketli adaylar, "V.D." numarası ve Mersis birlikte değerlendirilir. Mersis (sağlaması tutar) öbürünü doğrular ya da tek
// başına yerine geçer; sağlaması tutan iki numara farklıysa hiçbiri seçilmez. Alıcı bölümündeki numara ancak V.D. ile
// Mersis aynıysa satıcınındır (iki sütun tek satırda birleşmiştir).
function saticiVknSec(etiketli, vergiNolari, mersisler) {
  const sirketler = etiketli.filter((a) => a.vkn.length === 10);
  const kanit = [...sirketler, ...vergiNolari].filter((v) => vknGecerli(v.vkn));
  const ortak = mersisler.find((m) => kanit.some((v) => v.vkn === m.vkn));
  if (ortak) return { adaylar: [{ ...kanit.find((v) => v.vkn === ortak.vkn), dogrulandi: true }], celiski: false };
  const digerleri = mersisler.filter((m) => !m.alici);
  if (digerleri.length) {
    const celiski = kanit.some((v) => !v.alici) || new Set(digerleri.map((m) => m.vkn)).size > 1;
    return { adaylar: celiski ? [] : [digerleri[0]], celiski };
  }
  if (sirketler.length) return { adaylar: etiketli, celiski: false };
  const vd = vergiNolari.filter((v) => !v.alici && !v.zayif && vknGecerli(v.vkn));
  return vd.length && new Set(vd.map((v) => v.vkn)).size === 1 ? { adaylar: [vd[0]], celiski: false } : { adaylar: etiketli, celiski: false };
}

function baslikAyristir(satirlar, { haricVknler = [] } = {}) {
  // Belge dövizi açık başlıktan, yoksa öncelikli ödenecek/genel toplamdan gelir.
  // Altındaki TL karşılıkları belge dövizindeki matrah ve vergiyi değiştiremez.
  const acikDoviz = satirlar.map((s) => katla(s).match(/^PARA\s*BIRIMI\s*[:=]?\s*(EUR|USD|TRY|TL|€|\$|₺)(?=\s|$)/)).find(Boolean);
  const toplamAdayi = satirlar.map((s, i) => satirTutarlariniAyristir(buyukTr(s), satirlar[i + 1] || ''))
    .reduce((a, b) => b.oncelik > a.oncelik ? b : a, { oncelik: 0 });
  const belgeDovizi = acikDoviz ? ({ TL: 'TRY', '₺': 'TRY', '€': 'EUR', '$': 'USD' }[acikDoviz[1]] || acikDoviz[1]) : toplamAdayi.doviz;
  const iade = belgeTipiBul(satirlar.join('\n')) === 'iade';
  let acik_tedarikci_ad = null;
  let sezgisel_tedarikci_ad = null;
  const acik_tedarikci_vknler = new Set();
  // Eczanenin kendi VKN/TCKN'si hiçbir zaman satıcı VKN'si sayılmaz
  const haric = new Set((haricVknler || []).map((v) => String(v ?? '').replace(/\D/g, '')).filter((v) => /^\d{10,11}$/.test(v)));
  const sezgiselAdaylar = [];
  const unvanAdaylari = [];
  let aliciBlok = 0;
  let eczaneBlok = 0;
  const vergiNolari = []; // "V.D." ve bozuk "Ver No" etiketli numaralar: { vkn, i, alici, zayif }
  const mersisler = []; // { vkn, i, alici }: yalnız sağlaması tutanlar
  let fatura_no = null;
  let tarih = null;
  let vade_tarihi = null;
  const ayracsizTarihler = {}; // alan -> { iso, ham, i }: yalnız temiz tarih bulunamazsa, uyarıyla
  let irsaliyeTarihi = null; // fatura tarihi yoksa yedek: [iso, satır]
  const ettn = ettnAyristir(satirlar);
  let para_birimi = 'TRY';
  let kdv_haric = null;
  let mal_hizmet_toplam = null;
  let vade_gunu = null;
  let iskonto = null;
  let kdv = null;
  let toplam = null;
  let toplamOnceligi = 0;
  let toplamDovizi = null;
  // Her alanın okunduğu satır (alan kaynağı için) ve KDV oranlarına göre ayrı yazılmış vergi satırları
  const yer = {};
  const kdvOranli = new Map();
  let kdvOnceligi = 0;
  let kdvEksik = false;
  let ciplakToplam = null;

  for (let i = 0; i < satirlar.length; i++) {
    const satir = satirlar[i];
    const ust = buyukTr(satir);
    // Sayfa taşıma satırı ("Devreden toplam", "Nakli yekün") belge toplamı değildir
    if (devirSatiriMi(satir)) continue;

    // Alıcı (eczane) bloğu: "SAYIN" / "ALICI" satırından sonraki birkaç satır; oradaki VKN/TCKN satıcınınki değildir
    const etiketliAliciVkn = /^(?:AL[İI]C[İI]|M[ÜU][ŞS]TER[İI])\s+(?:VKN|TCKN|VERG[İI])/u.test(ust);
    if (ALICI_BLOK_BASI.test(ust) && !etiketliAliciVkn) aliciBlok = ALICI_BLOK_SATIR;
    else if (aliciBlok > 0 && ALICI_BLOK_SONU.test(ust)) aliciBlok = 0;
    const aliciSatiri = aliciBlok > 0 || ALICI_SATIR.test(ust);
    if (aliciBlok > 0) aliciBlok--;

    const eczaneYeri = SIRKET_EKI.test(ust) && !/ECZANES[İI]/.test(ust) ? -1 : ust.search(ECZANE_SATIRI);
    const eczaneOnce = eczaneBlok > 0;
    if (eczaneYeri >= 0) eczaneBlok = ECZANE_BLOK_SATIR;
    else if (eczaneBlok > 0 && ALICI_BLOK_SONU.test(ust)) eczaneBlok = 0;
    // Satırın eczane adından önceki bölümü öbür sütundur
    const eczaneBolumu = (yerI) => aliciBlok > 0 || eczaneOnce && eczaneBlok > 0 || eczaneYeri >= 0 && yerI > eczaneYeri;
    if (i < 40) {
      for (const [desen, zayif] of [[VD_VKN, false], [VER_NO, true]]) {
        for (const m of ust.matchAll(desen)) vergiNolari.push({ vkn: aralikliVkn(m[1]), i, alici: eczaneBolumu(m.index), zayif });
      }
      // Etiketi silik fişte de 0 + VKN + 000xx biçimindeki 16 hane Mersis'tir; VKN sağlaması tutmalıdır
      for (const m of [...ust.matchAll(MERSIS_NO), ...(ust.includes('MERS') ? [] : ust.matchAll(CIPLAK_MERSIS))]) {
        const no = aralikliVkn(m[1]);
        if (no[0] === '0' && vknGecerli(no.slice(1, 11)) && !haric.has(no.slice(1, 11))) mersisler.push({ vkn: no.slice(1, 11), i, alici: eczaneBolumu(m.index) });
      }
    }
    const eczaneSatiri = eczaneBlok > 0;
    if (eczaneBlok > 0) eczaneBlok--;

    const acikOnce = acik_tedarikci_vknler.size;
    // İadede depo alıcıdır; eczanenin kendi numarası hariç tutulmaya devam eder.
    if (iade && /^AL[İI]C[İI]\s*:/.test(ust)) {
      for (const vkn of desendenVknleriBul(ust, SEZGISEL_VKN)) if (!haric.has(vkn)) acik_tedarikci_vknler.add(vkn);
    }
    for (const vkn of desendenVknleriBul(ust, ACIK_SATICI_VKN)) {
      if (!haric.has(vkn)) acik_tedarikci_vknler.add(vkn);
    }
    if (ACIK_SATICI_VKN_SADECE_ETIKET.test(ust) && i + 1 < satirlar.length) {
      const altVkn = tekilVknCoz(satirlar[i + 1]);
      if (altVkn && !haric.has(altVkn)) acik_tedarikci_vknler.add(altVkn);
    }
    if (acik_tedarikci_vknler.size > acikOnce) yer.acik_vkn ??= i;
    // İki sütun OCR'da birleşebilir: alıcı bloğu satırında satıcı vergi dairesi de bulunur.
    // Vergi dairesinden önceki alıcı metni satıcının açık VKN etiketini gölgeleyemez.
    const vergiDairesi = ust.search(/VERG[İI]\s+DA[İI]RES[İI]\s*:/);
    const vergiKuyrugu = vergiDairesi >= 0 ? ust.slice(vergiDairesi) : null;
    const ayriVergiDairesi = vergiKuyrugu && !ALICI_SATIR.test(vergiKuyrugu) && (!aliciSatiri || (vergiDairesi > 0 && !ALICI_SATIR.test(ust)));
    if (!acik_tedarikci_vknler.size && (!aliciSatiri || ayriVergiDairesi)) {
      const bulunan = desendenVknleriBul(ayriVergiDairesi ? vergiKuyrugu : ust, SEZGISEL_VKN);
      if (!bulunan.length && SEZGISEL_VKN_SADECE_ETIKET.test(ust) && i + 1 < satirlar.length) {
        const alt = tekilVknCoz(satirlar[i + 1]);
        if (alt) bulunan.push(alt);
      }
      for (const vkn of bulunan) if (!haric.has(vkn) && !(eczaneSatiri && !ayriVergiDairesi)) sezgiselAdaylar.push({ vkn, i });
    }

    if (!fatura_no) {
      fatura_no = satirdanFaturaNoCoz(satir, satirlar[i + 1] || '');
      if (fatura_no) yer.fatura_no = i;
    }

    if (!tarih || !vade_tarihi) {
      const satirTarihleri = satirTarihleriniAyristir(ust, satirlar[i + 1] || '');
      if (!tarih && satirTarihleri.tarih) [tarih, yer.tarih] = [satirTarihleri.tarih, i];
      if (!vade_tarihi && satirTarihleri.vade_tarihi) [vade_tarihi, yer.vade_tarihi] = [satirTarihleri.vade_tarihi, i];
      for (const [alan, e] of Object.entries(satirTarihleri.eksik)) if (e) ayracsizTarihler[alan] ??= { ...e, i };
    }

    if (!irsaliyeTarihi) {
      const im = IRSALIYE_TARIHI.exec(ust);
      if (im) {
        const t = tarihBul(ust.slice(im.index + im[0].length)) || (TEKIL_TARIH_SATIR.test(String(satirlar[i + 1] || '').trim()) ? tarihBul(satirlar[i + 1]) : null);
        if (t) irsaliyeTarihi = [t, i];
      }
    }

    if (para_birimi === 'TRY' && !ikiSatirTermalCoz(satirlar[i - 1] || '', satir)) {
      // Yalnız sayıya bitişik simge döviz sayılır; tek başına okunan "€" OCR kırıntısıdır
      // Simge yalnız kuruşlu tutara bitişikse döviz sayılır ("1$02026..." gibi belge numarası kırıntısı sayılmaz)
      if (/\bEUR\b|€\s*-?\d[\d.,]*[.,]\d{2}(?!\d)|\d[.,]\d{2}\s*€/.test(ust)) para_birimi = 'EUR';
      else if (/\bUSD\b|\$\s*-?\d[\d.,]*[.,]\d{2}(?!\d)|\d[.,]\d{2}\s*\$/.test(ust)) para_birimi = 'USD';
    }

    const satirDovizi = tutarDovizi(ust);
    const tutarUygun = !belgeDovizi || !satirDovizi || satirDovizi === belgeDovizi;
    const tutarUst = tutarUygun ? ust : '';
    const ciplak = tutarUst.match(CIPLAK_TOPLAM);
    if (ciplak && ciplakToplam === null) ciplakToplam = { tutar: sayiCoz(ciplak[1]), i };
    const oranSatiri = tutarUst.match(ORAN_MATRAH_SATIRI);
    if (oranSatiri && oranSatiri[3]) {
      const oran = Number(oranSatiri[1]);
      const tutar = sayiCoz(oranSatiri[3]);
      if (KDV_ORANLARI.has(oran) && tutar !== null && !kdvOranli.has(oran)) kdvOranli.set(oran, { tutar, matrah: sayiCoz(oranSatiri[2]), i });
    }

    if (mal_hizmet_toplam === null) {
      const mh = tutarUst.match(MAL_HIZMET_TOPLAM);
      const n = mh ? sayiCoz(mh[1]) : null;
      if (n !== null) [mal_hizmet_toplam, yer.mal_hizmet_toplam] = [n, i];
    }
    if (vade_gunu === null) {
      const vadeMetni = katla(ust);
      const baskaSure = /\b(?:TESLIM\w*|IADE\w*|RAF|OMRU|OMUR)\b/.test(vadeMetni);
      const vg = baskaSure ? null : vadeMetni.match(ODEME_GUNU) || vadeMetni.match(VADE_GUNU);
      const n = vg ? Number(vg[1] ?? vg[2] ?? vg[3]) : null;
      if (n !== null && Number.isInteger(n) && n >= 0 && n <= 1000) [vade_gunu, yer.vade_gunu] = [n, i];
    }
    const satirTutarlari = satirTutarlariniAyristir(tutarUst, tutarUygun ? satirlar[i + 1] || '' : '');
    if ((kdv_haric === null || /^(?:MATRAH|KDV\s*(?:MATRAH[İI]?|HAR[İI][ÇC]|['’]?\s*S[İI]Z\s*TOPLAM))/.test(ust) || (iskonto !== null && i > yer.iskonto && /^(?:ARA|NET)\s*TOPLAM/.test(ust))) && satirTutarlari.kdv_haric !== null) [kdv_haric, yer.kdv_haric] = [satirTutarlari.kdv_haric, i];
    if (iskonto === null && satirTutarlari.iskonto !== null) [iskonto, yer.iskonto] = [satirTutarlari.iskonto, i];
    for (const { oran, tutar, toplam: acikToplam, belirsiz } of satirTutarlari.vergiler) {
      if (belirsiz || tutar === null) {
        kdvEksik = true;
        continue;
      }
      if (oran !== null) {
        if (!kdvOranli.has(oran)) kdvOranli.set(oran, { tutar, i });
        continue;
      }
      const oncelik = acikToplam ? 2 : 1;
      if (oncelik > kdvOnceligi) [kdv, yer.kdv, kdvOnceligi] = [tutar, i, oncelik];
    }
    if (satirTutarlari.oncelik > toplamOnceligi) {
      [toplam, yer.toplam] = [satirTutarlari.toplam, i];
      toplamOnceligi = satirTutarlari.oncelik;
      toplamDovizi = satirTutarlari.doviz;
    }

    if (i < 16 && !acik_tedarikci_ad) {
      const mUst = ust.match(ACIK_SATICI_AD);
      if (mUst) {
        const hamDeger = satir.slice(satir.length - mUst[1].length).trim();
        const ustDeger = mUst[1].trim();
        if (
          /[A-Za-zÇĞİÖŞÜçğıöşü]{3,}/.test(hamDeger) &&
          !META_SATIR.test(ustDeger) &&
          !ALICI_SATIR.test(ustDeger) &&
          !/^(?:VKN|TCKN|VERG[İI]\s*(?:K[İI]ML[İI]K\s*)?NO)\b/.test(ustDeger)
        ) {
          acik_tedarikci_ad = hamDeger;
          yer.acik_ad = i;
        }
      } else if (ACIK_SATICI_AD_SADECE_ETIKET.test(ust) && i + 1 < satirlar.length) {
        const sonrakiHam = String(satirlar[i + 1] || '').trim();
        const sonrakiUst = buyukTr(sonrakiHam);
        if (
          /[A-Za-zÇĞİÖŞÜçğıöşü]{3,}/.test(sonrakiHam) &&
          !META_SATIR.test(sonrakiUst) &&
          !ALICI_SATIR.test(sonrakiUst) &&
          !/\b(?:FATURA|BELGE|TAR[İI]H|VADE|E-?FATURA)\b/.test(sonrakiUst)
        ) {
          acik_tedarikci_ad = sonrakiHam;
          yer.acik_ad = i + 1;
        }
      }
    }

    if (i < 30 && !aliciSatiri) {
      const ad = unvanCek(satir);
      if (ad) unvanAdaylari.push({ ad, i });
    }
    if (i < 12 && !sezgisel_tedarikci_ad) {
      if (
        !META_SATIR.test(ust) &&
        !ozetSozcuguMu(satir) &&
        !ALICI_SATIR.test(ust) &&
        !/\b(?:FATURA|BELGE|SAYIN|TAR[İI]H|VADE|E-?FATURA)\b/.test(ust) &&
        // Kalem satırı satıcı adı olmaz (üstü kesik belgede "... EFERVESAN" içindeki SAN unvan sanılıyordu)
        !(/(?<!\d)\d{13}(?!\d)/.test(satir) || (satir.match(/\d[.,]\d{2}(?![\d.,])/g) || []).length >= 2) &&
        /[A-Za-zÇĞİÖŞÜçğıöşü]{3,}/.test(satir) &&
        /(?:ECZA|DEPOSU|(?<![A-ZÇĞİÖŞÜ])A\.?Ş\.?(?![A-ZÇĞİÖŞÜ])|LTD|T[İI]C|SAN|ŞT[İI])/.test(ust)
      ) {
        sezgisel_tedarikci_ad = satir.trim();
        yer.sezgisel_ad = i;
      }
    }
  }

  if (tarih) delete ayracsizTarihler.tarih;
  else if (ayracsizTarihler.tarih) [tarih, yer.tarih] = [ayracsizTarihler.tarih.iso, ayracsizTarihler.tarih.i];
  if (vade_tarihi) delete ayracsizTarihler.vade_tarihi;
  else if (ayracsizTarihler.vade_tarihi) [vade_tarihi, yer.vade_tarihi] = [ayracsizTarihler.vade_tarihi.iso, ayracsizTarihler.vade_tarihi.i];
  // Fatura tarihi hiç okunamadıysa İrsaliye (düzenleme) tarihi yedek alınır; uyarıyla işaretlenir
  let tarihIrsaliyeden = false;
  if (!tarih && irsaliyeTarihi) {
    [tarih, yer.tarih] = irsaliyeTarihi;
    tarihIrsaliyeden = true;
  }
  if (toplamDovizi) {
    para_birimi = belgeDovizi || toplamDovizi;
    yer.para_birimi = yer.toplam;
  }
  // e-Fatura/e-Arşiv numarası (3 harf/rakam + yıl + 9 rakam, 16 karakter) başka uzun sayılardan (belge, sipariş, müşteri
  // no) önce gelir: fişte "Belge No: 1234567890" üstte, asıl fatura numarası altta yazılabilir. İrsaliye/sipariş satırındaki
  // aynı biçimli numara sayılmaz.
  let bozukNo = null;
  let gibYazi = null; // onarılan ya da okunamayan e-belge numarası
  if (!fatura_no || !GIB_FATURA_NO.test(`${fatura_no}`)) {
    const gib = gibFaturaNoBul(satirlar);
    if (gib) [fatura_no, yer.fatura_no] = [gib.no, gib.i];
    else {
      gibYazi = gibOnar(satirlar);
      if (gibYazi?.no) [fatura_no, yer.fatura_no] = [gibYazi.no, gibYazi.i];
      else bozukNo = bozukFaturaNoBul(satirlar);
    }
    // Asıl numara bozuk okunduysa başka satırdaki belge numarası onun yerine geçmez
    if (bozukNo) [fatura_no, yer.fatura_no] = [null, bozukNo.i];
  }
  let vknCelisiyor = false;
  if (!acik_tedarikci_vknler.size) {
    const s = saticiVknSec(sezgiselAdaylar, vergiNolari.filter((v) => !haric.has(v.vkn)), mersisler);
    vknCelisiyor = s.celiski;
    sezgiselAdaylar.splice(0, sezgiselAdaylar.length, ...s.adaylar);
  }
  const vknSatiri = yer.acik_vkn ?? (sezgiselAdaylar.find((a) => a.vkn.length === 10) || sezgiselAdaylar[0])?.i;
  const unvan = unvanSatiriSec(unvanAdaylari.filter((a) => a.i < 12 || Math.abs(a.i - vknSatiri) <= 3), vknSatiri);
  // Alt satıra taşan "... KOOPERATİFİ", üstündeki ecza unvanının devamıdır; tek başına satıcı adı olmaz
  const devamSatiri = unvan && sezgisel_tedarikci_ad && /ECZA/.test(buyukTr(sezgisel_tedarikci_ad)) && !/ECZA/.test(buyukTr(unvan.ad)) &&
    /(?<!\p{L})KOOP/u.test(buyukTr(unvan.ad)) && unvan.i > yer.sezgisel_ad && unvan.i - yer.sezgisel_ad <= 3;
  if (unvan && !devamSatiri) [sezgisel_tedarikci_ad, yer.sezgisel_ad] = [unvan.ad, unvan.i];
  else if (sezgisel_tedarikci_ad) sezgisel_tedarikci_ad = adBasiniTemizle(sezgisel_tedarikci_ad);
  const tedarikci_ad = acik_tedarikci_ad || sezgisel_tedarikci_ad;
  // Etiketsiz adaylardan 10 haneli VKN (şirket) 11 haneli TCKN'den önce gelir
  const sezgiselSecim = sezgiselAdaylar.find((a) => a.vkn.length === 10) || sezgiselAdaylar[0] || null;
  const sezgisel_tedarikci_vkn = sezgiselSecim ? sezgiselSecim.vkn : null;
  if (sezgiselSecim) yer.sezgisel_vkn = sezgiselSecim.i;
  const tedarikci_vkn =
    acik_tedarikci_vknler.size === 1
      ? [...acik_tedarikci_vknler][0]
      : acik_tedarikci_vknler.size > 1
        ? null
        : sezgisel_tedarikci_vkn;
  // Yalın "Toplam" KDV öncesi tutardır; yalnız Genel/Ödenecek ve KDV ile tutarlıysa KDV hariç toplam olarak alınır
  const kdvAday = kdv ?? (kdvOranli.size && !kdvEksik ? para([...kdvOranli.values()].reduce((t, d) => t + kurus(d.tutar), 0n)) : null);
  // Fişte yalın TOPLAM, net matrah + vergiyle doğrulanır; depo fişindeki KDV öncesi TOPLAM korunur.
  if (toplam === null && ciplakToplam && kdv_haric !== null && kdvAday !== null && kurusYakin(para(kurus(kdv_haric) + kurus(kdvAday)), ciplakToplam.tutar)) {
    [toplam, yer.toplam] = [ciplakToplam.tutar, ciplakToplam.i];
  }
  if (kdv_haric === null && ciplakToplam && ciplakToplam.tutar !== null && toplam !== null && kdvAday !== null) {
    const net = y2(ciplakToplam.tutar - (iskonto || 0));
    if (Math.abs(Math.round(net * 100) + Math.round(kdvAday * 100) - Math.round(toplam * 100)) <= 2) {
      [kdv_haric, yer.kdv_haric] = [net, ciplakToplam.i];
    }
  }
  // Birden çok KDV oranı ayrı satırlarda yazılmış, genel KDV toplamı yoksa toplam oranların toplamıdır
  const kdv_oranlari = [...kdvOranli].map(([oran, d]) => ({ oran, tutar: d.tutar, matrah: d.matrah, i: d.i }));
  if (kdvOranli.size && !kdvEksik && kdv === null) {
    kdv = para(kdv_oranlari.reduce((t, d) => t + kurus(d.tutar), 0n));
    yer.kdv = kdv_oranlari[0].i;
    yer.kdv_oranlardan = kdvOranli.size > 1;
  }
  // "Mal Hizmet Toplam" iskonto öncesi brüt olabilir. İskonto yalnız belgenin kendi sayıları
  // (brüt - iskonto + KDV = ödenecek, kuruşu kuruşuna) kanıtlarsa düşülür; tevkifatlı belgeye dokunulmaz.
  if (kdv_haric !== null && iskonto && kdv !== null && toplam !== null && /MAL\s*HIZMET\s*TOPLAM/.test(katla(satirlar[yer.kdv_haric])) &&
    !satirlar.some((s) => /(?:TEVKIFAT|STOPAJ)(?!.*(?<![\d.,])0[.,]00(?!\d))/.test(katla(s)))) {
    const net = kurus(kdv_haric) - kurus(Math.abs(iskonto));
    if (net + kurus(kdv) === kurus(toplam)) kdv_haric = para(net);
  }
  const _yer = {
    tedarikci_ad: acik_tedarikci_ad ? { i: yer.acik_ad } : sezgisel_tedarikci_ad ? { i: yer.sezgisel_ad, sezgisel: true } : null,
    tedarikci_vkn: acik_tedarikci_vknler.size === 1 ? { i: yer.acik_vkn }
      : acik_tedarikci_vknler.size > 1 ? { i: yer.acik_vkn, celiski: [...acik_tedarikci_vknler] }
        : sezgisel_tedarikci_vkn ? { i: yer.sezgisel_vkn, sezgisel: !sezgiselSecim.dogrulandi }
          : vknCelisiyor ? { i: mersisler[0].i, celiski: [...new Set([...mersisler, ...vergiNolari].map((v) => v.vkn))] } : null,
    ettn: ettn ? { i: satirlar.findIndex((s) => s.toLowerCase().includes(ettn)) } : null,
    kdv: yer.kdv === undefined ? null : { i: yer.kdv, oranlardan: Boolean(yer.kdv_oranlardan) }
  };
  for (const alan of ['fatura_no', 'tarih', 'vade_tarihi', 'mal_hizmet_toplam', 'vade_gunu', 'kdv_haric', 'iskonto', 'para_birimi', 'toplam']) _yer[alan] = yer[alan] === undefined ? null : { i: yer[alan] };
  return {
    tedarikci_ad, tedarikci_vkn, fatura_no, tarih, vade_tarihi, vade_gunu, ettn, para_birimi, mal_hizmet_toplam, kdv_haric, iskonto,
    kdv_dilimleri: kdv_oranlari.length ? kdv_oranlari.map((d) => ({ oran: d.oran, matrah: d.matrah ?? null, kdv: d.tutar })) : null,
    kdv, toplam, _yer, _kdv_oranlari: kdv_oranlari, _tarih_irsaliyeden: tarihIrsaliyeden,
    _ciplak_toplam: ciplakToplam ? ciplakToplam.tutar : null, _bozuk_no: bozukNo?.ham || null, _gib_yazi: bozukNo ? null : gibYazi, _ayracsiz_tarihler: ayracsizTarihler
  };
}

function barkodTokenMi(tok) {
  const temiz = ocrSayiDuzelt(tok).replace(/[^\d]/g, '');
  if (temiz.length < 8 || temiz.length > 14) return null;
  if (!/^\d{8,14}$/.test(temiz)) return null;
  // Basit tarih/yıl ya da tutar benzeri kısa sayıları ele; 13 haneli ya da 869 ile başlayanları tercih et
  if (temiz.length === 8 && /^(19|20)\d{6}$/.test(temiz)) return null;
  return temiz;
}

function miktarTokeniMi(tok) {
  if (/^\d+\+\d+$/.test(tok)) return true;
  if (!/^\d+(?:[.,]\d+)?$/.test(tok)) return false;
  const n = sayiCoz(tok);
  return n !== null && n > 0;
}

function kuyrukTokeniMi(p, onceki = null) {
  if (
    kuyrukBirimiMi(p, onceki) ||
    /^%(?:\d+(?:[.,]\d+)?)?$/.test(p) ||
    /^\d+(?:[.,]\d+)?%$/.test(p) ||
    /^M\.?F\.?[:=]?\d*$/i.test(p) ||
    /^MAL$/i.test(p) ||
    /^\d+\+\d+$/.test(p) ||
    sayisalHucreMi(p) ||
    /^(?:TL|TRY|EUR|USD|₺|€|\$)$/i.test(p) ||
    ORAN_ETIKET_TOKEN.test(p)
  ) {
    return true;
  }
  if (onceki && /^MAL$/i.test(onceki) && /^FAZLASI[:=]?\d*$/i.test(p)) return true;
  return Boolean(onceki && ORAN_ETIKET_TOKEN.test(onceki) && ORAN_KELIME_TOKEN.test(p));
}

// Adet, MF ve para sütunlarının yeri. Başlık değilse null. mf: 'once' (Miktar MF Birim) | 'sonra' (Miktar Birim MF) | null;
// kdvTutari: Tutar'dan önce ayrı "KDV Tutarı" sütunu var; fiyatOnce: birim fiyat yüzde sütunlarından önce
function tabloSutunBilgisi(satir) {
  const ham = SH.baslikDuzelt(satir) || katla(satir);
  if (/\d{2}/.test(ham)) return null;
  const k = ham.replace(/\|/g, ' ').replace(/\s+/g, ' ');
  const sade = k.replace(/\(?\bKDV (?:DAHIL|HARIC)\b\)?/g, '');
  const yer = (desen) => sade.search(desen);
  const [miktar, fiyat, tutar] = [yer(/\b(?:MIKTAR|ADET)/), yer(/FIYAT/), yer(/(?<!KDV )\b(?:TUTAR|TOPLAM)/)];
  if (miktar < 0 || fiyat < miktar || tutar < fiyat) return null;
  const [mf, birim, yuzde, kdvTutari] = [yer(/\bM\.?[FE]\b|\bMAL FAZLASI\b/), yer(/\bBIRIM\b(?! FIYAT)/), yer(/\bISK|\bKDV\b|%/), yer(/\bKDV TUTA/)];
  // Yanında KDV'siz fiyat sütunu da varsa "KDV Dahil" ek bilgidir
  const dahilFiyat = /\bKDV DAHIL (?:BIRIM )?FIYATI?|\bFIYATI? \(?KDV DAHIL\)?/;
  return {
    mf: mf < miktar ? null : birim > miktar && birim < mf ? 'sonra' : mf < fiyat ? 'once' : null,
    kdvTutari: kdvTutari > fiyat && kdvTutari < tutar, fiyatOnce: yuzde > fiyat,
    dahilFiyat: dahilFiyat.test(k) && !/FIYAT/.test(k.replace(dahilFiyat, ''))
  };
}

// Dar sütunlarda başlık iki satıra bölünür: "… Birim KDV Dahil Birim İsk KDV KDV KDV Dahil" / "Fiyat % % Tutarı Tutar".
// Alt satırdaki sözcükler üstteki sütunlarına eklenip tek satır başlık gibi okunur.
function baslikBilgisi(satirlar, i) {
  const tek = satirlar[i] && tabloSutunBilgisi(satirlar[i]);
  if (tek || !satirlar[i] || !satirlar[i + 1]) return tek || null;
  const [ust, alt] = [katla(satirlar[i]), katla(satirlar[i + 1])];
  if (!/\b(?:MIKTAR|ADET)/.test(ust) || /FIYAT/.test(ust) || !/^(?:\s|%|FIYATI?|TUTARI?|ORANI?)+$/.test(alt) || (alt.match(/FIYAT/g) || []).length !== 1) return null;
  let tam = ust.replace(/\bBIRIM\b(?!.*\bBIRIM\b)/, 'BIRIM FIYAT');
  if (/TUTARI/.test(alt) && (tam.match(/\bKDV\b(?! (?:DAHIL|HARIC))/g) || []).length > 1) {
    tam = tam.replace(/\bKDV\b(?! (?:DAHIL|HARIC))(?!.*\bKDV\b(?! (?:DAHIL|HARIC)))/, 'KDV TUTARI');
  }
  return tabloSutunBilgisi(/\bTUTAR\b/.test(ust) ? tam : `${tam} TUTAR`);
}

// "KDV Dahil Birim Fiyat" sütunlu tablo: program KDV hariç değer saklar. Çevirme yalnız her satırın hesabı ve belge toplamları
// birlikte kanıtlarsa yapılır (tutar sütunu KDV'li ya da KDV'siz olabilir). Dönüş: fiyatlar KDV hariç değilse ya da bilinmiyorsa false
function kdvDahilFiyatlariCevir(kalemler, { kdv_haric, kdv, toplam }) {
  const top = (deger) => para(kalemler.reduce((t, k) => t + kurus(deger(k)), 0n));
  const yakin = (a, b, pay) => a !== null && b !== null && Math.abs(Math.round(a * 100) - Math.round(b * 100)) <= pay;
  const pay = kalemler.length + 1;
  const tam = kalemler.every((k) => k.miktar > 0 && k.birim_fiyat !== null && k.tutar !== null && k.kdv_orani !== null);
  if (!tam || !kalemler.length) return false;
  const hesap = (k) => satirMaliyeti({ miktar: k.miktar, birim_fiyat: k.birim_fiyat, iskonto_orani: k.iskonto_orani }).hesaplanan_tutar;
  const haric = (deger, k) => para((kurus(deger) * 100n + BigInt(100 + k.kdv_orani) / 2n) / BigInt(100 + k.kdv_orani));
  const matrah = kdv_haric ?? (toplam !== null && kdv !== null ? para(kurus(toplam) - kurus(kdv)) : null);
  const tutarHaric = yakin(top((k) => k.tutar), matrah, pay);
  const satirlarTutuyor = kalemler.every((k) => yakin(hesap(k), k.tutar, 2));
  if (tutarHaric && satirlarTutuyor) return true; // fiyatlar zaten KDV'siz
  const tutarDahil = !tutarHaric && satirlarTutuyor && yakin(top((k) => k.tutar), toplam, pay) && yakin(top((k) => haric(k.tutar, k)), matrah, pay);
  if (!tutarDahil && !(tutarHaric && kalemler.every((k) => yakin(haric(hesap(k), k), k.tutar, 2)))) return false;
  for (const k of kalemler) {
    k._meta.kdv_dahil = { birim_fiyat: k.birim_fiyat, tutar: tutarDahil ? k.tutar : null };
    if (tutarDahil) {
      const net = haric(k.tutar, k);
      k.kdv_tutari = para(kurus(k.tutar) - kurus(net));
      k.tutar = net;
      k._meta.hesaplanan.push('tutar');
    }
    k.birim_fiyat = haric(k.birim_fiyat, k);
    k._meta.hesaplanan.push('birim_fiyat');
  }
  return true;
}

// Barkodlu satırda birim sözcüğünden önceki hücreler adet ve mal fazlasıdır ("7 1 KUTU"). Adetle birim arasında kalan okunamayan
// iz ("47 i KUTU") mal fazlası sayılmaz, sıfır da sayılmaz: hücre belirsizdir. Dönüş: null (eski yol okur) ya da
// { miktar, mf, birim, belirsiz, duzeltilen, kullanilan: hücre sayısı }
const HUCRE_IZI = (t) => t.length <= 3 && !/^\d+$/.test(t) && !/[%]/.test(t) && !/^(?:TL|₺|€|\$)$/i.test(t);
const BOS_CIZGI = /^[-–—_]+$/;
function adetHucreleriCoz(toks, tablo) {
  const b = toks.findIndex((t) => birimCoz(t));
  if (b < 0 || b > 2) return null;
  const once = toks.slice(0, b);
  if (once.some((t) => !/^\d{1,5}$/.test(t) && !HUCRE_IZI(t))) return null;
  const sonuc = { miktar: null, mf: null, birim: birimCoz(toks[b]), belirsiz: [], duzeltilen: [], kullanilan: b + 1 };
  const tam = (t) => (/^\d+$/.test(t || '') && Number(t) > 0 ? Number(t) : null);
  const mfYaz = (t) => {
    if (BOS_CIZGI.test(t)) return;
    if (/^\d+$/.test(t)) sonuc.mf = Number(t);
    else if (/^[oO]$/.test(t)) (sonuc.mf = 0, sonuc.duzeltilen.push({ alan: 'mf', ham: t, yeni: '0' }));
    else sonuc.belirsiz.push('mf');
  };
  const paraVar = toks.slice(b + 1).some((t) => SH.paraMi(t) && sayiCoz(t) > 0);
  if (!once.length) {
    // Birim sütunu adetten önce de olabilir ("KUTU 5"); adet ancak arkasında tam sayı yoksa okunamamıştır
    if (!paraVar || /^\d+$/.test(toks[b + 1] || '')) return null;
    sonuc.belirsiz.push('miktar');
    return sonuc;
  }
  if (once.length === 1) {
    sonuc.miktar = tam(once[0]);
    if (sonuc.miktar === null) {
      if (!paraVar) return null;
      sonuc.belirsiz.push('miktar');
    } else if (tablo?.mf === 'sonra' && toks[b + 2] !== undefined && !SH.paraMi(toks[b + 1]) && (/^\d+$/.test(toks[b + 1]) || HUCRE_IZI(toks[b + 1]))) {
      mfYaz(toks[b + 1]);
      sonuc.kullanilan++;
    }
    return sonuc;
  }
  if (tablo?.mf !== 'once') return null;
  sonuc.miktar = tam(once[0]);
  if (sonuc.miktar !== null) mfYaz(once[1]);
  else if (/^0$/.test(once[0])) return null; // ücretli adet sıfır, yalnız mal fazlası
  else sonuc.belirsiz.push('miktar', 'mf');
  return sonuc;
}

function tekilMiktarBirimKesimi(parcalar) {
  const adaylar = [];
  for (let j = 2; j < parcalar.length; j++) {
    if (!birimCoz(parcalar[j])) continue;
    let bas = -1;
    if (miktarTokeniMi(parcalar[j - 1])) {
      bas = j - 1;
    } else if (j >= 3 && /^M\.?F\.?[:=]\d+$/i.test(parcalar[j - 1]) && miktarTokeniMi(parcalar[j - 2])) {
      bas = j - 2;
    } else if (j >= 4 && /^\d+$/.test(parcalar[j - 1]) && /^M\.?F\.?[:=]?$/i.test(parcalar[j - 2]) && miktarTokeniMi(parcalar[j - 3])) {
      bas = j - 3;
    }
    if (bas >= 1) adaylar.push({ bas, birimIdx: j });
  }
  if (adaylar.length !== 1) return -1;

  const { bas, birimIdx } = adaylar[0];
  if (!/[A-Za-zÇĞİÖŞÜçğıöşü]{3,}/.test(parcalar.slice(0, bas).join(' '))) return -1;

  const sonrasi = parcalar.slice(birimIdx + 1);
  if (!sonrasi.length) return -1;
  let sayiVar = false;
  for (let k = 0; k < sonrasi.length; k++) {
    const tok = sonrasi[k];
    if (!kuyrukTokeniMi(tok, k > 0 ? sonrasi[k - 1] : null)) return -1;
    if (/^-?\d[\d.,]*$/.test(tok)) sayiVar = true;
  }
  return sayiVar ? bas : -1;
}

// gurultulu: belge gürültülü OCR metni; ürün adı ve sayı kanıtı sıkı denetlenir (çöp satır kalem olmaz)
const PSF_ETIKETLI = /(?:^|\s)PSF\s*[:=]\s*(\d[\d.,]*)(?=\s|$)/i;

// Baştaki sayı sıra numarası mı ürün adının parçası mı tek satırdan bilinmez; ayrılıp meta.sira_ham'da saklanır
// (siraNumaralariniAyir bütün satırlara bakarak karar verir).
const SIRA_ON_EKI = /^\s*\d{1,3}[.)]?\s+/;
const YUZDE_IZI = '\u0001';
function kalemSatiriCoz(satir, gurultulu = false, tablo = null) {
  const ust = buyukTr(satir);
  if (META_SATIR.test(ust) || ozetSatiriMi(satir)) return null;
  // Başarısız termal çarpımın "KUTU x" bölümü yeni ürün adı sayılamaz.
  if (/^(?:\d+(?:[.,]\d+)?|[iIl])(?:\s*\+\s*\d+)?\s*(?:AD|ADET|KT|KUTU)?\s*[xX×*]\s*\d/i.test(satir)) return null;
  if (!/[A-Za-zÇĞİÖŞÜçğıöşü]{3,}/.test(satir)) return null;

  // Baştaki sıra numarasını temizle (ör. "1 PAROL ...")
  const siraHam = satir.match(SIRA_ON_EKI)?.[0] || '';
  let calis = satir.slice(siraHam.length).trim();
  // OCR ürün adının son harfini barkoda yapıştırabilir ("IKI8699...") ; yalnız kontrol hanesi tutan 13 hane ayrılır
  calis = calis.replace(/([A-Za-zÇĞİÖŞÜçğıöşü])(\d{13})(?=\s|$)/g, (eslesme, harf, sayi) => (gtinGecerli(sayi) ? `${harf} ${sayi}` : eslesme));
  let parti_no = null;
  let skt = null;
  let iskonto_orani = null;
  let kdv_orani = null;
  const meta = { belirsiz: [], duzeltilen: [], hesaplanan: [], iskonto_zinciri: null, barkod_ham: null, sira_ham: siraHam };
  // Zincir iskonto ("%10+5") miktar+MF kalıbıyla karışmasın diye önce ayrılır.
  calis = calis.replace(ZINCIR_ISKONTO, (eslesme, ilk, devam) => {
    const z = zincirIskontoCoz(ilk, devam);
    if (!z || iskonto_orani !== null) return eslesme;
    iskonto_orani = z.birlesik;
    meta.iskonto_zinciri = z.oranlar;
    return ' ';
  });
  // Etiketli parti ve tarih alanlarını sayı sütunlarından önce ayır.
  calis = calis.replace(PARTI_ETIKETLI, (_, parti) => {
    parti_no ??= parti;
    return ' ';
  });
  calis = calis.replace(SKT_ETIKETLI, (_, tarih) => {
    skt ??= sktTarihBul(tarih);
    return ' ';
  });
  // Etiketli PSF ("PSF: 123,45") sayı sütunlarına karışmasın diye önce ayrılır.
  let psf = null;
  calis = calis.replace(PSF_ETIKETLI, (_, tutar) => {
    const n = sayiCoz(tutar);
    if (n === null || psf !== null) return ' PSF ';
    psf = n;
    return ' ';
  });
  // Etiketli KDV ve iskonto oranlarını etiketsiz yüzdelerden önce ayır.
  calis = calis.replace(ETIKETLI_ORAN, (eslesme, ...args) => {
    const groups = args[args.length - 1];
    const n = sayiCoz(groups.oran1 ?? groups.oran2 ?? groups.oran3);
    if (n === null || n < 0 || n > 100) return eslesme;
    if (groups.kdv !== undefined) kdv_orani ??= n;
    else if (groups.iskonto !== undefined) iskonto_orani ??= n;
    return ' ';
  }).trim();
  const parcalar = calis.split(/\s+/);
  if (parcalar.length < 3) return null;

  // Barkod konumunu bul
  let barkod = null;
  let barkodIdx = -1;
  for (let i = 0; i < parcalar.length; i++) {
    if (/[.,]/.test(parcalar[i])) continue;
    const aday = barkodTokenMi(parcalar[i]);
    if (aday && (aday.startsWith('869') || aday.length >= 12 || i >= 2)) {
      barkod = aday;
      barkodIdx = i;
      if (aday !== parcalar[i]) meta.barkod_ham = parcalar[i];
      break;
    }
  }

  // Barkodun önünde kalan tek kısa parça, asıl ad barkoddan sonra başlıyorsa kenar lekesidir ("RUE 8699... MODELIX KREM"); ad sayılmaz
  const sonraki = parcalar[barkodIdx + 1] || '';
  if (barkodIdx === 1 && /^\p{L}{1,3}[.:]?$/u.test(parcalar[0]) && /^\p{L}{4}/u.test(sonraki) && !birimCoz(sonraki)) {
    parcalar.shift();
    barkodIdx = 0;
  }
  // Baştaki ya da sondaki hanesi okunmamış 12 haneli sayı barkod diye kaydedilmez
  if (barkod?.length === 12 && !gtinGecerli(barkod)) meta.belirsiz_barkod = true;

  // Ürün adı ile sayısal kuyruğu ayır
  let adParcalari;
  let kuyrukParcalari;
  if (barkodIdx >= 1) {
    adParcalari = parcalar.slice(0, barkodIdx);
    kuyrukParcalari = parcalar.slice(barkodIdx + 1);
  } else {
    // Barkod yoksa açık ve tekil miktar+birim çiftini, yoksa sağdan sayısal sütun başlangıcını bul
    let kesim = tekilMiktarBirimKesimi(parcalar);
    if (kesim < 1) {
      kesim = parcalar.length;
      while (kesim > 1) {
        const p = parcalar[kesim - 1];
        if (
          kuyrukBirimiMi(p, parcalar[kesim - 2]) ||
          /^%\d/.test(p) ||
          /^\d+(?:[.,]\d+)?%$/.test(p) ||
          /^M\.?F\.?[:=]?\d*$/i.test(p) ||
          /^\d+\+\d+$/.test(p) ||
          sayisalHucreMi(p) ||
          /^(?:TL|TRY|EUR|USD|₺|€|\$)$/i.test(p)
        ) {
          kesim--;
        } else {
          break;
        }
      }
    }
    adParcalari = parcalar.slice(0, kesim);
    kuyrukParcalari = parcalar.slice(kesim);
  }

  const urun_adi = adParcalari.join(' ').trim();
  if (!/[A-Za-zÇĞİÖŞÜçğıöşü]{3,}/.test(urun_adi) || !kuyrukParcalari.length) return null;

  let kuyruk = kuyrukParcalari.join(' ');
  let miktar = null;
  let mf = null;
  let birim = null;

  // 10+2 kalıbı (yüzde ile biten bileşik iskontoları ayır)
  kuyruk = kuyruk.replace(/\b(\d+)\s*\+\s*(\d+)\b(?!\s*%)/, (_, a, b) => {
    miktar = Number(a);
    mf = Number(b);
    return ' ';
  });

  // MF:3, M.F.: 3 veya MAL FAZLASI: 3 kalıbı
  kuyruk = kuyruk.replace(/(?:\bM\.?F\.?|\bMAL\s+FAZLASI)\s*[:=]?\s*(\d+)\b/gi, (_, b) => {
    mf = Number(b);
    return ' ';
  });

  // Etiketli bozuk oranları (ör. "KDV 410" / "KDV %410") oran tahmin etmeden sayı sütunlarından ayır
  kuyruk = kuyruk.replace(BOZUK_ETIKETLI_ORAN, (eslesme, _y1, _y2, _ts, offset, metin, groups) => {
    const yuzde = groups.yuzde1 ?? groups.yuzde2;
    if (yuzde !== undefined) {
      const n = sayiCoz(yuzde);
      return n !== null && n > 100 ? ' ' : eslesme;
    }
    const n = Number(groups.tamsayi);
    const sonrasi = metin.slice(offset + eslesme.length);
    const kalanSayilar = sonrasi
      .split(/\s+/)
      .filter((t) => /^-?\d[\d.,]*$/.test(t) && sayiCoz(t) !== null).length;
    if (n > 100 && kalanSayilar >= 2) return ' ';
    return eslesme;
  });

  // Yüzdeler (%10, 10%, %1, 1%, %20, 20%)
  const yuzdeler = [];
  kuyruk = kuyruk.replace(/(?<=^|[\s(,;])(?:%\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*%)(?=$|[\s,;)\]])/g, (_, on, arka) => {
    const n = sayiCoz(on ?? arka);
    if (n !== null) yuzdeler.push(n);
    return ` ${YUZDE_IZI} `;
  });
  if (kdv_orani === null && iskonto_orani === null) {
    if (yuzdeler.length >= 2) {
      const son = yuzdeler[yuzdeler.length - 1];
      if (KDV_ORANLARI.has(son)) {
        kdv_orani = son;
        iskonto_orani = yuzdeler[yuzdeler.length - 2];
      } else {
        iskonto_orani = yuzdeler[0];
      }
    } else if (yuzdeler.length === 1) {
      if (KDV_ORANLARI.has(yuzdeler[0]) && !/[İIıi]SK/i.test(kuyruk)) kdv_orani = yuzdeler[0];
      else iskonto_orani = yuzdeler[0];
    }
  } else if (yuzdeler.length) {
    if (iskonto_orani === null) {
      iskonto_orani = yuzdeler[0];
    } else if (kdv_orani === null) {
      const son = yuzdeler[yuzdeler.length - 1];
      if (KDV_ORANLARI.has(son)) kdv_orani = son;
    }
  }

  // Birim ve kalan sayılar
  const izliToks = kuyruk.split(/\s+/).filter(Boolean);
  const ilkYuzde = izliToks.indexOf(YUZDE_IZI);
  let kuyrukToks = izliToks.filter((t) => t !== YUZDE_IZI);
  let onYuzde = ilkYuzde; // yüzde sütunlarından önceki hücre sayısı
  const adetler = barkodIdx >= 1 && miktar === null && (ilkYuzde < 0 || ilkYuzde > izliToks.findIndex((t) => birimCoz(t)))
    ? adetHucreleriCoz(kuyrukToks, tablo) : null;
  if (adetler) {
    ({ miktar, birim } = adetler);
    mf ??= adetler.mf;
    meta.belirsiz.push(...adetler.belirsiz);
    meta.duzeltilen.push(...adetler.duzeltilen);
    kuyrukToks = kuyrukToks.slice(adetler.kullanilan);
    onYuzde -= adetler.kullanilan;
  }
  let miktarBirimIdx = -1;
  if (miktar === null && !birim) {
    const ciftler = [];
    for (let i = 0; i + 1 < kuyrukToks.length; i++) {
      if (miktarTokeniMi(kuyrukToks[i]) && !/\+/.test(kuyrukToks[i]) && birimCoz(kuyrukToks[i + 1])) {
        ciftler.push(i);
      }
    }
    if (ciftler.length === 1) {
      miktarBirimIdx = ciftler[0];
      miktar = sayiCoz(kuyrukToks[miktarBirimIdx]);
      birim = birimCoz(kuyrukToks[miktarBirimIdx + 1]);
    }
  }

  const sayilar = [];
  for (let i = 0; i < kuyrukToks.length; i++) {
    if (miktarBirimIdx >= 0 && (i === miktarBirimIdx || i === miktarBirimIdx + 1)) continue;
    const tok = kuyrukToks[i];
    const cozulmusBirim = birimCoz(tok);
    if (!birim && cozulmusBirim) {
      birim = cozulmusBirim;
      continue;
    }
    if (/^(?:TL|TRY|EUR|USD|₺|€|\$)$/i.test(tok)) continue;
    // Okunamayan hücre sırasını korur (boş değer olarak); harfli tutar düzeltilir ve kontrole işaretlenir
    const hucre = tutarHucresiCoz(tok);
    if (hucre) sayilar.push({ ...hucre, yuzdedenSonra: ilkYuzde >= 0 && i >= onYuzde });
  }

  if (!sayilar.length && miktar === null) return null;

  let birim_fiyat = null;
  let kdv_tutari = null;
  let tutar = null;
  const al = (hucre, alan) => {
    if (hucre.belirsiz) meta.belirsiz.push(alan);
    if (hucre.duzeltildi) meta.duzeltilen.push({ alan, ham: hucre.ham, yeni: hucre.yeni });
    return hucre.deger;
  };

  // "Birim Fiyat … % … KDV Tutarı, Tutar" tablosunda hücre okunmadıysa kalan sayı komşu sütuna yazılmaz: yüzdelerden önceki
  // sayı fiyattır; sonrakiler KDV tutarı ve tutardır, tek kalanın hangisi olduğuna yalnız satır hesabı karar verir
  const fiyatlar = sayilar.filter((h) => !h.yuzdedenSonra);
  const tutarlar = sayilar.filter((h) => h.yuzdedenSonra);
  if (adetler && ilkYuzde >= 0 && tablo?.kdvTutari && tablo.fiyatOnce && fiyatlar.length <= 1 && tutarlar.length <= 2 && sayilar.length < 3) {
    if (fiyatlar.length) birim_fiyat = al(fiyatlar[0], 'birim_fiyat');
    else meta.belirsiz.push('birim_fiyat');
    if (tutarlar.length === 2) {
      kdv_tutari = al(tutarlar[0], 'kdv_tutari');
      tutar = al(tutarlar[1], 'tutar');
    } else {
      const okunan = tutarlar[0]?.deger ?? null;
      const hesap = miktar > 0 && birim_fiyat !== null ? satirMaliyeti({ miktar, birim_fiyat, iskonto_orani }).hesaplanan_tutar : null;
      if (okunan !== null && hesap !== null && kurusYakin(hesap, okunan)) tutar = al(tutarlar[0], 'tutar');
      else {
        if (okunan !== null && hesap !== null && kdv_orani > 0 && kurusYakin(satirMaliyeti({ tutar: hesap, kdv_orani }).kdv_tutari, okunan)) kdv_tutari = al(tutarlar[0], 'kdv_tutari');
        else meta.belirsiz.push('kdv_tutari');
        meta.belirsiz.push('tutar');
      }
    }
  } else if (sayilar.length) {
    tutar = al(sayilar[sayilar.length - 1], 'tutar');
    const on = sayilar.slice(0, -1);

    if (miktar === null && !adetler && on.length >= 2) {
      miktar = al(on.shift(), 'miktar');
    }

    if (on.length === 1) {
      birim_fiyat = al(on[0], 'birim_fiyat');
    } else if (on.length >= 2) {
      // [birim_fiyat, kdv_tutari] ya da [isk, kdv, ...] durumunu KDV/tutar uyumuyla ayır
      const adayKt = on[on.length - 1].deger;
      const oranUyumu = adayKt !== null && tutar !== null && kdv_orani === null && on.length >= 3
        ? [...KDV_ORANLARI].filter((r) => r > 0 && Math.abs((tutar * r) / 100 - adayKt) <= Math.max(0.02, Math.abs(tutar) * 0.002)) : [];
      if (kdv_orani !== null && tutar !== null && adayKt !== null && Math.abs((tutar * kdv_orani) / 100 - adayKt) <= Math.max(0.5, Math.abs(tutar) * 0.03)) {
        birim_fiyat = al(on[0], 'birim_fiyat');
        kdv_tutari = al(on[on.length - 1], 'kdv_tutari');
      } else if (oranUyumu.length === 1) {
        // Yüzde işareti rakam okunmuş ("%10" -> "2610"): KDV tutarı satır tutarının tam %r'si ise sütunlar böyle
        // dizilmiştir. Oran yalnız aradaki hücre de aynı oranla bitiyorsa düzeltilir; yoksa boş kalır (tahmin yok).
        birim_fiyat = al(on[0], 'birim_fiyat');
        kdv_tutari = al(on[on.length - 1], 'kdv_tutari');
        const r = oranUyumu[0];
        const ara = on.slice(1, -1);
        const yuzdeOkunmus = (h, oran) => typeof h.ham === 'string' && /^\d{1,4}$/.test(h.ham) && h.ham.endsWith(String(oran)) && h.ham.length - String(oran).length <= 2;
        const kdvHucresi = [...ara].reverse().find((h) => yuzdeOkunmus(h, r));
        if (kdvHucresi) {
          kdv_orani = r;
          meta.duzeltilen.push({ alan: 'kdv_orani', ham: kdvHucresi.ham, yeni: `%${r}` });
        }
        const brut = miktar > 0 && birim_fiyat !== null ? miktar * birim_fiyat : null;
        const isk = brut ? Math.round((1 - tutar / brut) * 10000) / 100 : null;
        const iskHucresi = isk !== null && Number.isInteger(isk) && isk >= 0 && isk < 100
          ? ara.find((h) => h !== kdvHucresi && yuzdeOkunmus(h, isk)) : null;
        if (iskHucresi && iskonto_orani === null) {
          iskonto_orani = isk;
          meta.duzeltilen.push({ alan: 'iskonto_orani', ham: iskHucresi.ham, yeni: `%${isk}` });
        }
        const atlanan = ara.filter((h) => h !== kdvHucresi && h !== iskHucresi).map((h) => h.ham);
        if (atlanan.length) meta.atlanan = atlanan;
      } else {
        birim_fiyat = al(on[0], 'birim_fiyat');
        kdv_tutari = al(on[1], 'kdv_tutari');
        if (on.length >= 3) meta.atama_belirsiz = true;
      }
    }
  }

  // Belgede KDV tutarı sütunu yoksa orandan hesaplanır (kaynağı "hesaplandı"); okunamayan hücre hesapla doldurulmaz.
  if (kdv_tutari === null && tutar !== null && kdv_orani !== null && !meta.belirsiz.includes('kdv_tutari')) {
    kdv_tutari = satirMaliyeti({ tutar, kdv_orani }).kdv_tutari;
    meta.hesaplanan.push('kdv_tutari');
  }

  if (tutar === null && !(miktar > 0 && birim_fiyat !== null) && !barkod && !(meta.belirsiz.length && (miktar > 0 || birim))) return null;
  if (!barkod) {
    // Yıl (2026), sıra no ya da oran gibi kuruşsuz tek sayı satır tutarı olmaz
    const tutarHam = sayilar.length ? String(sayilar[sayilar.length - 1].ham) : '';
    const kurusVar = /[.,]\d{2}$/.test(tutarHam) || Boolean(sayilar[sayilar.length - 1]?.belirsiz);
    if (/^(?:19|20)\d{2}$/.test(tutarHam) && !(miktar > 0 && birim_fiyat !== null && Math.abs(miktar * birim_fiyat - tutar) < 0.01)) return null;
    if (gurultulu && (!kurusVar || !urunAdiMakulMu(urun_adi))) return null;
  }

  return {
    _meta: meta,
    urun_adi,
    barkod: meta.belirsiz_barkod ? null : barkod,
    miktar,
    mf,
    birim,
    birim_fiyat,
    psf,
    iskonto_orani,
    kdv_orani,
    kdv_tutari,
    tutar,
    parti_no,
    skt
  };
}

// ---- Depo fişi iki satırlı kalem: önce büyük harfli ürün adı, alt satırda yalnız sayılar ----
// Sütunlar (tablo başlığında PSF/DSF varsa): PSF, Miktar, Ecz. Kârı, DSF, İskonto (tutar), KDV %, Tutar.
const SAYI_HUCRESI = /^(?:%\s*)?-?\d[\d.,]*%?$/;
const BELIRSIZ_PSF = /^(?=.*=)\d[\d.,=]+$/;
// Zincir iskonto hücresi ("28+5"): oranlar art arda uygulanır, birleşik oran yüzde olarak döner.
const ZINCIR_HUCRESI = /^\d{1,2}(?:[.,]\d+)?(?:\+\d{1,2}(?:[.,]\d+)?)+$/;
function zincirOrani(tok) {
  const oranlar = tok.split('+').map((x) => sayiCoz(x));
  if (oranlar.some((o) => o === null || o < 0 || o >= 100)) return null;
  return SH.birlesikOran(oranlar);
}
// Bitişik okunan sütun adları ("PSFMiktar", "DSFiskonto") ayrılır; yalnız iki bilinen ad yan yanaysa dokunulur
const BASLIK_ADI = '(?:PSF|[DO][S5]F|M[İIiı]KTAR[İIiı]?|ECZ\\.?|K[ÂAâa]R[İIiı]|[İIiı]SKONTO|KDV|TUTAR[İIiı]?)';
const BITISIK_BASLIK = new RegExp(`(?<!\\p{L})(?:SN)?${BASLIK_ADI}{2,}(?!\\p{L})`, 'giu');
const BASLIK_PARCASI = new RegExp(`(?:SN|${BASLIK_ADI})(?=${BASLIK_ADI})`, 'giu');
const baslikAyir = (satir) => String(satir || '').replace(BITISIK_BASLIK, (m) => m.replace(BASLIK_PARCASI, '$& '));
function toptanciBaslikMi(satir) {
  const k = katla(baslikAyir(satir));
  // OCR "DSF" sütununu "OSF"/"D5F" okuyabilir; baştaki SF/SN/St aranmaz. PSF + Miktar + Tutar da yeterlidir.
  return /\bPSF\b/.test(k) && (/\b[DO][S5]F\b/.test(k) || (/\bM[İI]KTAR\b/.test(k.replace(/İ/g, 'I')) && /\bTUTAR\b/.test(k)));
}
function sayiSatiriHucreleri(satir, toptanci = false) {
  // OCR yüzde işaretini sık sık "x"/"X"/"×" okur: "X10" yalnız olağan KDV oranıysa %10 sayılır
  // "10 + 2" (miktar + mal fazlası) tek hücredir
  const metin = toptanci ? String(satir || '').replace(/^(\s*\S+\s+\d{1,4})\s*\+\s*(\d{1,3})(?=\s)/, '$1+$2') : String(satir || '');
  const toks = metin.replace(/%\s+(?=\d)/g, '%').split(/\s+/).filter(Boolean)
    .map((t) => (/^[xX×](?:0|1|10|20)$/.test(t) ? `%${t.slice(1)}` : t))
    // Ondalığı okunamayan binlik hücre ("2.900,"): sondaki virgül atılır
    .map((t) => (/^\d{1,3}(?:\.\d{3})+,$/.test(t) ? t.slice(0, -1) : t));
  // Yedi sütunlu depo tablosunda bozuk PSF kalemi düşürmez; '=' yerine rakam tahmin edilmez.
  const belirsizPsf = toptanci && toks.length === 7 && BELIRSIZ_PSF.test(toks[0]);
  const izAdet = (t, i) => toptanci && toks.length === 7 && i === 1 && SH.adetIzi(t);
  const ocrKdv = (t, i) => toptanci && toks.length === 7 && i === 5 && /^[Il|]$/.test(t);
  if (toks.length < 3 || !toks.every((t, i) => SAYI_HUCRESI.test(t) || ZINCIR_HUCRESI.test(t) || (i === 0 && belirsizPsf) || ocrKdv(t, i) || izAdet(t, i))) return null;
  const hucreler = toks.map((t, i) => (i === 0 && belirsizPsf
    ? { ham: t, yuzde: false, deger: null, belirsiz: true }
    : izAdet(t, i) ? { ham: t, yuzde: false, deger: null, belirsiz: true }
    : ocrKdv(t, i) ? { ham: t, yuzde: false, deger: 1, duzeltildi: true }
    : ZINCIR_HUCRESI.test(t)
    ? { ham: t, yuzde: false, zincir: true, deger: zincirOrani(t) }
    : { ham: t, yuzde: t.includes('%'), deger: sayiCoz(t.replace(/%/g, '')) }));
  if (hucreler.some((h) => h.deger === null && !h.belirsiz)) return null;
  if (hucreler.filter((h) => /[.,]\d{2}$/.test(h.ham)).length < 2) return null;
  return hucreler;
}
function adSatiriMi(satir) {
  const ust = buyukTr(satir);
  if (META_SATIR.test(ust) || ozetSatiriMi(satir) || ALICI_SATIR.test(ust)) return false;
  if (!/[A-ZÇĞİÖŞÜ]{3,}/.test(satir)) return false;
  // Ürün adı satırının sonunda tutar olmaz (öyleyse tek satırlı kalemdir)
  return !/\d[.,]\d{2}\s*$/.test(satir) && !TARIH_ADAYI.test(satir);
}

// Termal e-arşiv: ad / miktar AD x fiyat / %oran tutar. Satır çarpımı doğrulanır.
function ucSatirTermalCoz(ad, miktarSatiri, vergiSatiri) {
  if (!adSatiriMi(ad)) return null;
  const m = katla(miktarSatiri).match(/^(\d+(?:[.,]\d+)?)\s+(AD|ADET|KUTU)\s*[X×]\s*(\d[\d.,]*)$/);
  const v = String(vergiSatiri || '').match(/^(%|\*|9)\s*(0|1|10|20)\s+(\d[\d.,]*)$/);
  if (!m || !v) return null;
  const k = { urun_adi: ad, miktar: sayiCoz(m[1]), mf: 0, birim: m[2], birim_fiyat: sayiCoz(m[3]), kdv_orani: Number(v[2]), tutar: sayiCoz(v[3]),
    _meta: { belirsiz: [], duzeltilen: [], hesaplanan: ['kdv_tutari'] } };
  if (!(k.miktar > 0) || !kurusYakin(satirMaliyeti(k).hesaplanan_tutar, k.tutar)) return null;
  k.kdv_tutari = satirMaliyeti(k).kdv_tutari;
  if (v[1] !== '%') k._meta.duzeltilen.push({ alan: 'kdv_orani', ham: `${v[1]}${v[2]}`, yeni: v[2] });
  return k;
}

// Termal: sıra + ürün adı / miktar x fiyat %KDV tutar. Ad içindeki 2x1 ve %0,5 korunur.
function ikiSatirTermalCoz(ad, sayilar) {
  if (!adSatiriMi(ad)) return null;
  const m = String(sayilar || '').trim().match(/^(?<adet>\d+(?:[.,]\d+)?|[iIl])(?:\s*\+\s*(?<mf>\d+))?\s*(?:(?<birim>AD|ADET|KT|KUTU)\s*)?[xX×*]\s*(?<fiyat>\d[\d.,]*)\s+(?<simge>[%$94])?\s*(?<oran>0|1|10|20)\s+(?<tutar>\d[\d.,]*)$/i);
  if (!m) return null;
  const g = m.groups;
  const k = { urun_adi: ad, miktar: sayiCoz(g.adet.replace(/^[iIl]$/, '1')), mf: Number(g.mf || 0),
    birim: g.birim ? buyukTr(g.birim) : null,
    birim_fiyat: sayiCoz(g.fiyat), kdv_orani: g.simge === '4' ? null : Number(g.oran), tutar: sayiCoz(g.tutar),
    _meta: { belirsiz: [], duzeltilen: [], hesaplanan: ['kdv_tutari'] } };
  if (!(k.miktar > 0) || !kurusYakin(satirMaliyeti(k).hesaplanan_tutar, k.tutar)) return null;
  k.kdv_tutari = satirMaliyeti(k).kdv_tutari;
  // "420" hem %10 hem %20'nin bozuk okuması olabilir; oran tahmin edilmez.
  if (g.simge === '4') {
    k._meta.belirsiz.push('kdv_orani');
    k._meta.kdv_aday = { oran: Number(g.oran), ham: `4${g.oran}` }; // yalnız belgenin KDV toplamı doğrularsa alınır
  }
  else if (g.simge && g.simge !== '%') k._meta.duzeltilen.push({ alan: 'kdv_orani', ham: `${g.simge}${g.oran}`, yeni: g.oran });
  if (/^[iIl]$/.test(g.adet)) k._meta.duzeltilen.push({ alan: 'miktar', ham: g.adet, yeni: '1' });
  return k;
}

// Hesapla tamamlanan satır tutarları belge matrahını tutmalı; tek kesik satırda matrahtan kalan kullanılır, olmazsa tutar boş kalır.
// Oran tablosu okunamamışsa satırların KDV dahil toplamı "Vade" tutarına kuruşu kuruşuna eşitken belge toplamı da kanıtlanır.
function kesikSatirlariDenetle(kesik, kalemler, baslik, toplamYeri) {
  const kesikler = kalemler.filter((k) => k._meta.kesik);
  const topla = (alan) => (kalemler.length && kalemler.every((k) => k[alan] !== null) ? kalemler.reduce((t, k) => t + kurus(k[alan]), 0n) : null);
  if (kesik.kanitli) {
    const toplam = topla('tutar');
    const hedef = kurus(kesik.matrah);
    const pay = kesikler.length > 1 ? BigInt(kesikler.length) : 0n;
    if (!kesikler.length || (toplam !== null && toplam - hedef <= pay && hedef - toplam <= pay)) return;
    const digerleri = kalemler.filter((k) => k !== kesikler[0]);
    const kalan = kesikler.length === 1 && digerleri.every((k) => k.tutar !== null) ? para(hedef - digerleri.reduce((t, k) => t + kurus(k.tutar), 0n)) : null;
    for (const k of kesikler) {
      const tutar = kalan > 0 && kesikUyar(k._meta.kesik, kalan) ? kalan : null;
      const yakin = tutar !== null && k.tutar !== null && Math.abs(Number(kurus(tutar) - kurus(k.tutar))) <= 1;
      Object.assign(k, { tutar, kdv_tutari: null });
      if (!yakin && k.birim_fiyat !== null) (k.birim_fiyat = null, k._meta.belirsiz.push('birim_fiyat'));
      if (tutar === null) k._meta.belirsiz.push('tutar');
      else if (k.kdv_orani !== null) k.kdv_tutari = para((kurus(tutar) * BigInt(k.kdv_orani) + 50n) / 100n);
    }
    return;
  }
  const net = topla('tutar');
  const kdv = topla('kdv_tutari');
  if (net === null || kdv === null || kesik.odenecek === null || net + kdv !== kurus(kesik.odenecek)) return;
  for (const [alan, deger] of [['kdv_haric', para(net)], ['kdv', para(kdv)], ['toplam', kesik.odenecek]]) {
    if (baslik[alan] === null || baslik[alan] === undefined || (alan === 'kdv' && baslik[alan] === 0)) baslik[alan] = deger;
  }
  toplamYeri(kesik.vadeSatiri);
  kesik.eksik = [];
}

// Depo sütunlarının olası okumaları aynı kuruş hesabıyla doğrulanır; yazılı tutar korunur.
function toptanciTutarHesabi(hucreler) {
  if (hucreler.length !== 7) return {};
  const [, miktar, , dsf, isk, , tutar] = hucreler.map((h) => h.deger);
  if (!Number.isInteger(miktar) || miktar <= 0 || dsf === null || dsf < 0 || isk === null || isk < 0 || tutar === null || tutar < 0) return {};
  const tutarKurus = kurus(tutar);
  const hesapla = (indirim = {}) => kurus(satirMaliyeti({ miktar, birim_fiyat: dsf, ...indirim }).hesaplanan_tutar);
  const yakin = (n) => n !== null && n >= tutarKurus - 2n && n <= tutarKurus + 2n;
  const brut = hesapla();
  const tutarIsk = yakin(hesapla({ iskonto_tutari: isk }));
  const oranIsk = !tutarIsk && isk > 0 && isk < 100 && yakin(hesapla({ iskonto_orani: isk }));
  const netDsf = !tutarIsk && !oranIsk && hucreler[4].zincir && yakin(brut);
  return { brut, tutarKurus, tutarIsk, oranIsk, netDsf };
}

const toptanciTutarli = (h) => {
  const { tutarIsk, oranIsk, netDsf } = toptanciTutarHesabi(h);
  return KDV_ORANLARI.has(h[5]?.deger) && Boolean(tutarIsk || oranIsk || netDsf);
};
const hucreDegis = (hucreler, yer, deger) => hucreler.map((h, i) => (i === yer ? { ...h, deger } : h));

// Adedi okunamayan depo satırı: iskonto tutar, yüzde ya da fiyata işlenmiş olabilir; hepsi aynı tek adedi vermelidir
function toptanciAdedi(hucreler, ham = hucreler[1].ham) {
  const [, , , dsf, isk, , tutar] = hucreler.map((h) => h.deger);
  if (!(dsf > 0) || isk === null || !(tutar > 0)) return null;
  const adetler = new Set();
  for (const oran of [(tutar + isk) / dsf, tutar / (dsf * (1 - Math.min(isk, 99.99) / 100)), tutar / dsf]) for (const ek of [-1, 0, 1]) {
    const deger = Math.round(oran) + ek;
    const h = toptanciTutarHesabi(hucreDegis(hucreler, 1, deger));
    if (deger < 100000 && (h.tutarIsk || h.oranIsk || h.netDsf)) adetler.add(deger);
  }
  return adetler.size === 1 && (ham === null || SH.izeUyar(ham, [...adetler][0])) ? [...adetler][0] : null;
}

// Miktarı rakamla okunmuş ama hesabı tutmayan satır: yanlış okunan tek hücre miktarsa doğrusu tutar ÷ net fiyattır. DSF, iskonto
// ya da tutardan birinin tek hanesi değişince de hesap tutuyorsa hangisinin yanlış olduğu bilinmez, miktar hesaplanmaz.
function yanlisAdediBul(hucreler) {
  const [psf, miktar, ecz, dsf, isk, kdv, tutar] = hucreler.map((h) => h.deger);
  if (hucreler.length !== 7 || !/^\d{1,4}$/.test(hucreler[1].ham) || !KDV_ORANLARI.has(kdv) || !(miktar > 0) || !(dsf > 0) || isk === null || !(tutar > 0)) return null;
  if (!/[.,]\d{2}$/.test(hucreler[3].ham) || !/[.,]\d{2}$/.test(hucreler[6].ham) || (psf !== null && dsf > psf)) return null;
  const adet = toptanciAdedi(hucreler, null);
  const yakinYazim = (a, b) => duzenlemeMesafesi(String(a), String(b)) <= 1;
  if (!adet || !yakinYazim(adet, hucreler[1].ham)) return null;
  const kr = (n) => Math.round(n * 100);
  const olur = (yer, kurusu) => [-1, 0, 1].some((ek) => kurusu + ek > 0 && yakinYazim(kurusu + ek, kr(hucreler[yer].deger))
    && (yer !== 3 || psf === null || kurusu + ek <= kr(psf)) && toptanciTutarli(hucreDegis(hucreler, yer, (kurusu + ek) / 100)));
  const pay = isk < 100 ? 1 - isk / 100 : 1;
  const brut = miktar * dsf;
  // DSF'yi fişin kendi Ecz. Kârı sütunu doğruluyorsa (PSF − DSF, tutar ya da yüzde) yanlış okunan o değildir
  const kar = psf === null ? null : kr(psf) - kr(dsf);
  const dsfKesin = kar > 0 && ecz !== null && (kar === kr(ecz) || Math.round((kar * 10000) / kr(psf)) === kr(ecz));
  if (!dsfKesin && [tutar / (miktar * pay), (tutar + isk) / miktar].some((x) => olur(3, kr(x)))) return null;
  if ([brut * pay, brut - isk].some((x) => olur(6, kr(x)))) return null;
  const oran = 100 * (1 - tutar / brut);
  if (oran > 0) {
    // İskonto hücresi hiç okunmamışsa tam sayılı her oran olasıdır
    if (hucreler[4].eklendi && Math.abs(oran - Math.round(oran)) < 0.005) return null;
    if (yakinYazim(Math.round(oran), hucreler[4].ham) && toptanciTutarli(hucreDegis(hucreler, 4, Math.round(oran)))) return null;
    if (olur(4, kr(oran)) || olur(4, kr(brut - tutar))) return null;
  }
  return adet;
}

const TAM_ADET = /^\d{1,4}$/;
const sifirIskontoEkle = (h) => [...h.slice(0, 4), { ham: '0', deger: 0, yuzde: false, eklendi: true }, ...h.slice(4)];
// Depo satırının olası sütun dizilişleri: ayrı ("10 2") ya da artılı ("10+2") mal fazlası ve kuruşu ayrı düşen PSF ("102, 75").
// Dönüş: [{ h: yedi hücre, mf: hücre | null, mfYeri: mal fazlası miktardan sonra mı }]
function toptanciDizilisleri(hucreler) {
  const [ilk, ikinci, ...son] = hucreler;
  const tabanlar = [hucreler];
  if (/^\d[\d.]*,$/.test(ilk.ham) && /^\d{2}$/.test(ikinci?.ham || '') && TAM_ADET.test(son[0]?.ham || '')) {
    const ham = ilk.ham + ikinci.ham;
    tabanlar.push([{ ham, deger: sayiCoz(ham), yuzde: false }, ...son]);
  }
  return tabanlar.flatMap((taban, n) => {
    const arti = taban[1]?.ham.match(/^(\d{1,4})\+(\d{1,3})$/);
    const t = arti ? [taban[0], ...arti.slice(1).map((ham) => ({ ham, deger: Number(ham), yuzde: false })), ...taban.slice(2)] : taban;
    const mfli = TAM_ADET.test(t[1]?.ham || '') && /^\d{1,3}$/.test(t[2]?.ham || '') && t[2].deger > 0;
    return [...(arti ? [] : [{ h: t, mf: null, mfli, birlesik: n === 1 }]),
      ...(mfli ? [{ h: [t[0], t[1], ...t.slice(3)], mf: t[2], mfYeri: true }, { h: [t[0], ...t.slice(2)], mf: t[1], mfYeri: false }] : [])];
  }).flatMap((x) => (x.h.length === 7 ? [x] : x.h.length === 6 ? [{ ...x, h: sifirIskontoEkle(x.h) }] : []));
}
// Olduğu gibi hesabı tutmayan satır: hesabın kanıtladığı diziliş, yoksa kanıtlanan miktar; ikisi de yoksa miktar bilinmez
function toptanciSatiriKanitla(hucreler, sonrakiSatir, matrah) {
  const devamli = DEVAM_TUTARI.test(sonrakiSatir) ? [...hucreler, { ham: sonrakiSatir, deger: sayiCoz(sonrakiSatir), yuzde: false }] : null;
  const dizilisler = [hucreler, ...(devamli ? [devamli] : [])].flatMap((h, i) => toptanciDizilisleri(h).map((x) => ({ ...x, h: kesikTutariTamamla(x.h, matrah), devam: i === 1 })));
  const mfVar = dizilisler.some((x) => x.mf);
  let tutan = dizilisler.filter((x) => toptanciTutarli(x.h));
  // Kuruşu ayrı düşen PSF birleşince hesap tutuyorsa o iki hane mal fazlası değildir
  if (tutan.some((x) => x.birlesik)) tutan = tutan.filter((x) => x.birlesik);
  const [ilk] = tutan;
  if (ilk && tutan.every((x) => x.h[1].deger === ilk.h[1].deger && x.devam === ilk.devam)) {
    // Mal fazlası miktardan sonra yazılır; ödenen miktar ikinci sayıysa ilk sayının ne olduğu bilinmez
    const mfleri = new Set(tutan.map((x) => (x.mf && x.mfYeri ? x.mf.deger : null)));
    const [mf] = mfleri.size === 1 || tutan.every((x) => x.mf?.deger === ilk.mf?.deger) ? [ilk.mf && ilk.mfYeri ? ilk.mf.deger : null] : [null];
    return { hucreler: ilk.h, devam: ilk.devam, mf, mfBelirsiz: mf === null && tutan.some((x) => x.mf) };
  }
  if (!tutan.length) {
    // Yan yana iki tam sayı varsa sütunlar kaymıştır; mal fazlasız diziliş hesaba katılmaz
    const hesapli = dizilisler.filter((x) => !x.mfli).map((x) => ({ ...x, adet: yanlisAdediBul(x.h) })).filter((x) => x.adet);
    const [h] = hesapli;
    if (h && hesapli.every((x) => x.adet === h.adet && x.devam === h.devam)) {
      const okunan = h.h[1].ham;
      // "10+2" yerine "102" okunmuş olabilir: fazladan hane mal fazlasının izidir
      return { hucreler: hucreDegis(h.h, 1, h.adet), devam: h.devam, adetOkunan: okunan, mfBelirsiz: Boolean(h.mf) || okunan.length > String(h.adet).length && okunan.startsWith(String(h.adet)) };
    }
  }
  return { hucreler, devam: false, kanitsiz: true, mfBelirsiz: mfVar };
}

// Kesik satır tutarı ("720,"): miktar × DSF − iskonto hesabının tek uyan sonucu tutardır; hesap uymazsa tutar bilinmez
function kesikTutariTamamla(hucreler, matrah = null) {
  const son = hucreler[6];
  if (hucreler.length !== 7 || !kesikMi(son.ham)) return hucreler;
  const [, miktar, , dsf, isk] = hucreler.map((h) => h.deger);
  const adaylar = new Set();
  if (Number.isInteger(miktar) && miktar > 0 && dsf > 0 && isk !== null && isk >= 0) {
    for (const indirim of [isk < 100 ? { iskonto_orani: isk } : null, { iskonto_tutari: isk }]) {
      const tutar = indirim && satirMaliyeti({ miktar, birim_fiyat: dsf, ...indirim }).hesaplanan_tutar;
      if (tutar > 0 && kesikUyar(son.ham, tutar)) adaylar.add(tutar);
    }
  }
  const [tek] = adaylar.size === 1 ? adaylar : [...adaylar].filter((t) => matrah !== null && kurus(t) === kurus(matrah));
  return [...hucreler.slice(0, 6), { ...son, kesik: true, deger: tek ?? null }];
}

const DEVAM_TUTARI = /^(?:\d[\d.]*,\d{2}|\d+\.\d{2})$/;
function toptanciHucreleriniTamamla(hucreler, sonrakiSatir, matrah = null) {
  const tam = tamamiOkunanSatir(hucreler, sonrakiSatir, matrah);
  // Miktarı işaret ya da hiç okunmamış satırın kendi yolu vardır (ikiSatirKalemCoz)
  if (hucreler[1]?.belirsiz || toptanciTutarli(kesikTutariTamamla(tam.hucreler, matrah))) return tam;
  return toptanciSatiriKanitla(hucreler, sonrakiSatir, matrah);
}
function tamamiOkunanSatir(hucreler, sonrakiSatir, matrah) {
  const tutarli = toptanciTutarli;
  // İskontosuz altı hücreli satır zaten tam ve tutarlıysa devam satırına bakılmaz.
  if (hucreler.length === 6) {
    const tam = sifirIskontoEkle(hucreler);
    const kesikTam = kesikTutariTamamla(tam, matrah);
    if (tutarli(kesikTam)) return { hucreler: kesikTam, devam: false };
  }
  // Beş/altı hücreli satırın son hücresi KDV olabilir. Yalnız hemen altındaki tek tutarı dene;
  // boş satır, sayfa sınırı, vade ve özet satırları geçilmez, toplam hesaplanıp uydurulmaz.
  if (![5, 6].includes(hucreler.length) || !DEVAM_TUTARI.test(sonrakiSatir)) return { hucreler, devam: false };
  const tam = [...(hucreler.length === 5 ? sifirIskontoEkle(hucreler) : hucreler), { ham: sonrakiSatir, deger: sayiCoz(sonrakiSatir), yuzde: false }];
  return tutarli(tam) ? { hucreler: tam, devam: true } : { hucreler, devam: false };
}

// kanit: toptanciHucreleriniTamamla sonucu (mal fazlası, hesaplanan ya da kanıtlanamayan miktar)
function ikiSatirKalemCoz(adSatiri, hucreler, toptanci, kanit = {}, gurultulu = false) {
  const siraHam = adSatiri.match(SIRA_ON_EKI)?.[0] || '';
  const urun_adi = adSatiri.slice(siraHam.length).trim();
  const meta = { sira_ham: siraHam, belirsiz: [], duzeltilen: [], hesaplanan: [], iskonto_zinciri: null, barkod_ham: null, iki_satir: true };
  const kalem = { _meta: meta, urun_adi, barkod: null, miktar: null, mf: null, birim: null, birim_fiyat: null, psf: null, iskonto_orani: null, kdv_orani: null, kdv_tutari: null, tutar: null, parti_no: null, skt: null };
  if (toptanci && hucreler.length === 7 && hucreler[1].belirsiz) {
    const deger = toptanciAdedi(hucreler);
    if (deger) (hucreler = hucreler.map((h, i) => (i === 1 ? { ...h, deger } : h)), meta.adet_hesap = true);
    else (meta.belirsiz.push('miktar', 'birim_fiyat'), meta.supheli = true);
  }
  if (kanit.adetOkunan) (meta.adet_hesap = true, meta.adet_okunan = kanit.adetOkunan);
  if (kanit.mf) kalem.mf = kanit.mf;
  else if (kanit.mfBelirsiz) meta.belirsiz.push('mf');
  const d = hucreler.map((h) => h.deger);
  kalem.tutar = d[d.length - 1];
  const sonHucre = hucreler[hucreler.length - 1];
  if (kesikMi(sonHucre.ham)) meta.kesik = sonHucre.ham;
  if (sonHucre.kesik && kalem.tutar !== null) meta.hesaplanan.push('tutar');
  else if (kesikMi(sonHucre.ham)) (kalem.tutar = null, meta.belirsiz.push('tutar'));
  const kdvHucre = hucreler.slice(0, -1).reverse().find((h) => h.yuzde && KDV_ORANLARI.has(h.deger));
  if (toptanci && hucreler.length === 7) {
    const [psfHucre, miktar, , dsf, isk, kdv] = d;
    if (hucreler[0].belirsiz) meta.belirsiz.push('psf');
    if (Number.isInteger(miktar) && miktar > 0) kalem.miktar = miktar;
    kalem.birim_fiyat = dsf;
    if (KDV_ORANLARI.has(kdv)) kalem.kdv_orani = kdv;
    if (hucreler[5].duzeltildi) meta.duzeltilen.push({ alan: 'kdv_orani', ham: hucreler[5].ham, yeni: '1' });
    // Sütun sırası doğrulanamıyorsa (miktar × DSF − iskonto ≠ tutar) kontrol istenir
    // İskonto sütunu tutar, yüzde ya da zincir yüzde ("28+5") olabilir; DSF zaten net yazılmışsa tutar = miktar × DSF olur
    const { brut, tutarKurus, tutarIsk, oranIsk, netDsf } = toptanciTutarHesabi(hucreler);
    if (!tutarIsk && !oranIsk && !netDsf) {
      meta.atama_belirsiz = true;
      // Sütunlar doğrulanamıyorsa DSF de miktar da güvenilmez: yalnız tutar kalır. Bulanık fişte DSF'nin kuruşu bile okunmamışsa
      // bozuk olan hücre bellidir; miktar kalır ama doğrulanamadığı söylenir.
      kalem.birim_fiyat = null;
      if (gurultulu && kalem.miktar !== null && !/[.,]\d{2}$/.test(hucreler[3].ham)) meta.adet_dogrulanmadi = true;
      else {
        kalem.miktar = null;
        meta.belirsiz.push('miktar');
        meta.supheli = true;
      }
      meta.belirsiz.push('birim_fiyat');
    }
    // Tek kuruş basamağı OCR kesintisi olabilir. Eksik basamağı sıfır varsayma.
    else if (psfHucre !== null && psfHucre >= dsf && !/[.,]\d$/.test(hucreler[0].ham)) kalem.psf = psfHucre;
    if (oranIsk || netDsf || (tutarIsk && isk === 0)) kalem.iskonto_orani = isk;
    if (brut && tutarIsk && isk > 0) {
      // İskonto tutar olarak yazılır; iki haneli yüzdeye çevrilince tutar kuruşu kayıyorsa birim fiyat net (iskontolu) alınır
      const oran = Math.round((isk * 10000) / para(brut)) / 100;
      const oranli = kurus(satirMaliyeti({ miktar: kalem.miktar, birim_fiyat: dsf, iskonto_orani: oran }).hesaplanan_tutar);
      if (oranli !== null && oranli >= tutarKurus - 1n && oranli <= tutarKurus + 1n) kalem.iskonto_orani = oran;
      else if (tutarKurus % BigInt(kalem.miktar) === 0n) {
        kalem.birim_fiyat = para(tutarKurus / BigInt(kalem.miktar));
        meta.net_fiyat = { dsf, iskonto: isk };
      } else kalem.iskonto_orani = oran;
    }
  } else {
    if (kdvHucre) kalem.kdv_orani = kdvHucre.deger;
    // Hesabı tutan satır buraya gelmez: hangi hücrenin eksik ya da yanlış olduğu bilinmediğinden miktar alınmaz
    if (toptanci) {
      meta.belirsiz.push('miktar', 'birim_fiyat');
      meta.supheli = true;
      // Sondaki kuruşsuz sayı satır tutarı değil KDV oranıdır
      if (!/[.,]\d{1,2}$/.test(sonHucre.ham) && kalem.tutar !== null) (kalem.tutar = null, meta.belirsiz.push('tutar'));
    }
    meta.atama_belirsiz = true;
  }
  if (kalem.kdv_orani !== null && kalem.tutar !== null) {
    kalem.kdv_tutari = satirMaliyeti(kalem).kdv_tutari;
    meta.hesaplanan.push('kdv_tutari');
  }
  return kalem;
}

const DEVAM_BARKOD_BAS = /^(?:BARKOD(?:\s*NO\.?)?|GTIN|EAN)\s*[:=]\s*([0-9OoIl|S]{8,14})(?=$|\s|[,;|·•-])/i;

function kalemDevamMetadataCoz(satir) {
  let kalan = String(satir || '').trim();
  if (!kalan || (META_SATIR.test(buyukTr(kalan)) && !DEVAM_BARKOD_BAS.test(kalan))) return null;

  let barkod = null;
  let parti_no = null;
  let skt = null;
  let parcaSayisi = 0;

  while (kalan) {
    if (parcaSayisi > 0) {
      const ayirici = kalan.match(DEVAM_AYIRICI_BAS);
      if (!ayirici) return null;
      kalan = kalan.slice(ayirici[0].length);
      if (!kalan) return null;
    }

    const barkodEslesme = kalan.match(DEVAM_BARKOD_BAS);
    if (barkodEslesme) {
      const temizBarkod = barkodTokenMi(barkodEslesme[1]);
      if (!temizBarkod) return null;
      barkod ??= temizBarkod;
      kalan = kalan.slice(barkodEslesme[0].length);
      parcaSayisi++;
      continue;
    }

    const sktEslesme = kalan.match(DEVAM_SKT_BAS);
    if (sktEslesme) {
      skt ??= sktTarihBul(sktEslesme[1]);
      kalan = kalan.slice(sktEslesme[0].length);
      parcaSayisi++;
      continue;
    }

    const partiEslesme = kalan.match(DEVAM_PARTI_BAS);
    if (partiEslesme) {
      parti_no ??= partiEslesme[1];
      kalan = kalan.slice(partiEslesme[0].length);
      parcaSayisi++;
      continue;
    }

    return null;
  }

  return parcaSayisi > 0 ? { barkod, parti_no, skt } : null;
}

// ---- Gürültülü OCR metni (termal fiş fotoğrafı): bulanık etiket, bozuk tutar/tarih, çöp satır ----
const HARF_RE = /[A-Za-zÇĞİÖŞÜçğıöşüÂÎÛâîû]/g;
const harfSayisi = (m) => (String(m || '').match(HARF_RE) || []).length;

function duzenlemeMesafesi(a, b) {
  let onceki = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const simdi = [i];
    for (let j = 1; j <= b.length; j++) {
      simdi[j] = Math.min(onceki[j] + 1, simdi[j - 1] + 1, onceki[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    onceki = simdi;
  }
  return onceki[b.length];
}
// aranan kelimenin metin içinde (önü/arkası serbest) en az kaç düzenlemeyle geçtiği: "SUFORTARANA" ~ "ORTALAMA" = 2
function icindeMesafe(metin, aranan) {
  let onceki = Array.from({ length: metin.length + 1 }, () => 0);
  for (let i = 1; i <= aranan.length; i++) {
    const simdi = [i];
    for (let j = 1; j <= metin.length; j++) {
      simdi[j] = Math.min(onceki[j] + 1, simdi[j - 1] + 1, onceki[j - 1] + (aranan[i - 1] === metin[j - 1] ? 0 : 1));
    }
    onceki = simdi;
  }
  return Math.min(...onceki);
}

// Bozuk biçimli TL tutarı satır sonunda: "1.358, 02", "01.358,02" (baştaki fazla 0), "4.267.32" (son grup 2 hane = kuruş).
// Kuruşsuz sayı (yıl, sıra no, oran) ve uzun rakam dizisi (belge no) tutar sayılmaz.
const BULANIK_TUTAR_SON = /(?<![\d.,])(0?\d{1,3}(?:\s?\.\s?\d{3})+|0?\d{1,7})\s?([.,])\s?(\d{2})\s*(?:TL|TRY|₺)?[\s|]*$/i;
function bulanikTutarSonda(metin) {
  const m = String(metin || '').match(BULANIK_TUTAR_SON);
  if (!m) return null;
  const tam = m[1].replace(/[\s.]/g, '').replace(/^0+(?=\d)/, '');
  const kurus = Number(tam) * 100 + Number(m[3]);
  if (!Number.isSafeInteger(kurus)) return null;
  const binlik = tam.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const yeni = `${binlik},${m[3]}`;
  const ham = m[0].replace(/(?:\s*(?:TL|TRY|₺))?[\s|]*$/i, '').trim();
  return { deger: kurus / 100, ham, yeni, standart: ham === yeni || ham === `${tam},${m[3]}`, index: m.index };
}

// Etiket sözlüğü: Türkçe katlanmış büyük harfle, düzenleme mesafesi sınırıyla eşleşir (Senel→GENEL, Kav→KDV, Tarıfı→TARİHİ)
const BULANIK_ETIKETLER = [
  { kelime: 'GENEL', ad: 'GENEL', tur: 'tutar', esik: 1 },
  { kelime: 'TOPLAM', ad: 'TOPLAM', tur: 'tutar', esik: 1 },
  { kelime: 'KDV', ad: 'KDV', tur: 'tutar', esik: 1, bas: 'K' },
  { kelime: 'TARIHI', ad: 'TARIH', tur: 'tarih', esik: 1 },
  { kelime: 'TARIH', ad: 'TARIH', tur: 'tarih', esik: 1 },
  { kelime: 'VADE', ad: 'VADE', tur: 'tarih', esik: 1, bas: 'V' }
];
function etiketKelimesi(kelime) {
  const k = katla(kelime).replace(/[^A-Z]/g, '');
  if (k.length < 3) return null;
  let en = null;
  for (const e of BULANIK_ETIKETLER) {
    if (Math.abs(k.length - e.kelime.length) > e.esik) continue;
    if (e.bas && k[0] !== e.bas) continue;
    if (e.kelime.length === 3 && k.length !== 3) continue;
    const d = duzenlemeMesafesi(k, e.kelime);
    if (d <= e.esik && (!en || d < en.mesafe)) en = { ...e, mesafe: d };
  }
  return en;
}
const ESNEK_TARIH = /(?<!\d)(\d{1,2})\s*[ .\-/]\s*(\d{1,2})\s*[ .\-/]\s*(\d{4})(?!\d)/;

// Özet/başlık satırını kanonik biçime çevirir: "Senel m 01.358, 02" -> "GENEL 1.358,02", "Vade - 18 03 7027 | ..." ->
// "VADE 18.03.7027 | ...". Değişiklik yoksa null. bulanik: etiket ya da sayı OCR bozukluğuyla düzeltildi mi.
function bulanikSatirCoz(satir) {
  const toks = String(satir || '').split(' ').filter(Boolean);
  let i = 0;
  // Baştaki tek kırıntı ("|", "x", "“") atlanır
  if (toks.length > 1 && (harfSayisi(toks[0]) === 0 ? !/\d/.test(toks[0]) : harfSayisi(toks[0]) <= 2 && !/\d/.test(toks[0])) && !etiketKelimesi(toks[0])) i = 1;
  if (i >= toks.length) return null;
  let etiket = etiketKelimesi(toks[i]);
  let ad;
  let son = i;
  const katli = katla(toks[i]).replace(/[^A-Z]/g, '');
  const sonraki = toks[i + 1] ? etiketKelimesi(toks[i + 1]) : null;
  if (katli.length >= 6 && icindeMesafe(katli, 'ORTALAMA') <= 2 && sonraki?.ad === 'VADE') {
    etiket = { ad: 'ORTALAMA VADE', tur: 'tarih', mesafe: katli === 'ORTALAMA' ? sonraki.mesafe : 1 };
    son = i + 1;
  }
  if (!etiket) return null;
  ad = etiket.ad;
  const kalan = toks.slice(son + 1).join(' ');
  if (etiket.tur === 'tutar') {
    if (ad === 'KDV' && /\b(?:MTR|MATRAH)/i.test(katla(kalan))) return null;
    const t = bulanikTutarSonda(kalan);
    if (!t) return null;
    const ara = kalan.slice(0, t.index);
    if (harfSayisi(ara) > 2 || /\d/.test(ara)) return null;
    const bulanik = etiket.mesafe > 0 || !t.standart;
    if (!bulanik && /^\s*[:=]?\s*$/.test(ara)) return null;
    return { satir: `${ad} ${t.yeni}`, ad, bulanik, tutarDuzeltme: t.standart ? null : { ham: t.ham, yeni: t.yeni } };
  }
  const m = kalan.match(ESNEK_TARIH);
  if (!m) return null;
  const ara = kalan.slice(0, m.index);
  if (harfSayisi(ara) > 2 || /\d/.test(ara)) return null;
  const tarih = `${m[1].padStart(2, '0')}.${m[2].padStart(2, '0')}.${m[3]}`;
  const standart = /^\d{1,2}([./-])\d{1,2}\1\d{4}$/.test(m[0]);
  const bulanik = etiket.mesafe > 0 || !standart;
  if (!bulanik && /^\s*[:=]?\s*$/.test(ara)) return null;
  return { satir: `${ad} ${tarih}${kalan.slice(m.index + m[0].length)}`, ad, bulanik };
}

// Harf/rakam yerine çizgi ve sembol yığını olan satır ("NN : eri — —— — —SOÖO e ALL ———")
function copSatiriMi(satir) {
  const s = String(satir || '').replace(/\s/g, '');
  if (s.length < 4) return false;
  const sembol = (s.match(/[^A-Za-zÇĞİÖŞÜçğıöşü0-9.,%]/g) || []).length;
  return sembol / s.length > 0.3;
}

// Ürün adı makul mü: yeterli harf, düşük sembol oranı, büyük harfli kelimeler ve doz/form belirteci (gürültülü metinde)
const FORM_KELIMELERI = new Set([
  'TABLET', 'TB', 'TBL', 'TAB', 'FILM', 'KAPSUL', 'KAP', 'KPS', 'KREM', 'JEL', 'POMAD', 'MERHEM', 'SURUP', 'SUSP', 'DAMLA', 'SPREY',
  'ENJ', 'INF', 'AMP', 'AMPUL', 'FLAKON', 'FLK', 'COZ', 'COZELTI', 'TOZ', 'SASE', 'OVUL', 'SUPP', 'FITIL', 'LOSYON', 'SOL', 'EFF',
  'EFERVESAN', 'GARGARA', 'DRAJE', 'ORAL', 'IV', 'IM', 'MG', 'MCG', 'ML', 'GR', 'IU', 'FTB', 'KTB', 'ENJEKTABL', 'GOZ', 'BURUN'
]);
function urunAdiMakulMu(ad) {
  const s = String(ad || '').trim();
  const harf = harfSayisi(s);
  if (harf < 4 || TARIH_ADAYI.test(s) || /\d{9,}/.test(s)) return false;
  const bosluksuz = s.replace(/\s/g, '');
  const sembol = (bosluksuz.match(/[^A-Za-zÇĞİÖŞÜçğıöşü0-9.,%/+\-()']/g) || []).length;
  if (sembol / bosluksuz.length > 0.15) return false;
  let buyukKelime = 0;
  let buyukHarf = 0;
  let form = false;
  for (const k of s.split(/\s+/)) {
    const h = harfSayisi(k);
    if (h >= 3 && k === buyukTr(k)) {
      buyukKelime++;
      buyukHarf += h;
    }
    const parcalar = katla(k).split('/').map((p) => p.replace(/[^A-Z0-9]/g, ''));
    if (parcalar.some((p) => FORM_KELIMELERI.has(p) || /^\d+(?:[.,]\d+)?[A-Z]{0,3}\d?$/.test(p) && /\d/.test(p))) form = true;
  }
  return buyukKelime >= 1 && (buyukKelime >= 2 || form) && buyukHarf / harf >= 0.6;
}

// İki satırlı kalemin gürültülü sayı satırı: "EEG İN   10| 4.267.32" -> [%10, 4.267,32]. Önde kısa harf kırıntısı olabilir.
function gurultuluSayiSatiri(satir) {
  const s = String(satir || '');
  if (!s || TARIH_ADAYI.test(s) || /\d{9,}/.test(s) || ozetSatiriMi(s) || META_SATIR.test(buyukTr(s))) return null;
  const t = bulanikTutarSonda(s);
  if (!t) return null;
  const once = s.slice(0, t.index);
  if (harfSayisi(once) > 8) return null;
  const sayilar = once.match(/\d+(?:[.,]\d+)?/g) || [];
  if (sayilar.length > 2) return null;
  const hucreler = [];
  const oran = sayilar[sayilar.length - 1];
  if (oran && /^\d{1,2}$/.test(oran) && KDV_ORANLARI.has(Number(oran)) && Number(oran) > 0) hucreler.push({ ham: `%${oran}`, yuzde: true, deger: Number(oran) });
  hucreler.push({ ham: t.yeni, deger: t.deger });
  return { hucreler, duzeltme: t.standart ? null : { alan: 'tutar', ham: t.ham, yeni: t.yeni } };
}
const BIRIM_KISALTMA = new Set(['ML', 'MG', 'GR', 'IU', 'KG', 'LT', 'CC', 'AD', 'KT', 'G']);
function adKuyrukTemizle(ad) {
  const toks = String(ad || '').split(/\s+/).filter(Boolean);
  while (toks.length > 1) {
    const son = toks[toks.length - 1];
    const k = katla(son).replace(/[^A-Z0-9]/g, '');
    if (!/\d/.test(son) && (harfSayisi(son) <= 2 || k.length === 0) && !BIRIM_KISALTMA.has(k)) toks.pop();
    else break;
  }
  return toks.join(' ');
}

// Tarih makul aralıkta değilse tek rakamlık OCR karışıklıklarıyla (7↔2, 1↔7, 0↔8, 5↔6, 3↔8) tek makul aday aranır.
const RAKAM_KARISIKLIGI = { 7: ['2', '1'], 2: ['7'], 1: ['7'], 0: ['8'], 8: ['0', '3'], 5: ['6'], 6: ['5'], 3: ['8'] };
function gunEkleIso(iso, gun) {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + gun);
  return t.toISOString().slice(0, 10);
}
function tarihOnar(iso, alt, ust) {
  if (!iso) return null;
  if (iso >= alt && iso <= ust) return { iso };
  const [y, a, g] = iso.split('-');
  const rakamlar = `${g}${a}${y}`;
  const adaylar = new Set();
  for (let p = 0; p < rakamlar.length; p++) {
    for (const yeni of RAKAM_KARISIKLIGI[rakamlar[p]] || []) {
      const r = rakamlar.slice(0, p) + yeni + rakamlar.slice(p + 1);
      const aday = `${r.slice(4)}-${r.slice(2, 4)}-${r.slice(0, 2)}`;
      if (gecerliGun(aday) && aday >= alt && aday <= ust) adaylar.add(aday);
    }
  }
  return adaylar.size === 1 ? { iso: [...adaylar][0], duzeltildi: true, ham: iso } : { iso: null, reddedildi: true, ham: iso };
}

// Gürültülü metinde KDV hariç toplam + KDV ≈ genel toplam ve kalem toplamı ≈ KDV hariç toplam denetimi.
// Tutarsız takımda doğrulanamayan değerler boş bırakılır ve uyarı yazılır; değer uydurulmaz.
function tutarlilikDenetle(baslik, kalemler, ciplakToplam) {
  const uyarilar = [];
  const bosaltilan = [];
  const kr = (n) => (n === null || n === undefined ? null : Math.round(Number(n) * 100));
  const yakin = (a, b) => Math.abs(a - b) <= 2;
  const T = kr(baslik.kdv_haric ?? ciplakToplam);
  const K = kr(baslik.kdv);
  const G = kr(baslik.toplam);
  const S = kalemler.length && kalemler.every((k) => k.tutar !== null && k.tutar !== undefined) ? kalemler.reduce((t, k) => t + kr(k.tutar), 0) : null;
  const oranlar = [...new Set(kalemler.map((k) => k.kdv_orani).filter((o) => o !== null && o !== undefined))];
  if (T !== null && K !== null && G !== null && !yakin(T + K, G)) {
    const tOk = S !== null && yakin(S, T);
    const kOk = tOk && oranlar.length === 1 && yakin(Math.round((T * oranlar[0]) / 100), K);
    const bos = tOk ? (kOk ? ['toplam'] : ['kdv', 'toplam']) : ['kdv_haric', 'kdv', 'toplam'];
    // Kalem toplamıyla doğrulanan yalın "Toplam" KDV hariç toplam olarak alınır
    if (tOk && (baslik.kdv_haric === null || baslik.kdv_haric === undefined)) baslik.kdv_haric = T / 100;
    for (const alan of bos) if (baslik[alan] !== null && baslik[alan] !== undefined) (baslik[alan] = null, bosaltilan.push(alan));
    uyarilar.push(`Okunan toplamlar birbirini tutmuyor (toplam ${lira(T / 100)} + KDV ${lira(K / 100)} ≠ genel ${lira(G / 100)}); doğrulanamayan alanlar boş bırakıldı, belgeyle kontrol edin.`);
    return { uyarilar, bosaltilan };
  }
  if (T !== null && S !== null && !yakin(S, T) && (K === null || G === null || yakin(T + K, G))) {
    if (kalemler.length === 1) {
      const k = kalemler[0];
      uyarilar.push(`Kalem tutarı (${lira(k.tutar)}) belge toplamıyla (${lira(T / 100)}) tutmuyor; tutar boş bırakıldı, belgeyle kontrol edin.`);
      k.tutar = null;
      if (k._meta.hesaplanan.includes('kdv_tutari')) k.kdv_tutari = null;
      k._meta.belirsiz.push('tutar');
    } else {
      uyarilar.push(`Kalemlerin toplamı (${lira(S / 100)}) belge toplamıyla (${lira(T / 100)}) tutmuyor; kalemleri belgeyle kontrol edin.`);
    }
  }
  return { uyarilar, bosaltilan };
}

// Tablo başlığında "Vade" sütunu (vade tarihi değil) varsa, başlıktan sonraki her satırda ilk tutardan sonra gelen,
// yüzde işareti ve ayraç taşımayan tek tam sayı (1-365) o satırın vade günüdür. Sayı satırdan çıkarılır (KDV tutarı ya
// da miktar sanılmasın); birden çok aday varsa satıra dokunulmaz. Dönüş: satır sırası -> vade günü.
const HARF_DISI = '(?<![A-ZÇĞİÖŞÜ])';
const VADE_SUTUNU = new RegExp(`${HARF_DISI}VADE(?![A-ZÇĞİÖŞÜ])(?!\\s*TAR)`);
const TABLO_BASLIGI = new RegExp(`${HARF_DISI}(?:SIRA|ÜRÜN|MAL\\s*H[İI]ZMET|M[İI]KTAR|BARKOD)(?![A-ZÇĞİÖŞÜ])`);
function vadeSutunuAyikla(cozum, haric = new Set()) {
  const gunler = new Map();
  const baslikI = cozum.findIndex((s) => s && VADE_SUTUNU.test(buyukTr(s)) && TABLO_BASLIGI.test(buyukTr(s)));
  if (baslikI < 0) return gunler;
  for (let i = baslikI + 1; i < cozum.length; i++) {
    if (haric.has(i)) continue;
    const s = cozum[i];
    if (!s) continue;
    const ilk = s.search(/\d[.,]\d{2}(?!\d)/);
    if (ilk < 0) continue;
    const adaylar = [...s.slice(ilk).matchAll(/(?<=\s)(\d{1,3})(?=\s|$)/g)].filter((m) => Number(m[1]) >= 1 && Number(m[1]) <= 365);
    if (adaylar.length !== 1) continue;
    const yer = ilk + adaylar[0].index;
    gunler.set(i, Number(adaylar[0][1]));
    cozum[i] = `${s.slice(0, yer)}${s.slice(yer + adaylar[0][1].length)}`.replace(/\s{2,}/g, ' ').trim();
  }
  return gunler;
}

// Başlık sırası korunur. OCR boş MF/iskonto hücrelerini düşürdüğünde yalnız bu iki
// sütunda boşluk denenir; aday hem net fiyatla hem yazılı Tutar ile doğrulanır.
function kalemSutunlari(satir) {
  const k = katla(satir);
  const sade = k.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^URUN ADET FIYAT KDV TUTAR$/.test(sade)) return ['miktar', 'birim_fiyat', 'kdv_orani', 'tutar'];
  if (/^(?:ACIKLAMA|URUN(?: ADI)?) (?:ADET|MIKTAR) KDV DAHIL BIRIM KDV%? KDV DAHIL TUTAR$/.test(sade)) {
    return ['miktar', 'birim_dahil', 'kdv_orani', 'tutar_dahil'];
  }
  if (/^URUN(?: ADI)? MIKTAR ESKI FIYAT YENI FIYAT FARK KDV%? TUTAR$/.test(sade)) {
    return ['miktar', 'eski_fiyat', 'yeni_fiyat', 'birim_fiyat', 'kdv_orani', 'tutar'];
  }
  const desen = /URUN\s+ADI|\bURUN\b|MIKTAR|\bM[FE]\b|BIRIM\s+FIYAT|ISK\.?\s*%|KDV\s*%|NET\s+FIYAT|\bTUTAR\b|\bPSF\b/g;
  const adlar = { URUN: 'urun_adi', 'URUN ADI': 'urun_adi', MIKTAR: 'miktar', MF: 'mf', ME: 'mf', 'BIRIM FIYAT': 'birim_fiyat', ISK: 'iskonto_orani', KDV: 'kdv_orani', 'NET FIYAT': 'net', TUTAR: 'tutar', PSF: 'psf' };
  const sutunlar = [...k.matchAll(desen)].map((m) => adlar[m[0].replace(/[.%]/g, '').replace(/\s+/g, ' ').trim()]);
  if (sutunlar[0] !== 'urun_adi' || !['miktar', 'birim_fiyat', 'kdv_orani'].every((a) => sutunlar.includes(a)) || !(sutunlar.includes('net') || sutunlar.includes('tutar'))) return null;
  // Barkod/birim/vergi tutarı gibi ek sütunları olan eski tablolar kendi çözümleyicisinde kalır.
  if (!sutunlar.includes('net') && k.replace(desen, '').replace(/\bSIRA\b|^\s*(?:RAF\s+)?YER[I1L]\b|[\s|:.-]/g, '')) return null;
  if (new Set(sutunlar).size !== sutunlar.length || sutunlar.includes(undefined)) return null;
  return sutunlar.slice(1);
}

const kurusYakin = (a, b) => {
  const x = kurus(a), y = kurus(b);
  return x !== null && y !== null && x - y <= 2n && y - x <= 2n;
};
// Açık para simgesi kesindir. OCR'ın simge yerine okuduğu t/Ł/£/ξ/6/7 ise
// yalnız satır veya belge hesabıyla doğrulanan alternatif okuma olabilir.
function acikParaSimgesiniAyir(satir) {
  return satir.replace(/(?:₺|\bTL)\s*(?=-?\d[\d.,]*[.,]\d{2}(?!\d))/gi, '');
}
function paraOnEkAdaylari(ham) {
  const adaylar = [];
  if (/^-?\d[\d.,]*[.,]\d{2}$/.test(ham) && sayiCoz(ham) !== null) adaylar.push({ ham, yeni: ham, deger: sayiCoz(ham), degisim: 0 });
  const m = ham.match(/^(-?)[tŁł£ξ67](\d[\d.,]*[.,]\d{2})$/i);
  if (m && sayiCoz(m[1] + m[2]) !== null) adaylar.push({ ham, yeni: m[1] + m[2], deger: sayiCoz(m[1] + m[2]), degisim: 1 });
  return adaylar;
}
function baslikliKalemCoz(satir, sutunlar) {
  return paraOnEkliKalemCoz(satir, (s) => baslikliKalemTekCoz(s, sutunlar), sutunlar.length);
}
function paraOnEkliKalemCoz(satir, coz, sutunSayisi) {
  const dogrudan = coz(satir);
  if (dogrudan) return dogrudan;
  const toks = satir.split(/\s+/);
  let adaylar = [{ toks: [], duzeltmeler: [] }];
  for (const [i, tok] of toks.entries()) {
    // Yalnız tablonun sağdaki hücreleri; ürün adı, doz, miktar ve yüzdeye dokunma.
    const secimler = i >= toks.length - sutunSayisi && /[.,]\d{2}$/.test(tok) ? paraOnEkAdaylari(tok) : [];
    const olasiliklar = secimler.length ? secimler : [{ yeni: tok, degisim: 0 }];
    adaylar = adaylar.flatMap((a) => olasiliklar.map((p) => ({ toks: [...a.toks, p.yeni], duzeltmeler: p.degisim ? [...a.duzeltmeler, p] : a.duzeltmeler })));
    if (adaylar.length > 128) return null;
  }
  const gecerli = adaylar.filter((a) => a.duzeltmeler.length).flatMap((a) => {
    const k = coz(a.toks.join(' '));
    return k ? [{ k, duzeltmeler: a.duzeltmeler }] : [];
  }).sort((a, b) => a.duzeltmeler.length - b.duzeltmeler.length);
  if (!gecerli.length || gecerli[1]?.duzeltmeler.length === gecerli[0].duzeltmeler.length) return null;
  const { k, duzeltmeler } = gecerli[0];
  for (const d of duzeltmeler) for (const alan of ['birim_fiyat', 'tutar', 'psf', 'net']) {
    if (k[alan] === d.deger) k._meta.duzeltilen.push({ alan, ham: d.ham, yeni: d.yeni });
  }
  return k;
}
function baslikliKalemTekCoz(satir, sutunlar) {
  // Yalnız tutara bitişik döviz son ekini ayır; adın içindeki kodlara dokunma.
  const parcalar = satir.replace(/(\d[.,]\d{2})\s*(?:EUR|USD|€|\$)(?=\s|$)/gi, '$1').replace(/\|/g, ' ').trim().split(/\s+/);
  const adaylar = [];
  for (const bosMf of sutunlar.includes('mf') ? [false, true] : [false]) {
    for (const bosIskonto of sutunlar.includes('iskonto_orani') ? [false, true] : [false]) {
      const dolu = sutunlar.filter((a) => !(bosMf && a === 'mf') && !(bosIskonto && a === 'iskonto_orani'));
      const bas = parcalar.length - dolu.length;
      if (bas < 1) continue;
      const ad = parcalar.slice(0, bas).join(' ');
      if (!/[A-ZÇĞİÖŞÜa-zçğıöşü]{3}/.test(ad)) continue;
      const k = { urun_adi: ad, mf: 0, iskonto_orani: null, tutar: null, psf: null };
      const meta = { belirsiz: [], duzeltilen: [], hesaplanan: [], mf_dustu: bosMf, hucre_dustu: bosMf || bosIskonto };
      let gecerli = true;
      dolu.forEach((alan, j) => {
        const ham = parcalar[bas + j];
        // t0/TO yalnız KDV sütununda 10 olabilir; diğer hücrelerde harf kabul edilmez.
        const duz = alan === 'kdv_orani' && /^(?:t0|to)$/i.test(ham) ? '10' : ham.replace(/^%|%$/g, '');
        const n = /^\d+(?:[.,]\d+)*$/.test(duz) ? sayiCoz(duz) : null;
        if (n === null) gecerli = false;
        k[alan] = n;
        if (ham !== duz && !ham.startsWith('%')) meta.duzeltilen.push({ alan, ham, yeni: duz });
      });
      if (!gecerli || !(k.miktar > 0) || (k.mf !== null && !Number.isInteger(k.mf)) || !KDV_ORANLARI.has(k.kdv_orani) || !(k.iskonto_orani === null || k.iskonto_orani >= 0 && k.iskonto_orani <= 100)) continue;
      if (sutunlar.includes('birim_dahil')) {
        if (!kurusYakin(satirMaliyeti({ miktar: k.miktar, birim_fiyat: k.birim_dahil }).hesaplanan_tutar, k.tutar_dahil)) continue;
        // AI şemasıyla aynı sözleşme: birim ve satır tutarı KDV hariçtir. %0 da geçerlidir.
        const bolen = BigInt(100 + k.kdv_orani);
        const haric = (deger) => para((kurus(deger) * 100n + bolen / 2n) / bolen);
        k.birim_fiyat = haric(k.birim_dahil);
        k.tutar = haric(k.tutar_dahil);
        k.kdv_tutari = para(kurus(k.tutar_dahil) - kurus(k.tutar));
        meta.kdv_dahil = { birim_fiyat: k.birim_dahil, tutar: k.tutar_dahil };
        meta.hesaplanan.push('birim_fiyat', 'tutar');
        delete k.birim_dahil;
        delete k.tutar_dahil;
      }
      if (sutunlar.includes('eski_fiyat') && kurus(k.yeni_fiyat) - kurus(k.eski_fiyat) !== kurus(k.birim_fiyat)) continue;
      const net = satirMaliyeti({ miktar: 1, birim_fiyat: k.birim_fiyat, iskonto_orani: k.iskonto_orani }).hesaplanan_tutar;
      if (sutunlar.includes('net') && !kurusYakin(net, k.net)) continue;
      // Bazı belgeler net birimi önce kuruşa yuvarlar, bazıları satırı bir kez yuvarlar.
      if (k.tutar !== null && !sutunlar.includes('birim_dahil')) {
        const satir = satirMaliyeti(k).hesaplanan_tutar;
        const netten = sutunlar.includes('net') ? satirMaliyeti({ miktar: k.miktar, birim_fiyat: k.net }).hesaplanan_tutar : null;
        if (!kurusYakin(satir, k.tutar) && !kurusYakin(netten, k.tutar)) continue;
      }
      delete k.net;
      k.kdv_tutari ??= k.tutar === null ? null : satirMaliyeti(k).kdv_tutari;
      if (k.kdv_tutari !== null) meta.hesaplanan.push('kdv_tutari');
      k._meta = meta;
      adaylar.push(k);
    }
  }
  // Birden çok geçerli sütun ataması varsa tahmin etme.
  return adaylar.length === 1 ? adaylar[0] : null;
}

function belgeParaOnEkleriniCoz(baslik, satirlar, dolu, kalemler) {
  const alanlar = ['kdv_haric', 'kdv', 'toplam', 'iskonto'];
  const secimler = Object.fromEntries(alanlar.map((a) => [a, []]));
  for (const [i, s] of satirlar.entries()) {
    const k = katla(s);
    const alan = /^(?:KDV|KY)\s+HARIC\s*:/.test(k) ? 'kdv_haric'
      : /^KDV\s*:/.test(k) ? 'kdv'
        : /^ISKONTO\s*[:=]?\s*-?\S+$/.test(k) ? 'iskonto'
          : /^(?:[A-Z ]+ )?TOPLAM\s*:/.test(k) && !/\b(?:ARA|GENEL|KDV|FATURA)\s+TOPLAM/.test(k) ? 'toplam' : null;
    if (!alan) continue;
    const ham = s.match(/(?:^|[\s:=])(-?\S+[.,]\d{2})$/)?.[1];
    if (!ham) continue;
    for (const a of paraOnEkAdaylari(ham)) secimler[alan].push({ ...a, deger: alan === 'iskonto' ? Math.abs(a.deger) : a.deger, i: dolu.indexOf(i) });
  }
  for (const alan of alanlar) {
    if (!secimler[alan].length && baslik[alan] !== null) secimler[alan].push({ deger: baslik[alan], degisim: 0, i: baslik._yer[alan]?.i });
  }
  if (alanlar.some((a) => secimler[a].length > 16)) return;
  const tekSec = (adaylar) => {
    if (!adaylar.length) return null;
    const dogrudan = adaylar.filter((a) => a.puan === 0);
    const en = dogrudan.length ? dogrudan : adaylar;
    return new Set(en.map((a) => JSON.stringify(a.degerler.map((d) => d.deger)))).size === 1 ? en[0] : null;
  };
  const uygula = (alan, a) => {
    if (!a || a.i === undefined || a.i < 0) return;
    baslik[alan] = a.deger;
    baslik._yer[alan] = { ...baslik._yer[alan], i: a.i, paraOnEki: a.degisim ? a.ham : null };
  };
  const brut = kalemler.length && kalemler.every((k) => k.miktar !== null && k.birim_fiyat !== null && k.tutar !== null)
    ? kalemler.reduce((t, k) => t + kurus(k.tutar), 0n) : null;
  const indirimler = secimler.iskonto.length ? secimler.iskonto : [{ deger: 0, degisim: 0 }];
  let uc = [];
  for (const h of secimler.kdv_haric) for (const v of secimler.kdv) for (const t of secimler.toplam) {
    if (kurusYakin(para(kurus(h.deger) + kurus(v.deger)), t.deger)) uc.push({ degerler: [h, v, t], puan: h.degisim + v.degisim + t.degisim });
  }
  if (brut !== null) {
    const kalemleDogrulanan = uc.filter((a) => indirimler.some((d) => kurusYakin(para(brut - kurus(d.deger)), a.degerler[0].deger)));
    if (kalemleDogrulanan.length) uc = kalemleDogrulanan;
  }
  const takim = tekSec(uc);
  if (takim) ['kdv_haric', 'kdv', 'toplam'].forEach((alan, i) => uygula(alan, takim.degerler[i]));
  // Toplam satırı fotoğrafta okunmasa da matrah ve belge indirimi, tam okunan
  // kalemlerin toplamıyla doğrulanabilir. Eksik belge toplamı hesapla doldurulmaz.
  if (brut !== null) {
    const ikili = [];
    for (const h of secimler.kdv_haric) for (const d of indirimler) {
      if (takim && h.deger !== baslik.kdv_haric) continue;
      if (kurusYakin(para(brut - kurus(d.deger)), h.deger)) ikili.push({ degerler: [h, d], puan: h.degisim + d.degisim });
    }
    const cift = tekSec(ikili);
    if (cift) ['kdv_haric', 'iskonto'].forEach((alan, i) => uygula(alan, cift.degerler[i]));
  }
}

// Geniş depo tablosu: ad, miktar, [MF], PSF, depocu fiyatı, 0-4 iskonto yüzdesi, net birim, KDV'siz tutar, KDV %, vade.
// Boş hücreler OCR'da düşer; adet ile MF'yi net birim × adet = tutar hesabı ayırır. Dönüş: null (satır bu biçimde değil),
// { kalem, vade } ya da hesabı tutmayan satırda { kalem: şüpheli, vade }.
const genisPara = (tok) => {
  const m = String(tok).match(/^(\d{1,3}(?:[.,]\d{3})*|\d+)[.,](\d{2})$/);
  return m ? sayiCoz(`${m[1].replace(/[.,]/g, '')},${m[2]}`) : null;
};
const SATIR_SONU_TARIHI = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/;
const BOZUK_SON_TARIH = /^(?=.*[./-])\d{1,4}[./-]?\d{0,4}[./-]?\d{0,4}$/;
function sonTarihiAyir(satir) {
  const toks = satir.replace(/\|/g, ' ').replace(/(\d{1,2})\s*([./-])\s*(\d{1,2})\s*\2\s*(\d{2}|\d{4})$/, '$1$2$3$2$4').trim().split(/\s+/);
  const v = toks[toks.length - 1].match(SATIR_SONU_TARIHI);
  if (!v) {
    if (toks.length > 3 && BOZUK_SON_TARIH.test(toks[toks.length - 1]) && genisPara(toks[toks.length - 1]) === null) toks.pop();
    return { toks, vade: null };
  }
  toks.pop();
  const iso = `${v[3].length === 2 ? '20' : ''}${v[3]}-${v[2].padStart(2, '0')}-${v[1].padStart(2, '0')}`;
  return { toks, vade: gecerliGun(iso) ? iso : null };
}
function genisDepoSatiri(satir) {
  const { toks, vade } = sonTarihiAyir(satir);
  const son1 = () => toks[toks.length - 1] || '';
  const oku = (desen, deger) => (desen.test(son1()) ? deger(toks.pop()) : null);
  let kdv = oku(/^%?\d{1,2}%?$/, (t) => Number(t.replace(/%/g, '')));
  // KDV hücresi okunamadıysa satır kalır, oran boş bırakılır
  if (!KDV_ORANLARI.has(kdv)) kdv = null;
  if (kdv === null && genisPara(son1()) === null) toks.pop();
  const [tutar, net] = [genisPara(toks.pop()), genisPara(toks.pop())];
  if (tutar === null || net === null) return null;
  const yuzdeler = [];
  while (yuzdeler.length < 4 && toks.length > 4 && /^%?\d{1,3}(?:[.,]\d{1,2})?%?$/.test(son1()) && sayiCoz(son1()) <= 100
    && toks.slice(0, -1).filter((x) => genisPara(x) !== null).length >= 2) yuzdeler.unshift(sayiCoz(toks.pop()));
  const depocu = genisPara(toks.pop());
  const psfHam = toks.pop() || '';
  const psf = genisPara(psfHam);
  if (depocu === null || (psf === null && !SH.paraMi(psfHam))) return null;
  const tam = (x) => (/^\d{1,5}$/.test(x || '') ? Number(x) : null);
  const tutuyor = (q) => q > 0 && kurusYakin(satirMaliyeti({ miktar: q, birim_fiyat: net }).hesaplanan_tutar, tutar);
  const meta = { belirsiz: [], duzeltilen: [], hesaplanan: [], net_fiyat: { dsf: depocu, iskonto: yuzdeler } };
  if (psf === null) meta.belirsiz.push('psf');
  if (kdv === null) meta.belirsiz.push('kdv_orani');
  // İlk yüzde kurum iskontosudur; tek yüzde varsa hangi sütun olduğu yalnız depocu fiyatı × yüzde = net ise bellidir
  const tekYuzde = yuzdeler.length === 1 && kurusYakin(satirMaliyeti({ miktar: 1, birim_fiyat: depocu, iskonto_orani: yuzdeler[0] }).hesaplanan_tutar, net);
  const kurumIskontosu = yuzdeler.length > 1 || tekYuzde ? yuzdeler[0] : null;
  const kalem = { _meta: meta, urun_adi: '', barkod: null, miktar: null, mf: null, birim: null, birim_fiyat: net, psf,
    iskonto_orani: kurumIskontosu, kdv_orani: kdv, kdv_tutari: null, tutar, parti_no: null, skt: null };
  const hesap = SH.tekAdet(net, tutar);
  // Rakam yerine harf okunan adet ("I", "l", "1O") yalnız hesap aynı sayıyı veriyorsa adettir
  if (tam(son1()) === null && hesap && /^(?=.*[\dIİıil|Tt])[\dIİıil|TtOo]{1,3}$/.test(son1()) && Number(SH.rakamlastir(son1()).yeni) === hesap) {
    meta.duzeltilen.push({ alan: 'miktar', ham: toks.pop(), yeni: String(hesap) });
    toks.push(String(hesap));
  }
  const izler = [];
  while (toks.length > 1 && SH.adetIzi(son1())) izler.unshift(toks.pop());
  const [son, once] = [tam(son1()), tam(toks[toks.length - 2])];
  let adet = null;
  if (izler.length) {
    // Tutan sayı adettir, iz mal fazlası hücresinde kalmış olabilir; yoksa adet hücresi okunamamıştır
    if (son !== null && tutuyor(son)) (adet = son, toks.pop());
  } else if (son !== null && toks.length > 2 && SH.adetIzi(toks[toks.length - 2])) {
    // "↑ 2": adet okunamamış, 2 mal fazlası; hesap da 2 veriyorsa hangisi olduğu bilinmez
    toks.pop();
    while (toks.length > 1 && SH.adetIzi(son1())) izler.unshift(toks.pop());
    if (tutuyor(son)) adet = son;
    else kalem.mf = son;
  } else if (son !== null) {
    // "5 5": MF mi adın son sayısı mı bilinmez
    const mfli = once !== null && tutuyor(once);
    adet = mfli ? once : tutuyor(son) ? son : null;
    // Hesap tutmuyorsa tek sayı mal fazlası da olabilir
    kalem.mf = mfli ? (tutuyor(son) ? null : son) : adet === null ? null : 0;
    toks.splice(mfli ? -2 : -1);
  }
  if (adet === null && (izler.length || son === null) && hesap && izler.slice(0, 1).every((x) => SH.izeUyar(x, hesap))) {
    adet = hesap;
    meta.adet_hesap = true;
  }
  kalem.miktar = adet;
  kalem.urun_adi = toks.join(' ');
  if (!/\p{L}{3}/u.test(kalem.urun_adi)) return null;
  if (adet === null) {
    kalem.birim_fiyat = null;
    meta.belirsiz.push('miktar', 'birim_fiyat');
    meta.supheli = true;
  }
  if (kalem.mf === null) meta.belirsiz.push('mf');
  if (kdv !== null) {
    kalem.kdv_tutari = satirMaliyeti({ tutar, kdv_orani: kdv }).kdv_tutari;
    meta.hesaplanan.push('kdv_tutari');
  }
  return { kalem, vade };
}

// Sütunları çözülemeyen ama ürün adı ve en az iki para hücresi (ya da biri para olan üç sayı) taşıyan tablo satırı: ad kalır, bütün sayılar boş bırakılır
function adFiyatSatiri(satir) {
  if (ozetSatiriMi(satir) || META_SATIR.test(buyukTr(satir)) || devirSatiriMi(satir) || ALICI_SATIR.test(buyukTr(satir)) || UNVAN_DEGIL.test(buyukTr(satir))) return null;
  const { toks } = sonTarihiAyir(hucreParcalari(satir).join(' '));
  let ad = toks.length - 1;
  while (ad >= 0 && (birimCoz(toks[ad]) || !/\p{L}{3}/u.test(toks[ad]))) ad--;
  if (ad < 0) return null;
  const paraHucresi = (t) => SH.paraMi(t) && /\d/.test(t);
  const fiyatli = (j) => j >= 0 && (toks.slice(j).filter(paraHucresi).length >= 2 || toks.slice(j).filter((t) => SH.hucreMi(t) && /\d/.test(t)).length >= 3);
  let para1 = toks.findIndex((t, j) => j > ad && paraHucresi(t));
  if (!fiyatli(para1)) {
    // Sayıların arkasında tek bir sözcük kalmış olabilir ("... 60,00 foo")
    const sozcukler = toks.flatMap((t, j) => (/\p{L}{3}/u.test(t) && !birimCoz(t) ? [j] : []));
    ad = sozcukler[sozcukler.length - 2] ?? -1;
    para1 = ad < 0 ? -1 : toks.findIndex((t, j) => j > ad && paraHucresi(t));
    if (!fiyatli(para1) || para1 > sozcukler[sozcukler.length - 1]) return null;
  }
  let son = para1;
  while (son > ad + 1 && ((SH.hucreMi(toks[son - 1]) && /\d/.test(toks[son - 1])) || SH.adetIzi(toks[son - 1]))) son--;
  return bosKalem(toks.slice(0, son).join(' '));
}
// Geçerli barkodu ve adı olan tablo satırı, hiçbir sayısı okunmasa da listede kalır
function barkodluBosKalem(satir) {
  const toks = hucreParcalari(satir);
  const b = toks.findIndex((t) => /^\d{13,14}$/.test(t) && gtinGecerli(t));
  if (b < 1) return null;
  const ad = toks.slice(0, b).join(' ');
  return /\p{L}{3}/u.test(ad) ? { ...bosKalem(ad), barkod: toks[b] } : null;
}
const bosKalem = (urun_adi) => ({
  _meta: { belirsiz: ['miktar', 'birim_fiyat', 'kdv_orani', 'tutar'], duzeltilen: [], hesaplanan: [], supheli: true },
  urun_adi, barkod: null, miktar: null, mf: null, birim: null, birim_fiyat: null, psf: null, iskonto_orani: null, kdv_orani: null, kdv_tutari: null, tutar: null, parti_no: null, skt: null
});

// A4 sütunları yalnız tanınan tablo başlığından sonra çözülür. Ürün adındaki doz,
// yüzde ve hacim rakamları sağdan eşlenen sütunlara karışmaz.
function a4KalemleriniCoz(satirlar) {
  const kalemler = new Map();
  const hesaplananTutarlar = new Set();
  const gunler = new Map();
  const tarihler = new Map();
  const baslikli = new Set();
  const devamlar = new Map();
  let sutunlar = null;
  let sonKalem = null;
  let onAd = null;
  let bitti = false; // özet başladı: sonrasındaki sayılı satır kalem sayılmaz
  const okunamayan = [];
  let tip = null;
  let tabloBas = null;
  let ozetGecti = false; // tip 1-3: tablo altı özet başladı
  const para = '(\\d+(?:\\.\\d{3})*,\\d{2}|\\d+\\.\\d{2})';
  const desen1 = new RegExp(`^(.+?)\\s+(\\d+)\\s+${para}\\s+(?:(\\d+)\\s+)?(\\d+)\\s+${para}\\s+(0|1|10|20)\\s+(\\d[\\d.,]*)$`);
  // Aynı satırlar, adet hücresi iz ya da boş
  const iz = '(?:\\s+([^\\p{L}\\d\\s%]+))?';
  const desen1Adetsiz = new RegExp(`^(.+?)${iz}\\s+${para}\\s+(?:(\\d+)\\s+)?(\\d+)\\s+${para}\\s+(0|1|10|20)\\s+(\\d[\\d.,]*[.,]\\d{2})$`, 'u');
  const desen3Adetsiz = new RegExp(`^(.+?)\\s+${para}\\s+(\\d+)\\s+%\\d+\\s+${para}\\s+(0|1|10|20)\\s+\\d+\\s+${para}${iz}\\s+${para}$`, 'u');
  const desen3 = new RegExp(`^(.+?)\\s+${para}\\s+(\\d+)\\s+%\\d+\\s+${para}\\s+(0|1|10|20)\\s+\\d+\\s+${para}\\s+(\\d+)\\s+${para}$`);
  for (let i = 0; i < satirlar.length; i++) {
    const s = satirlar[i];
    const k = katla(s);
    const duzBaslik = SH.baslikDuzelt(s);
    // Ham başlıkta tanınmadan atlanan sütun ("lsk.%") düzeltilmiş başlıkta varsa ve diğer sütunların sırası aynıysa tam liste alınır
    const hamSutunlar = kalemSutunlari(s);
    const duzSutunlar = duzBaslik && kalemSutunlari(duzBaslik.replace(SH.SIRA_BASI, '').trim());
    const tamSutunlar = hamSutunlar && duzSutunlar && duzSutunlar.length > hamSutunlar.length
      && duzSutunlar.filter((a) => hamSutunlar.includes(a)).join() === hamSutunlar.join();
    const yeniSutunlar = tamSutunlar ? duzSutunlar : hamSutunlar || duzSutunlar;
    if (yeniSutunlar) {
      sutunlar = yeniSutunlar; tabloBas ??= i; sonKalem = null; onAd = null; bitti = false;
      baslikli.add(i);
      continue;
    }
    if (sutunlar) {
      baslikli.add(i);
      if (!s || ozetSatiriMi(s) || /^-{2,}\s*SAYFA/.test(k)) {
        if (s && ozetSatiriMi(s) && !devirSatiriMi(s) && !bilgiSatiriMi(s)) bitti = true;
        sonKalem = null; onAd = null; continue;
      }
      // KDV dahil ve fiyat farkı tablolarının kendi hesabı vardır; hesap çözücüsü yalnız olağan sütunlara bakar
      const olagan = !sutunlar.includes('birim_dahil') && !sutunlar.includes('eski_fiyat');
      // "|" hem sütun çizgisi hem 1 olabilir; önce hesaba sorulur
      let kalem = olagan && s.includes('|') ? null : baslikliKalemTekCoz(s, sutunlar);
      // Boş sayılan hücre aslında adın sonunda kalmış olabilir ("TABLET S 5"); bütün sütunları dolduran okuma varsa o alınır
      const adSonu = kalem && kalem._meta.hucre_dustu && SH.hucreMi(kalem.urun_adi.split(' ').pop()) ? kalem : null;
      if (adSonu) {
        const h = olagan ? SH.ilkCozum(hucreBicimleri(s), (parcalar) => SH.satiriHesaplaCoz(parcalar, sutunlar, birimCoz)) : null;
        kalem = h?._meta.tam ? h : Number.isInteger(adSonu.miktar) ? adSonu : null;
      } else if (!kalem) {
        const h = olagan && !META_SATIR.test(buyukTr(s)) ? SH.ilkCozum(hucreBicimleri(s), (parcalar) => SH.satiriHesaplaCoz(parcalar, sutunlar, birimCoz)) : null;
        const p = baslikliKalemCoz(s, sutunlar);
        kalem = azDuzeltilen(h, p, (s.match(/\|(?=[\d.,])|(?<=[\d.,])\|/g) || []).length);
        if (!h && !p && olagan && !bitti && !META_SATIR.test(buyukTr(s))) kalem = SH.ilkCozum(hucreBicimleri(s), (parcalar) => SH.adetiHesapla(parcalar, sutunlar, birimCoz));
      }
      if (!kalem && !META_SATIR.test(buyukTr(s))) {
        const parcalar = hucreBicimleri(s).find((b) => SH.kalemeBenzer(b, birimCoz)) || hucreParcalari(s);
        if (!kalem && !bitti && !devirSatiriMi(s)) {
          if (SH.kalemeBenzer(parcalar, birimCoz) || SH.hucresiEksikKalem(parcalar, sutunlar, birimCoz)) {
            okunamayan.push({ i, metin: s, kalem: olagan ? SH.supheliKalem(parcalar, sutunlar, birimCoz) : adFiyatSatiri(s), onAd });
            sonKalem = i; onAd = null;
            continue;
          }
          if (parcalar.some(SH.paraMi) && /[\p{L}]{3}/u.test(s)) okunamayan.push({ i, metin: s, kalem: adFiyatSatiri(s) });
        }
      }
      if (kalem) {
        if (onAd) { kalem.urun_adi = `${onAd.ad} ${kalem.urun_adi}`; devamlar.set(i, [onAd.i]); }
        kalemler.set(i, kalem); sonKalem = i; onAd = null;
      } else if (s.length >= 6 && /^[\p{L}\p{N}%.,/() -]+$/u.test(s) && !/\d[.,]\d{2}(?:\s|$)/.test(s) && /[\p{L}]{3}/u.test(s)) {
        if (sonKalem === i - 1) {
          // Hesabı tutmayan satırın alttaki ad devamı da sonraki ürüne geçmez
          const onceki = kalemler.get(sonKalem) || okunamayan.find((o) => o.i === sonKalem)?.kalem;
          if (onceki) onceki.urun_adi += ` ${s}`;
          devamlar.set(sonKalem, [i]);
          sonKalem = null;
        } else { onAd = { ad: s, i }; }
      } else { sonKalem = null; onAd = null; }
      continue;
    }
    if (/MIKTAR D\.F[IL]YATI.*VADE NET FYT/.test(k)) { tip = 1; tabloBas ??= i; ozetGecti = false; continue; }
    if (/[I1L]S[I1L]M\s+MIKTAR\s+M\.?F\.?\s+PSF/.test(k) && /VADE/.test(k)) { tip = 2; tabloBas ??= i; ozetGecti = false; continue; }
    if (/URUN ADI.*NET FIYATI.*MIKTARI TUTARI/.test(k)) { tip = 3; tabloBas ??= i; ozetGecti = false; continue; }
    if (tip && ozetSatiriMi(s) && !bilgiSatiriMi(s) && !devirSatiriMi(s)) ozetGecti = true;
    if (!tip || ozetSatiriMi(s)) continue;
    if (tip === 2) {
      const g = genisDepoSatiri(s);
      if (!g) {
        // Başlığın ikinci satırı ve notlar değil, ad + para hücreleri taşıyan satır sessizce düşmez
        const kalem = ozetGecti ? null : adFiyatSatiri(s);
        if (kalem) {
          const { vade } = sonTarihiAyir(s);
          if (vade) tarihler.set(i, vade);
        }
        if (kalem || SH.kalemeBenzer(hucreParcalari(s), birimCoz)) (baslikli.add(i), okunamayan.push({ i, metin: s, kalem }));
        continue;
      }
      if (g.vade) tarihler.set(i, g.vade);
      if (g.kalem._meta.supheli) (baslikli.add(i), okunamayan.push({ i, metin: s, kalem: g.kalem }));
      else kalemler.set(i, g.kalem);
      continue;
    }
    const m = s.match(tip === 1 ? desen1 : desen3);
    if (!m) {
      const a = ozetGecti ? null : s.match(tip === 1 ? desen1Adetsiz : desen3Adetsiz);
      if (!a || (tip === 1 && SH.hucreMi(a[1].split(' ').pop()))) continue;
      const [net, kdv, tutar, izi] = tip === 1 ? [a[6], a[7], a[8], a[2]] : [a[4], a[5], a[8], a[7]];
      const kalem = { ...bosKalem(a[1]), kdv_orani: Number(kdv), tutar: sayiCoz(tutar) };
      const adet = SH.tekAdet(sayiCoz(net), kalem.tutar);
      kalem._meta = { belirsiz: [], duzeltilen: [], hesaplanan: [] };
      if (adet && (!izi || SH.izeUyar(izi, adet))) {
        Object.assign(kalem, { miktar: adet, birim_fiyat: sayiCoz(net) });
        kalem._meta.adet_hesap = true;
      } else Object.assign(kalem._meta, { belirsiz: ['miktar', 'birim_fiyat'], supheli: true });
      if (tip === 1) {
        kalem.iskonto_orani = a[4] === undefined ? null : Number(a[4]);
        if (Number(a[5]) <= 1000) gunler.set(i, Number(a[5]));
      } else kalem.psf = sayiCoz(a[2]);
      kalemler.set(i, kalem);
      continue;
    }
    const kalem = { urun_adi: m[1], miktar: null, birim_fiyat: null, iskonto_orani: null, kdv_orani: null, tutar: null };
    if (tip === 1) {
      kalem.miktar = Number(m[2]);
      kalem.birim_fiyat = sayiCoz(m[6]);
      kalem.iskonto_orani = m[4] === undefined ? null : Number(m[4]);
      kalem.kdv_orani = Number(m[7]);
      // Kuruşları kesilen son hücre için net fiyat kullanılır; iskonto tekrar uygulanmaz.
      const tamTutar = /[.,]\d{2}$/.test(m[8]);
      kalem.tutar = tamTutar ? sayiCoz(m[8]) : satirMaliyeti({ miktar: kalem.miktar, birim_fiyat: kalem.birim_fiyat }).hesaplanan_tutar;
      if (!tamTutar) hesaplananTutarlar.add(kalem);
      const gun = Number(m[5]);
      if (gun <= 1000) gunler.set(i, gun);
    } else {
      kalem.psf = sayiCoz(m[2]);
      kalem.miktar = Number(m[7]);
      kalem.birim_fiyat = sayiCoz(m[6]);
      kalem.kdv_orani = Number(m[5]);
      kalem.tutar = sayiCoz(m[8]);
    }
    kalemler.set(i, kalem);
  }
  // Boş MF hücresi düşen satırlar varsa "5 5" gibi satırda MF mi adın son sayısı mı olduğu bilinmez
  if ([...kalemler.values()].some((k) => k._meta?.mf_dustu)) {
    for (const k of kalemler.values()) if (k._meta?.mf_ikili) (k.mf = null, k._meta.belirsiz.push('mf'));
  }
  return { kalemler, gunler, tarihler, hesaplananTutarlar, tabloBas, baslikli, devamlar, okunamayan };
}

// Yalnız kesik hücrelerden hesaplanan tutarlarda, kalem başına en çok 5 kuruş
// yuvarlama farkını özete eşitle. Tam okunan tutarlar ve net fiyatlar korunur.
function a4TutarlariniEsitle(kalemler, hesaplananTutarlar, toplam) {
  const hedef = kurus(toplam);
  const adaylar = kalemler.filter((k) => hesaplananTutarlar.has(k));
  if (hedef === null || !adaylar.length) return;
  const tutarlar = kalemler.map((k) => kurus(k.tutar));
  if (tutarlar.some((t) => t === null)) return;
  const fark = hedef - tutarlar.reduce((a, b) => a + b, 0n);
  const adet = BigInt(adaylar.length);
  if (fark < -5n * adet || fark > 5n * adet) return;
  const pay = fark / adet;
  let kalan = fark % adet;
  const yeni = adaylar.map((k) => {
    const ek = kalan > 0n ? 1n : kalan < 0n ? -1n : 0n;
    kalan -= ek;
    return kurus(k.tutar) + pay + ek;
  });
  if (yeni.some((t) => t < 0n)) return;
  adaylar.forEach((k, i) => { k.tutar = para(yeni[i]); });
}

// secenek.oncelik: 'qr' (yerel OCR; karekod kesin veridir) ya da 'metin' (PDF metin katmanı karekoddan önce gelir).
// Sonucun sayılamayan "kaynak" özelliği her alanın okunduğu satırı, sayfayı ve kontrol gerekçesini taşır (alanKaynaklari).
// secenek.haricVknler: satıcı VKN'si sayılmayacak numaralar (eczanenin kendi VKN/TCKN'si); verilmezse kayıtlı kaynak.
// ---- Depo/kooperatif termal fişi özet bloğu ----
// Tablo başlığında PSF ve DSF varsa, "Vade =", "Brüt/Arit Tutar", "Mal Bedeli" ya da "Kdv Mtr" ile başlayan ilk satırdan
// sonrası özet bloğudur (üç sütunlu; en sağdaki Toplam/Kdv/Genel çiftleri belge toplamlarıdır).
const OZET_BAS_DESENI = /^[^\p{L}\d]*(?:vade\s*[=:\-–—]\s*\d|(?:br[üu]t|ar[ıi]t|ari[tl])\s+[tcç]utar|mal\s+bedeli)|\bk[dD]v\s*m[t]r\b/iu;
function termalOzetBasi(satirlar) {
  const baslik = satirlar.findIndex((s) => toptanciBaslikMi(s));
  if (baslik < 0) return -1;
  for (let i = baslik + 1; i < satirlar.length; i++) if (OZET_BAS_DESENI.test(satirlar[i])) return i;
  return -1;
}
const OZET_SAYI = '(-?[\\d.,€§*]*\\d[\\d.,€§]*)';
const KDV_ETIKET = '[KAH][dDrR][vVpPyY]';
const ozetSayi = (m) => (m === undefined ? null : sayiCoz(String(m).replace(/€/g, '6').replace(/§/g, '8').replace(/^[*]+/, '')));
// Dar fişin sağ kenarı kâğıtta kesikse kuruş basılmamış olur ("720,"). Yarım tutar 720,00 sayılmaz; yalnız belgedeki başka
// tutarların kuruşu kuruşuna kanıtladığı değerle tamamlanır, kanıt yoksa boş bırakılır.
const KESIK_TUTAR = /^\d{1,3}(?:\.?\d{3})*,\d?$/;
const kesikMi = (ham) => KESIK_TUTAR.test(String(ham || ''));
const kesikUyar = (ham, deger) => deger !== null && String(kurus(deger)).padStart(3, '0').replace(/(\d\d)$/, ',$1').startsWith(String(ham).replace(/\./g, ''));
const satirSonuKesik = (s) => kesikMi(String(s || '').trim().split(/\s+/).pop());
const ORAN_SATIRI = new RegExp(`(?:^|\\s)[%4§8xX*]?(0|1|10|20|26)\\s+${KDV_ETIKET}(\\s+[Mm][tT][rR]\\.?)?\\s+(\\S+)(?=\\s|$)`, 'gu');
// "Vade = tarih | tutar" satırındaki ödenecek tutar ile KDV oranı satırlarının toplamı aynıysa belge toplamları kanıtlıdır
function kesikFisKaniti(satirlar, bas) {
  if (!satirlar.slice(0, bas).some(satirSonuKesik) && !satirlar.slice(bas).some(satirSonuKesik)) return null;
  const vade = tekVadeSatiri(satirlar, null)?.satir ?? null;
  const oranlar = new Map();
  for (const s of satirlar.slice(bas)) for (const [, oran, matrahMi, ham] of s.matchAll(ORAN_SATIRI)) {
    if (!/[.,]\d{2}$/.test(ham)) continue;
    const deger = kurus(ozetSayi(ham));
    if (deger === null) continue;
    const o = oranlar.get(oran) || {};
    o[matrahMi ? 'matrah' : 'kdv'] ??= deger;
    oranlar.set(oran, o);
  }
  let matrah = 0n;
  let kdv = 0n;
  let tam = true;
  for (const [oran, o] of oranlar) {
    if (!o.matrah && !o.kdv) continue;
    const beklenen = o.matrah === undefined ? null : (o.matrah * BigInt(oran) + 50n) / 100n;
    const fark = beklenen === null || o.kdv === undefined ? null : o.kdv - beklenen;
    if (fark === null || fark > 5n || fark < -5n) tam = false;
    else [matrah, kdv] = [matrah + o.matrah, kdv + o.kdv];
  }
  const odenecek = vade && vade.tutar !== null ? kurus(vade.tutar) : null;
  const kanitli = tam && matrah > 0n && odenecek !== null && matrah + kdv === odenecek;
  return { odenecek: odenecek === null ? null : para(odenecek), vadeSatiri: vade?.i ?? -1, matrah: kanitli ? para(matrah) : null, kdv: kanitli ? para(kdv) : null, kanitli };
}
function termalOzetCoz(satirlar, bas) {
  const kesik = kesikFisKaniti(satirlar, bas);
  const alanlar = { kdv_haric: { deger: null, satir: -1 }, kdv: { deger: null, satir: -1 }, toplam: { deger: null, satir: -1 } };
  const kesikler = {};
  let ortVade = null;
  let acikVade = null;
  const sag = [
    ['kdv_haric', new RegExp(`\\b(?:t[o0]pl[a-zçğıöşü]{1,3})\\s+${OZET_SAYI}\\s*$`, 'iu')],
    ['kdv', new RegExp(`(?<!m[t]r\\s)\\b${KDV_ETIKET}\\s+${OZET_SAYI}\\s*$`, 'u')],
    ['toplam', new RegExp(`\\b(?:g[e3]nel)(?:\\s+t[o0]pl[a-zçğıöşü]{1,3})?\\s+${OZET_SAYI}\\s*$`, 'iu')]
  ];
  for (let i = bas; i < satirlar.length; i++) {
    const s = satirlar[i];
    const vade = s.match(/(?:orta\w{2,5}\s+v[a-z]de|vade\s*[=:\-–—])\s*(.*)/i);
    if (vade) {
      const iso = tarihBul(vade[1], true);
      if (iso) {
        if (/^vade/i.test(vade[0])) acikVade ??= { deger: iso, satir: i };
        else ortVade = { deger: iso, satir: i };
      }
    }
    for (const [alan, desen] of sag) {
      const m = s.match(desen);
      if (!m) continue;
      // "Genel Toplam" KDV dahil toplamdır; KDV hariç toplam ödenecek tutar − KDV ile bulunur
      if (alan === 'kdv_haric' && /g[e3]nel\s+$/i.test(s.slice(0, m.index))) continue;
      // "%26 Kdv 0,00" KDV oranı satırıdır, belgenin KDV toplamı değildir
      if (alan === 'kdv' && /(?:^|\s)[%4§8xX*]?(?:0|1|10|20|26)\s+$/.test(s.slice(0, m.index))) continue;
      if (kesikMi(m[1])) {
        (kesikler[alan] ??= []).push(m[1]);
        continue;
      }
      const deger = ozetSayi(m[1]);
      if (deger === null) continue;
      const onceki = alanlar[alan].deger;
      // Aynı etiket birkaç satırda tekrarlanır (KDV oranı başına); sıfır olmayan en büyük değer belge toplamıdır
      if (onceki === null || deger >= onceki) alanlar[alan] = { deger, satir: i };
    }
  }
  if (kesik) {
    // Kesik ya da hiç okunamayan toplam, kanıtlanan değerle dolar; tam basılmış bir toplam değiştirilmez
    const uyar = (alan, deger) => deger !== null && (kesikler[alan] || []).some((ham) => kesikUyar(ham, deger));
    const bosVeyaSifir = (alan) => !alanlar[alan].deger;
    if (kesik.kanitli) {
      for (const [alan, deger] of [['kdv_haric', kesik.matrah], ['kdv', kesik.kdv], ['toplam', kesik.odenecek]]) {
        if (uyar(alan, deger) || bosVeyaSifir(alan)) alanlar[alan] = { deger, satir: alan === 'toplam' ? kesik.vadeSatiri : alanlar[alan].satir };
      }
    } else if (bosVeyaSifir('toplam') && uyar('toplam', kesik.odenecek)) alanlar.toplam = { deger: kesik.odenecek, satir: kesik.vadeSatiri };
    kesik.eksik = Object.keys(kesikler).filter((alan) => alanlar[alan].deger === null);
  }
  // Etiketleri bozuk okunan özette tutarlılık: KDV hariç + KDV = toplam (±0,02)
  const h = alanlar.kdv_haric.deger;
  const g = alanlar.toplam.deger;
  if (h !== null && g !== null) {
    const kk = alanlar.kdv.deger;
    if ((kk === null || Math.abs(Math.round(h * 100) + Math.round(kk * 100) - Math.round(g * 100)) > 2) && g > h && g - h <= h * 0.25) alanlar.kdv = { deger: y2(g - h), satir: alanlar.kdv.satir };
  } else if (g !== null && alanlar.kdv.deger !== null && h === null) alanlar.kdv_haric = { deger: y2(g - alanlar.kdv.deger), satir: -1 };
  if (acikVade || ortVade) alanlar.vade_tarihi = acikVade || ortVade;
  return { alanlar, kesik };
}

// Tamamı mal fazlası olan satır: "Miktar MF" sütunları yan yanayken "0 5 … 0,00". Sıfır, ürün adına yapışmasın ve satır
// miktarsız sayılıp düşmesin diye sütundan çıkarılır; adet satır çözülünce MF'ye yazılır. Dönüş: satır → MF adedi.
const MF_SUTUNU_YANINDA = /\b(?:MIKTARI?|MIK|ADET)\.?\s+(?:M\.?\s?F\b|MAL FAZLASI\b)/;
const BEDELSIZ_SATIR = /^(.*\p{L}.*?)\s+[0oO]\s+([1-9]\d{0,3})\s+((?:\p{L}+\.?\s+)?(?:%?\s?\d[\d.,]*%?\s+)*0[.,]00)$/u;
function bedelsizSatirlariAyir(cozum, bulanikSatir) {
  const bulunan = new Map();
  let mfYaninda = false;
  cozum.forEach((s, i) => {
    const k = katla(s);
    if (/\b(?:MIKTARI?|MIK|ADET)\b/.test(k) && /\bF[IY]YATI?\b/.test(k) && /\bTUTARI?\b/.test(k)) {
      mfYaninda = MF_SUTUNU_YANINDA.test(k);
      return;
    }
    const m = mfYaninda && !bulanikSatir[i] ? s.match(BEDELSIZ_SATIR) : null;
    if (!m) return;
    const para = (x) => x.match(/(?<![\d.,%])\d[\d.]*,\d{2}(?![\d.,%])/g) || [];
    const sayilar = m[3].match(/(?<![\d.,%])\d[\d.,]*[.,]\d{2}(?![\d.,%])/g) || [];
    // Adda para varsa "0 5" sütun çifti değildir; fiyattan sonraki bütün tutarlar sıfır olmalı
    if (para(m[1]).length || sayilar.slice(1, -1).some((x) => sayiCoz(x) !== 0)) return;
    cozum[i] = `${m[1]} ${m[2]} ${m[3]}`;
    bulunan.set(i, Number(m[2]));
  });
  return bulunan;
}

// "Vade = tarih | tutar" satırı ile "Ortalama Vade" aynı günü göstermeli (tek ödeme). Tek vade satırının tutarı belge toplamına
// eşitse o satırın tarihi geçerlidir; tarihler farklıysa biri yanlış okunmuştur. Birden çok taksitte ortalama zaten farklıdır.
// Dönüş: { satir: { iso, i }, ortalama: iso | null, kesin: tutar toplama eşit } ya da null (vade satırı yok ya da taksitli).
const VADE_SATIRI = /^[^\p{L}\d]*V[A4]DE\s*(?:[=:\-–—]\s*)?(?=[\d|])(.*)$/u;
function tekVadeSatiri(satirlar, toplam) {
  const taksitler = new Map();
  let ortalama = null;
  satirlar.forEach((satir, i) => {
    const k = katla(satir);
    const o = k.match(/\bORTALAMA\s+V[A4]DE\b(.*)/);
    if (o) ortalama ??= tarihBul(o[1], true);
    const m = o ? null : k.match(VADE_SATIRI);
    if (!m || /^\d{1,4}\s*(?:GUN\b|$)/.test(m[1])) return;
    const iso = tarihBul(m[1], true);
    const tutar = m[1].replace(TARIH_ADAYI, ' ').match(/(?<![\d.,])\d{1,3}(?:\.?\d{3})*,\d{2}(?!\d)/);
    // Aynı satır her sayfada yinelenebilir
    taksitler.set(`${iso || i}|${tutar?.[0]}`, { iso, i, tutar: tutar ? sayiCoz(tutar[0]) : null });
  });
  const [tek] = taksitler.values();
  if (taksitler.size !== 1 || !tek.iso) return null;
  const kesin = tek.tutar !== null && toplam !== null && toplam !== undefined && kurus(tek.tutar) === kurus(toplam);
  return { satir: tek, ortalama, kesin };
}

// Vade yazan satırlar. Tarih temiz okunmadıysa yalnız tek okunuşu olan yazımlar tamamlanır (05022027, 05.02.27, O yerine 0);
// iso boşsa tarih okunamamıştır. Dönüş: [{ i, yalin: "Vade = tarih | tutar" satırı mı, ham, iso, tutar }]
const VADE_ETIKETLI = /(?<!\p{L})(ORTALAMA\s+)?(?:V[A4]DE(S[I1])?(\s*TARIH[I1]?)?|ODEME\s*TARIH[I1]?)(?!\p{L})\s*[=:\-–—]?\s*(?=\S*[\d|?])(.*)$/u;
function vadeTarihiCoz(yazi, makul) {
  const temiz = tarihBul(yazi, true);
  if (temiz) return { iso: makul(temiz) ? temiz : null };
  if (!/^[\dOIL./\- ]+$/.test(yazi)) return { iso: null };
  const duz = yazi.replace(/O/g, '0').replace(/[IL]/g, '1').replace(/\s*([./-])\s*/g, '$1');
  const gun = (y, a, g) => { const iso = `${y}-${a.padStart(2, '0')}-${g.padStart(2, '0')}`; return gecerliGun(iso) && makul(iso) ? iso : null; };
  const m = duz.match(/^(\d{2})(\d{2})(20\d{2})$/) || duz.match(/^(\d{1,2})[./ -](\d{1,2})[./ -](\d{2}|20\d{2})$/);
  if (!m) return { iso: null };
  const iso = gun(m[3].length === 2 ? `20${m[3]}` : m[3], m[2], m[1]);
  // "27-02-28" yıl başta da yazılmış olabilir; ikisi de olası tarihse seçilmez
  const ters = m[3].length === 2 && !duz.includes('.') ? gun(`20${m[1]}`, m[2], m[3]) : null;
  return ters && ters !== iso ? { iso: null } : { iso, onarildi: true };
}
function vadeSatirlariBul(satirlar, makul) {
  return satirlar.flatMap((satir, i) => {
    const m = katla(satir).match(VADE_ETIKETLI);
    if (!m || /^\d{1,4}\s*(?:GUN|$)/.test(m[4])) return [];
    const tutar = m[4].match(/(?:^|[\s|])(\d{1,3}(?:\.?\d{3})*,\d{2})\s*(?:TL|TRY)?\s*$/);
    const ham = (tutar ? m[4].slice(0, tutar.index) : m[4]).split('|')[0].replace(/\s+[IL1!\]]$/, '').trim();
    if (ham ? (ham.match(/\d/g) || []).length < 4 : !m[4].includes('|')) return [];
    // Başka bir etiketin ardındaki bozuk tarih tamamlanmaz; yalnız satırın kendisi vade satırıysa
    const basta = /^[^\p{L}\d]*$/u.test(katla(satir).slice(0, m.index));
    const tarih = vadeTarihiCoz(ham, makul);
    return [{ i, yalin: basta && !m[1] && !m[2] && !m[3] && m[0].startsWith('V'), ham, tutar: tutar ? sayiCoz(tutar[1]) : null, iso: tarih.onarildi && !basta ? null : tarih.iso }];
  });
}

// "Vade Tarihi" / "Son Ödeme Tarihi" etiketli ödeme günleri; bir satırda birden çok olabilir. Fatura gününden önceki gün eski borç
// hatırlatmasıdır, sayılmaz. Okunamayan tarih yalnız "Taksit" yazan satırda taksit sayılır; öbürü aynı günün ikinci yazımı olabilir.
// Dönüş: [{ i, iso, tutar }]; aynı gün ve tutar bir kez.
const VADE_TARIHI_ETIKETI = /(?<!\p{L})(ORTALAMA\s+)?(?:V[A4]DE\s*TARIH[I1]?|SON\s+ODEME\s+TARIH[I1]?)(?!\p{L})/gu;
const TARIHTEN_SONRA_TUTAR = /^\S+[^\p{L}\d]*(?:TUTARI?[^\p{L}\d]*)?(\d{1,3}(?:\.?\d{3})*,\d{2})(?!\d)/u;
const ETIKETTEN_ONCE_TUTAR = /(?<![\d.,])(\d{1,3}(?:\.?\d{3})*,\d{2})(?!\d)[^\d]*$/;
function etiketliTaksitler(satirlar, makul) {
  const bulunan = [];
  satirlar.forEach((satir, i) => {
    const k = katla(satir);
    const etiketler = [...k.matchAll(VADE_TARIHI_ETIKETI)];
    etiketler.forEach((m, n) => {
      const yazi = k.slice(m.index + m[0].length, etiketler[n + 1]?.index).replace(/^\s*[=:\-–—]?\s*/, '');
      if (m[1] || !/^\S?\d/.test(yazi)) return;
      const once = k.slice(n ? etiketler[n - 1].index + etiketler[n - 1][0].length : 0, m.index);
      const taksit = /TAKSIT/.test(once);
      const okunan = tarihBul(yazi, true);
      const iso = okunan || (taksit ? vadeTarihiCoz(yazi.match(/^[\dOIL./-]+/)?.[0] ?? '', makul).iso : null);
      if (iso ? !makul(iso) : !taksit) return;
      // Tutar tarihin hemen ardındadır ("... 150,00 TL", "... Tutar: 150,00"); taksit satırında etiketten önce de yazılabilir
      const tutar = yazi.match(TARIHTEN_SONRA_TUTAR) || (taksit && once.match(ETIKETTEN_ONCE_TUTAR));
      bulunan.push({ i, iso, tutar: tutar ? sayiCoz(tutar[1]) : null });
    });
  });
  return bulunan.filter((v, j) => v.iso === null || !bulunan.some((x, n) => n !== j && x.iso === v.iso
    && (x.tutar === v.tutar ? n < j : v.tutar === null)));
}

// Boş bırakılan satır alanları ve okunamayan satırlar için kısa uyarılar (çok satırda tek uyarıda toplanır)
const SATIR_ALANI = { miktar: 'miktar', mf: 'mal fazlası', birim_fiyat: 'birim fiyat', psf: 'PSF', iskonto_orani: 'iskonto', kdv_orani: 'KDV oranı', kdv_tutari: 'KDV tutarı', tutar: 'tutar' };
function supheliUyarilari(kalemler, okunamayanlar, adsiz) {
  const uyarilar = [];
  const satirlar = kalemler.flatMap((k, i) => {
    const alanlar = k._meta.belirsiz.filter((a) => SATIR_ALANI[a] && k[a] === null).map((a) => SATIR_ALANI[a]);
    return alanlar.length ? [`${i + 1}. satır (${k.urun_adi}): ${[...new Set(alanlar)].join(', ')}`] : [];
  });
  const hesapli = kalemler.flatMap((k, i) => (k._meta.adet_hesap && k.miktar > 0 ? [`${i + 1}. satır (${k.urun_adi}): ${k.miktar}${k._meta.adet_okunan ? ` (okunan "${k._meta.adet_okunan}" hesabı tutmuyor)` : ''}`] : []));
  if (hesapli.length) uyarilar.push(`Miktar okunamadı, satır tutarı ÷ net birim fiyattan hesaplandı; belgeyle kontrol edin. ${hesapli.join('; ')}`.slice(0, 900));
  kalemler.forEach((k, i) => {
    if (k._meta.adet_dogrulanmadi && k.miktar !== null) uyarilar.push(`${i + 1}. satır (${k.urun_adi}): miktar (${k.miktar}) satır tutarıyla doğrulanamadı; belgeyle kontrol edin.`);
  });
  if (satirlar.length > 5) uyarilar.push(`${satirlar.length} satırda kesin okunamayan alan boş bırakıldı: ${satirlar.join('; ')}`.slice(0, 900));
  else for (const s of satirlar) uyarilar.push(`${s} kesin okunamadı; boş bırakıldı, belgeyle kontrol edin.`);
  for (const s of okunamayanlar.slice(0, 5)) uyarilar.push(`Kalem satırı okunamadı, listeye eklenmedi: "${s.slice(0, 160)}"`);
  if (okunamayanlar.length > 5) uyarilar.push(`${okunamayanlar.length - 5} kalem satırı daha okunamadı; belgeyle karşılaştırın.`);
  for (const ad of adsiz.slice(0, 5)) uyarilar.push(`Ürün adının başındaki sayı sıra numarası olabilir: "${ad.slice(0, 120)}"`);
  return uyarilar;
}

// Hücreleri boşlukla ayırır; tek başına duran % işareti ardındaki orana yapıştırılır. "|" 1 rakamı da olabilir: önce hücre
// sayılarak, hesap tutmazsa sütun çizgisi sayılarak denenir.
const hucreBicimleri = (s) => (String(s).includes('|') ? [hucreParcalari(s, true), hucreParcalari(s)] : [hucreParcalari(s)]);
// Aynı satırın iki geçerli okumasından az düzeltme isteyen alınır; eşitse ve değerler farklıysa hiçbiri (tahmin yok)
// cizgi: b okumasında sütun çizgisi sayılıp atılan, rakama bitişik "|" sayısı
function azDuzeltilen(a, b, cizgi = 0) {
  if (!a || !b) return a || b;
  const ma = a._meta.degisim ?? a._meta.duzeltilen.length;
  const mb = (b._meta.degisim ?? b._meta.duzeltilen.length) + cizgi;
  if (ma !== mb) return ma < mb ? a : b;
  if (!['urun_adi', 'miktar', 'birim_fiyat', 'tutar'].every((x) => a[x] === b[x])) return null;
  return a.kdv_orani !== b.kdv_orani && !b._meta.duzeltilen.some((d) => d.alan === 'kdv_orani') || a.mf !== b.mf ? a : b;
}
const hucreParcalari = (s, cizgiHucre = false) => String(s || '').replace(/\|/g, cizgiHucre ? '|' : ' ').replace(/%\s+(?=\S{1,3}(?:\s|$))/g, '%')
  .replace(/(\d[.,]\d{2})\s*(?:TL|TRY|EUR|USD|₺|€|\$)(?=\s|$)/gi, '$1').trim().split(/\s+/);

// Başlığı tanınmayan tabloda kalem adayı satırlar: hesap bütün satırlarda aynı sütun dizilişiyle doğrulanır.
// Dönüş: { kalemler: Map(satır -> kalem), adaylar: Map(satır -> hücre biçimleri), sutunlar }
function serbestSatirHesabi(cozum, bas, haric, kdvToplami) {
  const adaylar = new Map();
  const barkodlar = new Map();
  let esnek = null;
  const miktarBarkoddanOnce = cozum.some((s) => /\b(?:MIKTAR|ADET)\b.*\bBARKOD/.test(katla(s)) && !/\d{3}/.test(s));
  for (let i = Math.max(0, bas); i < cozum.length; i++) {
    const s = cozum[i];
    if (!s || haric(i)) continue;
    const baslik = SH.esnekSutunlar(SH.baslikDuzelt(s));
    if (baslik) { esnek = baslik; adaylar.clear(); continue; }
    if (ozetSatiriMi(s) || META_SATIR.test(buyukTr(s)) || devirSatiriMi(s) || ALICI_SATIR.test(buyukTr(s))) continue;
    const bicimler = hucreBicimleri(s).map((parcalar) => {
      // Barkodlu satırda sayılar barkoddan sonra başlar
      const b = parcalar.findIndex((p, j) => j > 0 && /^\d{12,14}$/.test(p));
      if (b > 0 && gtinGecerli(parcalar[b])) barkodlar.set(i, parcalar[b]);
      if (b <= 0) return parcalar;
      const kalan = [...parcalar.slice(0, b), ...parcalar.slice(b + 1)];
      // Adın sonundaki "TB", "30" gibi parçalar adet ya da mal fazlası sayılmaz
      if (!miktarBarkoddanOnce && parcalar.slice(b + 1).some(SH.paraMi)) kalan.adUzunlugu = b;
      return kalan;
    }).filter((b) => SH.kalemeBenzer(b, birimCoz));
    if (bicimler.length) adaylar.set(i, bicimler);
  }
  const bos = { kalemler: new Map(), adaylar, barkodlar, sutunlar: esnek, guvenli: false };
  if (!adaylar.size) return bos;
  if (esnek) {
    const kalemler = new Map();
    for (const [i, p] of adaylar) {
      const k = SH.ilkCozum(p, (b) => SH.satiriHesaplaCoz(b, esnek, birimCoz)) || SH.ilkCozum(p, (b) => SH.adetiHesapla(b, esnek, birimCoz));
      if (k) kalemler.set(i, k);
    }
    if (kalemler.size) return { kalemler, adaylar, barkodlar, sutunlar: esnek, guvenli: true };
  }
  const d = SH.dizilisBul(adaylar, birimCoz, kdvToplami);
  return d ? { ...d, adaylar, barkodlar, guvenli: d.kalemler.size >= 2 } : bos;
}
// Eski yolun okuduğu satır hesapla tutuyorsa ve sütunları kesinse olduğu gibi kalır
const kalemKesinMi = (k, sutunlar) => Boolean(k && k.miktar > 0 && k.birim_fiyat !== null && k.tutar !== null && !k._meta.atama_belirsiz
  && !(sutunlar?.includes('kdv_orani') && k.kdv_orani === null) && kurusYakin(satirMaliyeti(k).hesaplanan_tutar, k.tutar));

// Son güvence: adet × fiyat (iskontolu ya da iskontosuz, KDV hariç ya da dahil) yazılı tutarı vermiyorsa okunan adet kesin
// sayılmaz, boş bırakılır. Satış birimiyle yazılan adet ("10 KUTU") belgede açık olduğundan kalır; "5 AMPUL" adın parçası olabilir. Kuruşsuz okunan fiyat ve üçten çok para hücresi olan satırda hangisi olduğu bilinmeyen tutar da boş kalır.
const SATIS_BIRIMI = /^(?:KUTU|KT|ADET|AD|KOLI|PAKET|PK)\.?$/;
// "1.000" adet hem 1 hem 1000 olabilir. Yalnız satırdaki bir fiyatla (varsa satırın iskontolarıyla) çarpımı yazılı bir
// tutarı kuruşu kuruşuna veriyorsa binlik ayracı kaldırılır; yoksa hücre olduğu gibi kalır ve aşağıdaki denetime düşer.
const BINLIK_ADET = /^[1-9]\d{0,2}(?:([.,])\d{3})(?:\1\d{3})*$/;
function binlikAdetleriAc(cozum) {
  cozum.forEach((s, i) => {
    const p = hucreParcalari(s);
    const adetler = p.flatMap((x, j) => (j > 0 && BINLIK_ADET.test(x) ? [j] : []));
    if (adetler.length !== 1) return;
    const kalan = p.slice(adetler[0] + 1);
    const paralar = kalan.filter((x) => /^\d[\d.,]*[.,]\d{2}$/.test(x)).map(sayiCoz);
    const oranlar = kalan.filter((x) => /^%\d{1,2}(?:[.,]\d{1,2})?$/.test(x)).map((x) => 1 - sayiCoz(x.slice(1)) / 100).slice(0, 4);
    const carpanlar = oranlar.reduce((c, o) => [...c, ...c.map((x) => x * o)], [1]);
    const adet = p[adetler[0]].replace(/[.,]/g, '');
    if (!paralar.some((f, a) => f > 0 && paralar.slice(a + 1).some((t) => carpanlar.some((c) => kurusYakin(adet * f * c, t))))) return;
    cozum[i] = s.replace(new RegExp(`(^|\\s)${p[adetler[0]].replace(/[.]/g, '\\.')}(?=\\s)`), `$1${adet}`);
  });
}

function celiskiliMiktariBosalt(kalemler, yerler, satirlar) {
  kalemler.forEach((k, i) => {
    if (!(k.miktar > 0) || k.birim_fiyat === null || k.tutar === null || k._meta.net_fiyat || k._meta.kdv_dahil || satirTutariUyusuyor(k)) return;
    const { satir, devam } = yerler[i];
    // Tutarla doğrulanamayan "1.000" birimi açık olsa da 1 mi 1000 mi bilinmez
    const binlik = hucreParcalari(satirlar[satir]).some((p) => BINLIK_ADET.test(p) && sayiCoz(p) === k.miktar);
    if (SATIS_BIRIMI.test(katla(k.birim || '')) && !binlik) return;
    const paralar = [satir, ...devam].flatMap((j) => hucreParcalari(satirlar[j])).filter(SH.paraMi);
    const bosalt = ['miktar'];
    if (!paralar.some((p) => sayiCoz(p) === k.birim_fiyat)) bosalt.push('birim_fiyat');
    if (paralar.length > 2) bosalt.push('tutar', 'kdv_tutari');
    for (const alan of bosalt) k[alan] = null;
    k._meta.belirsiz.push(...bosalt.filter((a) => a !== 'kdv_tutari'));
    k._meta.supheli = true;
  });
}

const gunYaz = (iso) => iso.split('-').reverse().join('.');
// Etiketi okunamamış fatura tarihi: tablonun üstünde saatle birlikte yazılmış tek tam tarih ("T:18.12.2026 14:57:54").
// Vade, ödeme, irsaliye ve sipariş satırları sayılmaz. Üst bölümde başka tarih de varsa seçim yapılmaz.
function saatliTarihBul(satirlar, bas) {
  const tarihli = [];
  for (let i = 0; i < bas; i++) {
    const k = katla(satirlar[i]);
    if (/VADE|ODEME|SKT|KULLANMA|[I1L]RSAL[I1L]YE|S[I1L]PAR[I1L]S|SEVK|TESL[I1L]M/.test(k)) continue;
    for (const m of k.matchAll(/(?<![\d./-])(\d{1,2}\s?[./-]\s?\d{1,2}\s?[./-]\s?20\d{2}|20\d{2}-\d{2}-\d{2})(?!\d)(\s*[-T]?\s*(?:[01]?\d|2[0-3])[:.][0-5]\d(?:[:.][0-5]\d)?(?!\d))?/g)) {
      const tarih = tarihBul(m[1].replace(/\s/g, ''));
      if (tarih) tarihli.push({ tarih, saat: Boolean(m[2]), i });
    }
  }
  const saatli = tarihli.find((t) => t.saat);
  if (!saatli) return {};
  return new Set(tarihli.map((t) => t.tarih)).size === 1 ? saatli : { cok: true };
}

function metindenFaturaCoz(metin, qr = null, secenek = {}) {
  const hamMetin = String(metin || '');
  const sayfaAyirici = /^-{2,}\s*SAYFA\s+(\d+)\s*-{2,}$/i;
  const satirlar = hamMetin.split(/\r?\n/).map((s) => s.replace(/\s+/g, ' ').trim());
  // Ayrıştırma, binlik ayırıcı boşlukları kapatılmış kopya üzerinde yapılır; konum eşleştirmesi özgün satırla kalır.
  const paraCozum = satirlar.map((s) => acikParaSimgesiniAyir(ocrSayiBirlestir(s.replace(/^[|“”"'‘’`«»_~]+\s*/, ''))));
  const cozum = [...paraCozum];
  // Bulanık etiketli özet/tarih satırları kanonik biçime çevrilir; gürültü bulgusu sıkı kalem denetimini açar
  const bulanikSatir = [];
  let copSayisi = 0;
  cozum.forEach((s, i) => {
    if (copSatiriMi(s) && !sayfaAyirici.test(s)) copSayisi++;
    const b = bulanikSatirCoz(s);
    if (!b) return;
    bulanikSatir[i] = b;
    cozum[i] = b.satir;
  });
  cozum.forEach((s, i) => { if (toptanciBaslikMi(s)) cozum[i] = baslikAyir(s); });
  const gurultulu = bulanikSatir.some((b) => b && b.bulanik) || copSayisi >= 2;
  const bedelsizSatirlar = bedelsizSatirlariAyir(cozum, bulanikSatir);
  binlikAdetleriAc(cozum);
  // Her satırın sayfası ve sayfa içi sırası (konum eşleştirmesi için)
  const bilgi = [];
  let sayfa = 1;
  let sayfaSatir = 0;
  for (const satir of satirlar) {
    const ayirici = satir.match(sayfaAyirici);
    if (ayirici) {
      sayfa = Number(ayirici[1]);
      sayfaSatir = 0;
      bilgi.push(null);
      continue;
    }
    bilgi.push(satir ? { metin: satir, sayfa, sira: sayfaSatir++ } : null);
  }

  const belge_tipi = belgeTipiBul(hamMetin);
  // OCR fişin sağ toplam sütununu bir satır aşağı kaydırmışsa yalnız tam kuruş
  // eşitliği ve ayrıca yazılı ödeme/tekrar toplam kanıtıyla etiketleri hizala.
  for (let i = 0; i + 4 < cozum.length; i++) {
    const net = katla(cozum[i]).match(/^ARA TOPLAM\s+(\d[\d.,]*)$/);
    const vergi = katla(cozum[i + 2]).match(/^TOPLAM\s+(\d[\d.,]*)$/);
    const odeme = katla(cozum[i + 3]).match(/^(?:NAKIT|KREDI KARTI)\s+(\d[\d.,]*)$/);
    if (!net || katla(cozum[i + 1]) !== 'TOPKDV' || !vergi || !odeme || cozum[i + 4] !== odeme[1]) continue;
    const n = sayiCoz(net[1]), v = sayiCoz(vergi[1]), t = sayiCoz(odeme[1]);
    if (n === null || v === null || t === null || kurus(n) + kurus(v) !== kurus(t)) continue;
    cozum[i + 1] = `TOPKDV ${vergi[1]}`;
    cozum[i + 2] = `TOPLAM ${odeme[1]}`;
    for (const j of [i + 1, i + 2]) bulanikSatir[j] = { bulanik: true, satir: cozum[j] };
  }
  const dolu = [];
  satirlar.forEach((s, i) => { if (s && !sayfaAyirici.test(s)) dolu.push(i); });
  // Depo fişi (PSF/DSF tablolu): kalem tablosu özet bloğunun ilk satırında biter; özet kendi çözümleyicisinden geçer
  const ozetBas = termalOzetBasi(satirlar);
  const termalOzet = ozetBas >= 0 ? termalOzetCoz(satirlar, ozetBas) : null;
  const baslikHam = baslikAyristir(dolu.map((i) => (ozetBas >= 0 && i >= ozetBas ? cozum[i].replace(/€/g, '6').replace(/§/g, '8') : cozum[i])), { haricVknler: secenek.haricVknler ?? haricVknKaynagi() });
  if (termalOzet) {
    const yer = (i) => (i >= 0 ? { i: dolu.indexOf(i) } : undefined);
    for (const [alan, v] of Object.entries(termalOzet.alanlar)) {
      if (v.deger === null) continue;
      baslikHam[alan] = v.deger;
      if (v.satir >= 0) baslikHam._yer[alan] = yer(v.satir);
    }
  }
  // Satır vadeleri başlık okunduktan sonra ayıklanır; kalem çözümü vade sayısını görmez
  const a4 = a4KalemleriniCoz(cozum);
  const satirVadeGunleri = new Map([...vadeSutunuAyikla(cozum, new Set(a4.kalemler.keys())), ...a4.gunler]);
  // A4 faturada ve depo fişinde tablo başlığından önceki üst bilgiler ürün kalemi değildir.
  const tabloBas = a4.tabloBas ?? cozum.findIndex((s) => toptanciBaslikMi(s));
  const kalemlerHam = [];
  const kalemSatirlari = [];
  const toptanciVar = cozum.some((s) => toptanciBaslikMi(s));
  // Depo fişi başlığı gibi görünen ama her sütunu tanınan tek satırlı tablo hesapla çözülür
  const tamBaslik = cozum.some((s) => toptanciBaslikMi(s) && SH.esnekSutunlar(SH.baslikDuzelt(s)));
  const serbest = toptanciVar && !tamBaslik || gurultulu && a4.tabloBas === null
    ? { kalemler: new Map(), adaylar: new Map(), sutunlar: null }
    : serbestSatirHesabi(cozum, tabloBas, (i) => a4.baslikli.has(i) || a4.kalemler.has(i) || Boolean(bulanikSatir[i]) || sayfaAyirici.test(cozum[i]) || satirVadeGunleri.has(i), baslikHam.kdv ?? null);
  // Okunamayan kalem satırı sessizce düşmez: adı bilinen satır boş alanlarıyla listede kalır, her durumda uyarı yazılır
  const okunamayanlar = [];
  const belgeToplamiVar = [baslikHam.kdv_haric, baslikHam.toplam].some((v) => v !== null && v !== undefined);
  const satirKaybi = (metinSatiri, kalem, i, devam) => {
    if (!kalem) {
      okunamayanlar.push(metinSatiri);
      return false;
    }
    // Adet, fiyat ve tutar birbirini tutmuyor ve karşılaştırılacak belge toplamı da yoksa hangisinin yanlış olduğu bilinmez
    if (kalem._meta.celiskili && !belgeToplamiVar) {
      const dolu = ['miktar', 'birim_fiyat', 'tutar'].filter((a) => kalem[a] !== null);
      for (const a of dolu) kalem[a] = null;
      kalem.kdv_tutari = null;
      delete kalem._meta.okunan_fiyat;
      kalem._meta.belirsiz.push(...dolu);
    }
    kalemlerHam.push(kalem);
    kalemSatirlari.push({ satir: i, devam, meta: kalem._meta });
    return true;
  };
  // Tanınan tablo başlığı ile özet arasındaki satırlar
  let tabloIcinde = false;
  const tabloSatirlari = cozum.map((s, i) => {
    if (i === a4.tabloBas || toptanciBaslikMi(s) || SH.esnekSutunlar(SH.baslikDuzelt(s)) || baslikBilgisi(cozum, i)) tabloIcinde = true;
    else if ((ozetBas >= 0 && i >= ozetBas) || (s && ozetSatiriMi(s) && !bilgiSatiriMi(s) && !devirSatiriMi(s))) tabloIcinde = false;
    return tabloIcinde;
  });
  const tabloda = (i) => tabloSatirlari[i];
  const a4Okunamayan = new Map(a4.okunamayan.map((o) => [o.i, o]));
  // Her satırın bağlı olduğu tablo başlığı. Başlıkta MF okunmadıysa "22 2 KUTU" yazan bir satır da MF sütununun kanıtıdır
  const mfKaniti = cozum.some((s) => {
    const m = s.match(/\s(\d{12,14}) \d{1,5} \d{1,4} (\S+) \d[\d.,]*[.,]\d{2}(?=\s)/);
    return m && gtinGecerli(m[1]) && birimCoz(m[2]);
  });
  // "|" başka hücreler arasında da okunduysa tablo çizgisidir; yalnız adet ile birim arasındaysa okunamayan hücredir
  const izCizgisi = /(\s\d{12,14}\s+\d{1,5}\s+)\|(?=\s+\p{L})/u;
  const cizgili = cozum.some((s) => /\s\d{12,14}\s/.test(s) && s.replace(izCizgisi, '$1').includes('|'));
  let sonBaslik = null;
  const tablolar = cozum.map((s, i) => {
    sonBaslik = baslikBilgisi(cozum, i) || sonBaslik;
    return mfKaniti && !sonBaslik?.mf ? { ...sonBaslik, mf: 'once' } : sonBaslik;
  });
  const satirCoz = (s, i) => kalemSatiriCoz(cizgili ? s.replace(izCizgisi, '$1') : s, gurultulu, tablolar[i]);
  const mfSutunlu = cozum.some((s) => toptanciBaslikMi(s) && MF_SUTUNU_YANINDA.test(katla(s)) && !/\bECZ/.test(katla(s)));
  const karKuruslu = cozum.some((s) => /^\S+ \d{1,4} \d{1,3}(?:\.\d{3})*,\d{2} \S*\d,\d{2} /.test(s));
  let aktifKalem = null;
  let devamSayisi = 0;
  let toptanci = false;
  for (let i = Math.max(0, tabloBas); i < satirlar.length; i++) {
    const satir = cozum[i];
    if (a4.baslikli.has(i)) {
      const kalem = a4.kalemler.get(i);
      if (kalem) {
        kalemlerHam.push(kalem);
        kalemSatirlari.push({ satir: i, devam: a4.devamlar.get(i) || [], meta: kalem._meta });
      } else if (a4Okunamayan.has(i)) {
        const o = a4Okunamayan.get(i);
        if (o.kalem && o.onAd) o.kalem.urun_adi = `${o.onAd.ad} ${o.kalem.urun_adi}`;
        satirKaybi(o.metin, o.kalem, i, [...(o.onAd ? [o.onAd.i] : []), ...(a4.devamlar.get(i) || [])]);
      }
      aktifKalem = null;
      continue;
    }
    if (!satir || sayfaAyirici.test(satir) || (ozetBas >= 0 && i >= ozetBas)) {
      aktifKalem = null;
      devamSayisi = 0;
      continue;
    }
    // Sayfa taşıma satırı kalem değildir ve önceki kaleme devam satırı da sayılmaz
    if (devirSatiriMi(satir)) {
      aktifKalem = null;
      continue;
    }
    const devam = kalemDevamMetadataCoz(satir);
    if (devam) {
      if (aktifKalem && devamSayisi < 2) {
        if (aktifKalem.barkod === null && devam.barkod) aktifKalem.barkod = devam.barkod;
        if (aktifKalem.parti_no === null && devam.parti_no) aktifKalem.parti_no = devam.parti_no;
        if (aktifKalem.skt === null && devam.skt) aktifKalem.skt = devam.skt;
        kalemSatirlari[kalemSatirlari.length - 1].devam.push(i);
        devamSayisi++;
      }
      continue;
    }

    if (toptanciBaslikMi(satir)) {
      toptanci = true;
      aktifKalem = null;
      devamSayisi = 0;
      continue;
    }
    const ikiTermal = ikiSatirTermalCoz(satir, cozum[i + 1]);
    const termal = ikiTermal || ucSatirTermalCoz(satir, cozum[i + 1], cozum[i + 2]);
    if (termal) {
      aktifKalem = termal;
      kalemlerHam.push(termal);
      kalemSatirlari.push({ satir: i, devam: ikiTermal ? [i + 1] : [i + 1, i + 2], meta: termal._meta });
      i += ikiTermal ? 1 : 2;
      devamSayisi = 0;
      continue;
    }
    const fis = !bulanikSatir[i] && adSatiriMi(satir) ? SH.termalCoz(satir, cozum[i + 1], cozum[i + 2]) : null;
    if (fis) {
      const devamlari = fis.devam === 1 ? [i + 1] : [i + 1, i + 2];
      if (!fis.supheli) {
        kalemlerHam.push(fis.kalem);
        kalemSatirlari.push({ satir: i, devam: devamlari, meta: fis.kalem._meta });
      } else satirKaybi([i, ...devamlari].map((j) => cozum[j]).join(' / '), fis.kalem, i, devamlari);
      aktifKalem = null;
      i += fis.devam;
      devamSayisi = 0;
      continue;
    }
    aktifKalem = a4.kalemler.get(i) || (bulanikSatir[i] ? null : satirCoz(satir, i));
    if (!bulanikSatir[i] && /(?:^|\s)-?[tŁł£ξ67]\d[\d.,]*[.,]\d{2}(?=\s|$)/i.test(satir)) {
      const dogrulanmis = paraOnEkliKalemCoz(satir, (s) => {
        const k = satirCoz(s, i);
        return k && k.miktar > 0 && k.birim_fiyat !== null && kurusYakin(satirMaliyeti(k).hesaplanan_tutar, k.tutar) ? k : null;
      }, 7);
      if (dogrulanmis) aktifKalem = dogrulanmis;
    }
    if (serbest.adaylar.has(i) && !a4.kalemler.has(i) && (!kalemKesinMi(aktifKalem, serbest.sutunlar) || serbest.guvenli)) {
      let h = serbest.kalemler.get(i);
      const mfOkunamadi = [aktifKalem, h].some((k) => k?.mf === null && k._meta.belirsiz.includes('mf'));
      // İki okuma aynıysa eski yolun sonucu (birim, KDV tutarı, parti) kalır
      if (h && kalemKesinMi(aktifKalem, serbest.sutunlar) && ['miktar', 'birim_fiyat', 'tutar', 'kdv_orani'].every((a) => h[a] === aktifKalem[a])
        && (aktifKalem.barkod ? !SH.eksikAdiTamamla(aktifKalem.urun_adi, h.urun_adi, aktifKalem.barkod) : h.urun_adi === `${aktifKalem._meta.sira_ham}${aktifKalem.urun_adi}`)) h = null;
      if (h && aktifKalem?.barkod) {
        // Barkod, parti ve tarih eski yoldan kalır; sayı sütunları hesapla doğrulanan okumadır
        const tamAd = SH.eksikAdiTamamla(aktifKalem.urun_adi, h.urun_adi, aktifKalem.barkod);
        if (tamAd) (aktifKalem.urun_adi = tamAd, aktifKalem.birim = h.birim);
        for (const alan of ['miktar', 'mf', 'birim_fiyat', 'psf', 'iskonto_orani', 'kdv_orani', 'kdv_tutari', 'tutar']) if (h[alan] !== null || aktifKalem._meta.atama_belirsiz) aktifKalem[alan] = h[alan];
        aktifKalem._meta = { ...h._meta, sira_ham: aktifKalem._meta.sira_ham, barkod_ham: aktifKalem._meta.barkod_ham, iskonto_zinciri: aktifKalem._meta.iskonto_zinciri };
      } else if (h) aktifKalem = { ...h, barkod: h.barkod ?? serbest.barkodlar.get(i) ?? null };
      else if (serbest.sutunlar && serbest.kalemler.size && !kalemKesinMi(aktifKalem, serbest.sutunlar) && !aktifKalem?.barkod && (h = SH.ilkCozum(serbest.adaylar.get(i), (b) => SH.adetiHesapla(b, serbest.sutunlar, birimCoz)))) aktifKalem = { ...h, barkod: serbest.barkodlar.get(i) ?? null };
      else if ((!aktifKalem || (serbest.guvenli && !aktifKalem.barkod && !kalemKesinMi(aktifKalem, serbest.sutunlar))) && serbest.kalemler.size && serbest.sutunlar) {
        const supheli = SH.supheliKalem(serbest.adaylar.get(i)[0], serbest.sutunlar, birimCoz);
        satirKaybi(satir, supheli && { ...supheli, barkod: serbest.barkodlar.get(i) ?? null }, i, []);
        devamSayisi = 0;
        continue;
      }
      // İki okumadan birinde adetle birim arasında iz kaldıysa mal fazlası bilinmiyor demektir; öbür okuma sıfır saydırmaz
      if (mfOkunamadi && aktifKalem) {
        aktifKalem.mf = null;
        if (!aktifKalem._meta.belirsiz.includes('mf')) aktifKalem._meta.belirsiz.push('mf');
      }
    }
    devamSayisi = 0;
    if (!aktifKalem && !bulanikSatir[i] && adSatiriMi(satir) && (!gurultulu || urunAdiMakulMu(adKuyrukTemizle(satir.replace(/^\s*\d{1,3}[.)]?\s+/, ''))))) {
      // Sayı satırı ad satırının hemen altındadır; OCR araya boş satır koyabilir (sayfa ayırıcı geçilmez)
      let j = i + 1;
      while (j < satirlar.length && j <= i + 2 && !cozum[j]) j++;
      let hucreler = j < satirlar.length ? sayiSatiriHucreleri(cozum[j], toptanci) : null;
      let gurultuluSayi = null;
      if (!hucreler && gurultulu && j < satirlar.length && !bulanikSatir[j]) {
        gurultuluSayi = gurultuluSayiSatiri(cozum[j]);
        if (gurultuluSayi) hucreler = gurultuluSayi.hucreler;
      }
      if (hucreler && (toptanci || hucreler.length >= 4 || gurultuluSayi)) {
        let tutarDevami = false;
        let kanit = {};
        if (toptanci && !gurultuluSayi) {
          const tam = toptanciHucreleriniTamamla(hucreler, cozum[j + 1] || '', termalOzet?.kesik?.matrah ?? null);
          kanit = tam;
          hucreler = tam.hucreler;
          tutarDevami = tam.devam;
          hucreler = kesikTutariTamamla(hucreler, termalOzet?.kesik?.matrah ?? null);
          // Mal fazlası sütunu olan başlıkta ya da öbür satırların kârı kuruşluyken miktarın yanındaki tam sayı mal fazlasıdır
          if (!kanit.kanitsiz && !kanit.mf && hucreler.length === 7 && /^\d{1,3}$/.test(hucreler[2].ham) && hucreler[2].deger > 0) {
            if (mfSutunlu) kanit = { ...kanit, mf: hucreler[2].deger };
            else if (karKuruslu) kanit = { ...kanit, mfBelirsiz: true };
          }
        }
        // Sıra numarasına yapışan baskı lekesi ("e1 URUN") adın parçası değildir
        const adSatiri = toptanci ? satir.replace(/^\p{Ll}{1,2}(?=\d{1,3}\s+\p{Lu}{3})/u, '') : satir;
        aktifKalem = ikiSatirKalemCoz(gurultulu ? adKuyrukTemizle(adSatiri) : adSatiri, hucreler, toptanci, kanit, gurultulu);
        if (gurultuluSayi) {
          aktifKalem._meta.gurultulu = true;
          aktifKalem._meta.atama_belirsiz = true;
          if (gurultuluSayi.duzeltme) aktifKalem._meta.duzeltilen.push(gurultuluSayi.duzeltme);
        }
        kalemlerHam.push(aktifKalem);
        kalemSatirlari.push({ satir: i, devam: tutarDevami ? [j, j + 1] : [j], meta: aktifKalem._meta });
        i = j + (tutarDevami ? 1 : 0);
        continue;
      }
      // Ürün adının altındaki sayı satırı sütunlara eşlenemedi: ad kalır, sayılar boş
      if (toptanci && j < satirlar.length && harfSayisi(cozum[j]) <= 2 && !ozetSatiriMi(cozum[j]) && hucreParcalari(cozum[j]).filter((t) => SH.paraMi(t) && /\d/.test(t)).length >= 2) {
        satirKaybi(`${satir} / ${cozum[j]}`, bosKalem(satir), i, [j]);
        i = j;
        continue;
      }
    }
    if (aktifKalem) {
      kalemlerHam.push(aktifKalem);
      kalemSatirlari.push({ satir: i, devam: [], meta: aktifKalem._meta });
    } else if (tabloda(i) && !bulanikSatir[i]) {
      const kalem = adFiyatSatiri(satir) || barkodluBosKalem(satir);
      if (kalem && (!gurultulu || urunAdiMakulMu(kalem.urun_adi))) satirKaybi(satir, kalem, i, []);
    }
  }

  // AI şemasındaki bedelsiz sözleşmesi: ücretli miktar sıfır, teslim edilen adet MF.
  for (const k of kalemlerHam) {
    if (/\bBEDELSIZ\b/.test(katla(k.urun_adi)) && k.miktar > 0 && k.birim_fiyat === 0 && k.tutar === 0) {
      k.mf = k.miktar + (k.mf || 0);
      k.miktar = 0;
    }
  }
  kalemlerHam.forEach((k, i) => {
    const mf = bedelsizSatirlar.get(kalemSatirlari[i].satir);
    if (mf && k.miktar === mf && !k.mf) (k.mf = mf, k.miktar = 0);
  });
  // Bekleyen oranlar ve tek şüpheli satır belge toplamlarıyla kesinleşir; sıra numarası bütün satırlara bakılarak ayrılır
  for (const k of kalemlerHam) k._meta ??= { belirsiz: [], duzeltilen: [], hesaplanan: [] };
  const sirali = cozum.some((s) => toptanciBaslikMi(s) && !/^(?:URUN|MAL|ACIKLAMA)/.test(katla(s))) || cozum.some((s) => SH.siraBasligiMi(SH.baslikDuzelt(s)));
  const adsiz = [];
  const kodSutunu = cozum.some((s) => SH.rafSutunuVar(s) || (toptanciBaslikMi(s) || SH.esnekSutunlar(SH.baslikDuzelt(s))) && /\bKOD/.test(katla(s)));
  SH.siraNumaralariniAyir(kalemlerHam.map((k) => `${k._meta.sira_ham || ''}${k.urun_adi}`), sirali, kodSutunu).forEach(({ ad, supheli }, i) => {
    // Barkodun önündeki kısa kenar lekesi ("3 RUE 8699... MODELIX") ve ondan önceki sıra no adın parçası değildir
    const leke = cozum[kalemSatirlari[i].satir].match(/^((?:\d{1,3}\s+)?)(\p{L}{1,3}\s+)\d{12,14}\s+(\p{L}{4}\S*)/u);
    const lekeBasi = leke && !birimCoz(leke[3]) && [leke[1] + leke[2], leke[2]].find((x) => ad.startsWith(x));
    if (lekeBasi) {
      kalemlerHam[i].urun_adi = ad.slice(lekeBasi.length);
      return;
    }
    // Satır "sıra no + geçerli barkod" ile başlıyorsa öndeki sayı yanlış okunmuş olsa da sıra numarasıdır, adın parçası değil
    const [, no, barkod] = supheli && cozum[kalemSatirlari[i].satir].match(/^(\d{1,3})\s+(?:\p{L}{1,3}\s+)?(\d{13})\s+(?=\S*\p{L})/u) || [];
    if (no && gtinGecerli(barkod) && ad.startsWith(`${no} `)) {
      kalemlerHam[i].urun_adi = ad.slice(no.length + 1);
      return;
    }
    kalemlerHam[i].urun_adi = ad;
    if (supheli) adsiz.push(ad);
  });
  // Barkod sütunu ürün adına karışmaz; yalnız kontrol hanesi tutan barkod kaydedilir
  const barkodSutunu = cozum.some((s, i) => (i <= tabloBas || tabloBas < 0 || SH.esnekSutunlar(SH.baslikDuzelt(s))) && SH.barkodSutunuVar(s));
  for (const k of kalemlerHam) {
    const { ad, barkod } = SH.barkoduAyir(k.urun_adi, barkodSutunu, gtinGecerli);
    k.urun_adi = ad;
    if (barkod) k.barkod ??= barkod;
  }
  const rafSutunu = cozum.some((s) => SH.rafSutunuVar(s));
  for (const k of kalemlerHam) {
    if (rafSutunu) k.urun_adi = SH.rafKodunuAyir(k.urun_adi);
    // Adın sonunda kalan işaret ("↑") adet ya da mal fazlası hücresinin kırıntısıdır
    const temiz = k.urun_adi.replace(/(?:\s+[^\p{L}\d\s]+)+$/u, '');
    if (/\p{L}{3}/u.test(temiz)) k.urun_adi = temiz;
    const dozlu = SH.dozHarfiDuzelt(k.urun_adi);
    if (dozlu !== k.urun_adi) {
      k._meta.duzeltilen.push({ alan: 'urun_adi', ham: k.urun_adi, yeni: dozlu });
      k.urun_adi = dozlu;
    }
  }
  // Miktarı ve tutarı okunan kalem varsa miktarsız satırları tutarından bağımsız ele.
  if (kalemlerHam.some((k) => k.mf > 0)) for (const k of kalemlerHam) if (k.miktar > 0 && k.mf == null && !k._meta.belirsiz.includes('mf')) k.mf = 0;
  // Yalnız kısmi kalemler varsa sıfır/boş tutarlı OCR kırıntıları için mevcut süzgeci koru.
  const tamKalemVar = kalemlerHam.some((k) => k.miktar > 0 && k.tutar != null);
  if (kalemlerHam.some((k) => k.miktar > 0 || (k.tutar != null && k.tutar !== 0))) {
    for (let i = kalemlerHam.length - 1; i >= 0; i--) {
      const k = kalemlerHam[i];
      if (!k._meta.supheli && !k.miktar && !(k.mf > 0) && (tamKalemVar || k.tutar == null || k.tutar === 0)) {
        const { satir, devam } = kalemSatirlari[i];
        const metni = [satir, ...devam].map((j) => cozum[j]).join(' ');
        if (tabloda(satir) && k.miktar === null && (!gurultulu || urunAdiMakulMu(k.urun_adi)) && (adFiyatSatiri(metni) || barkodluBosKalem(metni))) {
          k._meta.supheli = true;
          if (!k._meta.belirsiz.includes('miktar')) k._meta.belirsiz.push('miktar');
          continue;
        }
        kalemlerHam.splice(i, 1);
        kalemSatirlari.splice(i, 1);
      }
    }
  }
  // Kutu, adet, koli gibi birimler tam sayılır: küsuratlı adet başka bir sütunun sayısıdır ("58,9 KUTU"), değer olarak alınmaz
  for (const k of kalemlerHam) {
    if (k.miktar === null || Number.isInteger(k.miktar) || !birimCoz(k.birim || '')) continue;
    k.miktar = null;
    if (!k._meta.belirsiz.includes('miktar')) k._meta.belirsiz.push('miktar');
  }
  // Başlıkta satır tutarı sütunu yoksa sondaki sayı KDV tutarıdır; adet × fiyat doğrulamadıkça tutar sayılmaz
  if (cozum.some((s) => SH.tutarSutunuYok(SH.baslikDuzelt(s))) && !cozum.some((s) => SH.esnekSutunlar(SH.baslikDuzelt(s)))) {
    for (const k of kalemlerHam) {
      if (k.tutar === null || satirTutariUyusuyor(k)) continue;
      Object.assign(k, { tutar: null, kdv_tutari: null });
      k._meta.belirsiz.push('tutar', 'kdv_tutari');
    }
  }
  const dahilKalemler = kalemlerHam.filter((k, i) => tablolar[kalemSatirlari[i].satir]?.dahilFiyat && !k._meta.kdv_dahil);
  const kdvDahilKaldi = dahilKalemler.length > 0 && !(dahilKalemler.length === kalemlerHam.length && kdvDahilFiyatlariCevir(kalemlerHam, baslikHam));
  celiskiliMiktariBosalt(kalemlerHam, kalemSatirlari, cozum);

  belgeParaOnEkleriniCoz(baslikHam, paraCozum, dolu, kalemlerHam);
  const { _yer: yerler, _kdv_oranlari: kdvOranlari, _ciplak_toplam: ciplakToplam, _tarih_irsaliyeden: tarihIrsaliyeden, _bozuk_no: bozukNo, _gib_yazi: gibYazi, _ayracsiz_tarihler: ayracsizTarihler, ...baslikAlanlari } = baslikHam;
  SH.belgeyleKesinlestir(kalemlerHam, baslikAlanlari);
  const uyarilar = [];
  const kesikFis = termalOzet?.kesik;
  if (kesikFis) {
    kesikSatirlariDenetle(kesikFis, kalemlerHam, baslikAlanlari, (i) => { yerler.toplam = { i: dolu.indexOf(i) }; });
    // Kesik kenara dayanan e-Fatura numarasının son hanesi de yarımdır; tam basılmış "Fatura No" alınır
    const etiketli = satirlar.map((s, i) => ({ i, no: s.match(/\bFatura\s+N[o0]\s*[:.]\s*(\d{8,12})$/i)?.[1] })).find((x) => x.no);
    const kenar = satirlar.map((s) => s.match(/(?<![A-Z0-9])((?=[A-Z0-9]{0,2}[A-Z])[A-Z0-9]{3}20\d{8,11})$/i)?.[1]).find(Boolean);
    if (!qr?.fatura_no && etiketli && kenar && (baslikAlanlari.fatura_no === kenar.toUpperCase() || baslikAlanlari.fatura_no === etiketli.no)) {
      baslikAlanlari.fatura_no = etiketli.no;
      yerler.fatura_no = { i: dolu.indexOf(etiketli.i) };
      uyarilar.push(`Kâğıdın sağ kenarı kesik, e-Fatura numarasının sonu basılmamış ("${kenar.slice(0, 15)}…"). Belgedeki Fatura No (${etiketli.no}) alındı; aynı fatura e-Fatura olarak da gelirse ikinci kez stoğa almayın.`);
    }
    const eksikler = [...kesikFis.eksik.map((alan) => ALAN_ADI[alan]), ...(kalemlerHam.some((k) => k._meta.iki_satir && k._meta.belirsiz.includes('tutar')) ? ['satır tutarı'] : [])];
    if (eksikler.length) uyarilar.push(`Kâğıdın sağ kenarı kesik, kuruşlar basılmamış: ${eksikler.join(', ')} boş bırakıldı. Faturanın aslına bakıp yazın.`);
  }
  if (kdvDahilKaldi) {
    uyarilar.push('Belgede birim fiyatlar KDV dahil yazılmış, KDV hariç fiyata çevrilemedi; birim fiyat ve tutarları belgeyle kontrol edin.');
    // KDV'li tutardan hesaplanan KDV yanlıştır
    for (const k of dahilKalemler) if (k._meta.hesaplanan.includes('kdv_tutari')) k.kdv_tutari = null;
  }
  if (!baslikAlanlari.tarih && !qr?.tarih) {
    const ilkKalem = kalemSatirlari.length ? kalemSatirlari[0].satir : satirlar.findIndex((s) => ozetSatiriMi(s) && /\d[.,]\d{2}/.test(s));
    const saatli = saatliTarihBul(satirlar, tabloBas > 0 ? tabloBas : ilkKalem);
    if (saatli.tarih) {
      baslikAlanlari.tarih = saatli.tarih;
      yerler.tarih = { i: dolu.indexOf(saatli.i) };
      uyarilar.push(`Fatura tarihi etiketi okunamadı; belgenin üstündeki saatli tarih (${gunYaz(saatli.tarih)}) alındı, belgeyle kontrol edin.`);
    } else if (saatli.cok) uyarilar.push('Belgede birden çok tarih var, hangisinin fatura tarihi olduğu okunamadı; boş bırakıldı, belgeyle kontrol edin.');
  }
  if (bozukNo && !qr?.fatura_no) {
    yerler.fatura_no = { ...yerler.fatura_no, bozukNo };
    uyarilar.push(`Fatura numarası eksik ya da bozuk okundu: "${bozukNo}" (${bozukNo.length === 16 ? 'biçimi yanlış' : `${bozukNo.length} karakter; 16 karakter olmalı`}). Boş bırakıldı, belgeye bakıp tamamlayın.`);
  }
  if (gibYazi?.no && !qr?.fatura_no && baslikAlanlari.fatura_no === gibYazi.no) {
    yerler.fatura_no = { ...yerler.fatura_no, onarilanNo: gibYazi.ham };
    uyarilar.push(`Fatura numarası "${gibYazi.ham}" okundu; ${gibYazi.no} olarak düzeltildi, belgeyle kontrol edin.`);
  } else if (gibYazi && !gibYazi.no && !qr?.fatura_no && !kesikFis && !String(baslikAlanlari.fatura_no || '').includes(gibYazi.ham)) {
    yerler.fatura_no = { ...yerler.fatura_no, icNo: gibYazi.ham };
    uyarilar.push(`e-Fatura numarası okunamadı ("${gibYazi.ham}"). ${baslikAlanlari.fatura_no ? `Belgedeki Fatura No (${baslikAlanlari.fatura_no}) alındı; aynı fatura e-Fatura olarak da gelirse ikinci kez stoğa almayın.` : 'Belgeye bakıp yazın.'}`);
  }
  if (!qr?.fatura_no && kirpikFaturaNo(baslikAlanlari.fatura_no, hamMetin)) {
    const no = baslikAlanlari.fatura_no;
    yerler.fatura_no = { ...yerler.fatura_no, kirpikNo: no };
    uyarilar.push(`Fatura numarası eksik okunmuş olabilir: "${no}" (${no.length} karakter; e-Fatura numarası 16 karakterdir). Belgeyle kontrol edin.`);
  }
  // Satırın kendi vadesi temiz okunduysa ayracı düşmüş başlık vadesinden önce gelir
  if (ayracsizTarihler.vade_tarihi && a4.tarihler.size && baslikAlanlari.vade_tarihi === ayracsizTarihler.vade_tarihi.iso) {
    baslikAlanlari.vade_tarihi = null;
    delete ayracsizTarihler.vade_tarihi;
  }
  for (const [alan, e] of Object.entries(ayracsizTarihler)) {
    if (baslikAlanlari[alan] !== e.iso || (alan === 'tarih' && qr?.tarih)) continue;
    yerler[alan] = { ...yerler[alan], ayracsiz: e.ham };
    uyarilar.push(`${ALAN_ADI[alan]} eksik ayraçla okundu ("${e.ham}"); ${gunYaz(e.iso)} olarak alındı, belgeyle kontrol edin.`);
  }
  if (tarihIrsaliyeden) uyarilar.push('Fatura tarihi bulunamadı; İrsaliye tarihi fatura tarihi olarak alındı, belgeyle kontrol edin.');
  const onarimlar = {};
  if (gurultulu) {
    // Tarihler makul aralıkta değilse tek rakamlık OCR karışıklığıyla düzeltilir; düzeltilemezse boş kalır
    const bugun = yerelGun();
    const tarihSonuc = tarihOnar(baslikAlanlari.tarih, `${Number(bugun.slice(0, 4)) - 5}${bugun.slice(4)}`, gunEkleIso(bugun, FATURA_ILERI_GUN));
    if (tarihSonuc) {
      baslikAlanlari.tarih = tarihSonuc.iso;
      if (!tarihSonuc.iso || tarihSonuc.duzeltildi) onarimlar.tarih = tarihSonuc;
    }
    const f = baslikAlanlari.tarih;
    const vadeSonuc = tarihOnar(baslikAlanlari.vade_tarihi, f || '2000-01-01', f ? gunEkleIso(f, 731) : gunEkleIso(bugun, 731));
    if (vadeSonuc) {
      baslikAlanlari.vade_tarihi = vadeSonuc.iso;
      if (!vadeSonuc.iso || vadeSonuc.duzeltildi) onarimlar.vade_tarihi = vadeSonuc;
    }
    const denetim = tutarlilikDenetle(baslikAlanlari, kalemlerHam, ciplakToplam);
    uyarilar.push(...denetim.uyarilar);
    for (const alan of denetim.bosaltilan) onarimlar[alan] = { iso: null, tutarsiz: true };
    for (const [alan, o] of Object.entries(onarimlar)) {
      if (o.duzeltildi) uyarilar.push(`${ALAN_ADI[alan]} OCR'da bozuk okundu (${o.ham}); ${o.iso} olarak düzeltildi, belgeyle kontrol edin.`);
      else if (o.reddedildi) uyarilar.push(`${ALAN_ADI[alan]} makul değil (${o.ham}); boş bırakıldı.`);
    }
    uyarilar.unshift('Belge fotoğrafı gürültülü okundu; tüm alanları belgeyle karşılaştırın.');
  }
  const tekVade = tekVadeSatiri(cozum, baslikAlanlari.toplam);
  // Makul olmayan tarih (fatura tarihinden önce ya da iki yıldan uzak) kanıt sayılmaz; yukarıdaki düzeltme kalır
  const vadeAlt = baslikAlanlari.tarih || '2000-01-01';
  if (tekVade && tekVade.satir.iso >= vadeAlt && tekVade.satir.iso <= gunEkleIso(baslikAlanlari.tarih || yerelGun(), 731)) {
    const { satir, ortalama, kesin } = tekVade;
    if (kesin && baslikAlanlari.vade_tarihi !== satir.iso) {
      baslikAlanlari.vade_tarihi = satir.iso;
      yerler.vade_tarihi = { i: dolu.indexOf(satir.i) };
      delete onarimlar.vade_tarihi;
    }
    if (ortalama && ortalama !== satir.iso) {
      const alinan = baslikAlanlari.vade_tarihi;
      yerler.vade_tarihi = { ...yerler.vade_tarihi, baskaVade: gunYaz(alinan === satir.iso ? ortalama : satir.iso) };
      uyarilar.push(`Belgede iki farklı vade okundu: vade satırında ${gunYaz(satir.iso)}, "Ortalama Vade"de ${gunYaz(ortalama)}. ${alinan ? `${gunYaz(alinan)} alındı, belgeyle` : 'Belgeyle'} kontrol edin.`);
    }
  }
  const makulVade = (iso) => iso >= vadeAlt && iso <= gunEkleIso(baslikAlanlari.tarih || yerelGun(), 731);
  const vadeSatirlariTum = vadeSatirlariBul(cozum, makulVade);
  // Taksitli fiş: tek vade tutulur. Borç geç görünmesin diye ilk ödeme günü yazılır, bütün taksitler uyarıda sayılır.
  const yalinTaksitler = vadeSatirlariTum.filter((v, j, hepsi) => v.yalin && !hepsi.some((x, n) => n !== j && x.yalin && x.tutar === v.tutar
    && (x.iso === v.iso && v.iso !== null ? n < j : v.iso === null && v.tutar !== null && kurus(v.tutar) === kurus(baslikAlanlari.toplam ?? null))));
  // "Vade = tarih | tutar" satırı olmayan belgede taksitler "Vade Tarihi: ..." diye yazılmış olabilir
  const taksitler = yalinTaksitler.length ? yalinTaksitler : etiketliTaksitler(cozum, makulVade);
  const taksitli = taksitler.length > 1 && (new Set(taksitler.map((v) => v.iso)).size > 1 || taksitler.every((v) => v.iso === null));
  if (taksitli) {
    // İlk taksidin tarihi okunamadıysa sonrakinin tarihi yazılmaz: borç geç görünürdü
    const ilk = taksitler[0].iso === null ? null : taksitler.filter((v) => v.iso).reduce((a, b) => (b.iso < a.iso ? b : a));
    baslikAlanlari.vade_tarihi = ilk?.iso ?? null;
    yerler.vade_tarihi = { i: dolu.indexOf((ilk || taksitler[0]).i), taksit: taksitler.length };
    delete onarimlar.vade_tarihi;
    const liste = taksitler.map((v) => `${v.iso ? gunYaz(v.iso) : 'tarihi okunamadı'}${v.tutar === null ? '' : ` – ${lira(v.tutar)}`}`).join('; ');
    uyarilar.push(`Faturada ${taksitler.length} taksit var: ${liste}. ${ilk ? `Ödeme günü olarak en erken tarih (${gunYaz(ilk.iso)}) yazıldı; öbür taksitleri ayrıca takip edin.` : 'İlk taksidin tarihi okunamadığı için ödeme günü boş bırakıldı; belgeye bakıp yazın.'}`);
  }
  if (!taksitli && !baslikAlanlari.vade_tarihi && a4.tarihler.size) {
    // Satırların vadesi farklıysa en uzun olan alınır (vade günü sütunuyla aynı kural)
    const [i, tarih] = [...a4.tarihler].reduce((a, b) => (b[1] > a[1] ? b : a));
    baslikAlanlari.vade_tarihi = tarih;
    const farkli = [...new Set(a4.tarihler.values())].sort();
    if (farkli.length > 1) uyarilar.push(`Satırlarda farklı vade tarihleri var (${farkli.map(gunYaz).join(', ')}); en uzun vade (${gunYaz(tarih)}) alındı.`);
    yerler.vade_tarihi = { i: dolu.indexOf(i) };
  }
  // Satırlarda "Vade" (gün) sütunu varsa ve başlıkta vade yoksa en uzun vade alınır; vade tarihi
  // normalize içinde fatura tarihi + vade günü olarak hesaplanır
  if (!taksitli && baslikAlanlari.vade_gunu === null && !baslikAlanlari.vade_tarihi) {
    const vadeSatirlari = kalemSatirlari.flatMap((k) => [k.satir, ...k.devam].filter((i) => satirVadeGunleri.has(i)).slice(0, 1));
    const gunler = vadeSatirlari.map((i) => satirVadeGunleri.get(i));
    if (gunler.length) {
      baslikAlanlari.vade_gunu = Math.max(...gunler);
      yerler.vade_gunu = { i: dolu.indexOf(vadeSatirlari[gunler.indexOf(baslikAlanlari.vade_gunu)]) };
      if (new Set(gunler).size > 1) uyarilar.push(`Satırlarda farklı vade günleri var (${[...new Set(gunler)].sort((a, b) => a - b).join(', ')}); en uzun vade (${baslikAlanlari.vade_gunu} gün) alındı.`);
    }
  }
  // Okunamayan vade sessiz kalırsa ödeme günü tedarikçi kartından başka tarihe hesaplanır
  if (!taksitli && !baslikAlanlari.vade_tarihi && baslikAlanlari.vade_gunu === null && !qr?.vade_tarihi && vadeSatirlariTum.length) {
    const okunan = new Set(vadeSatirlariTum.filter((v) => v.iso).map((v) => v.iso));
    const v = okunan.size === 1 ? vadeSatirlariTum.find((x) => x.iso) : vadeSatirlariTum[0];
    yerler.vade_tarihi = { i: dolu.indexOf(v.i), vadeHam: v.ham };
    if (okunan.size === 1) {
      baslikAlanlari.vade_tarihi = v.iso;
      delete onarimlar.vade_tarihi;
      uyarilar.push(`Vade tarihi "${v.ham}" biçiminde okundu; ${gunYaz(v.iso)} olarak alındı, belgeyle kontrol edin.`);
    } else if (!onarimlar.vade_tarihi) uyarilar.push(`Vade tarihi okunamadı${v.ham ? ` ("${v.ham}")` : ''}; boş bırakıldı. Belgeye bakıp yazın, yazılmazsa tedarikçinin vadesinden hesaplanır.`);
  }
  uyarilar.push(...supheliUyarilari(kalemlerHam, okunamayanlar, adsiz));
  for (const i of SH.kurusSuphesi(kalemlerHam.map((k) => (a4.hesaplananTutarlar.has(k) ? { ...k, tutar: null } : k)), baslikAlanlari).slice(0, 5)) {
    uyarilar.push(`${i + 1}. satır (${kalemlerHam[i].urun_adi}): adet × fiyat ile tutar arasında birkaç kuruş fark var; bir rakam yanlış okunmuş olabilir.`);
  }
  a4TutarlariniEsitle(kalemlerHam, a4.hesaplananTutarlar, baslikAlanlari.kdv_haric);
  const odeme = metindenOdemeSekli(hamMetin);
  if (odeme) {
    baslikAlanlari.odeme_sekli = odeme.odeme_sekli;
    baslikAlanlari.odeme_dayanak = odeme.dayanak;
  }
  const metinVeri = normalize({ ...baslikAlanlari, belge_tipi, kalemler: kalemlerHam });
  let veri = qr ? normalize({ ...baslikAlanlari, belge_tipi, kalemler: kalemlerHam }, qr) : metinVeri;
  if (['iade', 'fiyat_farki'].includes(belge_tipi)) veri.baslik.belge_turu = belge_tipi;
  if (qr && secenek.oncelik === 'metin') {
    // PDF metin katmanı karekoddan önce gelir; karekod yalnız boş alanı doldurur (çelişki kaynaklarda görünür)
    const baslik = { ...veri.baslik };
    for (const [alan, deger] of Object.entries(metinVeri.baslik)) if (deger !== null && (alan !== 'para_birimi' || yerler.para_birimi)) baslik[alan] = deger;
    veri = { ...veri, baslik };
  }
  const sonuc = {
    baslik: veri.baslik,
    kalemler: veri.kalemler,
    belge_tipi: veri.baslik.belge_tipi || belge_tipi
  };
  const satirBilgisi = (i) => (i === null || i === undefined || i < 0 ? null : bilgi[i] || null);
  const baslikYerleri = {};
  for (const [alan, y] of Object.entries(yerler)) {
    if (!y) continue;
    const ham = y.i === undefined || y.i < 0 ? null : dolu[y.i];
    baslikYerleri[alan] = { ...y, satir: satirBilgisi(ham) };
    const b = ham === null ? null : bulanikSatir[ham];
    if (b && b.bulanik) baslikYerleri[alan].bulanik = b.satir;
  }
  for (const [alan, o] of Object.entries(onarimlar)) baslikYerleri[alan] = { ...(baslikYerleri[alan] || {}), onarim: o };
  Object.defineProperty(sonuc, 'kaynak', {
    enumerable: false,
    value: {
      metinBaslik: metinVeri.baslik,
      qr: qr || null,
      oncelik: secenek.oncelik === 'metin' ? 'metin' : 'qr',
      gurultulu,
      uyarilar,
      baslik: baslikYerleri,
      kdvOranlari: kdvOranlari.map((d) => ({ oran: d.oran, tutar: d.tutar, satir: satirBilgisi(dolu[d.i]) })),
      kalemler: kalemSatirlari.slice(0, veri.kalemler.length).map((k) => ({
        satir: satirBilgisi(k.satir), devam: k.devam.map(satirBilgisi).filter(Boolean), meta: k.meta
      }))
    }
  });
  return sonuc;
}

// ---- Alan kaynakları (Paket 18) ----
// Her kritik alan için okunan değer, orijinal satır metni, sayfa, varsa konum (satır kutusu), okuma yolu ve
// kontrol gerekçesi. Güven yalnız OCR motorunun ölçtüğü satır güvenidir; ölçüm yoksa boş kalır.
const BASLIK_KAYNAK_ALANLARI = ['tedarikci_ad', 'tedarikci_vkn', 'fatura_no', 'tarih', 'vade_tarihi', 'vade_gunu', 'ettn', 'mal_hizmet_toplam', 'kdv_haric', 'iskonto', 'kdv', 'toplam'];
const ZORUNLU_BASLIK = ['tedarikci_ad', 'fatura_no', 'tarih', 'toplam'];
const KALEM_KAYNAK_ALANLARI = ['urun_adi', 'barkod', 'miktar', 'mf', 'birim', 'birim_fiyat', 'psf', 'iskonto_orani', 'kdv_orani', 'kdv_tutari', 'tutar', 'parti_no', 'skt'];
const DEVAM_ALANLARI = new Set(['barkod', 'parti_no', 'skt']);
const DUSUK_OCR_GUVENI = 75;
const ALAN_ADI = {
  tedarikci_ad: 'Satıcı adı', tedarikci_vkn: 'Satıcı VKN', fatura_no: 'Fatura no', tarih: 'Fatura tarihi', vade_tarihi: 'Vade tarihi',
  ettn: 'ETTN', vade_gunu: 'Vade günü', mal_hizmet_toplam: 'Mal/hizmet toplamı', kdv_haric: 'KDV hariç toplam', iskonto: 'Toplam iskonto', kdv: 'Toplam KDV', toplam: 'Ödenecek tutar'
};
const ayniDeger = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.round(a * 100) === Math.round(b * 100) : String(a) === String(b));
const lira = (n) => Number(n).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const metinKirp = (m) => (m === null || m === undefined ? null : String(m).slice(0, 500));

// konumlar: [{ sayfa, satirlar: [{ metin, x, y, genislik, yukseklik, guven }] }] -> satır metniyle eşleşen kutu
function konumBulucu(konumlar) {
  const sayfalar = new Map();
  for (const s of Array.isArray(konumlar) ? konumlar : []) {
    const harita = new Map();
    for (const st of s.satirlar || []) {
      const anahtar = String(st.metin || '').replace(/\s+/g, ' ').trim();
      if (!anahtar) continue;
      if (!harita.has(anahtar)) harita.set(anahtar, []);
      harita.get(anahtar).push(st);
    }
    sayfalar.set(Number(s.sayfa), harita);
  }
  const atanan = new Map();
  return (satir) => {
    if (!satir) return null;
    const kimlik = `${satir.sayfa}:${satir.sira}`;
    if (atanan.has(kimlik)) return atanan.get(kimlik);
    const liste = sayfalar.get(satir.sayfa)?.get(satir.metin);
    const k = liste && liste.length ? liste.shift() : null;
    atanan.set(kimlik, k);
    return k;
  };
}

function kaynakSatiri({ alan, kalemSira = null, deger, yol, satir = null, konum = null, ozgunBelgeId = null, secili = true, gerekceler = [], orijinal = undefined }) {
  const guven = konum && Number.isFinite(konum.guven) ? konum.guven : null;
  const nedenler = [...gerekceler];
  if (guven !== null && guven < DUSUK_OCR_GUVENI) nedenler.push(`OCR satır güveni düşük (%${guven})`);
  return {
    alan, kalem_sira: kalemSira, deger: deger === undefined ? null : deger,
    orijinal_metin: metinKirp(orijinal === undefined ? satir?.metin : orijinal), yol, ozgun_belge_id: ozgunBelgeId,
    sayfa: satir?.sayfa ?? null,
    x: konum ? konum.x : null, y: konum ? konum.y : null, genislik: konum ? konum.genislik : null, yukseklik: konum ? konum.yukseklik : null,
    guven, secili, kontrol: nedenler.length > 0, gerekce: nedenler.length ? nedenler.join('; ') : null
  };
}

// sonuc: metindenFaturaCoz çıktısı. yol: 'pdf_metin' | 'ocr'. Dönüş: { satirlar, celiskiler }
// dusukSayfalar: çözünürlüğü düşük fotoğrafların sayfa numaraları. Numara ve tarih başka bir değerle doğrulanamadığından orada kontrol ister.
function alanKaynaklari(sonuc, { yol, konumlar = null, ozgunBelgeId = null, dusukSayfalar = [] } = {}) {
  const k = sonuc && sonuc.kaynak;
  if (!k) return { satirlar: [], celiskiler: [] };
  const konumu = konumBulucu(konumlar);
  const satirlar = [];
  const celiskiler = [];
  const yolAdi = yol === 'pdf_metin' ? 'PDF metni' : 'OCR';
  for (const alan of BASLIK_KAYNAK_ALANLARI) {
    const secilen = sonuc.baslik[alan] ?? null;
    const metinDegeri = k.metinBaslik[alan] ?? null;
    const qrDegeri = k.qr && k.qr[alan] !== undefined ? k.qr[alan] : null;
    const yer = k.baslik[alan] || null;
    const gerekceler = [];
    if (yer?.sezgisel && !yer.kart) gerekceler.push(alan === 'tedarikci_vkn' ? 'Satıcı/alıcı ayrımı etiketle yapılamadı; satıcı VKN tahmin edildi' : 'Satıcı adı etiketsiz satırdan tahmin edildi');
    if (yer?.bulanik) gerekceler.push(`OCR etiketi ya da sayısı bozuk okundu; "${yer.bulanik}" olarak yorumlandı`);
    if (yer?.paraOnEki) gerekceler.push(`OCR para simgesi hesapla doğrulandı: "${yer.paraOnEki}"`);
    if (yer?.onarim?.duzeltildi) gerekceler.push(`Tarih makul değildi (${yer.onarim.ham}); tek rakamlık OCR karışıklığı düzeltildi, güven düşük`);
    if (yer?.onarim?.reddedildi) gerekceler.push(`Okunan tarih makul değil (${yer.onarim.ham}); boş bırakıldı`);
    if (yer?.onarim?.tutarsiz) gerekceler.push('Toplamlar birbirini tutmadığı için boş bırakıldı');
    if (k.gurultulu && metinDegeri !== null) gerekceler.push('Gürültülü OCR metninden okundu; belgeyle karşılaştırın');
    if (['fatura_no', 'tarih'].includes(alan) && metinDegeri !== null && !ayniDeger(metinDegeri, qrDegeri) && dusukSayfalar.includes(yer?.satir?.sayfa ?? 1)) {
      gerekceler.push('Fotoğrafın çözünürlüğü düşük; belgeyle karşılaştırın');
    }
    if (yer?.bozukNo) gerekceler.push(`Belgede "${yer.bozukNo}" okundu; 16 karakterlik numara biçimini tutmadığı için alınmadı`);
    if (yer?.kirpikNo && metinDegeri !== null) gerekceler.push('Numara eksik okunmuş olabilir; e-Fatura numarası 16 karakterdir');
    if (yer?.ayracsiz) gerekceler.push(`Tarihin bir ayracı okunamadı: "${yer.ayracsiz}"`);
    if (yer?.vadeHam) gerekceler.push(`Vade belgede "${yer.vadeHam}" okundu`);
    if (yer?.taksit) gerekceler.push(`Belgede ${yer.taksit} taksit var; yalnız en erken ödeme günü tutulur`);
    if (yer?.onarilanNo) gerekceler.push(`Numara "${yer.onarilanNo}" okundu; harf ve boşluk düzeltildi`);
    if (yer?.icNo) gerekceler.push(`e-Fatura numarası okunamadı ("${yer.icNo}"); fişteki Fatura No alındı`);
    if (yer?.baskaVade) gerekceler.push(`Belgede başka bir vade de okundu: ${yer.baskaVade}`);
    if (yer?.kart) gerekceler.push(`Satıcı adı, vergi numarası aynı olan tedarikçi kartından alındı; belgede okunan: "${yer.kart}"`);
    if (yer?.celiski) gerekceler.push(`Belgede birden çok satıcı VKN'si okundu (${yer.celiski.length}); alan boş bırakıldı`);
    if (alan === 'kdv' && yer?.oranlardan) {
      gerekceler.push(`KDV oranlara göre toplandı: ${k.kdvOranlari.map((d) => `%${d.oran} ${lira(d.tutar)}`).join(' + ')}`);
    } else if (alan === 'kdv' && metinDegeri !== null && k.kdvOranlari.length) {
      const ara = para(k.kdvOranlari.reduce((t, d) => t + kurus(d.tutar), 0n));
      if (ara !== metinDegeri) gerekceler.push(`Yazılı KDV toplamı (${lira(metinDegeri)}) ile oran satırlarının toplamı (${lira(ara)}) farklı`);
    }
    if (metinDegeri !== null && qrDegeri !== null && !ayniDeger(metinDegeri, qrDegeri)) {
      const once = k.oncelik === 'metin' ? yol : 'qr';
      const neden = `Kaynaklar çelişiyor: ${yolAdi} ${metinDegeri}, karekod ${qrDegeri}; öncelik ${once === 'qr' ? 'karekod' : yolAdi}`;
      celiskiler.push({ alan, kalem_sira: null, kaynaklar: [{ yol, deger: metinDegeri }, { yol: 'qr', deger: qrDegeri }], secilen });
      satirlar.push(kaynakSatiri({ alan, deger: metinDegeri, yol, satir: yer?.satir, konum: konumu(yer?.satir), ozgunBelgeId, secili: ayniDeger(secilen, metinDegeri), gerekceler: [...gerekceler, neden] }));
      satirlar.push(kaynakSatiri({ alan, deger: qrDegeri, yol: 'qr', orijinal: null, secili: ayniDeger(secilen, qrDegeri), gerekceler: [neden] }));
      continue;
    }
    if (metinDegeri !== null && (qrDegeri === null || ayniDeger(secilen, metinDegeri))) {
      if (!yer || !yer.satir) gerekceler.push('Değerin okunduğu satır bulunamadı; kaynağı belirsiz');
      satirlar.push(kaynakSatiri({ alan, deger: metinDegeri, yol, satir: yer?.satir, konum: konumu(yer?.satir), ozgunBelgeId, gerekceler }));
      if (qrDegeri !== null) satirlar.push(kaynakSatiri({ alan, deger: qrDegeri, yol: 'qr', orijinal: null, secili: false }));
    } else if (qrDegeri !== null) {
      satirlar.push(kaynakSatiri({ alan, deger: qrDegeri, yol: 'qr', orijinal: null }));
    } else if (ZORUNLU_BASLIK.includes(alan) || gerekceler.length) {
      // Okunamayan zorunlu alan uydurulmaz, sıfır yazılmaz: boş ve kontrol gerekli
      satirlar.push(kaynakSatiri({ alan, deger: null, yol, satir: yer?.satir, konum: konumu(yer?.satir), ozgunBelgeId, orijinal: yer?.satir?.metin ?? null, gerekceler: [...gerekceler, `${ALAN_ADI[alan]} belgede okunamadı; boş bırakıldı`] }));
    }
  }
  sonuc.kalemler.forEach((kalem, i) => {
    const ks = k.kalemler[i];
    if (!ks) return;
    const meta = ks.meta || { belirsiz: [], duzeltilen: [], hesaplanan: [] };
    const konum = konumu(ks.satir);
    const devamMetni = ks.devam.map((d) => d.metin).join(' / ');
    for (const alan of KALEM_KAYNAK_ALANLARI) {
      const deger = kalem[alan] ?? null;
      const belirsiz = meta.belirsiz.includes(alan);
      if (deger === null && !belirsiz) continue;
      const gerekceler = [];
      if (belirsiz) gerekceler.push('Rakam okunamadı; değer uydurulmadı, boş bırakıldı');
      for (const d of meta.duzeltilen.filter((x) => x.alan === alan)) gerekceler.push(`OCR harf/rakam düzeltmesi: "${d.ham}" → ${d.yeni}`);
      if (meta.adet_hesap && alan === 'miktar' && deger !== null) gerekceler.push(`${meta.adet_okunan ? `Okunan miktar ("${meta.adet_okunan}") satır tutarını vermiyor` : 'Miktar okunamadı'}; satır tutarı ÷ net birim fiyattan hesaplandı`);
      if (meta.adet_dogrulanmadi && alan === 'miktar') gerekceler.push('Miktar satır tutarıyla doğrulanamadı; belgeyle karşılaştırın');
      if (meta.kdv_dahil && (alan === 'birim_fiyat' || meta.kdv_dahil.tutar !== null && ['tutar', 'kdv_tutari'].includes(alan))) gerekceler.push(`KDV dahil sütun KDV hariç değere çevrildi (%${kalem.kdv_orani}); belgedeki birim ${lira(meta.kdv_dahil.birim_fiyat)}${meta.kdv_dahil.tutar === null ? '' : `, tutar ${lira(meta.kdv_dahil.tutar)}`}`);
      else if (meta.hesaplanan.includes(alan)) gerekceler.push(`Belgede ayrı sütun yok; ${alan === 'kdv_orani' ? 'KDV tutarı' : 'KDV oranı'} ve satır tutarından hesaplandı`);
      if (meta.atama_belirsiz && ['birim_fiyat', 'kdv_tutari'].includes(alan)) gerekceler.push('Sayı sütunlarının sırası kesinleşmedi; belgeyle karşılaştırın');
      if (meta.net_fiyat && alan === 'birim_fiyat') gerekceler.push(`Birim fiyat iskontolu (net) alındı: DSF ${lira(meta.net_fiyat.dsf)} − iskonto ${lira(meta.net_fiyat.iskonto)}`);
      if (meta.atlanan && ['birim_fiyat', 'kdv_tutari'].includes(alan)) gerekceler.push(`Okunamayan sütun yok sayıldı: ${meta.atlanan.join(' ')}`);
      if (alan === 'barkod' && meta.barkod_ham) gerekceler.push(`OCR harf/rakam düzeltmesi: "${meta.barkod_ham}" → ${deger}`);
      if (alan === 'barkod' && deger && /^\d{13,14}$/.test(deger) && !gtinGecerli(deger)) gerekceler.push('Barkod kontrol hanesi tutmuyor');
      if (k.gurultulu) gerekceler.push('Gürültülü OCR metninden okundu; belgeyle karşılaştırın');
      if (alan === 'iskonto_orani' && meta.iskonto_zinciri) gerekceler.push(`Zincir iskonto ${meta.iskonto_zinciri.map((o) => `%${o}`).join(' + ')} birleşik %${deger} olarak hesaplandı`);
      const kontrolsuzNot = alan === 'iskonto_orani' && meta.iskonto_zinciri && gerekceler.length === 1;
      const satir = kaynakSatiri({
        alan, kalemSira: i + 1, deger, yol, satir: ks.satir, konum, ozgunBelgeId, gerekceler,
        orijinal: DEVAM_ALANLARI.has(alan) && devamMetni ? `${ks.satir?.metin || ''} / ${devamMetni}` : undefined
      });
      if (kontrolsuzNot) satir.kontrol = false;
      satirlar.push(satir);
    }
  });
  return { satirlar, celiskiler };
}

module.exports = { metindenFaturaCoz, vknGecerli, haricVknKaynagiKaydet, ocrSayiDuzelt, belgeTipiBul, iadeBilgileri, devirSatiriMi, alanKaynaklari, BASLIK_KAYNAK_ALANLARI, KALEM_KAYNAK_ALANLARI, ZORUNLU_BASLIK, ALAN_ADI };
