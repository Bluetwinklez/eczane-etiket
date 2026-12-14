// Yerel OCR (Tesseract) metninden Turkce eczane deposu alis/iade/fiyat farki faturasi ayristirici.
// Dis AI saglayici kapaliyken cevrimdisi calisir; sonuc faturaOku.normalize ile dogrulanir.
const { sayiCoz, normalize } = require('./faturaOku');
const { gecerliGun } = require('./zaman');

const y2 = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? null : Math.round(Number(n) * 100) / 100);
const buyukTr = (m) => String(m || '').toLocaleUpperCase('tr-TR');

// Yalnizca barkod ve sayisal parcalarda OCR'da sik karisan harfleri rakama cevirir
function ocrSayiDuzelt(metin) {
  return String(metin || '')
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/S/g, '5');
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
  return 'alis';
}

const TARIH_ISO_DESEN = '(?<iso>\\d{4}-\\d{2}-\\d{2})';
const TARIH_TR_DESEN = '(?<gun>\\d{1,2})[./-](?<ay>\\d{1,2})[./-](?<yil>\\d{4})';
const TARIH_ADAYI = new RegExp(`\\b(?:${TARIH_ISO_DESEN}|${TARIH_TR_DESEN})\\b`);
const TEKIL_TARIH_SATIR = new RegExp(`^(?:${TARIH_ISO_DESEN}|${TARIH_TR_DESEN})$`);
const TARIH_ETIKETI = /(?:(?<vade_tarihi>VADE\s*TAR[İI]H[İI]?|SON\s*ÖDEME(?:\s*TAR[İI]H[İI]?)?|\bVADE\b)|(?<tarih>FATURA\s*TAR[İI]H[İI]?|BELGE\s*TAR[İI]H[İI]?|DÜZENLEME\s*TAR[İI]H[İI]?|^\s*TAR[İI]H[İI]?\b))/g;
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

function tarihBul(parca) {
  const m = String(parca || '').match(TARIH_ADAYI);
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
    baslangic: m.index,
    bitis: m.index + m[0].length
  }));
  return eslesmeler.map((e, i) => ({
    alan: e.alan,
    onEk: ust.slice(0, e.baslangic),
    parca: ust.slice(e.bitis, i + 1 < eslesmeler.length ? eslesmeler[i + 1].baslangic : ust.length)
  }));
}

function satirTarihleriniAyristir(ust, sonrakiSatir = '') {
  const sonuc = { tarih: null, vade_tarihi: null };
  const dilimler = etiketDilimleriniBul(ust, TARIH_ETIKETI);
  for (const { alan, onEk, parca } of dilimler) {
    let bulunan = tarihBul(parca);
    if (!bulunan && dilimler.length === 1 && !TARIH_ADAYI.test(parca)) {
      bulunan = tarihBul(onEk);
    }
    if (!bulunan && dilimler.length === 1 && !TARIH_ADAYI.test(parca) && sonrakiSatir) {
      const temizSonraki = String(sonrakiSatir).trim();
      if (TEKIL_TARIH_SATIR.test(temizSonraki)) bulunan = tarihBul(temizSonraki);
    }
    if (bulunan && !sonuc[alan]) sonuc[alan] = bulunan;
  }
  return sonuc;
}

const BIRIMLER = new Set(['ADET', 'KUTU', 'ŞİŞE', 'SISE', 'FLK', 'FLAKON', 'AMP', 'AMPUL', 'KUT', 'KT', 'PKT', 'TÜP', 'TUP', 'AD', 'SAŞE', 'SASE', 'BLİSTER', 'BLISTER']);
const birimCoz = (tok) => {
  const temiz = buyukTr(tok).replace(/\.$/, '');
  return BIRIMLER.has(temiz) ? temiz : null;
};
const KDV_ORANLARI = new Set([0, 1, 10, 20]);
const ETIKETLI_ORAN = /(?<=^|[\s(,;])(?:(?<kdv>K\.?D\.?V\.?)|(?<iskonto>[İIıi]SK(?:ONTO)?\.?))(?:\s*ORAN[İIıi])?\s*[:=]?\s*(?:%\s*(?<oran1>\d+(?:[.,]\d+)?)|(?<oran2>\d+(?:[.,]\d+)?)\s*%|\(\s*%\s*(?<oran3>\d+(?:[.,]\d+)?)\s*\))(?=$|[\s,;)\]])/gi;
const BOZUK_ETIKETLI_ORAN = /(?<=^|[\s(,;])(?:K\.?D\.?V\.?|[İIıi]SK(?:ONTO)?\.?)(?:\s*ORAN[İIıi])?\s*[:=]?\s*(?:%\s*(?<yuzde1>\d+(?:[.,]\d+)?)|(?<yuzde2>\d+(?:[.,]\d+)?)\s*%|(?<tamsayi>\d+))(?=$|[\s;)\]]|,(?!\d))/gi;
const ORAN_ETIKET_TOKEN = /^(?:K\.?D\.?V\.?|[İIıi]SK(?:ONTO)?\.?)(?:[:=](?:%?\d+(?:[.,]\d+)?%?)?)?$/i;
const ORAN_KELIME_TOKEN = /^ORAN[İIıi][:=]?$/i;
const META_SATIR = /^(?:SIRA\b|ÜRÜN\s*ADI|MAL\s*H[İI]ZMET|AÇIKLAMA\b|BARKOD\b|TOPLAM|ARA\s*TOPLAM|GENEL\s*TOPLAM|KDV\s*HAR[İI]Ç|KDV\s*MATRAH|KDV\s*TUTARI|MATRAH\s*TOPLAM|[İI]SKONTO\s*TOPLAM|HESAPLANAN\s*KDV|ÖDENECEK|VERG[İI]LER\s*DAH[İI]L|YALNIZ\b|IBAN\b|MERS[İI]S\b|T[İI]CARET\s*S[İI]C[İI]L|E-?FATURA|ETTN\b|SAYFA\b|VERG[İI]\s*DA[İI]RES[İI]|(?:SAT[Iİ]C[Iİ]|TEDAR[İI]K[ÇC][İI]|ALICI|MÜŞTER[İI])(?:\s*[:/-]\s*|\s+)(?:VKN|TCKN|VERG[İI]\s*(?:K[İI]ML[İI]K\s*)?NO)|VKN\b|TCKN\b|TELEFON\b|TEL\s*:|FAX\s*:|ADRES\b|SAYIN\b|FATURA\s*NO|FATURA\s*TAR[İI]H|VADE\s*TAR[İI]H|[İI]ADE\s*FATURA|F[İI]YAT\s*FARKI)/;

const TUTAR_SON_SAYI = /(?:^|[\s:=₺€$])(?<!%\s*)(-?\d[\d.,]*)(?=\s*(?:TL|TRY|EUR|USD|₺|€|\$)?\s*$)/i;
const TEKIL_TUTAR_SATIR = /^(?:[₺€$]\s*)?(-?\d[\d.,]*)(?:\s*(?:TL|TRY|EUR|USD|₺|€|\$))?$/i;
const TUTAR_ETIKETI = /(?:(?<kdv_haric>MAL\s*H[İI]ZMET\s*TOPLAM|ARA\s*TOPLAM|KDV\s*HAR[İI]Ç|MATRAH\s*TOPLAM)|(?<iskonto>TOPLAM\s*[İI]SKONTO|[İI]SKONTO\s*TOPLAM)|(?<kdv>HESAPLANAN\s*KDV|TOPLAM\s*KDV|KDV\s*TUTARI)|(?<toplam>ÖDENECEK\s*TUTAR|GENEL\s*TOPLAM|VERG[İI]LER\s*DAH[İI]L))/g;

function parcadanTutarCek(parca) {
  const sayilar = parca.match(TUTAR_SON_SAYI);
  if (!sayilar || TARIH_ADAYI.test(sayilar[1])) return null;
  return sayiCoz(sayilar[1]);
}

function satirTutarlariniAyristir(ust, sonrakiSatir = '') {
  const sonuc = { kdv_haric: null, iskonto: null, kdv: null, toplam: null };
  const dilimler = etiketDilimleriniBul(ust, TUTAR_ETIKETI);
  for (const { alan, parca } of dilimler) {
    const bulunan = parcadanTutarCek(parca);
    if (bulunan !== null && sonuc[alan] === null) sonuc[alan] = bulunan;
  }
  if (dilimler.length === 1 && sonuc[dilimler[0].alan] === null && sonrakiSatir) {
    const temizSonraki = String(sonrakiSatir).trim();
    const m = temizSonraki.match(TEKIL_TUTAR_SATIR);
    if (m && !TARIH_ADAYI.test(temizSonraki)) {
      const altTutar = sayiCoz(m[1]);
      if (altTutar !== null) sonuc[dilimler[0].alan] = altTutar;
    }
  }
  return sonuc;
}

const FATURA_NO_BOSLUKLU_GIB = /\b(?:FATURA\s*NO|BELGE\s*NO|SER[İI]\s*[/-]?\s*S[Iı]RA(?:\s*NO)?)\s*[:#-]\s*([A-Z0-9]{3})(\s*)(20\d{2})(\s*)(\d{9})(?=$|\s|[,;)\]])/i;
const FATURA_NO_ETIKETLI = /\b(?:FATURA\s*NO|BELGE\s*NO|SER[İI]\s*[/-]?\s*S[Iı]RA(?:\s*NO)?)\s*[:#-]\s*([A-Z0-9-/]{4,24})/i;
const FATURA_NO_SADECE_ETIKET = /^(?:FATURA\s*NO|BELGE\s*NO|SER[İI]\s*[/-]?\s*S[Iı]RA(?:\s*NO)?)\s*[:#-]?$/i;
const TEKIL_FATURA_NO = /^[A-Z0-9][A-Z0-9-/]{3,23}$/i;

function satirdanFaturaNoCoz(satir, sonrakiSatir = '') {
  const boslukluGib = satir.match(FATURA_NO_BOSLUKLU_GIB);
  if (boslukluGib && (boslukluGib[2] || boslukluGib[4]) && !/^VKN$/i.test(boslukluGib[1])) {
    return `${boslukluGib[1]}${boslukluGib[3]}${boslukluGib[5]}`.toUpperCase();
  }
  const fm = satir.match(FATURA_NO_ETIKETLI);
  if (fm && !/^(?:TAR[İI]H|NO|VKN)$/i.test(fm[1])) {
    return fm[1].trim();
  }
  if (FATURA_NO_SADECE_ETIKET.test(String(satir).trim()) && sonrakiSatir) {
    const temizSonraki = String(sonrakiSatir).trim();
    if (TEKIL_FATURA_NO.test(temizSonraki) && /\d/.test(temizSonraki) && !TARIH_ADAYI.test(temizSonraki)) {
      return temizSonraki;
    }
  }
  const gib = satir.match(/\b([A-Z0-9]{3}20\d{11})\b/i);
  return gib ? gib[1].toUpperCase() : null;
}

const ALICI_SATIR = /ALICI|MÜŞTER[İI]|SAYIN|ECZANES[İI]/;
const ACIK_SATICI_AD = /^(?:SAT[Iİ]C[Iİ]|TEDAR[İI]K[ÇC][İI])(?:\s*(?:AD[İI]|ÜNVAN[İI]|UNVAN[İI]|F[İI]RMA(?:S[İI])?))?\s*[:=-]\s*(.+)$/;
const ACIK_SATICI_AD_SADECE_ETIKET = /^(?:SAT[Iİ]C[Iİ]|TEDAR[İI]K[ÇC][İI])(?:\s*(?:AD[İI]|ÜNVAN[İI]|UNVAN[İI]|F[İI]RMA(?:S[İI])?))?\s*[:=-]?$/;
const ACIK_SATICI_VKN = /(?<![A-ZÇĞİÖŞÜ0-9])(?:SAT[Iİ]C[Iİ]|TEDAR[İI]K[ÇC][İI])(?:\s*[:/-]\s*|\s+)(?:VKN(?:\s*\/\s*TCKN)?|TCKN(?:\s*\/\s*VKN)?|VERG[İI]\s*(?:K[İI]ML[İI]K\s*)?NO\.?)\s*[:-]?\s*([0-9OoIl|S]{10,11})\b/g;
const SEZGISEL_VKN = /(?<![A-ZÇĞİÖŞÜ0-9])(?:VKN(?:\s*\/\s*TCKN)?|TCKN(?:\s*\/\s*VKN)?|VERG[İI]\s*(?:K[İI]ML[İI]K\s*)?NO\.?)\s*[:-]?\s*([0-9OoIl|S]{10,11})\b/g;
const ACIK_SATICI_VKN_SADECE_ETIKET = /^(?:SAT[Iİ]C[Iİ]|TEDAR[İI]K[ÇC][İI])(?:\s*[:/-]\s*|\s+)(?:VKN(?:\s*\/\s*TCKN)?|TCKN(?:\s*\/\s*VKN)?|VERG[İI]\s*(?:K[İI]ML[İI]K\s*)?NO\.?)\s*[:-]?$/;
const SEZGISEL_VKN_SADECE_ETIKET = /^(?:VKN(?:\s*\/\s*TCKN)?|TCKN(?:\s*\/\s*VKN)?|VERG[İI]\s*(?:K[İI]ML[İI]K\s*)?NO\.?)\s*[:-]?$/;
const TEKIL_VKN_SATIR = /^([0-9OoIl|S]{10,11})$/;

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

function desendenVknBul(ust, desen) {
  return desendenVknleriBul(ust, desen)[0] || null;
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

function baslikAyristir(satirlar) {
  let acik_tedarikci_ad = null;
  let sezgisel_tedarikci_ad = null;
  const acik_tedarikci_vknler = new Set();
  let sezgisel_tedarikci_vkn = null;
  let fatura_no = null;
  let tarih = null;
  let vade_tarihi = null;
  const ettn = ettnAyristir(satirlar);
  let para_birimi = 'TRY';
  let kdv_haric = null;
  let iskonto = null;
  let kdv = null;
  let toplam = null;

  for (let i = 0; i < satirlar.length; i++) {
    const satir = satirlar[i];
    const ust = buyukTr(satir);

    for (const vkn of desendenVknleriBul(ust, ACIK_SATICI_VKN)) {
      acik_tedarikci_vknler.add(vkn);
    }
    if (ACIK_SATICI_VKN_SADECE_ETIKET.test(ust) && i + 1 < satirlar.length) {
      const altVkn = tekilVknCoz(satirlar[i + 1]);
      if (altVkn) acik_tedarikci_vknler.add(altVkn);
    }
    if (!acik_tedarikci_vknler.size && !sezgisel_tedarikci_vkn && !ALICI_SATIR.test(ust)) {
      sezgisel_tedarikci_vkn = desendenVknBul(ust, SEZGISEL_VKN);
      if (!sezgisel_tedarikci_vkn && SEZGISEL_VKN_SADECE_ETIKET.test(ust) && i + 1 < satirlar.length) {
        sezgisel_tedarikci_vkn = tekilVknCoz(satirlar[i + 1]);
      }
    }

    if (!fatura_no) {
      fatura_no = satirdanFaturaNoCoz(satir, satirlar[i + 1] || '');
    }

    if (!tarih || !vade_tarihi) {
      const satirTarihleri = satirTarihleriniAyristir(ust, satirlar[i + 1] || '');
      if (!tarih && satirTarihleri.tarih) tarih = satirTarihleri.tarih;
      if (!vade_tarihi && satirTarihleri.vade_tarihi) vade_tarihi = satirTarihleri.vade_tarihi;
    }

    if (para_birimi === 'TRY') {
      if (/\bEUR\b|€/.test(ust)) para_birimi = 'EUR';
      else if (/\bUSD\b|\$/.test(ust)) para_birimi = 'USD';
    }

    if (kdv_haric === null || iskonto === null || kdv === null || toplam === null) {
      const satirTutarlari = satirTutarlariniAyristir(ust, satirlar[i + 1] || '');
      if (kdv_haric === null && satirTutarlari.kdv_haric !== null) kdv_haric = satirTutarlari.kdv_haric;
      if (iskonto === null && satirTutarlari.iskonto !== null) iskonto = satirTutarlari.iskonto;
      if (kdv === null && satirTutarlari.kdv !== null) kdv = satirTutarlari.kdv;
      if (toplam === null && satirTutarlari.toplam !== null) toplam = satirTutarlari.toplam;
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
        }
      }
    }

    if (i < 12 && !sezgisel_tedarikci_ad) {
      if (
        !META_SATIR.test(ust) &&
        !ALICI_SATIR.test(ust) &&
        !/\b(?:FATURA|BELGE|SAYIN|TAR[İI]H|VADE|E-?FATURA)\b/.test(ust) &&
        /[A-Za-zÇĞİÖŞÜçğıöşü]{3,}/.test(satir) &&
        /(?:ECZA|DEPOSU|A\.?Ş\.?|LTD|T[İI]C|SAN|ŞT[İI])/.test(ust)
      ) {
        sezgisel_tedarikci_ad = satir.trim();
      }
    }
  }

  const tedarikci_ad = acik_tedarikci_ad || sezgisel_tedarikci_ad;
  const tedarikci_vkn =
    acik_tedarikci_vknler.size === 1
      ? [...acik_tedarikci_vknler][0]
      : acik_tedarikci_vknler.size > 1
        ? null
        : sezgisel_tedarikci_vkn;
  return { tedarikci_ad, tedarikci_vkn, fatura_no, tarih, vade_tarihi, ettn, para_birimi, kdv_haric, iskonto, kdv, toplam };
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
    birimCoz(p) ||
    /^%(?:\d+(?:[.,]\d+)?)?$/.test(p) ||
    /^\d+(?:[.,]\d+)?%$/.test(p) ||
    /^M\.?F\.?[:=]?\d*$/i.test(p) ||
    /^MAL$/i.test(p) ||
    /^\d+\+\d+$/.test(p) ||
    /^-?\d[\d.,]*$/.test(p) ||
    /^(?:TL|TRY|EUR|USD|₺|€|\$)$/i.test(p) ||
    ORAN_ETIKET_TOKEN.test(p)
  ) {
    return true;
  }
  if (onceki && /^MAL$/i.test(onceki) && /^FAZLASI[:=]?\d*$/i.test(p)) return true;
  return Boolean(onceki && ORAN_ETIKET_TOKEN.test(onceki) && ORAN_KELIME_TOKEN.test(p));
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

function kalemSatiriCoz(satir) {
  const ust = buyukTr(satir);
  if (META_SATIR.test(ust)) return null;
  if (!/[A-Za-zÇĞİÖŞÜçğıöşü]{3,}/.test(satir)) return null;

  // Baştaki sıra numarasını temizle (ör. "1 PAROL ...")
  let calis = satir.replace(/^\s*\d{1,3}[.)]?\s+/, '').trim();
  let parti_no = null;
  let skt = null;
  let iskonto_orani = null;
  let kdv_orani = null;
  // Etiketli parti ve tarih alanlarını sayı sütunlarından önce ayır.
  calis = calis.replace(PARTI_ETIKETLI, (_, parti) => {
    parti_no ??= parti;
    return ' ';
  });
  calis = calis.replace(SKT_ETIKETLI, (_, tarih) => {
    skt ??= sktTarihBul(tarih);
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
      break;
    }
  }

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
          birimCoz(p) ||
          /^%\d/.test(p) ||
          /^\d+(?:[.,]\d+)?%$/.test(p) ||
          /^M\.?F\.?[:=]?\d*$/i.test(p) ||
          /^\d+\+\d+$/.test(p) ||
          /^-?\d[\d.,]*$/.test(p) ||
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
    return ' ';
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
  const kuyrukToks = kuyruk.split(/\s+/).filter(Boolean);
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
    const n = sayiCoz(tok);
    if (n !== null) sayilar.push(n);
  }

  if (!sayilar.length && miktar === null) return null;

  let birim_fiyat = null;
  let kdv_tutari = null;
  let tutar = null;

  if (sayilar.length) {
    tutar = sayilar[sayilar.length - 1];
    const on = sayilar.slice(0, -1);

    if (miktar === null && on.length >= 2) {
      miktar = on.shift();
    }

    if (on.length === 1) {
      birim_fiyat = on[0];
    } else if (on.length >= 2) {
      // [birim_fiyat, kdv_tutari] ya da [isk, kdv, ...] durumunu KDV/tutar uyumuyla ayır
      const adayBf = on[0];
      const adayKt = on[on.length - 1];
      if (kdv_orani !== null && tutar !== null && Math.abs((tutar * kdv_orani) / 100 - adayKt) <= Math.max(0.5, Math.abs(tutar) * 0.03)) {
        birim_fiyat = adayBf;
        kdv_tutari = adayKt;
      } else {
        birim_fiyat = on[0];
        kdv_tutari = on[1];
      }
    }
  }

  if (kdv_tutari === null && tutar !== null && kdv_orani !== null) {
    kdv_tutari = y2((tutar * kdv_orani) / 100);
  }

  if (tutar === null && !(miktar > 0 && birim_fiyat !== null) && !barkod) return null;

  return {
    urun_adi,
    barkod,
    miktar,
    mf,
    birim,
    birim_fiyat,
    iskonto_orani,
    kdv_orani,
    kdv_tutari,
    tutar,
    parti_no,
    skt
  };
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

function metindenFaturaCoz(metin, qr = null) {
  const hamMetin = String(metin || '');
  const sayfaAyirici = /^-{2,}\s*SAYFA\s+\d+\s*-{2,}$/i;
  const satirlar = hamMetin.split(/\r?\n/).map((s) => s.replace(/\s+/g, ' ').trim());

  const belge_tipi = belgeTipiBul(hamMetin);
  const baslikHam = baslikAyristir(satirlar.filter((s) => s && !sayfaAyirici.test(s)));
  const kalemlerHam = [];
  let aktifKalem = null;
  let devamSayisi = 0;
  for (const satir of satirlar) {
    if (!satir || sayfaAyirici.test(satir)) {
      aktifKalem = null;
      devamSayisi = 0;
      continue;
    }
    const devam = kalemDevamMetadataCoz(satir);
    if (devam) {
      if (aktifKalem && devamSayisi < 2) {
        if (aktifKalem.barkod === null && devam.barkod) aktifKalem.barkod = devam.barkod;
        if (aktifKalem.parti_no === null && devam.parti_no) aktifKalem.parti_no = devam.parti_no;
        if (aktifKalem.skt === null && devam.skt) aktifKalem.skt = devam.skt;
        devamSayisi++;
      }
      continue;
    }

    aktifKalem = kalemSatiriCoz(satir);
    devamSayisi = 0;
    if (aktifKalem) kalemlerHam.push(aktifKalem);
  }

  const veri = normalize({ ...baslikHam, belge_tipi, kalemler: kalemlerHam }, qr);
  return {
    baslik: veri.baslik,
    kalemler: veri.kalemler,
    belge_tipi: veri.baslik.belge_tipi || belge_tipi
  };
}

module.exports = { metindenFaturaCoz, ocrSayiDuzelt, belgeTipiBul };
