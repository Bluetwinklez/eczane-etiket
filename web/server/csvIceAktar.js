const { URUN_TIPLERI, URUN_SINIRLARI } = require('./sabitler');
const { gecerliGun } = require('./zaman');
const { normallestir } = require('./etkilesim');

const { EN_YUKSEK_FIYAT, EN_BUYUK_ADET, METIN: METIN_SINIRLARI } = URUN_SINIRLARI;

// Basit ama dogru CSV ayristirici: tirnakli alanlar, "" kacisi, BOM, \r\n
function csvAyristir(metin) {
  const s = String(metin || '').replace(/^\uFEFF/, '');
  const ilkSatir = s.split(/\r?\n/, 1)[0] || '';
  const ayirac = [';', '\t', ',', '|'].reduce((en, a) => (ilkSatir.split(a).length > ilkSatir.split(en).length ? a : en), ';');

  const satirlar = [];
  let alan = '';
  let satir = [];
  let tirnak = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (tirnak) {
      if (c === '"' && s[i + 1] === '"') {
        alan += '"';
        i++;
      } else if (c === '"') {
        tirnak = false;
      } else {
        alan += c;
      }
    } else if (c === '"') {
      tirnak = true;
    } else if (c === ayirac) {
      satir.push(alan);
      alan = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      satir.push(alan);
      satirlar.push(satir);
      satir = [];
      alan = '';
    } else {
      alan += c;
    }
  }
  if (alan !== '' || satir.length) {
    satir.push(alan);
    satirlar.push(satir);
  }
  return satirlar.filter((r) => r.some((h) => h.trim() !== ''));
}

function anahtar(metin) {
  return String(metin || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .replace(/[^a-z0-9]/g, '');
}

// Basliklar Turkce/Ingilizce ve farkli yazimlarla gelebilir
const BASLIKLAR = {
  ad: ['ad', 'urun', 'urunadi', 'ilac', 'ilacadi', 'name'],
  barkod: ['barkod', 'barcode', 'ean', 'gtin'],
  kategori: ['kategori', 'category'],
  uretici: ['uretici', 'firma', 'marka', 'manufacturer'],
  receteli: ['receteli', 'recete', 'prescription'],
  alis_fiyati: ['alisfiyati', 'alis', 'maliyet', 'cost'],
  satis_fiyati: ['satisfiyati', 'satis', 'fiyat', 'psf', 'price'],
  kritik_stok: ['kritikstok', 'kritik', 'minstok'],
  urun_tipi: ['uruntipi', 'tip', 'tur'],
  etken_madde: ['etkenmadde', 'etken', 'activeingredient'],
  kutu_gun: ['kutugun', 'birkutukacgunyeter', 'kutusuresi'],
  skt: ['skt', 'sonkullanmatarihi', 'varsayilanskt']
};

const BILIMSEL_RE = /^([+-])?(\d+)(?:[.,](\d+))?\s*[eE]([+-]?\d+)$/;
const PARA_BIRIMI_RE = /^(?:TL|TRY|₺)+|(?:TL|TRY|₺)+$/gi;
const SAAT_SON = '(?:[T ]\\d{1,2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?(?:Z|[+-]\\d{2}:?\\d{2})?)?';
const YIL_AY_GUN_RE = new RegExp(`^(\\d{4})[-./](\\d{1,2})[-./](\\d{1,2})${SAAT_SON}$`);
const GUN_AY_YIL_RE = new RegExp(`^(\\d{1,2})[-./](\\d{1,2})[-./](\\d{4})${SAAT_SON}$`);
const AY_YIL_RE = /^(\d{1,2})[-./](\d{4})$/;
const EXCEL_SERI_RE = /^\d{5}(?:\.\d+)?$/;

// Barkod cozumu: Excel bilimsel gosterimi kayipsiz geri cevrilebiliyorsa gercek barkodu doner,
// basamaklar kaybolmussa bozuk=true isaretler (uydurma barkod uretilmez).
function barkodOku(v) {
  if (v === null || v === undefined) return { barkod: null, bozuk: false };
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return { barkod: null, bozuk: true };
    if (v < 0) return { barkod: null, bozuk: false };
    if (!Number.isSafeInteger(v)) return { barkod: null, bozuk: v >= 1e7 };
    const s = String(v);
    return { barkod: s.length >= 8 && s.length <= 14 ? s : null, bozuk: false };
  }
  const ham = String(v).trim();
  if (!ham) return { barkod: null, bozuk: false };

  const bm = ham.match(BILIMSEL_RE);
  if (bm) {
    const [, isaret, tam, ondalik = '', usMetin] = bm;
    const us = Number(usMetin);
    if (isaret === '-' || !Number.isInteger(us) || us < 0 || us > 20) {
      return { barkod: null, bozuk: true };
    }
    if (ondalik.length < us) return { barkod: null, bozuk: true };
    if (/[^0]/.test(ondalik.slice(us))) return { barkod: null, bozuk: true };
    const birlesik = (tam === '0' ? '' : tam) + ondalik.slice(0, us);
    if (birlesik.length < 8 || birlesik.length > 14) return { barkod: null, bozuk: true };
    return { barkod: birlesik, bozuk: false };
  }

  const tamli = ham.match(/^(\d+)[.,]0+$/);
  const rakamlar = (tamli ? tamli[1] : ham).replace(/\D/g, '');
  if (!rakamlar || rakamlar.length < 8 || rakamlar.length > 14) return { barkod: null, bozuk: false };
  return { barkod: rakamlar, bozuk: false };
}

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
// - Tek nokta ve ardindan tam 3 hane ("1.234"): tamSayi alanında binliktir; ondalik alanda
//   sutunStili 'tr' ise binlik, 'en' ise ondalik, belirsizse deger=null ve belirsiz=true doner.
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
      if (tamSayi || sutunStili === 'tr') normal = govde.replace('.', '');
      else if (sutunStili === 'en') normal = govde;
      else return { deger: null, belirsiz: true, gecersiz: false };
    } else {
      normal = govde;
    }
  } else {
    if (virgulSayisi > 1) {
      if (!/^\d{1,3}(,\d{3})+$/.test(govde)) return { deger: null, belirsiz: false, gecersiz: true };
      normal = govde.replace(/,/g, '');
    } else if (/^[1-9]\d{0,2},\d{3}$/.test(govde)) {
      if (tamSayi || sutunStili === 'en') normal = govde.replace(',', '');
      else if (sutunStili === 'tr') normal = govde.replace(',', '.');
      else return { deger: null, belirsiz: true, gecersiz: false };
    } else {
      normal = govde.replace(',', '.');
    }
  }

  const n = Number(eksi ? '-' + normal : normal);
  if (!Number.isFinite(n)) return { deger: null, belirsiz: false, gecersiz: true };
  return { deger: n, belirsiz: false, gecersiz: false };
}

function evetHayir(metin) {
  const a = anahtar(metin);
  if (['evet', 'e', '1', 'true', 'var', 'yes', 'x'].includes(a)) return 1;
  if (['hayir', 'h', '0', 'false', 'yok', 'no', ''].includes(a)) return 0;
  return null;
}

function urunTipiCoz(metin) {
  const a = anahtar(metin);
  if (!a) return null;
  for (const [kod, etiket] of Object.entries(URUN_TIPLERI)) {
    if (a === anahtar(kod) || a === anahtar(etiket)) return kod;
  }
  if (a === 'takviye' || a === 'gidatakviyesi' || a === 'vitamin') return 'takviye';
  if (a === 'medikal' || a === 'medikalurun') return 'medikal';
  return undefined;
}

// Desteklenen tarih bicimleri: GG.AA.YYYY, GG/AA/YYYY, YYYY-AA-GG, AA/YYYY (ayin son gunu), Excel seri sayisi.
function tarihCozHam(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') {
    if (Number.isFinite(v) && v > 20000 && v < 80000) {
      return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
    }
    return null;
  }
  const s = String(v).trim();
  if (!s) return null;
  if (EXCEL_SERI_RE.test(s)) {
    const n = Number(s);
    if (n > 20000 && n < 80000) {
      return new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000).toISOString().slice(0, 10);
    }
    return null;
  }
  let m = s.match(YIL_AY_GUN_RE);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(GUN_AY_YIL_RE);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(AY_YIL_RE);
  if (m) {
    const ay = Number(m[1]);
    const yil = Number(m[2]);
    if (ay < 1 || ay > 12) return null;
    const son = new Date(Date.UTC(yil, ay, 0)).getUTCDate();
    return `${m[2]}-${m[1].padStart(2, '0')}-${String(son).padStart(2, '0')}`;
  }
  return null;
}

// Takvimde olmayan gun (31.02.2027, 13/2027) null doner
function tarih(v) {
  const gun = tarihCozHam(v);
  return gun && gecerliGun(gun) ? gun : null;
}

// Her satiri { alanlar, hatalar } olarak cozer; yalnizca dolu hucreler alana yazilir
function satirlariCoz(metin) {
  const tablo = csvAyristir(metin);
  if (tablo.length < 2) return { hata: 'Dosyada baslik satiri ve en az bir ürün satiri olmalı' };
  const sutunlar = tablo[0].map((b) => {
    const a = anahtar(b);
    return Object.keys(BASLIKLAR).find((alan) => BASLIKLAR[alan].includes(a)) || null;
  });
  if (!sutunlar.includes('ad') && !sutunlar.includes('barkod')) {
    return { hata: 'Baslikta en az "Ad" veya "Barkod" sutunu olmalı' };
  }

  const veriSatirlari = tablo.slice(1);
  const sutunStilleri = {};
  sutunlar.forEach((alan, i) => {
    if (alan === 'alis_fiyati' || alan === 'satis_fiyati') {
      sutunStilleri[alan] = sutunSayiStili(veriSatirlari, i);
    }
  });

  const satirlar = veriSatirlari.map((hucreler, idx) => {
    const alanlar = {};
    const hatalar = [];
    sutunlar.forEach((alan, i) => {
      if (!alan) return;
      const ham = (hucreler[i] ?? '').trim();
      if (ham === '') return;
      if (['alis_fiyati', 'satis_fiyati'].includes(alan)) {
        const r = sayiOku(ham, { sutunStili: sutunStilleri[alan] || null });
        if (r.belirsiz) hatalar.push(`${alan} belirsiz (binlik mi ondalık mı anlaşılamadı): "${ham}"`);
        else if (r.gecersiz || r.deger === null || r.deger < 0 || r.deger > EN_YUKSEK_FIYAT) hatalar.push(`${alan} geçersiz: "${ham}"`);
        else alanlar[alan] = Math.round(r.deger * 100) / 100;
      } else if (['kritik_stok', 'kutu_gun'].includes(alan)) {
        const r = sayiOku(ham, { tamSayi: true });
        const n = r.deger;
        if (r.gecersiz || !Number.isInteger(n) || n < 0 || n > EN_BUYUK_ADET || (alan === 'kutu_gun' && (n < 1 || n > 365))) {
          hatalar.push(`${alan} geçersiz: "${ham}"`);
        } else alanlar[alan] = n;
      } else if (alan === 'barkod') {
        const b = barkodOku(ham);
        if (b.bozuk) hatalar.push(`barkod Excel'de bozulmuş: "${ham}"`);
        else if (BILIMSEL_RE.test(ham)) alanlar.barkod = b.barkod;
        else if (ham.length > METIN_SINIRLARI.barkod) hatalar.push(`barkod en fazla ${METIN_SINIRLARI.barkod} karakter olabilir`);
        else alanlar.barkod = ham;
      } else if (alan === 'receteli') {
        const v = evetHayir(ham);
        if (v === null) hatalar.push(`reçeteli geçersiz: "${ham}"`);
        else alanlar.receteli = v;
      } else if (alan === 'urun_tipi') {
        const v = urunTipiCoz(ham);
        if (!v) hatalar.push(`ürün tipi tanınmadı: "${ham}"`);
        else alanlar.urun_tipi = v;
      } else if (alan === 'skt') {
        const v = tarih(ham);
        if (!v) hatalar.push(`SKT geçersiz: "${ham}"`);
        else alanlar.skt = v;
      } else if (METIN_SINIRLARI[alan] && ham.length > METIN_SINIRLARI[alan]) {
        hatalar.push(`${alan} en fazla ${METIN_SINIRLARI[alan]} karakter olabilir`);
      } else if (alan === 'etken_madde') {
        alanlar.etken_madde = ham.toLocaleLowerCase('tr-TR').split(/[,+;/]/).map((m) => m.trim()).filter(Boolean).join(', ');
      } else {
        alanlar[alan] = ham;
      }
    });
    return { satir: idx + 2, alanlar, hatalar };
  });
  return { sutunlar: sutunlar.filter(Boolean), satirlar };
}

const SABLON_BASLIK = 'Ad;Barkod;Kategori;Uretici;Receteli;Alis Fiyati;Satis Fiyati;Kritik Stok;Urun Tipi;Etken Madde;Kutu Gun;SKT';
const SABLON = `${SABLON_BASLIK}\r\nOrnek Vitamin C 1000mg 30 Tablet;8690000000001;Vitamin;Ornek Firma;Hayir;80,00;129,90;5;Gida Takviyesi;askorbik asit;30;31.12.2027\r\n`;

// 12 haneli barkodun basina "0" eklenmis hali (ve 13 haneli "0..." icin 12 haneli hali) denenir.
// 14 haneli GTIN-14 (basinda "0" veya "00") varsa cift aday belirsizligini yakalamak icin adaylara katilir.
function barkodAdaylari(barkod) {
  if (!barkod || !/^\d+$/.test(barkod)) return [];
  if (barkod.length === 12) return ['0' + barkod, '00' + barkod];
  if (barkod.length === 13 && barkod.startsWith('0')) return [barkod.slice(1), '0' + barkod];
  if (barkod.length === 14 && barkod.startsWith('0')) {
    return barkod.startsWith('00') ? [barkod.slice(1), barkod.slice(2)] : [barkod.slice(1)];
  }
  return [];
}

// Ortak urun eslestirici (veriTasima ve /api/ilaclar/ice-aktar kullanir):
// once barkod (bastaki sifir dusmus 12/13/14 hane adaylariyla, yalnizca tek aday varsa),
// bulunamazsa Turkce buyuk/kucuk harf ve coklu bosluk sadelestirmeli ad ile eslestirir.
function urunEsleyiciOlustur(db) {
  const barkodla1 = db.prepare('SELECT * FROM ilaclar WHERE barkod = ?');
  const barkodla2 = db.prepare('SELECT * FROM ilaclar WHERE barkod IN (?, ?)');
  const idIle = db.prepare('SELECT * FROM ilaclar WHERE id = ?');

  const adHaritasi = new Map();
  const adHaritasinaEkle = (kayit) => {
    const k = normallestir(kayit.ad);
    if (!k) return;
    let liste = adHaritasi.get(k);
    if (!liste) {
      liste = [];
      adHaritasi.set(k, liste);
    }
    liste.push({ id: kayit.id, barkod: kayit.barkod || null });
  };
  for (const u of db.prepare('SELECT id, ad, barkod FROM ilaclar').all()) {
    adHaritasinaEkle(u);
  }

  const barkodlaMevcutBul = (barkod) => {
    const tam = barkodla1.get(barkod);
    if (tam) return { mevcut: tam, belirsiz: false };
    const adaylar = barkodAdaylari(barkod);
    if (!adaylar.length) return { mevcut: null, belirsiz: false };
    const eslesen = adaylar.length === 1 ? barkodla1.all(adaylar[0]) : barkodla2.all(adaylar[0], adaylar[1]);
    if (eslesen.length === 1) return { mevcut: eslesen[0], belirsiz: false };
    return { mevcut: null, belirsiz: eslesen.length > 1 };
  };

  const adlaMevcutBul = (ad, barkod) => {
    const adAnahtar = ad ? normallestir(ad) : '';
    if (!adAnahtar) return null;
    const aday = (adHaritasi.get(adAnahtar) || []).find((u) => !barkod || !u.barkod);
    return aday ? idIle.get(aday.id) || null : null;
  };

  const mevcutUrunBul = (barkod, ad) => {
    if (barkod) {
      const es = barkodlaMevcutBul(barkod);
      if (es.belirsiz) return { mevcut: null, belirsiz: true, kaynak: null };
      if (es.mevcut) return { mevcut: es.mevcut, belirsiz: false, kaynak: 'barkod' };
    }
    const adla = adlaMevcutBul(ad, barkod);
    if (adla) return { mevcut: adla, belirsiz: false, kaynak: 'ad' };
    return { mevcut: null, belirsiz: false, kaynak: null };
  };

  const barkodGuncelle = (id, eskiAd, yeniBarkod) => {
    const liste = adHaritasi.get(normallestir(eskiAd)) || [];
    const kayit = liste.find((u) => u.id === id);
    if (kayit) kayit.barkod = yeniBarkod;
  };

  return { barkodlaMevcutBul, adlaMevcutBul, mevcutUrunBul, adHaritasinaEkle, barkodGuncelle };
}

module.exports = { csvAyristir, satirlariCoz, SABLON, barkodOku, barkodAdaylari, urunEsleyiciOlustur, sayiOku, sutunSayiStili, tarih };
