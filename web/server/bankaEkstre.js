// Banka ekstresi (CSV/TXT) ayristirma: ayirac (; , sekme), baslik satiri, tarih (GG.AA.YYYY, GG/AA/YYYY, YYYY-AA-GG),
// tutar tek sutun (+/-) ya da borc/alacak sutunlari; Turkce sayi bicimi (1.234,56) ve ingilizce (1,234.56).
// Turkce harfleri sadelestirip kucuk harfe cevirir (baslik eslestirmek icin)
const trFold = (m) => String(m || '').toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const y2 = (n) => Math.round(n * 100) / 100;

function satirBol(satir, ayirac) {
  const alanlar = [];
  let alan = '';
  let tirnak = false;
  for (let i = 0; i < satir.length; i++) {
    const c = satir[i];
    if (tirnak) {
      if (c === '"' && satir[i + 1] === '"') {
        alan += '"';
        i++;
      } else if (c === '"') tirnak = false;
      else alan += c;
    } else if (c === '"') tirnak = true;
    else if (c === ayirac) {
      alanlar.push(alan.trim());
      alan = '';
    } else alan += c;
  }
  alanlar.push(alan.trim());
  return alanlar;
}

// stil: 'tr' (1.234,56), 'en' (1,234.56) ya da bos (tahmin)
function sayiCoz(metin, stil) {
  let s = String(metin || '').replace(/\s|TL|TRY|₺/gi, '');
  if (!s) return null;
  let eksi = false;
  if (/^\(.*\)$/.test(s)) {
    eksi = true;
    s = s.slice(1, -1);
  }
  if (s.endsWith('-')) {
    eksi = true;
    s = s.slice(0, -1);
  }
  if (s.startsWith('-')) {
    eksi = !eksi;
    s = s.slice(1);
  } else if (s.startsWith('+')) s = s.slice(1);
  if (stil === 'tr') s = s.replace(/\./g, '').replace(',', '.');
  else if (stil === 'en') s = s.replace(/,/g, '');
  const virgul = s.lastIndexOf(',');
  const nokta = s.lastIndexOf('.');
  if (stil) {
    // stil uygulandi
  } else if (virgul > nokta) s = s.replace(/\./g, '').replace(',', '.');
  else if (nokta > virgul && virgul >= 0) s = s.replace(/,/g, '');
  else if (virgul < 0 && (s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? y2(eksi ? -n : n) : null;
}

function tarihCoz(metin) {
  const s = String(metin || '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return gecerli(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(s);
  if (m) return gecerli(+m[3], +m[2], +m[1]);
  return null;
}
function gecerli(y, a, g) {
  const d = new Date(Date.UTC(y, a - 1, g));
  if (d.getUTCFullYear() !== y || d.getUTCMonth() !== a - 1 || d.getUTCDate() !== g) return null;
  return `${y}-${String(a).padStart(2, '0')}-${String(g).padStart(2, '0')}`;
}

const BASLIK = {
  tarih: ['islem tarihi', 'tarih', 'valor', 'date'],
  aciklama: ['aciklama', 'islem aciklamasi', 'description', 'detay'],
  tutar: ['tutar', 'islem tutari', 'amount', 'miktar'],
  borc: ['borc', 'cikan', 'giden', 'debit'],
  alacak: ['alacak', 'giren', 'gelen', 'credit'],
  bakiye: ['bakiye', 'balance'],
  referans: ['referans', 'dekont no', 'fis no', 'islem no', 'reference']
};

function sutunBul(basliklar) {
  const katlanmis = basliklar.map((b) => trFold(b).replace(/[^a-z0-9 ]/g, '').trim());
  const bul = (adlar) => {
    for (const ad of adlar) {
      const i = katlanmis.findIndex((b) => b === ad);
      if (i >= 0) return i;
    }
    for (const ad of adlar) {
      const i = katlanmis.findIndex((b) => b.includes(ad));
      if (i >= 0) return i;
    }
    return -1;
  };
  const s = {};
  for (const [alan, adlar] of Object.entries(BASLIK)) s[alan] = bul(adlar);
  // "Islem tutari" icindeki "tutar" borc/alacak ile karismasin; bakiye tutar sanilmasin
  if (s.tutar === s.bakiye) s.tutar = -1;
  return s;
}

// -> { satirlar: [{ tarih, aciklama, tutar, bakiye, referans, sira }], atlanan, hata }
function ekstreAyristir(icerik) {
  const metin = String(icerik || '').replace(/^\uFEFF/, '');
  const satirlar = metin.split(/\r?\n/).filter((s) => s.trim());
  if (satirlar.length < 2) return { hata: 'Dosyada başlık ve en az bir hareket satırı olmalı' };
  // Baslik: ilk 15 satirdan tarih ve tutar (ya da borc/alacak) sutunu bulunan ilk satir
  let baslikNo = -1;
  let ayirac = ';';
  let sutun = null;
  for (let i = 0; i < Math.min(15, satirlar.length) && baslikNo < 0; i++) {
    for (const a of [';', '\t', ',', '|']) {
      const alanlar = satirBol(satirlar[i], a);
      if (alanlar.length < 3) continue;
      const s = sutunBul(alanlar);
      if (s.tarih >= 0 && (s.tutar >= 0 || (s.borc >= 0 && s.alacak >= 0))) {
        baslikNo = i;
        ayirac = a;
        sutun = s;
        break;
      }
    }
  }
  if (baslikNo < 0) return { hata: 'Başlık satırı bulunamadı: "Tarih" ve "Tutar" (ya da "Borç" ve "Alacak") sütunları olmalı' };
  // Dosyanin ondalik bicimi: tutar sutunlarinda sonda ',dd' mi '.dd' mi cogunlukta
  const tutarSutunlari = [sutun.tutar, sutun.borc, sutun.alacak, sutun.bakiye].filter((i) => i >= 0);
  let tr = 0;
  let en = 0;
  for (const satir of satirlar.slice(baslikNo + 1, baslikNo + 200)) {
    const a = satirBol(satir, ayirac);
    for (const i of tutarSutunlari) {
      const v = (a[i] || '').replace(/\s/g, '');
      if (/,\d{1,2}-?\)?$/.test(v)) tr++;
      else if (/\.\d{1,2}-?\)?$/.test(v)) en++;
    }
  }
  const stil = tr > en ? 'tr' : en > tr ? 'en' : null;
  const sonuc = [];
  let atlanan = 0;
  for (const satir of satirlar.slice(baslikNo + 1)) {
    const a = satirBol(satir, ayirac);
    const tarih = tarihCoz(a[sutun.tarih]);
    let tutar;
    if (sutun.tutar >= 0) tutar = sayiCoz(a[sutun.tutar], stil);
    else {
      const borc = sayiCoz(a[sutun.borc], stil) || 0;
      const alacak = sayiCoz(a[sutun.alacak], stil) || 0;
      tutar = borc || alacak ? y2(Math.abs(alacak) - Math.abs(borc)) : null;
    }
    if (!tarih || tutar === null || tutar === 0) {
      atlanan++;
      continue;
    }
    sonuc.push({
      tarih,
      aciklama: (sutun.aciklama >= 0 ? a[sutun.aciklama] || '' : '').slice(0, 300),
      tutar,
      bakiye: sutun.bakiye >= 0 ? sayiCoz(a[sutun.bakiye], stil) : null,
      referans: sutun.referans >= 0 ? (a[sutun.referans] || '').slice(0, 60) || null : null
    });
  }
  if (!sonuc.length) return { hata: 'Okunabilir hareket satırı bulunamadı' };
  return { satirlar: sonuc, atlanan };
}

module.exports = { ekstreAyristir, sayiCoz, tarihCoz, satirBol, trFold };
