// Veri tasima: okunan tablolarin turunu (urun/stok, musteri, tedarikci) ve sutun eslesmesini tahmin eder,
// sonra eslestirilmis satirlari mukerrer kontroluyle Eczam veritabanina aktarir.
const { createHash } = require('node:crypto');
const { db } = require('./db');
const { partiGiris, partiCikis } = require('./partiler');
const { URUN_SINIRLARI } = require('./sabitler');
const { normallestir } = require('./etkilesim');
const { barkodOku, barkodAdaylari, urunEsleyiciOlustur, sayiOku, sutunSayiStili, tarih } = require('./csvIceAktar');
const { EN_FAZLA_SATIR } = require('./veriOkuyucu');

const ONIZLEME_SATIR_SINIRI = 200;
const sayiBicim = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

const kucuk = (s) =>
  String(s || '')
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // s,g,u,o,c ve i noktasi gibi isaretleri at
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// Hedef alanlar ve basliklarda gecebilecek adlar (sadelestirilmis)
const ALANLAR = {
  urun: {
    ad: ['ilac adi', 'urun adi', 'malzeme adi', 'stok adi', 'mal adi', 'urun', 'ilac', 'adi', 'ad', 'aciklama', 'isim', 'name', 'urunadi', 'ilacadi', 'stokadi'],
    barkod: ['barkod', 'barkod no', 'barkodu', 'ean', 'gtin', 'barcode', 'karekod', 'barkodno'],
    satis_fiyati: ['psf', 'satis fiyati', 'perakende satis fiyati', 'perakende fiyat', 'satis', 'fiyat', 'kdv dahil satis', 'etiket fiyati', 'satisfiyati', 'price'],
    alis_fiyati: ['alis fiyati', 'gelis fiyati', 'birim gelis fiyati', 'gelisfiyati', 'birim alis tutari', 'alis', 'maliyet', 'son alis fiyati', 'depocu fiyati', 'birim maliyet', 'alisfiyati', 'cost'],
    stok: ['stok', 'mevcut', 'miktar', 'eldeki', 'stok miktari', 'adet', 'kalan', 'envanter', 'stokmiktari', 'qty', 'quantity'],
    kategori: ['kategori', 'grup', 'urun grubu', 'sinif', 'tur', 'cinsi'],
    uretici: ['firma', 'uretici', 'imalatci', 'firma adi', 'uretici firma', 'marka'],
    etken_madde: ['etken madde', 'etkin madde', 'etken', 'jenerik', 'molekul', 'etkenmadde'],
    receteli: ['receteli', 'recete', 'rx', 'recete durumu'],
    recete_turu: ['recete turu', 'recete rengi', 'recete tipi'],
    kritik_stok: ['kritik stok', 'minimum', 'min stok', 'asgari stok', 'kritik', 'min'],
    skt: ['skt', 'son kullanma', 'son kullanma tarihi', 'miat', 'expiry'],
    raf_konumu: ['raf', 'raf yeri', 'lokasyon', 'konum', 'reyon', 'dolap'],
    parti_no: ['parti', 'parti no', 'lot', 'seri no', 'batch']
  },
  musteri: {
    ad_soyad: ['adi soyadi', 'ad soyad', 'hasta adi', 'hasta adi soyadi', 'musteri adi', 'musteri', 'hasta', 'isim', 'unvan', 'adsoyad', 'cari adi', 'name'],
    ad: ['adi', 'ad'],
    soyad: ['soyadi', 'soyad'],
    tc_no: ['tc', 'tc no', 'tc kimlik', 'tc kimlik no', 'tckn', 'kimlik no', 'tckimlikno'],
    telefon: ['telefon', 'tel', 'gsm', 'cep', 'cep telefonu', 'cep tel', 'telefon no', 'phone', 'mobil'],
    email: ['e posta', 'eposta', 'email', 'mail'],
    adres: ['adres', 'adresi', 'ev adresi', 'address'],
    dogum_tarihi: ['dogum tarihi', 'dogum', 'dogumtarihi', 'birth'],
    saglik_notu: ['not', 'notlar', 'aciklama', 'saglik notu', 'alerji', 'kronik'],
    bakiye: ['bakiye', 'borc', 'veresiye', 'kalan borc', 'acik hesap', 'balance']
  },
  tedarikci: {
    firma_adi: ['firma adi', 'firma', 'depo', 'depo adi', 'ecza deposu', 'tedarikci', 'unvan', 'cari adi', 'cari unvan', 'supplier'],
    vergi_no: ['vergi no', 'vkn', 'vergi numarasi', 'vergi kimlik no', 'tckn vkn', 'vergino'],
    yetkili: ['yetkili', 'ilgili', 'yetkili kisi', 'temsilci'],
    telefon: ['telefon', 'tel', 'gsm', 'phone'],
    email: ['e posta', 'eposta', 'email', 'mail'],
    vade_gun: ['vade', 'vade gun', 'vade gunu'],
    bakiye: ['bakiye', 'borc', 'borcumuz', 'kalan', 'balance']
  }
};
const TUR_ADLARI = { urun: 'Ürün / stok', musteri: 'Müşteri / hasta', tedarikci: 'Tedarikçi / depo' };
const IPUCU = {
  urun: ['stok', 'ilac', 'urun', 'malzeme', 'envanter', 'fiyat', 'katalog'],
  musteri: ['hasta', 'musteri', 'veresiye', 'kisi'],
  tedarikci: ['depo', 'tedarikci', 'firma', 'cari']
};

const MIKTAR_ALANLARI = new Set(['stok', 'kritik_stok']);
const FIYAT_ALANLARI = new Set(['satis_fiyati', 'alis_fiyati', 'bakiye']);
const KOD_NO_RE = /(?:kod(?:u|lar(?:i)?)?|numara(?:si|lar(?:i)?)?)\b|\bno(?:su|lar(?:i)?)?\b|(?:stok|fiyat|satis|alis|urun|malzeme|ilac)no(?:su|lar(?:i)?)?\b/;
const MIKTAR_ADET_RE = /(?:miktar(?:i|lar(?:i)?)?|adet(?:i|ler(?:i)?)?|adedi|qty|quantity)\b/;

function baslikEslesmePuani(b, kelimeler, ad) {
  if (b === ad) return 100 + ad.length;
  if (b.replace(/\s+/g, '') === ad.replace(/\s+/g, '')) return 90 + ad.length;
  if (b.startsWith(ad + ' ') || b.endsWith(' ' + ad)) return 60 + ad.length;
  if ((' ' + b + ' ').includes(' ' + ad + ' ')) return 40 + ad.length;
  if (!ad.includes(' ') && ad.length >= 4 && kelimeler.some((k) => k.startsWith(ad) && k.length - ad.length <= 2)) {
    return 20 + ad.length;
  }
  return 0;
}

function alanBul(tur, baslik) {
  const b = kucuk(baslik);
  if (!b) return null;
  // Satır toplamını birim fiyat veya stok adedi sanma; açık eşleştirmeler ayrı işlenir.
  if (tur === 'urun' && (
    /\b(ciro|deger|degeri)\b/.test(b) ||
    (/\btoplam\b/.test(b) && /\b(alis|gelis|satis|fiyat|fiyati|maliyet|bedel|bedeli|tutar|tutari)\b/.test(b)) ||
    (/\b(tutar|tutari|bedel|bedeli)\b/.test(b) && !/\bbirim\b/.test(b))
  )) return null;
  const kelimeler = b.split(' ');
  const kodNoVar = KOD_NO_RE.test(b);
  const miktarAdetVar = MIKTAR_ADET_RE.test(b);
  let enIyi = null;
  let puan = 0;
  for (const [alan, adlar] of Object.entries(ALANLAR[tur])) {
    // "kod", "no", "numara" iceren baslik miktar, fiyat ya da urun adi alanina eslenmez
    if (kodNoVar && (MIKTAR_ALANLARI.has(alan) || FIYAT_ALANLARI.has(alan) || (tur === 'urun' && alan === 'ad'))) continue;
    // "miktar", "adet" iceren baslik fiyat alanina eslenmez
    if (miktarAdetVar && FIYAT_ALANLARI.has(alan)) continue;
    // "Satis Miktari" / "Alis Adedi" gibi hareket sutunlari eldeki stok sanilmaz
    if (tur === 'urun' && alan === 'stok' && /\b(satis|alis)\b/.test(b)) continue;
    for (const ad of adlar) {
      const p = baslikEslesmePuani(b, kelimeler, ad);
      if (p > puan) (puan = p), (enIyi = alan);
    }
  }
  return enIyi ? { alan: enIyi, puan } : null;
}

// Sutun eslesmesi: her hedef alan en iyi eslesen tek sutuna verilir
function eslestir(tur, basliklar) {
  const adaylar = basliklar.map((b, i) => ({ i, ...(alanBul(tur, b) || {}) })).filter((x) => x.alan);
  adaylar.sort((a, b) => b.puan - a.puan);
  const sonuc = {};
  const kullanilan = new Set();
  for (const a of adaylar) {
    if (kullanilan.has(a.alan) || sonuc[a.i]) continue;
    sonuc[a.i] = a.alan;
    kullanilan.add(a.alan);
  }
  // "ad soyad" yoksa tek "ad" sutunu ad_soyad sayilir
  if (tur === 'musteri' && !kullanilan.has('ad_soyad') && kullanilan.has('ad') && !kullanilan.has('soyad')) {
    const i = Object.keys(sonuc).find((k) => sonuc[k] === 'ad');
    sonuc[i] = 'ad_soyad';
  }
  return sonuc;
}

function turTahmin(kaynak, basliklar) {
  const ad = kucuk(kaynak);
  let enIyi = 'urun';
  let enPuan = -1;
  for (const tur of Object.keys(ALANLAR)) {
    const e = eslestir(tur, basliklar);
    const alanlar = new Set(Object.values(e));
    let p = alanlar.size;
    if (tur === 'urun' && (alanlar.has('barkod') || alanlar.has('satis_fiyati'))) p += 2;
    if (tur === 'musteri' && (alanlar.has('tc_no') || alanlar.has('ad_soyad'))) p += 2;
    if (tur === 'tedarikci' && alanlar.has('vergi_no')) p += 2;
    if (IPUCU[tur].some((k) => ad.includes(k))) p += 3;
    if (p > enPuan) (enPuan = p), (enIyi = tur);
  }
  return enIyi;
}

// ---- Deger donusumleri ----
const sayi = (v, secenek) => sayiOku(v, secenek).deger;
const doluMu = (v) => v !== null && v !== undefined && String(v).trim() !== '';
const bakiyeBosMu = (v) => !doluMu(v) || /^([-–—]+|yok|boş|bos)$/.test(String(v).trim().toLocaleLowerCase('tr-TR'));
function sinirliTamSayi(ham, ustSinir) {
  if (!doluMu(ham)) return { deger: null, neden: null };
  const v = sayi(ham, { tamSayi: true });
  if (!Number.isInteger(v)) return { deger: null, neden: 'tam sayı okunamadı' };
  if (v < 0) return { deger: null, neden: 'negatif olamaz' };
  if (v > ustSinir) return { deger: null, neden: 'çok büyük' };
  return { deger: v, neden: null };
}
// Bir milyar TL ustu tutar bozuk hucredir (yanlis sutun, bilimsel gosterim); aktarilmaz
const EN_BUYUK_TUTAR = 1e9;
const paraSonuc = (v, sutunStili) => {
  const r = sayiOku(v, { sutunStili });
  if (r.deger === null) return r;
  if (Math.abs(r.deger) > EN_BUYUK_TUTAR) return { deger: null, belirsiz: false, gecersiz: true };
  return { deger: Math.round(r.deger * 100) / 100, belirsiz: false, gecersiz: false };
};
function hataEkle(sonuc, satir, alan, ham, neden, mesaj) {
  const hamMetin = ham === null || ham === undefined ? '' : String(ham).trim();
  sonuc.hata_kayitlari?.push({ satir, alan, ham: hamMetin, neden });
  if (sonuc.hatalar.length < 50) {
    sonuc.hatalar.push(mesaj || `Satır ${satir}: ${alan} "${hamMetin.slice(0, 40)}" ${neden}`);
  }
}

// Excel Turkce uyumlu hata CSV'si: UTF-8 BOM, noktali virgul ayirici, formul enjeksiyonu korumasi
function csvHucre(deger) {
  let s = deger === null || deger === undefined ? '' : String(deger);
  if (/^[\t\r\n]|^\s*[=+\-@＝＋－＠]/.test(s)) s = "'" + s;
  return /[;"\t\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function hatalarCsv(kayitlar) {
  const satirlar = ['Satır No;Alan;Ham Değer;Neden'];
  for (const k of kayitlar || []) {
    satirlar.push([
      csvHucre(k.satir),
      csvHucre(k.alan),
      csvHucre(k.ham),
      csvHucre(k.neden)
    ].join(';'));
  }
  return '\uFEFF' + satirlar.join('\r\n');
}

// Bos hucre bos kalir; dolu ama okunamayan tarih satir uyarisi uretir
function tarihOku(v, satirNo, alanAdi, sonuc, alanKodu = alanAdi) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const gun = tarih(v);
  if (!gun) {
    hataEkle(
      sonuc,
      satirNo,
      alanKodu,
      v,
      'okunamadı, boş bırakıldı',
      `Satır ${satirNo}: ${alanAdi} "${String(v).trim().slice(0, 40)}" okunamadı, boş bırakıldı.`
    );
  }
  return gun;
}
const metin = (v, sinir = 200) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim().slice(0, sinir));
const rakam = (v) => {
  if (v === null || v === undefined) return null;
  const s = typeof v === 'number' ? String(Math.round(v)) : String(v).replace(/\D/g, '');
  return s || null;
};
function evetMi(v) {
  const s = kucuk(v);
  return ['1', 'e', 'evet', 'var', 'x', 'true', 'receteli', 'rx', 'kirmizi', 'yesil', 'mor', 'turuncu', 'normal', 'beyaz'].includes(s) ? 1 : 0;
}
function receteTuru(v) {
  const s = kucuk(v);
  for (const t of ['kirmizi', 'yesil', 'mor', 'turuncu']) if (s.includes(t)) return t;
  return null;
}
function telefonTemiz(v) {
  const d = rakam(v);
  if (!d) return null;
  if (/^90\d{10}$/.test(d)) return '0' + d.slice(2);
  if (/^5\d{9}$/.test(d)) return '0' + d;
  return d.length >= 7 ? d : null;
}

// Devir bakiyesi okunamazsa veya belirsizse sessizce atlanmaz; satir numarasiyla bildirilir
function bakiyeOku(r, sonuc, sutunStili) {
  const p = paraSonuc(r.bakiye, sutunStili);
  // "-", "Yok" gibi rakamsiz hucre bos sayilir (disa aktarimlarda sifir boyle yazilir)
  const bos = bakiyeBosMu(r.bakiye);
  if (p.belirsiz) {
    hataEkle(
      sonuc,
      r._satir,
      'bakiye',
      r.bakiye,
      'belirsiz (binlik mi ondalık mı anlaşılamadı), aktarılmadı',
      `Satır ${r._satir}: bakiye "${String(r.bakiye).trim().slice(0, 30)}" belirsiz (binlik mi ondalık mı anlaşılamadı), aktarılmadı.`
    );
  } else if (p.deger === null && !bos) {
    hataEkle(
      sonuc,
      r._satir,
      'bakiye',
      r.bakiye,
      'okunamadı, aktarılmadı',
      `Satır ${r._satir}: bakiye "${String(r.bakiye).slice(0, 30)}" okunamadı, aktarılmadı.`
    );
  }
  return p.deger;
}

// Bir tablonun satirlarini, eslestirmeye gore alan nesnelerine cevirir
const PARTI_BOYUTU = 2000;

function baslikImzasi(basliklar) {
  return createHash('sha256').update(JSON.stringify(basliklar.map((b) =>
    String(b ?? '').normalize('NFC').trim().toLocaleLowerCase('tr-TR')
  ))).digest('hex');
}

function* satirNesneleri(tablo, eslestirme, ilerleme) {
  const alanlar = Object.entries(eslestirme);
  for (let ilk = 0; ilk < tablo.satirlar.length; ilk += PARTI_BOYUTU) {
    const son = Math.min(ilk + PARTI_BOYUTU, tablo.satirlar.length);
    for (let sira = ilk; sira < son; sira++) {
      const satir = tablo.satirlar[sira];
      const o = { _satir: sira + 2 };
      for (const [i, alan] of alanlar) if (alan) o[alan] = satir[Number(i)];
      yield o;
    }
    if (ilerleme) ilerleme(son);
  }
}

// ---- Aktarim ----
function partiGrubuEkle(kayit, partiNo, skt, adet) {
  const anahtar = JSON.stringify([partiNo, skt]);
  const onceki = kayit.partiGruplari.get(anahtar);
  // Parti bilgisi olmayan tekrarlar katalog satiri sayilir.
  if (onceki && !partiNo && !skt) return false;
  if (onceki) onceki.adet += adet;
  else kayit.partiGruplari.set(anahtar, { parti_no: partiNo || null, skt: skt || null, adet });
  if (partiNo || skt) kayit.partiBilgiliMi = true;
  return true;
}

function urunAktar(satirlar, { subeId, kullaniciId, stokUzerineYaz, fiyatGuncelle, kuru, sutunStilleri = {} }) {
  const sonuc = { eklendi: 0, guncellendi: 0, atlandi: 0, hatali: 0, stok_girisi: 0, hatalar: [] };
  if (!kuru) sonuc.hata_kayitlari = [];
  const esleyici = urunEsleyiciOlustur(db);
  const ekle = db.prepare(
    `INSERT INTO ilaclar (ad, barkod, kategori, uretici, receteli, recete_turu, kritik_stok, alis_fiyati, satis_fiyati, skt, etken_madde, raf_konumu)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const stokGetir = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?');
  const stokYaz = db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?) ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = excluded.stok');
  const hareket = db.prepare('INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, ?, ?, ?)');
  const gecmis = db.prepare('INSERT INTO fiyat_gecmisi (ilac_id, eski_fiyat, yeni_fiyat) VALUES (?, ?, ?)');

  const gorulenUrunler = new Map();
  for (const r of satirlar) {
    const ad = metin(r.ad);
    const barkodSonuc = barkodOku(r.barkod);
    if (barkodSonuc.bozuk) {
      sonuc.hatali++;
      hataEkle(
        sonuc,
        r._satir,
        'barkod',
        r.barkod,
        "barkod Excel'de bozulmuş, satır aktarılmadı",
        `Satır ${r._satir}: barkod Excel'de bozulmuş ("${String(r.barkod).trim().slice(0, 40)}"), satır aktarılmadı.`
      );
      continue;
    }
    const barkod = barkodSonuc.barkod;
    if (!barkod && doluMu(r.barkod)) hataEkle(sonuc, r._satir, 'barkod', r.barkod, 'geçersiz barkod, boş bırakıldı');
    if (!ad && !barkod) {
      sonuc.atlandi++;
      continue;
    }
    // Once barkod (bastaki sifir dusmus 12/13/14 hane dahil, yalnizca tek aday varsa);
    // bulunamazsa ayni Turkce adli ve barkodu olmayan (ya da dosyada barkodu olmayan) urun
    const es = esleyici.mevcutUrunBul(barkod, ad);
    if (es.belirsiz) {
      sonuc.hatali++;
      hataEkle(
        sonuc,
        r._satir,
        'barkod',
        barkod,
        'birden fazla mevcut ürünle eşleşiyor, aktarılmadı',
        `Satır ${r._satir}: barkod "${barkod}" birden fazla mevcut ürünle eşleşiyor, aktarılmadı.`
      );
      continue;
    }
    const mevcut = es.mevcut;
    const adAnahtar = ad ? normallestir(ad) : '';
    const anahtar = mevcut ? 'id:' + mevcut.id : barkod ? 'b:' + barkod : 'a:' + adAnahtar;

    // Urun kartindaki sinirlar: 10 milyon TL ustu fiyat, 1 milyon ustu adet bozuk hucredir (yanlis sutun)
    const sinirli = (deger, sinir, alanAdi, alanKodu, ham) => {
      if (deger === null || Math.abs(deger) <= sinir) return deger;
      hataEkle(
        sonuc,
        r._satir,
        alanKodu,
        ham ?? deger,
        'çok büyük, aktarılmadı',
        `Satır ${r._satir}: ${alanAdi} "${deger}" çok büyük, aktarılmadı.`
      );
      return null;
    };
    const stokOku = () => {
      if (r.stok === undefined || r.stok === null || String(r.stok).trim() === '') return null;
      const sr = sayiOku(r.stok, { tamSayi: true });
      if (sr.belirsiz || sr.gecersiz || sr.deger === null) {
        hataEkle(
          sonuc,
          r._satir,
          'stok',
          r.stok,
          'okunamadı, aktarılmadı',
          `Satır ${r._satir}: stok "${String(r.stok).trim().slice(0, 30)}" okunamadı, aktarılmadı.`
        );
        return null;
      }
      if (sr.deger < 0) {
        hataEkle(
          sonuc,
          r._satir,
          'stok',
          r.stok,
          'negatif olamaz, aktarılmadı',
          `Satır ${r._satir}: stok "${sr.deger}" negatif olamaz, aktarılmadı.`
        );
        return null;
      }
      return sinirli(sr.deger, URUN_SINIRLARI.EN_BUYUK_ADET, 'stok', 'stok', r.stok);
    };

    const fiyatOku = (ham, alanAdi, alanKodu, sutunStili) => {
      const p = sayiOku(ham, { sutunStili });
      if (p.belirsiz) {
        hataEkle(
          sonuc,
          r._satir,
          alanKodu,
          ham,
          'belirsiz (binlik mi ondalık mı anlaşılamadı), aktarılmadı',
          `Satır ${r._satir}: ${alanAdi} "${String(ham).trim().slice(0, 30)}" belirsiz (binlik mi ondalık mı anlaşılamadı), aktarılmadı.`
        );
        return null;
      }
      if (p.gecersiz) {
        hataEkle(
          sonuc,
          r._satir,
          alanKodu,
          ham,
          'okunamadı, aktarılmadı',
          `Satır ${r._satir}: ${alanAdi} "${String(ham).trim().slice(0, 30)}" okunamadı, aktarılmadı.`
        );
        return null;
      }
      if (p.deger < 0) {
        hataEkle(sonuc, r._satir, alanKodu, ham, 'fiyat negatif olamaz, aktarılmadı');
        return null;
      }
      const yuvarli = p.deger === null ? null : Math.round(p.deger * 100) / 100;
      return sinirli(yuvarli, URUN_SINIRLARI.EN_YUKSEK_FIYAT, alanAdi, alanKodu, ham);
    };
    const satis = fiyatOku(r.satis_fiyati, 'satış fiyatı', 'satis_fiyati', sutunStilleri.satis_fiyati || null);
    const alis = fiyatOku(r.alis_fiyati, 'alış fiyatı', 'alis_fiyati', sutunStilleri.alis_fiyati || null);
    const stok = stokOku();
    const skt = tarihOku(r.skt, r._satir, 'SKT', sonuc, 'skt');
    const kritik = sinirliTamSayi(r.kritik_stok, URUN_SINIRLARI.EN_BUYUK_ADET);
    if (kritik.neden) hataEkle(sonuc, r._satir, 'kritik_stok', r.kritik_stok, kritik.neden);
    const partiNo = metin(r.parti_no, 40);
    const oncekiKayit = gorulenUrunler.get(anahtar);
    if (oncekiKayit) {
      if (stok === null || !partiGrubuEkle(oncekiKayit, partiNo, skt, Math.round(stok))) sonuc.atlandi++;
      continue;
    }
    const kayit = { partiGruplari: new Map(), partiBilgiliMi: false };
    if (stok !== null) partiGrubuEkle(kayit, partiNo, skt, Math.round(stok));
    if (kuru) {
      mevcut ? sonuc.guncellendi++ : ad ? sonuc.eklendi++ : sonuc.atlandi++;
      gorulenUrunler.set(anahtar, kayit);
      continue;
    }
    let id;
    if (mevcut) {
      id = mevcut.id;
      const alanlar = {};
      // Bos alanlar doldurulur; fiyatlar istenirse guncellenir; mevcut barkod korunur
      for (const [k, v] of [
        ['kategori', metin(r.kategori, 80)],
        ['uretici', metin(r.uretici, 120)],
        ['etken_madde', metin(r.etken_madde, 200)],
        ['raf_konumu', metin(r.raf_konumu, 40)],
        ['recete_turu', r.recete_turu !== undefined ? receteTuru(r.recete_turu) : null]
      ])
        if (v && !mevcut[k]) alanlar[k] = v;
      if (fiyatGuncelle && satis > 0 && satis !== mevcut.satis_fiyati) alanlar.satis_fiyati = satis;
      if (fiyatGuncelle && alis > 0 && alis !== mevcut.alis_fiyati) alanlar.alis_fiyati = alis;
      if (!mevcut.barkod && barkod) alanlar.barkod = barkod;
      const k = Object.keys(alanlar);
      if (k.length) {
        db.prepare(`UPDATE ilaclar SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map((x) => alanlar[x]), id);
        if (alanlar.satis_fiyati) gecmis.run(id, mevcut.satis_fiyati, alanlar.satis_fiyati);
        if (alanlar.barkod) esleyici.barkodGuncelle(id, mevcut.ad, alanlar.barkod);
        sonuc.guncellendi++;
      } else sonuc.atlandi++;
    } else {
      if (!ad) {
        sonuc.hatali++;
        hataEkle(sonuc, r._satir, 'ad', barkod, 'ürün adı yok', `Satır ${r._satir}: ürün adı yok (barkod ${barkod})`);
        continue;
      }
      const rtur = r.recete_turu !== undefined ? receteTuru(r.recete_turu) : null;
      id = Number(
        ekle.run(ad, barkod, metin(r.kategori, 80), metin(r.uretici, 120), r.receteli !== undefined ? evetMi(r.receteli) : rtur ? 1 : 0, rtur, kritik.deger ?? 5, alis ?? 0, satis ?? 0, skt, metin(r.etken_madde, 200), metin(r.raf_konumu, 40)).lastInsertRowid
      );
      esleyici.adHaritasinaEkle({ id, ad, barkod });
      sonuc.eklendi++;
    }
    kayit.id = id;
    kayit.eskiStok = stokGetir.get(id, subeId)?.stok ?? 0;
    gorulenUrunler.set('id:' + id, kayit);
  }

  // Stok ve partiler: ayni barkodlu satirlar ayri parti olarak yazilir (parti_no + skt ayniysa toplanir),
  // urun stogu partilerin toplami olur.
  if (!kuru) {
    // Aktarimdaki bos SKT, urun kartindaki varsayilan SKT'ye donusturulmez.
    const partiGetir = db.prepare(`SELECT id FROM ilac_partileri
      WHERE ilac_id = ? AND sube_id = ? AND parti_no IS ? AND skt IS ? ORDER BY id LIMIT 1`);
    const partiEkle = db.prepare(`INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar, kaynak)
      VALUES (?, ?, ?, ?, ?, ?, 'veri taşıma')`);
    const partiArtir = db.prepare('UPDATE ilac_partileri SET miktar = miktar + ?, giris_miktari = giris_miktari + ? WHERE id = ?');
    const partileriSifirla = db.prepare('UPDATE ilac_partileri SET miktar = 0 WHERE ilac_id = ? AND sube_id = ? AND miktar > 0');
    for (const u of gorulenUrunler.values()) {
      if (!u.partiGruplari.size) continue;
      let toplamAdet = 0;
      for (const g of u.partiGruplari.values()) toplamAdet += g.adet;
      const eski = u.eskiStok;
      const yeni = stokUzerineYaz ? toplamAdet : eski + toplamAdet;
      if (!u.partiBilgiliMi) {
        if (yeni !== eski) {
          stokYaz.run(u.id, subeId, yeni);
          const fark = yeni - eski;
          hareket.run(u.id, subeId, fark > 0 ? 'giris' : 'cikis', Math.abs(fark), 'Veri taşıma (devir stoğu)');
          if (fark > 0) partiGiris(u.id, subeId, fark, { parti_no: null, skt: null, kaynak: 'veri taşıma' });
          // Stok azaltiliyorsa partiler de azalir: yoksa parti toplami stoktan fazla kalir (SKT ve parti ekranlari yanlis gosterir)
          else partiCikis(u.id, subeId, -fark);
          sonuc.stok_girisi += fark;
        }
      } else {
        if (stokUzerineYaz) partileriSifirla.run(u.id, subeId);
        for (const g of u.partiGruplari.values()) {
          if (g.adet <= 0) continue;
          const parti = partiGetir.get(u.id, subeId, g.parti_no, g.skt);
          if (parti) partiArtir.run(g.adet, g.adet, parti.id);
          else partiEkle.run(u.id, subeId, g.parti_no, g.skt, g.adet, g.adet);
        }
        stokYaz.run(u.id, subeId, yeni);
        const fark = yeni - eski;
        if (fark !== 0) {
          hareket.run(u.id, subeId, fark > 0 ? 'giris' : 'cikis', Math.abs(fark), 'Veri taşıma (devir stoğu)');
          sonuc.stok_girisi += fark;
        }
      }
    }
  }
  void kullaniciId;
  return sonuc;
}

function musteriAktar(satirlar, { subeId, kullaniciId, kuru, sutunStilleri = {} }) {
  const sonuc = { eklendi: 0, guncellendi: 0, atlandi: 0, bakiye_aktarilan: 0, hatalar: [] };
  if (!kuru) sonuc.hata_kayitlari = [];
  const tcIle = db.prepare('SELECT * FROM musteriler WHERE tc_no = ?');
  const telIle = db.prepare('SELECT * FROM musteriler WHERE telefon = ?');
  const idIle = db.prepare('SELECT * FROM musteriler WHERE id = ?');
  const ekle = db.prepare('INSERT INTO musteriler (ad_soyad, telefon, email, tc_no, adres, dogum_tarihi, saglik_notu) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const cari = db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama, kullanici_id) VALUES (?, ?, ?, ?, 'Veri taşıma: devir bakiyesi', ?)");
  const devirVar = db.prepare("SELECT 1 FROM cari_hareketler WHERE musteri_id = ? AND aciklama = 'Veri taşıma: devir bakiyesi'");

  const adHaritasi = new Map();
  const adHaritasinaEkle = (kayit) => {
    const k = normallestir(kayit.ad_soyad);
    if (!k) return;
    let liste = adHaritasi.get(k);
    if (!liste) {
      liste = [];
      adHaritasi.set(k, liste);
    }
    liste.push(kayit.id);
  };
  for (const m of db.prepare('SELECT id, ad_soyad FROM musteriler').all()) {
    adHaritasinaEkle(m);
  }

  for (const r of satirlar) {
    const ad = metin(r.ad_soyad, 120) || metin([metin(r.ad), metin(r.soyad)].filter(Boolean).join(' '), 120);
    if (!ad) {
      sonuc.atlandi++;
      continue;
    }
    let tc = rakam(r.tc_no);
    if (tc && !/^[1-9][0-9]{10}$/.test(tc)) tc = null;
    const tel = telefonTemiz(r.telefon);
    // TC ayniysa ayni kisidir. Telefon ya da ad tek basina yetmez: ayni telefonu kullanan aile bireyi
    // baskasinin kartina (veresiyesi, saglik notu, TC'si ile) yazilmasin. Telefonla eslesmede ad da ayni olmali,
    // adla eslesmede TC ya da telefon celismemeli.
    const adAnahtar = normallestir(ad);
    const ayniAd = (m) => normallestir(m.ad_soyad) === adAnahtar;
    const celismez = (m) => (!tc || !m.tc_no || m.tc_no === tc) && (!tel || !m.telefon || m.telefon === tel);
    const adAdaylari = () => (adHaritasi.get(adAnahtar) || []).map((mid) => idIle.get(mid)).filter(Boolean);
    const mevcut =
      (tc && tcIle.get(tc)) ||
      (tel && telIle.all(tel).find((m) => ayniAd(m) && celismez(m))) ||
      adAdaylari().find(celismez);
    const dogumTarihi = tarihOku(r.dogum_tarihi, r._satir, 'doğum tarihi', sonuc, 'dogum_tarihi');
    if (kuru) {
      mevcut ? sonuc.guncellendi++ : sonuc.eklendi++;
      continue;
    }
    if (mevcut && !ayniAd(mevcut)) {
      hataEkle(
        sonuc,
        r._satir,
        'tc_no',
        ad,
        `TC ile mevcut "${mevcut.ad_soyad}" kaydıyla eşleşti; kontrol edin`,
        `Satır ${r._satir}: "${ad}" TC ile mevcut "${mevcut.ad_soyad}" kaydıyla eşleşti; kontrol edin.`
      );
    }
    let id;
    if (mevcut) {
      id = mevcut.id;
      const alanlar = {};
      for (const [k, v] of [
        ['telefon', tel],
        ['tc_no', tc],
        ['email', metin(r.email, 120)],
        ['adres', metin(r.adres, 300)],
        ['dogum_tarihi', dogumTarihi],
        ['saglik_notu', metin(r.saglik_notu, 500)]
      ])
        if (v && !mevcut[k]) alanlar[k] = v;
      const k = Object.keys(alanlar);
      if (k.length) {
        db.prepare(`UPDATE musteriler SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map((x) => alanlar[x]), id);
        sonuc.guncellendi++;
      } else sonuc.atlandi++;
    } else {
      id = Number(ekle.run(ad, tel, metin(r.email, 120), tc, metin(r.adres, 300), dogumTarihi, metin(r.saglik_notu, 500)).lastInsertRowid);
      adHaritasinaEkle({ id, ad_soyad: ad });
      sonuc.eklendi++;
    }
    // Veresiye devir bakiyesi bir kez islenir (tekrar aktarimda cift sayilmaz)
    const bakiye = bakiyeOku(r, sonuc, sutunStilleri.bakiye || null);
    if (bakiye && Math.abs(bakiye) >= 0.01 && !devirVar.get(id)) {
      cari.run(id, subeId, bakiye > 0 ? 'borc' : 'tahsilat', Math.abs(bakiye), kullaniciId);
      sonuc.bakiye_aktarilan += bakiye;
    }
  }
  sonuc.bakiye_aktarilan = Math.round(sonuc.bakiye_aktarilan * 100) / 100;
  return sonuc;
}

function tedarikciAktar(satirlar, { subeId, kullaniciId, kuru, sutunStilleri = {} }) {
  const sonuc = { eklendi: 0, guncellendi: 0, atlandi: 0, bakiye_aktarilan: 0, hatalar: [] };
  if (!kuru) sonuc.hata_kayitlari = [];
  const vknIle = db.prepare('SELECT * FROM tedarikciler WHERE vergi_no = ?');
  const idIle = db.prepare('SELECT * FROM tedarikciler WHERE id = ?');
  const ekle = db.prepare('INSERT INTO tedarikciler (firma_adi, yetkili, telefon, email, vergi_no, vade_gun) VALUES (?, ?, ?, ?, ?, ?)');
  const hareket = db.prepare("INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, aciklama, kullanici_id) VALUES (?, ?, ?, ?, 'Veri taşıma: devir bakiyesi', ?)");
  const devirVar = db.prepare("SELECT 1 FROM tedarikci_hareketleri WHERE tedarikci_id = ? AND aciklama = 'Veri taşıma: devir bakiyesi'");

  const adHaritasi = new Map();
  const adHaritasinaEkle = (kayit) => {
    const k = normallestir(kayit.firma_adi);
    if (!k) return;
    let liste = adHaritasi.get(k);
    if (!liste) {
      liste = [];
      adHaritasi.set(k, liste);
    }
    liste.push(kayit.id);
  };
  for (const t of db.prepare('SELECT id, firma_adi FROM tedarikciler').all()) {
    adHaritasinaEkle(t);
  }

  for (const r of satirlar) {
    const ad = metin(r.firma_adi, 200);
    if (!ad) {
      sonuc.atlandi++;
      continue;
    }
    let vkn = rakam(r.vergi_no);
    if (vkn && !/^\d{10,11}$/.test(vkn)) vkn = null;
    // Ayni adli ama farkli vergi numarali firma baska firmadir; bakiyesi ona yazilmaz
    const adAdaylari = () => (adHaritasi.get(normallestir(ad)) || []).map((tid) => idIle.get(tid)).filter(Boolean);
    const mevcut = (vkn && vknIle.get(vkn)) || adAdaylari().find((t) => !vkn || !t.vergi_no || t.vergi_no === vkn);
    const vade = sinirliTamSayi(r.vade_gun, 365);
    if (vade.neden) hataEkle(sonuc, r._satir, 'vade_gun', r.vade_gun, 'vade günü 0–365 arası tam sayı olmalı');
    if (kuru) {
      mevcut ? sonuc.guncellendi++ : sonuc.eklendi++;
      continue;
    }
    let id;
    if (mevcut) {
      id = mevcut.id;
      const alanlar = {};
      for (const [k, v] of [
        ['vergi_no', vkn],
        ['yetkili', metin(r.yetkili, 120)],
        ['telefon', telefonTemiz(r.telefon)],
        ['email', metin(r.email, 120)]
      ])
        if (v && !mevcut[k]) alanlar[k] = v;
      const k = Object.keys(alanlar);
      if (k.length) {
        db.prepare(`UPDATE tedarikciler SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map((x) => alanlar[x]), id);
        sonuc.guncellendi++;
      } else sonuc.atlandi++;
    } else {
      id = Number(ekle.run(ad, metin(r.yetkili, 120), telefonTemiz(r.telefon), metin(r.email, 120), vkn, vade.deger ?? 30).lastInsertRowid);
      adHaritasinaEkle({ id, firma_adi: ad });
      sonuc.eklendi++;
    }
    // Depoya borcumuz: 'fatura' (borc artar), alacak: 'odeme'
    const bakiye = bakiyeOku(r, sonuc, sutunStilleri.bakiye || null);
    if (bakiye && Math.abs(bakiye) >= 0.01 && !devirVar.get(id)) {
      hareket.run(id, subeId, bakiye > 0 ? 'fatura' : 'odeme', Math.abs(bakiye), kullaniciId);
      sonuc.bakiye_aktarilan += bakiye;
    }
  }
  sonuc.bakiye_aktarilan = Math.round(sonuc.bakiye_aktarilan * 100) / 100;
  return sonuc;
}

const AKTARICI = { urun: urunAktar, musteri: musteriAktar, tedarikci: tedarikciAktar };
const ONDALIK_ALANLAR = new Set(['satis_fiyati', 'alis_fiyati', 'bakiye']);

function sutunStilleriniHesapla(tablo, eslestirme) {
  const stiller = {};
  for (const [i, alan] of Object.entries(eslestirme || {})) {
    if (ONDALIK_ALANLAR.has(alan)) {
      stiller[alan] = sutunSayiStili(tablo.satirlar, Number(i));
    }
  }
  return stiller;
}

// On izlemede ilk 200 satirda sayi, tarih ve barkod okuyucularini calistirir;
// satir bazinda { satir, alan, ham, neden } uyarilarini doner.
function onizleUyarilari(tur, tablo, eslestirme, sutunStilleri) {
  const incelenen = Math.min(tablo.satirlar.length, ONIZLEME_SATIR_SINIRI);
  const alanlar = Object.entries(eslestirme || {}).filter(([, a]) => Boolean(a));
  const esleyici = tur === 'urun' ? urunEsleyiciOlustur(db) : null;
  const uyarilar = [];
  const uyariliSatirlar = new Set();
  const ekle = (satir, alan, ham, neden) => {
    uyariliSatirlar.add(satir);
    uyarilar.push({ satir, alan, ham: ham === null || ham === undefined ? '' : String(ham).trim(), neden });
  };

  for (let sira = 0; sira < incelenen; sira++) {
    const satirVerisi = tablo.satirlar[sira];
    const satirNo = sira + 2;
    const r = {};
    for (const [i, alan] of alanlar) r[alan] = satirVerisi[Number(i)];

    if (tur === 'urun') {
      if (doluMu(r.barkod)) {
        const b = barkodOku(r.barkod);
        if (b.bozuk) ekle(satirNo, 'barkod', r.barkod, "Barkod Excel'de bozulmuş");
        else if (!b.barkod) ekle(satirNo, 'barkod', r.barkod, 'Barkod geçersiz (8–14 rakam olmalı)');
        else if (esleyici.barkodlaMevcutBul(b.barkod).belirsiz) {
          ekle(satirNo, 'barkod', r.barkod, 'Barkod birden fazla mevcut ürünle eşleşiyor');
        }
      }
      for (const alan of ['satis_fiyati', 'alis_fiyati']) {
        if (!doluMu(r[alan])) continue;
        const p = sayiOku(r[alan], { sutunStili: sutunStilleri[alan] || null });
        if (p.belirsiz) ekle(satirNo, alan, r[alan], 'Belirsiz sayı (binlik mi ondalık mı anlaşılamadı)');
        else if (p.gecersiz || p.deger === null) ekle(satirNo, alan, r[alan], 'Sayı okunamadı');
        else if (p.deger < 0) ekle(satirNo, alan, r[alan], 'Fiyat negatif olamaz');
        else if (Math.abs(p.deger) > URUN_SINIRLARI.EN_YUKSEK_FIYAT) ekle(satirNo, alan, r[alan], 'Fiyat çok büyük');
      }
      const stok = sayiOku(r.stok, { tamSayi: true });
      if (doluMu(r.stok)) {
        if (stok.belirsiz || stok.gecersiz || stok.deger === null) ekle(satirNo, 'stok', r.stok, 'Sayı okunamadı');
        else if (stok.deger < 0) ekle(satirNo, 'stok', r.stok, 'Değer negatif olamaz');
        else if (stok.deger > URUN_SINIRLARI.EN_BUYUK_ADET) ekle(satirNo, 'stok', r.stok, 'Değer çok büyük');
      }
      const kritik = sinirliTamSayi(r.kritik_stok, URUN_SINIRLARI.EN_BUYUK_ADET);
      if (kritik.neden) ekle(satirNo, 'kritik_stok', r.kritik_stok, kritik.neden);
      if (doluMu(r.skt) && !tarih(r.skt)) {
        ekle(satirNo, 'skt', r.skt, 'Tarih okunamadı');
      }
    } else {
      if (tur === 'musteri' && doluMu(r.dogum_tarihi) && !tarih(r.dogum_tarihi)) {
        ekle(satirNo, 'dogum_tarihi', r.dogum_tarihi, 'Tarih okunamadı');
      }
      if (!bakiyeBosMu(r.bakiye)) {
        const p = paraSonuc(r.bakiye, sutunStilleri.bakiye || null);
        if (p.belirsiz) ekle(satirNo, 'bakiye', r.bakiye, 'Belirsiz sayı (binlik mi ondalık mı anlaşılamadı)');
        else if (p.deger === null) ekle(satirNo, 'bakiye', r.bakiye, 'Sayı okunamadı');
      }
      if (tur === 'tedarikci' && sinirliTamSayi(r.vade_gun, 365).neden) {
        ekle(satirNo, 'vade_gun', r.vade_gun, 'Vade günü 0–365 arası tam sayı olmalı');
      }
    }
  }
  return { onizleme_incelenen: incelenen, onizleme_uyarili_satir: uyariliSatirlar.size, uyarilar };
}

function kesmeBilgisiEkle(sonuc, tablo) {
  if (tablo && tablo.kesildi) {
    const toplam = tablo.toplam_satir || tablo.satirlar.length;
    sonuc.kesildi = true;
    sonuc.toplam_satir = toplam;
    sonuc.kesme_uyarisi =
      tablo.kesme_uyarisi ||
      `${tablo.kaynak || 'Dosya'}: dosyada ${sayiBicim(toplam)} satır var, ilk ${sayiBicim(EN_FAZLA_SATIR)} işlendi.`;
  }
  return sonuc;
}

function aktar(tur, tablo, eslestirme, secenekler) {
  const sutunStilleri = sutunStilleriniHesapla(tablo, eslestirme);
  const aktarSecenek = { ...secenekler, sutunStilleri };
  const satirlar = satirNesneleri(tablo, eslestirme, secenekler.ilerleme);
  if (secenekler.kuru) {
    const s = AKTARICI[tur](satirlar, aktarSecenek);
    Object.assign(s, onizleUyarilari(tur, tablo, eslestirme, sutunStilleri));
    return kesmeBilgisiEkle(s, tablo);
  }
  // IMMEDIATE: yazma kilidi bastan alinir. Ertelenmis BEGIN'de once okunup sonra yazilirken baska bir baglanti
  // (kasadaki satis, oturum kaydi) araya yazarsa WAL'da bekleme suresine bakilmadan "database is locked" ile duser.
  db.exec('BEGIN IMMEDIATE');
  try {
    const s = AKTARICI[tur](satirlar, aktarSecenek);
    db.exec('COMMIT');
    return kesmeBilgisiEkle(s, tablo);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Turun zorunlu alanlari eslesmis mi?
function eksikAlan(tur, eslestirme) {
  const a = new Set(Object.values(eslestirme).filter(Boolean));
  if (tur === 'urun' && !a.has('ad') && !a.has('barkod')) return 'Ürün adı ya da barkod sütunu seçilmeli';
  if (tur === 'musteri' && !a.has('ad_soyad') && !a.has('ad')) return 'Ad soyad sütunu seçilmeli';
  if (tur === 'tedarikci' && !a.has('firma_adi')) return 'Firma adı sütunu seçilmeli';
  return null;
}

// Okunan tablolardan her tur icin en iyisini sec (en cok alan eslesen, sonra en cok satirli)
function otomatikSecim(ozetler) {
  const enIyi = {};
  for (const t of ozetler) {
    const tur = t.tur;
    const es = t.eslestirme;
    if (eksikAlan(tur, es)) continue;
    const alanlar = new Set(Object.values(es));
    let puan = alanlar.size * 10 + Math.min(9, Math.log10(t.satir_sayisi + 1));
    if (tur === 'urun' && alanlar.has('barkod')) puan += 15;
    if (tur === 'urun' && alanlar.has('stok')) puan += 5;
    if (tur === 'musteri' && (alanlar.has('telefon') || alanlar.has('tc_no'))) puan += 8;
    if (!enIyi[tur] || puan > enIyi[tur].puan) enIyi[tur] = { id: t.id, tur, eslestirme: es, puan, kaynak: t.kaynak, satir: t.satir_sayisi };
  }
  return Object.values(enIyi);
}

// Aktarim sonrasi duzenleme: TITCK listesiyle eksik bilgileri tamamla, adlari temizle
function katalogDuzenle() {
  const { atcAnaGrup } = require('./titck');
  const sonuc = { ad_duzeltilen: 0, titck_tamamlanan: 0, recete_turu: 0, kategori: 0 };
  db.exec('BEGIN IMMEDIATE');
  try {
    // Fazla bosluklari temizle
    for (const u of db.prepare("SELECT id, ad FROM ilaclar WHERE ad LIKE '%  %' OR ad <> trim(ad)").all()) {
      db.prepare('UPDATE ilaclar SET ad = ? WHERE id = ?').run(u.ad.replace(/\s+/g, ' ').trim(), u.id);
      sonuc.ad_duzeltilen++;
    }
    let titckVar = false;
    try {
      titckVar = db.prepare('SELECT COUNT(*) AS n FROM titck_ilaclar').get().n > 0;
    } catch {
      titckVar = false;
    }
    if (titckVar) {
      const eslesen = db
        .prepare(
          `SELECT i.id, i.uretici, i.etken_madde, i.recete_turu, i.receteli, i.kategori, t.firma, t.atc_kodu, t.atc_adi, t.recete_turu AS t_recete
           FROM ilaclar i JOIN titck_ilaclar t ON t.barkod = i.barkod`
        )
        .all();
      const recete = { kirmizi: 'kirmizi', 'kırmızı': 'kirmizi', yesil: 'yesil', 'yeşil': 'yesil', mor: 'mor', turuncu: 'turuncu' };
      for (const u of eslesen) {
        const alan = {};
        if (!u.uretici && u.firma) alan.uretici = u.firma;
        // Etken madde adlari Latin (INN): Turkce kucuk harf I'yi ı yapardi
        if (!u.etken_madde && u.atc_adi) alan.etken_madde = u.atc_adi.toLowerCase().replace(/i\u0307/g, 'i');
        const rt = recete[kucuk(u.t_recete)] || null;
        if (rt && !u.recete_turu) {
          alan.recete_turu = rt;
          alan.receteli = 1;
          sonuc.recete_turu++;
        } else if (u.t_recete && /normal|beyaz/i.test(u.t_recete) && !u.receteli) alan.receteli = 1;
        if (!u.kategori && atcAnaGrup(u.atc_kodu)) {
          alan.kategori = atcAnaGrup(u.atc_kodu);
          sonuc.kategori++;
        }
        const k = Object.keys(alan);
        if (!k.length) continue;
        db.prepare(`UPDATE ilaclar SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map((x) => alan[x]), u.id);
        sonuc.titck_tamamlanan++;
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  sonuc.titck_yuklu = (() => {
    try {
      return db.prepare('SELECT COUNT(*) AS n FROM titck_ilaclar').get().n > 0;
    } catch {
      return false;
    }
  })();
  return sonuc;
}

module.exports = { ALANLAR, TUR_ADLARI, baslikImzasi, eslestir, turTahmin, aktar, eksikAlan, tarih, sayi, sayiOku, sutunSayiStili, barkodOku, barkodAdaylari, hatalarCsv, kucuk, otomatikSecim, katalogDuzenle };
