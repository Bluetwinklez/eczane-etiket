// Veri taşımada kaynak sütunun türü: sayı sütunundaki değer metin olarak taşınsa bile biçimi tahmin edilmez.
// Veritabanı okuyucuları sayıyı değişmez yazımla verir ("12.000" = on iki); Türkçe metin dosyasında aynı yazım
// on iki bin olabilir. Tablo `turler` taşıyorsa (sütun sırasıyla tür adları) hücre burada gerçek sayıya döner.
const SAYI = new Set(['bigint', 'int', 'smallint', 'tinyint', 'decimal', 'numeric', 'money', 'smallmoney', 'float', 'real',
  // .NET tür adları (Access)
  'int16', 'int32', 'int64', 'byte', 'double', 'single']);
const DEGISMEZ_SAYI = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

const sayiSutunuMu = (tablo, i) => SAYI.has(String(tablo?.turler?.[i] || '').toLowerCase());

// Tam karşılığı olmayan (15 basamaktan uzun) tam sayı metin kalır; basamak kaybettirilmez.
function sayiyaCevir(v) {
  if (typeof v !== 'string') return v;
  const s = v.trim();
  if (!DEGISMEZ_SAYI.test(s)) return v;
  const n = Number(s);
  return Number.isFinite(n) && (!Number.isInteger(n) || Number.isSafeInteger(n)) ? n : v;
}

// (satır, sütun) -> değer. sql_variant hücresinde tür satıra göre değişir; ondalık yazım sayıdan gelmiştir.
function hucreOkuyucu(tablo) {
  if (!tablo?.turler) return (satir, i) => satir[i];
  const kip = tablo.turler.map((t, i) => (sayiSutunuMu(tablo, i) ? 1 : String(t).toLowerCase() === 'sql_variant' ? 2 : 0));
  return (satir, i) => {
    const v = satir[i];
    if (kip[i] === 1) return sayiyaCevir(v);
    return kip[i] === 2 && typeof v === 'string' && /^-?\d+\.\d+$/.test(v) ? sayiyaCevir(v) : v;
  };
}

// Kuruşa yuvarlama ondalık yazıma göre yapılır: 1,005 -> 101 kuruş (ikili kesirle 100 çıkardı).
function kurus(n) {
  const m = Math.abs(Number(n) || 0);
  const k = Math.round(Number(`${m}e2`));
  return Math.sign(n) * (Number.isFinite(k) ? k : Math.round(m * 100)) || 0;
}

const PARA_BIRIMI_RE = /^(?:TL|TRY|₺)+|(?:TL|TRY|₺)+$/gi;
function sayiMetniHazirla(v) {
  let s = String(v).trim().replace(/\s+/g, '');
  if (!s) return null;
  s = s.replace(PARA_BIRIMI_RE, '');
  if (!s) return null;
  let eksi = false;
  if (s.startsWith('-')) {
    eksi = true;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }
  s = s.replace(PARA_BIRIMI_RE, '');
  if (!s) return null;
  return { eksi, govde: s };
}

// Ayni sutundaki acik bicimli degerlerden sayi bicimini ('tr' | 'en' | null) belirler.
function sutunSayiStili(satirlar, sutunIdx) {
  let tr = false;
  let en = false;
  for (const satir of satirlar) {
    const v = Array.isArray(satir) ? satir[sutunIdx] : satir;
    if (v === null || v === undefined || typeof v === 'number') continue;
    const hazir = sayiMetniHazirla(v);
    if (!hazir) continue;
    const { govde } = hazir;
    if (!/^\d[\d.,]*\d$/.test(govde) || /[.,]{2}/.test(govde)) continue;
    const noktaSayisi = (govde.match(/\./g) || []).length;
    const virgulSayisi = (govde.match(/,/g) || []).length;
    if (noktaSayisi > 0 && virgulSayisi > 0) {
      if (/^\d{1,3}(\.\d{3})+,\d+$/.test(govde)) tr = true;
      else if (/^\d{1,3}(,\d{3})+\.\d+$/.test(govde)) en = true;
    } else if (virgulSayisi > 0) {
      if (virgulSayisi > 1 && /^\d{1,3}(,\d{3})+$/.test(govde)) en = true;
      else if (virgulSayisi === 1 && !/^[1-9]\d{0,2},\d{3}$/.test(govde)) tr = true;
    } else if (noktaSayisi > 0) {
      if (noktaSayisi > 1 && /^\d{1,3}(\.\d{3})+$/.test(govde)) tr = true;
      else if (noktaSayisi === 1 && !/^[1-9]\d{0,2}\.\d{3}$/.test(govde)) en = true;
    }
    if (tr && en) return null;
  }
  return tr ? 'tr' : en ? 'en' : null;
}

// Tek sayi okuma islevi (veriTasima ve csvIceAktar ortak kullanir).
// Kurallar:
// - Hem nokta hem virgul varsa sonda olan ondaliktir ("1.234,50" -> 1234.5, "1,234.50" -> 1234.5).
// - Coklu nokta ("1.234.567") veya coklu virgul ("1,234,567") binliktir.
// - Tek nokta ve ardindan tam 3 hane ("1.234"): sutunStili 'tr' ise binlik, 'en' ise ondaliktir.
//   Bicim belli degilse tamSayi alanında binliktir; ondalik alanda deger=null ve belirsiz=true doner.
function sayiOku(v, secenek = {}) {
  if (v === null || v === undefined) return { deger: null, belirsiz: false, gecersiz: false };
  if (typeof v === 'number') {
    return Number.isFinite(v)
      ? { deger: v, belirsiz: false, gecersiz: false }
      : { deger: null, belirsiz: false, gecersiz: true };
  }
  const hazir = sayiMetniHazirla(v);
  if (!hazir) return { deger: null, belirsiz: false, gecersiz: false };
  const { eksi, govde } = hazir;
  if (!/^\d[\d.,]*\d$|^\d$/.test(govde) || /[.,]{2}/.test(govde)) {
    return { deger: null, belirsiz: false, gecersiz: true };
  }

  const { tamSayi = false, sutunStili = null } = secenek;
  const noktaSayisi = (govde.match(/\./g) || []).length;
  const virgulSayisi = (govde.match(/,/g) || []).length;
  let normal;

  if (noktaSayisi === 0 && virgulSayisi === 0) {
    normal = govde;
  } else if (noktaSayisi > 0 && virgulSayisi > 0) {
    const sonNokta = govde.lastIndexOf('.');
    const sonVirgul = govde.lastIndexOf(',');
    if (sonVirgul > sonNokta) {
      if (virgulSayisi > 1) return { deger: null, belirsiz: false, gecersiz: true };
      const [tam, ondalik] = govde.split(',');
      if (!/^\d{1,3}(\.\d{3})+$/.test(tam)) return { deger: null, belirsiz: false, gecersiz: true };
      normal = tam.replace(/\./g, '') + '.' + ondalik;
    } else {
      if (noktaSayisi > 1) return { deger: null, belirsiz: false, gecersiz: true };
      const [tam, ondalik] = govde.split('.');
      if (!/^\d{1,3}(,\d{3})+$/.test(tam)) return { deger: null, belirsiz: false, gecersiz: true };
      normal = tam.replace(/,/g, '') + '.' + ondalik;
    }
  } else if (noktaSayisi > 0) {
    if (noktaSayisi > 1) {
      if (!/^\d{1,3}(\.\d{3})+$/.test(govde)) return { deger: null, belirsiz: false, gecersiz: true };
      normal = govde.replace(/\./g, '');
    } else if (/^[1-9]\d{0,2}\.\d{3}$/.test(govde)) {
      if (sutunStili === 'en') normal = govde;
      else if (tamSayi || sutunStili === 'tr') normal = govde.replace('.', '');
      else return { deger: null, belirsiz: true, gecersiz: false };
    } else {
      normal = govde;
    }
  } else {
    if (virgulSayisi > 1) {
      if (!/^\d{1,3}(,\d{3})+$/.test(govde)) return { deger: null, belirsiz: false, gecersiz: true };
      normal = govde.replace(/,/g, '');
    } else if (/^[1-9]\d{0,2},\d{3}$/.test(govde)) {
      if (sutunStili === 'tr') normal = govde.replace(',', '.');
      else if (tamSayi || sutunStili === 'en') normal = govde.replace(',', '');
      else return { deger: null, belirsiz: true, gecersiz: false };
    } else {
      normal = govde.replace(',', '.');
    }
  }

  const n = Number(eksi ? '-' + normal : normal);
  if (!Number.isFinite(n)) return { deger: null, belirsiz: false, gecersiz: true };
  return { deger: n, belirsiz: false, gecersiz: false };
}

module.exports = { sayiOku, sutunSayiStili, sayiSutunuMu, sayiyaCevir, hucreOkuyucu, kurus };
