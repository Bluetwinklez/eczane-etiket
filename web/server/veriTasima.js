// Veri tasima: okunan tablolarin turunu (urun/stok, musteri, tedarikci) ve sutun eslesmesini tahmin eder,
// sonra eslestirilmis satirlari mukerrer kontroluyle Eczam veritabanina aktarir.
const { createHash } = require('node:crypto');
const { db } = require('./db');
const { partiGiris, partiCikis } = require('./partiler');
const { gecerliGun } = require('./zaman');
const { URUN_SINIRLARI } = require('./sabitler');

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

function alanBul(tur, baslik) {
  const b = kucuk(baslik);
  if (!b) return null;
  // Satır toplamını birim fiyat veya stok adedi sanma; açık eşleştirmeler ayrı işlenir.
  if (tur === 'urun' && (
    /\b(ciro|deger|degeri)\b/.test(b) ||
    (/\btoplam\b/.test(b) && /\b(alis|gelis|satis|fiyat|fiyati|maliyet|bedel|bedeli|tutar|tutari)\b/.test(b)) ||
    (/\b(tutar|tutari|bedel|bedeli)\b/.test(b) && !/\bbirim\b/.test(b))
  )) return null;
  let enIyi = null;
  let puan = 0;
  for (const [alan, adlar] of Object.entries(ALANLAR[tur])) {
    for (const ad of adlar) {
      const p = b === ad ? 3 : b.startsWith(ad + ' ') || b.endsWith(' ' + ad) ? 2 : ad.length >= 4 && b.includes(ad) ? 1 : 0;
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
function sayi(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).replace(/[^\d.,-]/g, '');
  if (!s) return null;
  if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
// Bir milyar TL ustu tutar bozuk hucredir (yanlis sutun, bilimsel gosterim); aktarilmaz
const EN_BUYUK_TUTAR = 1e9;
const para = (v) => {
  const n = sayi(v);
  return n === null || Math.abs(n) > EN_BUYUK_TUTAR ? null : Math.round(n * 100) / 100;
};
// Takvimde olmayan gun (31.02.1980, 13/2027) null doner; yanlis tarih SKT ve dogum gunu listelerini bozmasin
function tarih(v) {
  const gun = tarihCoz(v);
  return gun && gecerliGun(gun) ? gun : null;
}
function tarihCoz(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' || /^\d{5}(\.\d+)?$/.test(String(v))) {
    const n = Number(v);
    if (n > 20000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000).toISOString().slice(0, 10);
    return null;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-./](\d{4})$/); // SKT ay/yil
  if (m) {
    const son = new Date(Date.UTC(Number(m[2]), Number(m[1]), 0)).getUTCDate();
    return `${m[2]}-${m[1].padStart(2, '0')}-${son}`;
  }
  return null;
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

// Devir bakiyesi okunamazsa (metin, 1 milyar TL ustu) sessizce atlanmaz; satir numarasiyla bildirilir
function bakiyeOku(r, sonuc) {
  const bakiye = para(r.bakiye);
  // "-", "Yok" gibi rakamsiz hucre bos sayilir (disa aktarimlarda sifir boyle yazilir)
  const bos = r.bakiye === null || r.bakiye === undefined || !/\d/.test(String(r.bakiye));
  if (bakiye === null && !bos && sonuc.hatalar.length < 50) sonuc.hatalar.push(`Satır ${r._satir}: bakiye "${String(r.bakiye).slice(0, 30)}" okunamadı, aktarılmadı.`);
  return bakiye;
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
function urunAktar(satirlar, { subeId, kullaniciId, stokUzerineYaz, fiyatGuncelle, kuru }) {
  const sonuc = { eklendi: 0, guncellendi: 0, atlandi: 0, stok_girisi: 0, hatalar: [] };
  const barkodla = db.prepare('SELECT * FROM ilaclar WHERE barkod = ?');
  const adla = db.prepare('SELECT * FROM ilaclar WHERE lower(ad) = lower(?) LIMIT 1');
  const ekle = db.prepare(
    `INSERT INTO ilaclar (ad, barkod, kategori, uretici, receteli, recete_turu, kritik_stok, alis_fiyati, satis_fiyati, skt, etken_madde, raf_konumu)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const stokGetir = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?');
  const stokYaz = db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?) ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = excluded.stok');
  const hareket = db.prepare('INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, ?, ?, ?)');
  const gecmis = db.prepare('INSERT INTO fiyat_gecmisi (ilac_id, eski_fiyat, yeni_fiyat) VALUES (?, ?, ?)');
  const gorulen = new Set();
  for (const r of satirlar) {
    const ad = metin(r.ad);
    let barkod = rakam(r.barkod);
    if (barkod && (barkod.length < 8 || barkod.length > 14)) barkod = null;
    if (!ad && !barkod) {
      sonuc.atlandi++;
      continue;
    }
    const anahtar = barkod || kucuk(ad);
    if (gorulen.has(anahtar)) {
      sonuc.atlandi++;
      continue;
    }
    gorulen.add(anahtar);
    // Urun kartindaki sinirlar: 10 milyon TL ustu fiyat, 1 milyon ustu adet bozuk hucredir (yanlis sutun)
    const sinirli = (deger, sinir, ad) => {
      if (deger === null || Math.abs(deger) <= sinir) return deger;
      if (sonuc.hatalar.length < 50) sonuc.hatalar.push(`Satır ${r._satir}: ${ad} "${deger}" çok büyük, aktarılmadı.`);
      return null;
    };
    const satis = sinirli(para(r.satis_fiyati), URUN_SINIRLARI.EN_YUKSEK_FIYAT, 'satış fiyatı');
    const alis = sinirli(para(r.alis_fiyati), URUN_SINIRLARI.EN_YUKSEK_FIYAT, 'alış fiyatı');
    const stok = r.stok === undefined ? null : sinirli(sayi(r.stok), URUN_SINIRLARI.EN_BUYUK_ADET, 'stok');
    const skt = tarih(r.skt);
    // Once barkod; barkodla bulunamazsa ayni adli ve barkodu olmayan (ya da dosyada barkodu olmayan) urun
    let mevcut = barkod ? barkodla.get(barkod) : null;
    if (!mevcut && ad) {
      const adli = adla.get(ad);
      if (adli && (!barkod || !adli.barkod)) mevcut = adli;
    }
    if (kuru) {
      mevcut ? sonuc.guncellendi++ : ad ? sonuc.eklendi++ : sonuc.atlandi++;
      continue;
    }
    let id;
    if (mevcut) {
      id = mevcut.id;
      const alanlar = {};
      // Bos alanlar doldurulur; fiyatlar istenirse guncellenir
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
        sonuc.guncellendi++;
      } else sonuc.atlandi++;
    } else {
      if (!ad) {
        sonuc.hatalar.push(`Satır ${r._satir}: ürün adı yok (barkod ${barkod})`);
        continue;
      }
      const rtur = r.recete_turu !== undefined ? receteTuru(r.recete_turu) : null;
      id = Number(
        ekle.run(ad, barkod, metin(r.kategori, 80), metin(r.uretici, 120), r.receteli !== undefined ? evetMi(r.receteli) : rtur ? 1 : 0, rtur, Math.min(URUN_SINIRLARI.EN_BUYUK_ADET, Math.max(0, Math.round(sayi(r.kritik_stok) ?? 5))), alis ?? 0, satis ?? 0, skt, metin(r.etken_madde, 200), metin(r.raf_konumu, 40)).lastInsertRowid
      );
      sonuc.eklendi++;
    }
    // Stok: devir sayimi gibi islenir (uzerine yaz ya da ekle); hareket kaydi tutulur
    if (stok !== null && stok >= 0) {
      const adet = Math.round(stok);
      const eski = (stokGetir.get(id, subeId) || { stok: 0 }).stok;
      const yeni = stokUzerineYaz ? adet : eski + adet;
      if (yeni !== eski) {
        stokYaz.run(id, subeId, yeni);
        const fark = yeni - eski;
        hareket.run(id, subeId, fark > 0 ? 'giris' : 'cikis', Math.abs(fark), 'Veri taşıma (devir stoğu)');
        if (fark > 0) partiGiris(id, subeId, fark, { parti_no: metin(r.parti_no, 40), skt, kaynak: 'veri taşıma' });
        // Stok azaltiliyorsa partiler de azalir: yoksa parti toplami stoktan fazla kalir (SKT ve parti ekranlari yanlis gosterir)
        else partiCikis(id, subeId, -fark);
        sonuc.stok_girisi += fark;
      }
    }
  }
  void kullaniciId;
  return sonuc;
}

function musteriAktar(satirlar, { subeId, kullaniciId, kuru }) {
  const sonuc = { eklendi: 0, guncellendi: 0, atlandi: 0, bakiye_aktarilan: 0, hatalar: [] };
  const tcIle = db.prepare('SELECT * FROM musteriler WHERE tc_no = ?');
  const telIle = db.prepare('SELECT * FROM musteriler WHERE telefon = ?');
  const adIle = db.prepare('SELECT * FROM musteriler WHERE lower(ad_soyad) = lower(?)');
  const ekle = db.prepare('INSERT INTO musteriler (ad_soyad, telefon, email, tc_no, adres, dogum_tarihi, saglik_notu) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const cari = db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama, kullanici_id) VALUES (?, ?, ?, ?, 'Veri taşıma: devir bakiyesi', ?)");
  const devirVar = db.prepare("SELECT 1 FROM cari_hareketler WHERE musteri_id = ? AND aciklama = 'Veri taşıma: devir bakiyesi'");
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
    const ayniAd = (m) => kucuk(m.ad_soyad) === kucuk(ad);
    const celismez = (m) => (!tc || !m.tc_no || m.tc_no === tc) && (!tel || !m.telefon || m.telefon === tel);
    const mevcut =
      (tc && tcIle.get(tc)) ||
      (tel && telIle.all(tel).find((m) => ayniAd(m) && celismez(m))) ||
      adIle.all(ad).find(celismez);
    if (kuru) {
      mevcut ? sonuc.guncellendi++ : sonuc.eklendi++;
      continue;
    }
    if (mevcut && !ayniAd(mevcut) && sonuc.hatalar.length < 50)
      sonuc.hatalar.push(`Satır ${r._satir}: "${ad}" TC ile mevcut "${mevcut.ad_soyad}" kaydıyla eşleşti; kontrol edin.`);
    let id;
    if (mevcut) {
      id = mevcut.id;
      const alanlar = {};
      for (const [k, v] of [
        ['telefon', tel],
        ['tc_no', tc],
        ['email', metin(r.email, 120)],
        ['adres', metin(r.adres, 300)],
        ['dogum_tarihi', tarih(r.dogum_tarihi)],
        ['saglik_notu', metin(r.saglik_notu, 500)]
      ])
        if (v && !mevcut[k]) alanlar[k] = v;
      const k = Object.keys(alanlar);
      if (k.length) {
        db.prepare(`UPDATE musteriler SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map((x) => alanlar[x]), id);
        sonuc.guncellendi++;
      } else sonuc.atlandi++;
    } else {
      id = Number(ekle.run(ad, tel, metin(r.email, 120), tc, metin(r.adres, 300), tarih(r.dogum_tarihi), metin(r.saglik_notu, 500)).lastInsertRowid);
      sonuc.eklendi++;
    }
    // Veresiye devir bakiyesi bir kez islenir (tekrar aktarimda cift sayilmaz)
    const bakiye = bakiyeOku(r, sonuc);
    if (bakiye && Math.abs(bakiye) >= 0.01 && !devirVar.get(id)) {
      cari.run(id, subeId, bakiye > 0 ? 'borc' : 'tahsilat', Math.abs(bakiye), kullaniciId);
      sonuc.bakiye_aktarilan += bakiye;
    }
  }
  sonuc.bakiye_aktarilan = Math.round(sonuc.bakiye_aktarilan * 100) / 100;
  return sonuc;
}

function tedarikciAktar(satirlar, { subeId, kullaniciId, kuru }) {
  const sonuc = { eklendi: 0, guncellendi: 0, atlandi: 0, bakiye_aktarilan: 0, hatalar: [] };
  const vknIle = db.prepare('SELECT * FROM tedarikciler WHERE vergi_no = ?');
  const adIle = db.prepare('SELECT * FROM tedarikciler WHERE lower(firma_adi) = lower(?)');
  const ekle = db.prepare('INSERT INTO tedarikciler (firma_adi, yetkili, telefon, email, vergi_no, vade_gun) VALUES (?, ?, ?, ?, ?, ?)');
  const hareket = db.prepare("INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, aciklama, kullanici_id) VALUES (?, ?, ?, ?, 'Veri taşıma: devir bakiyesi', ?)");
  const devirVar = db.prepare("SELECT 1 FROM tedarikci_hareketleri WHERE tedarikci_id = ? AND aciklama = 'Veri taşıma: devir bakiyesi'");
  for (const r of satirlar) {
    const ad = metin(r.firma_adi, 200);
    if (!ad) {
      sonuc.atlandi++;
      continue;
    }
    let vkn = rakam(r.vergi_no);
    if (vkn && !/^\d{10,11}$/.test(vkn)) vkn = null;
    // Ayni adli ama farkli vergi numarali firma baska firmadir; bakiyesi ona yazilmaz
    const mevcut = (vkn && vknIle.get(vkn)) || adIle.all(ad).find((t) => !vkn || !t.vergi_no || t.vergi_no === vkn);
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
      const vade = Math.round(sayi(r.vade_gun) ?? 30);
      id = Number(ekle.run(ad, metin(r.yetkili, 120), telefonTemiz(r.telefon), metin(r.email, 120), vkn, vade >= 0 && vade <= 365 ? vade : 30).lastInsertRowid);
      sonuc.eklendi++;
    }
    // Depoya borcumuz: 'fatura' (borc artar), alacak: 'odeme'
    const bakiye = bakiyeOku(r, sonuc);
    if (bakiye && Math.abs(bakiye) >= 0.01 && !devirVar.get(id)) {
      hareket.run(id, subeId, bakiye > 0 ? 'fatura' : 'odeme', Math.abs(bakiye), kullaniciId);
      sonuc.bakiye_aktarilan += bakiye;
    }
  }
  sonuc.bakiye_aktarilan = Math.round(sonuc.bakiye_aktarilan * 100) / 100;
  return sonuc;
}

const AKTARICI = { urun: urunAktar, musteri: musteriAktar, tedarikci: tedarikciAktar };

function aktar(tur, tablo, eslestirme, secenekler) {
  const satirlar = satirNesneleri(tablo, eslestirme, secenekler.ilerleme);
  if (secenekler.kuru) return AKTARICI[tur](satirlar, secenekler);
  // IMMEDIATE: yazma kilidi bastan alinir. Ertelenmis BEGIN'de once okunup sonra yazilirken baska bir baglanti
  // (kasadaki satis, oturum kaydi) araya yazarsa WAL'da bekleme suresine bakilmadan "database is locked" ile duser.
  db.exec('BEGIN IMMEDIATE');
  try {
    const s = AKTARICI[tur](satirlar, secenekler);
    db.exec('COMMIT');
    return s;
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

module.exports = { ALANLAR, TUR_ADLARI, baslikImzasi, eslestir, turTahmin, aktar, eksikAlan, tarih, sayi, kucuk, otomatikSecim, katalogDuzenle };
