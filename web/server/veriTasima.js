// Veri tasima: okunan tablolarin turunu (urun/stok, musteri, tedarikci) ve sutun eslesmesini tahmin eder,
// sonra eslestirilmis satirlari mukerrer kontroluyle Eczam veritabanina aktarir.
const { createHash } = require('node:crypto');
const { isMainThread } = require('node:worker_threads');
const { db, aktarimIzleriniTemizle, aktarimGuncelMiSql } = require('./db');
const { yerelGun } = require('./zaman');
const { acilisDuzeltmesi } = require('./cari');
const { partiGiris } = require('./partiler');
const { URUN_SINIRLARI } = require('./sabitler');
const { normallestir } = require('./etkilesim');
const { barkodOku, barkodAdaylari, urunEsleyiciOlustur, sayiOku, sutunSayiStili, tarih, tarihBosMu } = require('./csvIceAktar');
const { sayiSutunuMu, hucreOkuyucu, kurus } = require('./veriTurleri');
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
    satis_fiyati: ['psf', 'satis fiyati', 'perakende satis fiyati', 'perakende fiyat', 'satis', 'fiyat', 'kdv dahil satis', 'etiket fiyati', 'satisfiyati', 'satis fiyat', 'perakende', 'perakende fiyati', 'price'],
    alis_fiyati: ['alis fiyati', 'gelis fiyati', 'birim gelis fiyati', 'gelisfiyati', 'birim alis tutari', 'alis', 'maliyet', 'son alis fiyati', 'depocu fiyati', 'birim maliyet', 'alisfiyati', 'alis fiyat', 'cost'],
    stok: ['stok', 'mevcut', 'miktar', 'eldeki', 'stok miktari', 'adet', 'kalan', 'envanter', 'stokmiktari', 'stok miktar', 'mevcut stok', 'stok adedi', 'qty', 'quantity', 'stock', 'stockqty', 'stock qty', 'stock quantity'],
    kategori: ['kategori', 'grup', 'urun grubu', 'sinif', 'tur', 'cinsi'],
    uretici: ['firma', 'uretici', 'imalatci', 'firma adi', 'uretici firma', 'marka'],
    etken_madde: ['etken madde', 'etkin madde', 'etken', 'jenerik', 'molekul', 'etkenmadde'],
    receteli: ['receteli', 'recete', 'rx', 'recete durumu'],
    recete_turu: ['recete turu', 'recete rengi', 'recete tipi'],
    kritik_stok: ['kritik stok', 'minimum', 'min stok', 'asgari stok', 'kritik', 'min'],
    skt: ['skt', 'son kullanma', 'son kullanma tarihi', 'son kullanma tar', 'son kul tar', 'skt tarihi', 'miat', 'miad', 'miadi', 'expiry'],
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
    bakiye: ['bakiye', 'borc', 'veresiye', 'kalan borc', 'acik hesap', 'balance'],
    // Borc ve alacak ayri sutunlardaysa (hesap ekstresi, hareket listesi) devir bakiyesi = borc - alacak
    alacak: ['alacak', 'odenen', 'tahsilat', 'odeme']
  },
  tedarikci: {
    firma_adi: ['firma adi', 'firma', 'depo', 'depo adi', 'ecza deposu', 'tedarikci', 'unvan', 'cari adi', 'cari unvan', 'supplier'],
    vergi_no: ['vergi no', 'vkn', 'vergi numarasi', 'vergi kimlik no', 'tckn vkn', 'vergino'],
    yetkili: ['yetkili', 'ilgili', 'yetkili kisi', 'temsilci'],
    telefon: ['telefon', 'tel', 'gsm', 'phone'],
    email: ['e posta', 'eposta', 'email', 'mail'],
    vade_gun: ['vade', 'vade gun', 'vade gunu'],
    bakiye: ['bakiye', 'borc', 'borcumuz', 'kalan', 'balance']
  },
  // Yalnız görüntülenen satış geçmişi (gecmisSatis.js). Ad soyad ve telefon müşteriyi bulmak içindir, saklanmaz.
  gecmis_satis: {
    tarih: ['satis tarihi', 'islem tarihi', 'fis tarihi', 'fatura tarihi', 'belge tarihi', 'tarih', 'satistarihi', 'islemtarihi', 'fistarihi', 'date'],
    barkod: ['barkod', 'barkod no', 'barkodu', 'ean', 'gtin', 'barcode', 'barkodno'],
    ad: ['urun adi', 'ilac adi', 'malzeme adi', 'stok adi', 'mal adi', 'urun', 'ilac', 'urunadi', 'ilacadi', 'stokadi', 'product'],
    adet: ['satilan adet', 'satis adedi', 'satis miktari', 'adet', 'adedi', 'miktar', 'miktari', 'qty', 'quantity'],
    tutar: ['satir tutari', 'satis tutari', 'satir toplami', 'toplam tutar', 'net tutar', 'tutar', 'tutari', 'toplam', 'amount', 'total'],
    birim_fiyat: ['birim fiyat', 'birim fiyati', 'satis fiyati', 'birimfiyat', 'fiyat', 'fiyati', 'psf', 'price'],
    odeme_tipi: ['odeme turu', 'odeme tipi', 'odeme sekli', 'odeme', 'odemetipi', 'odemeturu', 'payment'],
    fis_no: ['fis no', 'fis numarasi', 'fatura no', 'belge no', 'evrak no', 'islem no', 'satis no', 'fisno', 'faturano', 'belgeno', 'fis id', 'satis id', 'satisid', 'receipt'],
    ad_soyad: ['musteri adi', 'ad soyad', 'adi soyadi', 'hasta adi', 'hasta adi soyadi', 'musteri', 'hasta', 'cari adi', 'adsoyad', 'musteriadi', 'hastaadi', 'customer'],
    telefon: ['telefon', 'tel', 'gsm', 'cep', 'cep telefonu', 'telefon no', 'phone']
  }
};
const TUR_ADLARI = { urun: 'Ürün / stok', musteri: 'Müşteri / hasta', tedarikci: 'Tedarikçi / depo', gecmis_satis: 'Geçmiş satışlar (yalnız görüntüleme)' };
// Kendiliğinden önerilen türler; geçmiş satış yalnız kullanıcı seçince aktarılır
const TAHMIN_TURLERI = ['urun', 'musteri', 'tedarikci'];
const ALAN_ADLARI = {
  ad: 'Ürün adı',
  barkod: 'Barkod',
  satis_fiyati: 'Satış fiyatı (PSF)',
  alis_fiyati: 'Alış fiyatı',
  stok: 'Stok adedi',
  kategori: 'Kategori',
  uretici: 'Üretici / firma',
  etken_madde: 'Etken madde',
  receteli: 'Reçeteli mi',
  recete_turu: 'Reçete türü',
  kritik_stok: 'Kritik stok',
  skt: 'SKT',
  raf_konumu: 'Raf yeri',
  parti_no: 'Parti no',
  ad_soyad: 'Ad soyad',
  soyad: 'Soyad',
  tc_no: 'TC kimlik no',
  telefon: 'Telefon',
  email: 'E-posta',
  adres: 'Adres',
  dogum_tarihi: 'Doğum tarihi',
  saglik_notu: 'Not / sağlık notu',
  bakiye: 'Bakiye (devir)',
  alacak: 'Alacak / ödenen (bakiyeden düşülür)',
  firma_adi: 'Firma adı',
  vergi_no: 'Vergi no',
  yetkili: 'Yetkili',
  vade_gun: 'Vade (gün)',
  tarih: 'Satış tarihi',
  adet: 'Satılan adet',
  tutar: 'Satır tutarı',
  birim_fiyat: 'Birim fiyat',
  odeme_tipi: 'Ödeme türü',
  fis_no: 'Fiş / belge no'
};
const alanEtiketi = (alan) => ALAN_ADLARI[alan] || alan;
const IPUCU = {
  urun: ['stok', 'ilac', 'urun', 'malzeme', 'envanter', 'fiyat', 'katalog'],
  musteri: ['hasta', 'musteri', 'veresiye', 'kisi'],
  tedarikci: ['depo', 'tedarikci', 'firma', 'cari']
};

const MIKTAR_ALANLARI = new Set(['stok', 'kritik_stok', 'adet']);
const FIYAT_ALANLARI = new Set(['satis_fiyati', 'alis_fiyati', 'bakiye', 'alacak', 'tutar', 'birim_fiyat']);
// Geçmiş satışta alınmayan sütunlar: kimlik no, tanı, reçete/rapor, hekim, şifre
const GECMIS_YASAK_RE = /kimlik|tckn|pasaport|nufus|teshis|hastalik|\bicd|\btani(?:lar|si|kodu|adi|no)?\b|recete|\brapor|protokol|doktor|hekim|sifre|parola|password|token|secret|connstr|connectionstring|(?:^|\s)t c(?:\s|$)|(?:^|\s)\w*tc(?:no)?(?:\s|$)/;
const gecmisYasakBaslik = (baslik) => GECMIS_YASAK_RE.test(kucuk(baslik));
// Satırın değil fişin toplamı, vergi ve indirim sütunları satır tutarı sanılmaz; kartın kendi tarihi satış günü değildir
const GECMIS_TUTAR_DEGIL_RE = /\b(?:fis|fatura|belge|genel|kdv|iskonto|indirim|kurum|maliyet|alis|kar)\b|(?:fis|fatura|genel|kdv|iskonto|indirim)(?:tutar|toplam)/;
const GECMIS_TARIH_DEGIL_RE = /\b(?:son|skt|miad|miat|dogum|uretim|kayit|acilis|vade|guncelleme|degisim)\b|^(?:son|skt|dogum|kayit|vade|uretim)/;
const AD_ALANLARI = new Set(['ad_soyad', 'ad', 'soyad', 'firma_adi']);
const KOD_NO_RE = /(?:id|kod|no)$|(?:kod(?:u|lar(?:i)?)?|numara(?:si|lar(?:i)?)?)\b|\bno(?:su|lar(?:i)?)?\b|(?:stok|fiyat|satis|alis|urun|malzeme|ilac)no(?:su|lar(?:i)?)?\b/;
// "Stock Code", "Stock Name", "Min Stock" gibi başlıklar eldeki adet değildir
const STOCK_ADET_DEGIL_RE = /\b(?:code|name|number|ref|type|group|card|value|price|cost|date|location|status|min|max|reorder|critical|out)\b/;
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
  if (!b || (tur === 'gecmis_satis' && gecmisYasakBaslik(baslik))) return null;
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
    // Kimlik ve kod sütunları miktar, fiyat veya ad alanı olarak önerilmez.
    if (kodNoVar && (MIKTAR_ALANLARI.has(alan) || FIYAT_ALANLARI.has(alan) || AD_ALANLARI.has(alan))) continue;
    // Kamu (kurum) fiyati perakende satis fiyati degildir
    if (tur === 'urun' && alan === 'satis_fiyati' && /\bkamu\b/.test(b)) continue;
    if (tur === 'gecmis_satis' && ((alan === 'tarih' && GECMIS_TARIH_DEGIL_RE.test(b)) || (FIYAT_ALANLARI.has(alan) && GECMIS_TUTAR_DEGIL_RE.test(b)))) continue;
    // "miktar", "adet" iceren baslik fiyat alanina eslenmez
    if (miktarAdetVar && FIYAT_ALANLARI.has(alan)) continue;
    // "Satis Miktari" / "Alis Adedi" gibi hareket sutunlari eldeki stok sanilmaz
    if (tur === 'urun' && alan === 'stok' && /\b(satis|alis)\b/.test(b)) continue;
    if (tur === 'urun' && alan === 'stok' && /\bstock\b/.test(b) && STOCK_ADET_DEGIL_RE.test(b)) continue;
    for (const ad of adlar) {
      const p = baslikEslesmePuani(b, kelimeler, ad);
      if (p > puan) (puan = p), (enIyi = alan);
    }
  }
  return enIyi ? { alan: enIyi, puan } : null;
}

// Sutun eslesmesi: her hedef alan en iyi eslesen tek sutuna verilir
function eslestir(tur, basliklar) {
  let adaylar = basliklar.map((b, i) => ({ i, ...(alanBul(tur, b) || {}) })).filter((x) => x.alan);
  // Tarihli ekstrede "Bakiye" satır satır yürür; yanında Borç ve Alacak varsa devir onlardan hesaplanır
  if (tur === 'musteri' && hareketTarihiVar(basliklar) && ['borc', 'alacak'].every((k) => basliklar.some((b) => kucuk(b) === k))) {
    adaylar = adaylar.filter((a) => a.alan !== 'bakiye' || !BAKIYE_BASLIK_RE.test(kucuk(basliklar[a.i])));
  }
  // "Açıklama" ancak başka ad sütunu yoksa ürün adı sayılır; uzun başlık olduğu için "URUNADI"nın önüne geçmesin
  if (tur === 'urun') for (const a of adaylar) if (a.alan === 'ad' && kucuk(basliklar[a.i]) === 'aciklama') a.puan = 1;
  adaylar.sort((a, b) => b.puan - a.puan);
  const sonuc = {};
  const kullanilan = new Set();
  for (const a of adaylar) {
    if (kullanilan.has(a.alan) || sonuc[a.i]) continue;
    sonuc[a.i] = a.alan;
    kullanilan.add(a.alan);
  }
  // "Alacak" yalnizca yaninda bir "Borc" sutunu varsa anlamlidir; hazir "Bakiye" sutunu varsa o kullanilir
  if (kullanilan.has('alacak')) {
    const bakiyeSutunu = Object.keys(sonuc).find((k) => sonuc[k] === 'bakiye');
    if (bakiyeSutunu === undefined || !/\bborc\b/.test(kucuk(basliklar[bakiyeSutunu]))) {
      delete sonuc[Object.keys(sonuc).find((k) => sonuc[k] === 'alacak')];
      kullanilan.delete('alacak');
    } else {
      // Hesap ekstresinde "Aciklama" islem aciklamasidir ("ilac", "odeme"); saglik notu olarak yazilmaz
      const notSutunu = Object.keys(sonuc).find((k) => sonuc[k] === 'saglik_notu');
      if (notSutunu !== undefined && kucuk(basliklar[notSutunu]) === 'aciklama') {
        delete sonuc[notSutunu];
        kullanilan.delete('saglik_notu');
      }
    }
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
  for (const tur of TAHMIN_TURLERI) {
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

// Satis/hareket dokumu stok listesi degildir: "adet" o gun satilan miktardir, eldeki stok degil.
// Boyle bir tablo urun olarak aktarilirsa stoklar ve fiyatlar yanlis yazilir.
// Veritabanı sütunlarında ad bitişik yazılır: FATURANO, FISID, ISLEMTARIHI
const BELGE_NO_RE = /\b(?:fis|fatura|belge|evrak|islem|recete|satis) ?(?:no|nosu|numarasi)\b|\b(?:fis|fatura|belge|evrak|satis) ?id\b/;
const BITISIK_TARIH_RE = /^(?!son|skt|mia[dt]|dogum|uretim|kayit|acilis|olusturma|guncelleme|degis)[a-z]+tarihi?$/;
function hareketIzleri(basliklar) {
  const b = basliklar.map(kucuk);
  return {
    tarih: b.some((x) => BITISIK_TARIH_RE.test(x) || /\b(?:tarih|tarihi|tar|saat)\b/.test(x) && !/\b(?:son kul|skt|miad|miat|dogum|uretim)/.test(x)),
    belge: b.some((x) => BELGE_NO_RE.test(x)),
    tutar: b.some((x) => /\b(?:tutar|tutari|toplam)\b/.test(x)),
    adet: b.some((x) => MIKTAR_ADET_RE.test(x))
  };
}
function hareketListesiMi(basliklar) {
  const { tarih: tarihVar, belge, tutar, adet } = hareketIzleri(basliklar);
  return tarihVar && (belge || (tutar && adet));
}
// Yüz binlerce satırı olabilen satış tablosu (fiş başlığı ya da satırı): 100.000 satır sınırı uygulanmadan okunur
function buyukTabloMu(basliklar) {
  const { tarih: tarihVar, belge, tutar, adet } = hareketIzleri(basliklar);
  return [tarihVar, belge, tutar || adet].filter(Boolean).length > 1;
}
// Kartın kendi tarihi (kayıt, açılış, son işlem) listeyi hareket dökümü yapmaz
const hareketTarihiVar = (basliklar) => basliklar.map(kucuk).some((x) => BITISIK_TARIH_RE.test(x) || /\b(?:tarih|tarihi|tar)\b/.test(x)
  && !/\b(?:son|skt|miad|miat|dogum|uretim|kayit|acilis|olusturma|guncelleme|degisim|degistirme)\b/.test(x));
const BAKIYE_BASLIK_RE = /\b(?:bakiye|bakiyesi|kalan|balance)\b/;
const ISLEM_TURU_RE = /^(?:(?:islem|hareket|evrak|fis|belge) )?(?:tip|tipi|tur|turu|cinsi)$|^(?:islem|hareket|b a|ba|borc alacak)$/;
const ODEME_DEGERI_RE = /^(?:tahsil\w*|odeme\w*|odendi|alacak\w*|iade\w*|a)$/;

// Aynı kişinin birden çok bakiye satırı nasıl okunur? Hareket listesi toplanır; toplanınca yanlış çıkacak liste reddedilir.
//   topla: tarihli borç listesi · liste: tarihsiz (eşit tutarlar tekrar sayılır) · red: tek satır yazılır, birden çok satır reddedilir
//   hepsi: hiçbir bakiye güvenle okunamaz
function bakiyeKipi(tur, tablo, eslestirme) {
  const basliklar = tablo.basliklar || [];
  const sutun = Object.keys(eslestirme).find((i) => eslestirme[i] === 'bakiye');
  const alacakli = Object.values(eslestirme).includes('alacak');
  // Birleştirilmiş tabloda ana tablonun sütunlarına bakılır; eklenen fiyat tarihi listeyi hareket dökümü yapmaz
  const kendi = tablo.asil_basliklar || basliklar;
  const tarihli = hareketTarihiVar(kendi);
  if (sutun === undefined || alacakli) return { kip: 'topla', tarihli: true };
  const baslik = kucuk(basliklar[sutun]);
  if (tur === 'tedarikci' && /\bborc/.test(baslik) && basliklar.some((b, i) => i !== Number(sutun) && /\b(?:alacak|odenen|tahsilat|odeme)\b/.test(kucuk(b)))) {
    return { kip: 'hepsi', tarihli, neden: 'borç ve alacak ayrı sütunlarda; depoya borcunuz bunlardan tahmin edilmedi. Tek bir "Bakiye" sütunu olan liste kullanın' };
  }
  const oku = hucreOkuyucu(tablo);
  const turSutunu = kendi.findIndex((b) => ISLEM_TURU_RE.test(kucuk(b)));
  if (turSutunu >= 0 && tablo.satirlar.some((s) => ODEME_DEGERI_RE.test(kucuk(oku(s, turSutunu))))) {
    return { kip: 'hepsi', tarihli, neden: `"${basliklar[turSutunu]}" sütununda tahsilat/ödeme satırları var; borç ve ödeme aynı sütunda olduğu için bakiye hesaplanamadı. Borç ve Alacak sütunları ayrı olan ya da kişi başına tek bakiye veren liste kullanın` };
  }
  if (tarihli && BAKIYE_BASLIK_RE.test(baslik)) {
    return { kip: 'red', tarihli, neden: 'aynı kişinin tarihli birden çok bakiyesi var (yürüyen bakiye); hangisinin güncel olduğu anlaşılamadı, bakiye aktarılmadı. Borç ve Alacak sütunlarını eşleştirin ya da kişi başına tek satırlık liste kullanın' };
  }
  return { kip: tarihli ? 'topla' : 'liste', tarihli };
}

// Kişi başına bakiye satırlarını kuruş tam sayısıyla toplar, liste bitince bir kez yazar.
function bakiyeToplayici({ kip, neden }, { sonuc, kars, karsAlani, farkEkle, yaz }) {
  const kisiler = new Map();
  return {
    ekle(id, tutar, satir) {
      const k = kurus(tutar);
      if (!k) return;
      kars.dosya[karsAlani] += k / 100;
      const liste = kisiler.get(id);
      if (liste) liste.push({ k, satir });
      else kisiler.set(id, [{ k, satir }]);
    },
    bitir() {
      let kisi = 0;
      let satirSayisi = 0;
      for (const [id, liste] of kisiler) {
        const tekrar = liste.length > 1 && kip === 'liste' && liste.every((x) => x.k === liste[0].k);
        if (kip === 'hepsi' || tekrar || (kip === 'red' && liste.length > 1)) {
          const n = tekrar ? 'aynı kişi aynı bakiyeyle birden çok satırda; tekrar mı ayrı borç mu anlaşılamadı, bakiye aktarılmadı' : neden;
          sonuc.hatali++;
          for (const x of liste) farkEkle(x.satir, 'hatali', 'Bakiye aktarılmadı: ' + n);
          hataEkle(sonuc, liste[0].satir, 'bakiye', liste.map((x) => tutarMetni(x.k)).slice(0, 5).join(' / '), n);
          continue;
        }
        if (liste.length > 1) {
          kisi++;
          satirSayisi += liste.length;
        }
        const toplam = liste.reduce((n, x) => n + x.k, 0);
        if (toplam) yaz(id, toplam / 100, liste[0].satir);
      }
      if (kisi) sonuc.dikkat.push(`${sayiBicim(kisi)} kişi/firma listede birden çok satırda; ${sayiBicim(satirSayisi)} satırın tutarı kişi başına toplandı. Dosya toplamını eski programla karşılaştırın.`);
    }
  };
}
const tutarMetni = (k) => (k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 });

const HAREKET_UYARISI = 'Bu tablo satış ya da hareket dökümüne benziyor (tarih ve fiş/tutar sütunları var). Stok listesi olarak aktarılırsa stok ve fiyatlar yanlış yazılır; bu yüzden kendiliğinden seçilmedi.';

// ---- Deger donusumleri ----
const sayi = (v, secenek) => sayiOku(v, secenek).deger;
const doluMu = (v) => v !== null && v !== undefined && String(v).trim() !== '';
const bakiyeBosMu = (v) => !doluMu(v) || /^([-–—]+|yok|boş|bos)$/.test(String(v).trim().toLocaleLowerCase('tr-TR'));
// Kayan noktalı sütunda 11,999999999999998 on ikidir; gerçek küsurat (12,5) korunur
const tamaYakin = (n) => (n !== null && Math.abs(n - Math.round(n)) < 1e-6 ? Math.round(n) : n);
function sinirliTamSayi(ham, ustSinir, sutunStili = null) {
  if (!doluMu(ham)) return { deger: null, neden: null };
  const v = tamaYakin(sayi(ham, { tamSayi: true, sutunStili }));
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
  return { deger: kurus(r.deger) / 100, belirsiz: false, gecersiz: false };
};
function hataEkle(sonuc, satir, alan, ham, neden, mesaj) {
  const hamMetin = ham === null || ham === undefined ? '' : String(ham).trim();
  const alanAdi = alanEtiketi(alan);
  sonuc.hata_kayitlari?.push({ satir, alan, alan_adi: alanAdi, ham: hamMetin, neden });
  if (sonuc.hatalar.length < 50) {
    sonuc.hatalar.push(mesaj || `Satır ${satir}: ${alanAdi} "${hamMetin.slice(0, 40)}" ${neden}`);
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
      csvHucre(k.alan_adi || alanEtiketi(k.alan)),
      csvHucre(k.ham),
      csvHucre(k.neden)
    ].join(';'));
  }
  return '\uFEFF' + satirlar.join('\r\n');
}

// 1990 oncesi SKT girilmemis demektir; dogum tarihinde yalniz 1900 ve oncesi
const EN_ESKI_YIL = { skt: 1990 };
// Bos hucre bos kalir; "bos" sabiti (1900-01-01 gibi) sayilir; okunamayan tarih satir uyarisi uretir
function tarihOku(v, satirNo, alanAdi, sonuc, alanKodu = alanAdi) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  if (tarihBosMu(v, EN_ESKI_YIL[alanKodu])) {
    (sonuc.bosTarih ??= {})[alanKodu] = (sonuc.bosTarih[alanKodu] || 0) + 1;
    return null;
  }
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
const gecerliTc = (tc) => /^[1-9][0-9]{10}$/.test(tc || '');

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

// Silinmis/pasif satir suzgeci: haric = [{ sutun, deger }], deger bayrakDegeri ile sadelestirilmis metindir
const bayrakDegeri = (v) => (v === null || v === undefined ? '' : String(v).trim().toLocaleLowerCase('tr-TR').slice(0, 60));
function haricDenetimi(tablo, haric) {
  if (!haric?.length) return () => false;
  const oku = hucreOkuyucu(tablo);
  return (satir) => haric.some((h) => bayrakDegeri(oku(satir, h.sutun)) === h.deger);
}

function* satirNesneleri(tablo, eslestirme, ilerleme, haric) {
  const alanlar = Object.entries(eslestirme).filter(([, alan]) => alan).map(([i, alan]) => [Number(i), alan]);
  const oku = hucreOkuyucu(tablo);
  const haricMi = haricDenetimi(tablo, haric);
  for (let ilk = 0; ilk < tablo.satirlar.length; ilk += PARTI_BOYUTU) {
    const son = Math.min(ilk + PARTI_BOYUTU, tablo.satirlar.length);
    for (let sira = ilk; sira < son; sira++) {
      const satir = tablo.satirlar[sira];
      if (haricMi(satir)) continue;
      const o = { _satir: sira + 2 };
      for (const [i, alan] of alanlar) o[alan] = oku(satir, i);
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

const yuvarla2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const EN_FAZLA_FARK_SATIRI = 100;

function tabloOzeti(tablo) {
  if (tablo?.dosya_ozeti) return tablo.dosya_ozeti;
  const h = createHash('sha256');
  h.update(String(tablo?.kaynak || ''));
  h.update('\0');
  h.update(JSON.stringify(tablo?.basliklar || []));
  h.update('\0');
  for (const s of tablo?.satirlar || []) h.update(JSON.stringify(s) + '\n');
  return h.digest('hex');
}

function dosyaOzetiHesapla(hazir) {
  const ozetler = [...new Set(hazir.map((h) => tabloOzeti(h.t)))].sort();
  if (ozetler.length === 1) return ozetler[0];
  return createHash('sha256').update(ozetler.join('|')).digest('hex');
}

function bakiyeSorgulari() {
  return {
    musteriler: db.prepare("SELECT COUNT(*) AS adet, ROUND(SUM(CASE WHEN tip = 'borc' THEN tutar ELSE -tutar END), 2) AS bakiye FROM cari_hareketler WHERE musteri_id = ?"),
    tedarikciler: db.prepare("SELECT sube_id, COUNT(*) AS adet, ROUND(SUM(CASE WHEN tip = 'fatura' THEN tutar ELSE -tutar END), 2) AS bakiye FROM tedarikci_hareketleri WHERE tedarikci_id = ? GROUP BY sube_id ORDER BY sube_id")
  };
}

function izKaydedici(aktarimId) {
  if (!Number.isInteger(aktarimId) || aktarimId <= 0) return null;
  const stmt = db.prepare(
    'INSERT INTO veri_aktarim_kayitlari (aktarim_id, tablo, kayit_id, islem, eski_deger, yeni_deger) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const anaKayitlar = Object.fromEntries(Object.keys(GUNCELLEME_KOLONLARI).map(
    (tablo) => [tablo, db.prepare('SELECT * FROM ' + tablo + ' WHERE id = ?')]
  ));
  const bakiye = bakiyeSorgulari();
  return (tablo, kayitId, islem, eskiDeger = null, yeniDeger = null) => {
    if (anaKayitlar[tablo]) {
      yeniDeger = { satir_ozeti: degerOzeti(anaKayitlar[tablo].get(kayitId)) };
      if (bakiye[tablo]) yeniDeger.bakiye_ozeti = degerOzeti(bakiye[tablo].all(kayitId));
    }
    stmt.run(
      aktarimId,
      tablo,
      String(kayitId),
      islem,
      eskiDeger == null ? null : JSON.stringify(eskiDeger),
      yeniDeger == null ? null : JSON.stringify(yeniDeger)
    );
  };
}

function degerOzeti(deger) {
  return createHash('sha256').update(JSON.stringify(deger ?? null)).digest('hex');
}

function bosKarsilastirma() {
  return {
    dosya: { urun_sayisi: 0, toplam_stok: 0, stok_degeri: 0, musteri_sayisi: 0, toplam_veresiye_bakiyesi: 0, tedarikci_sayisi: 0, tedarikci_bakiyesi: 0 },
    yazilan: { urun_sayisi: 0, toplam_stok: 0, stok_degeri: 0, musteri_sayisi: 0, toplam_veresiye_bakiyesi: 0, tedarikci_sayisi: 0, tedarikci_bakiyesi: 0 },
    fark: { urun_sayisi: 0, toplam_stok: 0, stok_degeri: 0, musteri_sayisi: 0, toplam_veresiye_bakiyesi: 0, tedarikci_sayisi: 0, tedarikci_bakiyesi: 0 },
    fark_satir_sayisi: 0,
    fark_satirlari: []
  };
}

function karsilastirmaFarkHesapla(k) {
  // Küsuratlı stok dosya toplamında görünür; kayan nokta artığı görünmez
  for (const yan of [k.dosya, k.yazilan]) yan.toplam_stok = Math.round(yan.toplam_stok * 1000) / 1000;
  for (const alan of ['stok_degeri', 'toplam_veresiye_bakiyesi', 'tedarikci_bakiyesi']) {
    k.dosya[alan] = yuvarla2(k.dosya[alan]);
    k.yazilan[alan] = yuvarla2(k.yazilan[alan]);
  }
  for (const alan of Object.keys(k.dosya)) {
    const f = k.dosya[alan] - k.yazilan[alan];
    k.fark[alan] = ['stok_degeri', 'toplam_veresiye_bakiyesi', 'tedarikci_bakiyesi'].includes(alan) ? yuvarla2(f) : Math.round(f * 1000) / 1000;
  }
  return k;
}

function karsilastirmaBirlestir(sonuclar) {
  const toplam = bosKarsilastirma();
  for (const s of sonuclar || []) {
    const k = s?.karsilastirma;
    if (!k) continue;
    for (const alan of Object.keys(toplam.dosya)) {
      toplam.dosya[alan] += Number(k.dosya?.[alan] || 0);
      toplam.yazilan[alan] += Number(k.yazilan?.[alan] || 0);
    }
    toplam.fark_satir_sayisi += Number(k.fark_satir_sayisi || 0);
    for (const fs of k.fark_satirlari || []) {
      if (toplam.fark_satirlari.length < EN_FAZLA_FARK_SATIRI) {
        toplam.fark_satirlari.push({ kaynak: s.kaynak || null, tur: s.tur || null, ...fs });
      }
    }
  }
  return karsilastirmaFarkHesapla(toplam);
}

function urunAktar(satirlar, { subeId, kullaniciId, stokUzerineYaz, mevcutStokKalsin, stogaDokunma, fiyatGuncelle, aktarimId, sutunStilleri = {}, kuru, geriCagirmaOnay }) {
  const sonuc = { eklendi: 0, guncellendi: 0, atlandi: 0, hatali: 0, stok_girisi: 0, hatalar: [], hata_kayitlari: [], dikkat: [] };
  const kars = bosKarsilastirma();
  const farkEkle = (satir, durum, neden) => {
    kars.fark_satir_sayisi++;
    if (kars.fark_satirlari.length < EN_FAZLA_FARK_SATIRI) kars.fark_satirlari.push({ satir, durum, neden });
  };
  const iz = izKaydedici(aktarimId);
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
    // Hata nedeniyle atlanan satirlarda da dosyadaki gecerli stok/alis toplama dahil edilir ki fark gorunsun
    const hamStok = (() => {
      if (!doluMu(r.stok)) return null;
      const sr = sayiOku(r.stok, { tamSayi: true, sutunStili: sutunStilleri.stok || null });
      return !sr.belirsiz && !sr.gecersiz && sr.deger !== null && sr.deger >= 0 && sr.deger <= URUN_SINIRLARI.EN_BUYUK_ADET ? tamaYakin(sr.deger) : null;
    })();
    const hamAlis = (() => {
      if (!doluMu(r.alis_fiyati)) return null;
      const p = sayiOku(r.alis_fiyati, { sutunStili: sutunStilleri.alis_fiyati || null });
      return !p.belirsiz && !p.gecersiz && p.deger !== null && p.deger >= 0 && p.deger <= URUN_SINIRLARI.EN_YUKSEK_FIYAT ? kurus(p.deger) / 100 : null;
    })();

    if (barkodSonuc.bozuk) {
      sonuc.hatali++;
      kars.dosya.urun_sayisi++;
      if (hamStok !== null) {
        kars.dosya.toplam_stok += hamStok;
        if (hamAlis > 0) kars.dosya.stok_degeri += hamStok * hamAlis;
      }
      farkEkle(r._satir, 'hatali', "Barkod Excel'de bozulmuş, satır aktarılmadı");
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
      kars.dosya.urun_sayisi++;
      farkEkle(r._satir, 'atlandi', 'Ürün adı ve barkod boş');
      continue;
    }
    // Once barkod (bastaki sifir dusmus 12/13/14 hane dahil, yalnizca tek aday varsa);
    // bulunamazsa ayni Turkce adli ve barkodu olmayan (ya da dosyada barkodu olmayan) urun
    const es = esleyici.mevcutUrunBul(barkod, ad);
    if (es.belirsiz) {
      sonuc.hatali++;
      kars.dosya.urun_sayisi++;
      if (hamStok !== null) {
        kars.dosya.toplam_stok += hamStok;
        if (hamAlis > 0) kars.dosya.stok_degeri += hamStok * hamAlis;
      }
      farkEkle(r._satir, 'hatali', 'Barkod birden fazla mevcut ürünle eşleşiyor');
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
    const sinirli = (deger, sinir, alanKodu, ham) => {
      if (deger === null || Math.abs(deger) <= sinir) return { deger, hatali: false };
      const alanAdi = alanEtiketi(alanKodu);
      hataEkle(
        sonuc,
        r._satir,
        alanKodu,
        ham ?? deger,
        'çok büyük, aktarılmadı',
        `Satır ${r._satir}: ${alanAdi} "${deger}" çok büyük, aktarılmadı.`
      );
      return { deger: null, hatali: true };
    };
    let kusuratli = false;
    const stokOku = () => {
      if (r.stok === undefined || r.stok === null || String(r.stok).trim() === '') return null;
      const sr = sayiOku(r.stok, { tamSayi: true, sutunStili: sutunStilleri.stok || null });
      const alanAdi = alanEtiketi('stok');
      if (sr.belirsiz || sr.gecersiz || sr.deger === null) {
        hataEkle(
          sonuc,
          r._satir,
          'stok',
          r.stok,
          'okunamadı, aktarılmadı',
          `Satır ${r._satir}: ${alanAdi} "${String(r.stok).trim().slice(0, 30)}" okunamadı, aktarılmadı.`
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
          `Satır ${r._satir}: ${alanAdi} "${sr.deger}" negatif olamaz, aktarılmadı.`
        );
        return null;
      }
      const adet = tamaYakin(sr.deger);
      if (!Number.isInteger(adet)) {
        kusuratli = true;
        hataEkle(
          sonuc,
          r._satir,
          'stok',
          r.stok,
          'tam sayı değil, stok aktarılmadı',
          `Satır ${r._satir}: ${alanAdi} "${String(adet).replace('.', ',')}" tam sayı değil; yuvarlanmadı, stok aktarılmadı.`
        );
        return null;
      }
      return sinirli(adet, URUN_SINIRLARI.EN_BUYUK_ADET, 'stok', r.stok).deger;
    };

    const fiyatOku = (ham, alanKodu, sutunStili) => {
      const p = sayiOku(ham, { sutunStili });
      const alanAdi = alanEtiketi(alanKodu);
      if (p.belirsiz) {
        hataEkle(
          sonuc,
          r._satir,
          alanKodu,
          ham,
          'belirsiz (binlik mi ondalık mı anlaşılamadı), aktarılmadı',
          `Satır ${r._satir}: ${alanAdi} "${String(ham).trim().slice(0, 30)}" belirsiz (binlik mi ondalık mı anlaşılamadı), aktarılmadı.`
        );
        return { deger: null, hatali: true };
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
        return { deger: null, hatali: true };
      }
      if (p.deger !== null && p.deger < 0) {
        hataEkle(sonuc, r._satir, alanKodu, ham, 'fiyat negatif olamaz, aktarılmadı');
        return { deger: null, hatali: true };
      }
      const yuvarli = p.deger === null ? null : kurus(p.deger) / 100;
      return sinirli(yuvarli, URUN_SINIRLARI.EN_YUKSEK_FIYAT, alanKodu, ham);
    };
    const satisSonuc = fiyatOku(r.satis_fiyati, 'satis_fiyati', sutunStilleri.satis_fiyati || null);
    const alisSonuc = fiyatOku(r.alis_fiyati, 'alis_fiyati', sutunStilleri.alis_fiyati || null);
    const satis = satisSonuc.deger;
    const alis = alisSonuc.deger;
    const stok = stokOku();
    const skt = tarihOku(r.skt, r._satir, alanEtiketi('skt'), sonuc, 'skt');
    const kritik = sinirliTamSayi(r.kritik_stok, URUN_SINIRLARI.EN_BUYUK_ADET, sutunStilleri.kritik_stok);
    if (kritik.neden) hataEkle(sonuc, r._satir, 'kritik_stok', r.kritik_stok, kritik.neden);
    if (satisSonuc.hatali || alisSonuc.hatali) {
      sonuc.hatali++;
      kars.dosya.urun_sayisi++;
      if (hamStok !== null) {
        kars.dosya.toplam_stok += hamStok;
        if (hamAlis > 0) kars.dosya.stok_degeri += hamStok * hamAlis;
      }
      const nedenler = [];
      if (satisSonuc.hatali) nedenler.push(`${alanEtiketi('satis_fiyati')} geçersiz`);
      if (alisSonuc.hatali) nedenler.push(`${alanEtiketi('alis_fiyati')} geçersiz`);
      farkEkle(r._satir, 'hatali', nedenler.join(', '));
      continue;
    }
    if (kusuratli && hamStok !== null) {
      kars.dosya.toplam_stok += hamStok;
      if (hamAlis > 0) kars.dosya.stok_degeri += hamStok * hamAlis;
      farkEkle(r._satir, 'atlandi', 'Stok tam sayı değil, stok yazılmadı');
    }
    const partiNo = metin(r.parti_no, 40);
    const oncekiKayit = gorulenUrunler.get(anahtar);
    if (oncekiKayit) {
      if (stok === null || !partiGrubuEkle(oncekiKayit, partiNo, skt, Math.round(stok))) {
        sonuc.atlandi++;
        farkEkle(r._satir, 'atlandi', 'Tekrar eden ürün satırı');
      } else {
        const adet = Math.round(stok);
        kars.dosya.toplam_stok += adet;
        const etkiliAlis = alis ?? oncekiKayit.dosyaAlisFiyati;
        if (etkiliAlis > 0) kars.dosya.stok_degeri += adet * etkiliAlis;
      }
      continue;
    }
    const kayit = { satir: r._satir, yeniMi: !mevcut, partiGruplari: new Map(), partiBilgiliMi: false, alisFiyati: mevcut ? mevcut.alis_fiyati : alis ?? 0, dosyaAlisFiyati: alis ?? mevcut?.alis_fiyati ?? 0 };
    if (stok !== null) partiGrubuEkle(kayit, partiNo, skt, Math.round(stok));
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
        const eskiAlanlar = Object.fromEntries(k.map((x) => [x, mevcut[x] ?? null]));
        db.prepare(`UPDATE ilaclar SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map((x) => alanlar[x]), id);
        if (iz) iz('ilaclar', id, 'guncelle', eskiAlanlar, alanlar);
        if (alanlar.satis_fiyati) {
          const fgId = Number(gecmis.run(id, mevcut.satis_fiyati, alanlar.satis_fiyati).lastInsertRowid);
          if (iz) iz('fiyat_gecmisi', fgId, 'ekle', null, { ilac_id: id });
        }
        if (alanlar.barkod) esleyici.barkodGuncelle(id, mevcut.ad, alanlar.barkod);
        if (alanlar.alis_fiyati) kayit.alisFiyati = alanlar.alis_fiyati;
        sonuc.guncellendi++;
      } else sonuc.atlandi++;
    } else {
      if (!ad) {
        sonuc.hatali++;
        kars.dosya.urun_sayisi++;
        if (stok !== null) {
          kars.dosya.toplam_stok += Math.round(stok);
          if (alis > 0) kars.dosya.stok_degeri += Math.round(stok) * alis;
        }
        farkEkle(r._satir, 'hatali', 'Ürün adı yok');
        hataEkle(sonuc, r._satir, 'ad', barkod, 'ürün adı yok', `Satır ${r._satir}: ürün adı yok (barkod ${barkod})`);
        continue;
      }
      const rtur = r.recete_turu !== undefined ? receteTuru(r.recete_turu) : null;
      id = Number(
        ekle.run(ad, barkod, metin(r.kategori, 80), metin(r.uretici, 120), r.receteli !== undefined ? evetMi(r.receteli) : rtur ? 1 : 0, rtur, kritik.deger ?? 5, alis ?? 0, satis ?? 0, skt, metin(r.etken_madde, 200), metin(r.raf_konumu, 40)).lastInsertRowid
      );
      if (iz) iz('ilaclar', id, 'ekle', null, { ad, barkod, satis_fiyati: satis ?? 0, alis_fiyati: alis ?? 0 });
      esleyici.adHaritasinaEkle({ id, ad, barkod });
      sonuc.eklendi++;
    }
    kars.dosya.urun_sayisi++;
    kars.yazilan.urun_sayisi++;
    if (stok !== null) {
      const adet = Math.round(stok);
      kars.dosya.toplam_stok += adet;
      kars.dosya.stok_degeri += adet * kayit.dosyaAlisFiyati;
      if (kayit.dosyaAlisFiyati !== kayit.alisFiyati) farkEkle(r._satir, 'atlandi', 'Mevcut alış fiyatı korundu');
    }
    kayit.id = id;
    const eskiStokSatir = stokGetir.get(id, subeId);
    kayit.eskiStok = eskiStokSatir?.stok ?? 0;
    kayit.eskiStokSatirVar = Boolean(eskiStokSatir);
    gorulenUrunler.set('id:' + id, kayit);
  }

  // Stok ve partiler: ayni barkodlu satirlar ayri parti olarak yazilir (parti_no + skt ayniysa toplanir),
  // urun stogu partilerin toplami olur.
  // Aktarimdaki bos SKT, urun kartindaki varsayilan SKT'ye donusturulmez.
  const partiGetir = db.prepare(`SELECT id FROM ilac_partileri
    WHERE ilac_id = ? AND sube_id = ? AND parti_no IS ? AND skt IS ? ORDER BY id LIMIT 1`);
  const partiEkle = db.prepare(`INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar, kaynak)
    VALUES (?, ?, ?, ?, ?, ?, 'veri taşıma')`);
  const partiArtir = db.prepare('UPDATE ilac_partileri SET miktar = miktar + ?, giris_miktari = giris_miktari + ? WHERE id = ?');
  const partileriSifirla = db.prepare('UPDATE ilac_partileri SET miktar = 0 WHERE ilac_id = ? AND sube_id = ? AND miktar > 0');
  const tumPartiler = iz ? db.prepare('SELECT id, miktar, giris_miktari FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ?') : null;
  // Geri çağrılan parti onaysız stoğa girmez: kuru çalıştırma listeler, onaysız aktarım hiçbir satırı yazmadan durur
  const GC = require('./geriCagirma');
  const cagrilan = GC.cagrilanUrunler(subeId);
  // "Eczam'daki stok kalsın": mevcut ürünün stoğuna ve partilerine yazılmaz, yalnız yeni ürünler dosyadaki stoğu alır
  const stokKorunur = (u) => mevcutStokKalsin && !u.yeniMi;
  const geriCagirma = stogaDokunma || !cagrilan.size ? null : GC.girisUyarisi(subeId, [...gorulenUrunler.values()].filter((u) => cagrilan.has(u.id) && !stokKorunur(u))
    .map((u) => ({ ilac_id: u.id, ad: cagrilan.get(u.id), partiler: [...u.partiGruplari.values()].filter((g) => g.adet > 0).map((g) => g.parti_no) })));
  if (geriCagirma) {
    if (!kuru && !geriCagirmaOnay) throw Object.assign(new Error(geriCagirma.error), { kod: 'geri_cagirma' });
    sonuc.geri_cagirma = geriCagirma.urunler;
    sonuc.dikkat.push(geriCagirma.error);
  }
  for (const u of stogaDokunma ? [] : gorulenUrunler.values()) {
    if (!u.partiGruplari.size) continue;
    if (stokKorunur(u)) {
      farkEkle(u.satir, 'atlandi', "Eczam'daki stok korundu, dosyadaki stok yazılmadı");
      continue;
    }
    let toplamAdet = 0;
    for (const g of u.partiGruplari.values()) toplamAdet += g.adet;
    kars.yazilan.toplam_stok += toplamAdet;
    if (u.alisFiyati > 0 && toplamAdet > 0) kars.yazilan.stok_degeri += toplamAdet * u.alisFiyati;
    const eski = u.eskiStok;
    const yeni = stokUzerineYaz ? toplamAdet : eski + toplamAdet;
    const eskiPartiler = tumPartiler ? new Map(tumPartiler.all(u.id, subeId).map((p) => [p.id, { miktar: p.miktar, giris_miktari: p.giris_miktari }])) : null;
    if (!u.partiBilgiliMi) {
      if (yeni !== eski) {
        stokYaz.run(u.id, subeId, yeni);
        if (iz) {
          if (u.eskiStokSatirVar) iz('ilac_stok', `${u.id}:${subeId}`, 'guncelle', { ilac_id: u.id, sube_id: subeId, stok: eski }, { ilac_id: u.id, sube_id: subeId, stok: yeni });
          else iz('ilac_stok', `${u.id}:${subeId}`, 'ekle', null, { ilac_id: u.id, sube_id: subeId, stok: yeni });
        }
        const fark = yeni - eski;
        const hId = Number(hareket.run(u.id, subeId, fark > 0 ? 'giris' : 'cikis', Math.abs(fark), 'Veri taşıma (devir stoğu)').lastInsertRowid);
        if (iz) iz('stok_hareketleri', hId, 'ekle', null, { ilac_id: u.id, sube_id: subeId, tip: fark > 0 ? 'giris' : 'cikis', adet: Math.abs(fark) });
        if (fark > 0) partiGiris(u.id, subeId, fark, { parti_no: null, skt: null, kaynak: 'veri taşıma' });
        // Stok azaltiliyorsa partiler de azalir: yoksa parti toplami stoktan fazla kalir (SKT ve parti ekranlari yanlis gosterir)
        else GC.saglamOnceCikis(subeId, u.id, -fark);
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
      if (iz) {
        if (u.eskiStokSatirVar) {
          if (yeni !== eski) iz('ilac_stok', `${u.id}:${subeId}`, 'guncelle', { ilac_id: u.id, sube_id: subeId, stok: eski }, { ilac_id: u.id, sube_id: subeId, stok: yeni });
        } else {
          iz('ilac_stok', `${u.id}:${subeId}`, 'ekle', null, { ilac_id: u.id, sube_id: subeId, stok: yeni });
        }
      }
      const fark = yeni - eski;
      if (fark !== 0) {
        const hId = Number(hareket.run(u.id, subeId, fark > 0 ? 'giris' : 'cikis', Math.abs(fark), 'Veri taşıma (devir stoğu)').lastInsertRowid);
        if (iz) iz('stok_hareketleri', hId, 'ekle', null, { ilac_id: u.id, sube_id: subeId, tip: fark > 0 ? 'giris' : 'cikis', adet: Math.abs(fark) });
        sonuc.stok_girisi += fark;
      }
    }
    if (tumPartiler) {
      for (const p of tumPartiler.all(u.id, subeId)) {
        const onceki = eskiPartiler.get(p.id);
        if (!onceki) {
          iz('ilac_partileri', p.id, 'ekle', null, { ilac_id: u.id, sube_id: subeId, miktar: p.miktar, giris_miktari: p.giris_miktari });
        } else if (onceki.miktar !== p.miktar || onceki.giris_miktari !== p.giris_miktari) {
          iz('ilac_partileri', p.id, 'guncelle', { ilac_id: u.id, sube_id: subeId, ...onceki }, { ilac_id: u.id, sube_id: subeId, miktar: p.miktar, giris_miktari: p.giris_miktari });
        }
      }
    }
  }
  sonuc.karsilastirma = karsilastirmaFarkHesapla(kars);
  void kullaniciId;
  return sonuc;
}

function musteriAktar(satirlar, { subeId, kullaniciId, aktarimId, sutunStilleri = {}, bakiyeKipi: kip = { kip: 'liste' } }) {
  const sonuc = { eklendi: 0, guncellendi: 0, atlandi: 0, hatali: 0, bakiye_aktarilan: 0, hatalar: [], hata_kayitlari: [], dikkat: [] };
  const kars = bosKarsilastirma();
  const farkEkle = (satir, durum, neden) => {
    kars.fark_satir_sayisi++;
    if (kars.fark_satirlari.length < EN_FAZLA_FARK_SATIRI) kars.fark_satirlari.push({ satir, durum, neden });
  };
  const iz = izKaydedici(aktarimId);
  const tcIle = db.prepare('SELECT * FROM musteriler WHERE tc_no = ?');
  const telIle = db.prepare('SELECT * FROM musteriler WHERE telefon = ?');
  const idIle = db.prepare('SELECT * FROM musteriler WHERE id = ?');
  const ekle = db.prepare('INSERT INTO musteriler (ad_soyad, telefon, email, tc_no, adres, dogum_tarihi, saglik_notu) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const cari = db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama, kullanici_id) VALUES (?, ?, ?, ?, 'Veri taşıma: devir bakiyesi', ?)");
  const devirVar = db.prepare("SELECT 1 FROM cari_hareketler WHERE musteri_id = ? AND aciklama = 'Veri taşıma: devir bakiyesi'");

  const devirYaz = (id, bakiye, satir) => {
    if (devirVar.get(id)) {
      farkEkle(satir, 'atlandi', 'Müşteride devir bakiyesi zaten var, tekrar yazılmadı');
      return;
    }
    const cId = Number(cari.run(id, subeId, bakiye > 0 ? 'borc' : 'tahsilat', Math.abs(bakiye), kullaniciId).lastInsertRowid);
    if (iz) iz('cari_hareketler', cId, 'ekle', null, { musteri_id: id, sube_id: subeId, tip: bakiye > 0 ? 'borc' : 'tahsilat', tutar: Math.abs(bakiye) });
    sonuc.bakiye_aktarilan += bakiye;
    kars.yazilan.toplam_veresiye_bakiyesi += bakiye;
  };
  const bakiyeler = bakiyeToplayici(kip, { sonuc, kars, karsAlani: 'toplam_veresiye_bakiyesi', farkEkle, yaz: devirYaz });
  // Satırın bakiyesi, hata yazmadan (kart eşleştirmesi için)
  const sessizBakiye = (r) => (paraSonuc(r.bakiye, sutunStilleri.bakiye || null).deger || 0) - (paraSonuc(r.alacak, sutunStilleri.alacak || null).deger || 0);
  const listedeki = new Set(); // bu listede bakiyesi okunmuş kartlar
  const yeniKartlar = new Set();
  const adlaToplanan = new Set();
  const adlaMevcut = new Set();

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
      kars.dosya.musteri_sayisi++;
      kars.dosya.toplam_veresiye_bakiyesi += sessizBakiye(r);
      farkEkle(r._satir, 'atlandi', 'Ad soyad boş');
      continue;
    }
    let tc = rakam(r.tc_no);
    if (metin(r.tc_no) && !gecerliTc(tc)) {
      tc = null;
      // TC değeri uyarıya yazılmaz (kişisel veri)
      hataEkle(sonuc, r._satir, 'tc_no', '', 'geçersiz, boş bırakıldı', `Satır ${r._satir}: TC kimlik no geçersiz, boş bırakıldı.`);
    }
    const tel = telefonTemiz(r.telefon);
    // TC ayniysa ayni kisidir. Telefon ya da ad tek basina yetmez: ayni telefonu kullanan aile bireyi
    // baskasinin kartina (veresiyesi, saglik notu, TC'si ile) yazilmasin. Telefonla eslesmede ad da ayni olmali,
    // adla eslesmede TC ya da telefon celismemeli.
    const adAnahtar = normallestir(ad);
    const ayniAd = (m) => normallestir(m.ad_soyad) === adAnahtar;
    const celismez = (m) => (!tc || !m.tc_no || m.tc_no === tc) && (!tel || !m.telefon || m.telefon === tel);
    const dogumTarihi = tarihOku(r.dogum_tarihi, r._satir, 'doğum tarihi', sonuc, 'dogum_tarihi');
    const adAdaylari = () => (adHaritasi.get(adAnahtar) || []).map((mid) => idIle.get(mid)).filter(Boolean)
      .filter((m) => celismez(m) && (!dogumTarihi || !m.dogum_tarihi || m.dogum_tarihi === dogumTarihi));
    const bakiyeli = sessizBakiye(r) !== 0;
    let mevcut =
      (tc && tcIle.get(tc)) ||
      (tel && telIle.all(tel).find((m) => ayniAd(m) && celismez(m)));
    if (!mevcut) {
      const adaylar = adAdaylari();
      [mevcut] = adaylar;
      // Yalnız adı aynı olan iki bakiyeli satır aynı kişi sayılamaz: ayrı kart açılır ve bildirilir.
      // Tarihli hareket listesinde aynı ad beklenir; orada satırlar toplanır.
      if (bakiyeli && !kip.tarihli && adaylar.some((m) => listedeki.has(m.id))) {
        mevcut = adaylar.find((m) => !listedeki.has(m.id));
        hataEkle(
          sonuc,
          r._satir,
          'ad_soyad',
          ad,
          'aynı ad, elle ayırın (listede bu addan birden çok var; telefon ya da TC yok, ayrı kart ve ayrı bakiye tutuldu)',
          `Satır ${r._satir}: "${ad}" aynı ad, elle ayırın: listede bu addan birden çok var, telefon ya da TC yok; ayrı kart ve ayrı bakiye tutuldu.`
        );
      } else if (bakiyeli && mevcut) (listedeki.has(mevcut.id) ? adlaToplanan : yeniKartlar.has(mevcut.id) ? listedeki : adlaMevcut).add(mevcut.id);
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
    kars.dosya.musteri_sayisi++;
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
        const eskiAlanlar = Object.fromEntries(k.map((x) => [x, mevcut[x] ?? null]));
        db.prepare(`UPDATE musteriler SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map((x) => alanlar[x]), id);
        if (iz) iz('musteriler', id, 'guncelle', eskiAlanlar, alanlar);
        sonuc.guncellendi++;
      } else sonuc.atlandi++;
      kars.yazilan.musteri_sayisi++;
    } else {
      id = Number(ekle.run(ad, tel, metin(r.email, 120), tc, metin(r.adres, 300), dogumTarihi, metin(r.saglik_notu, 500)).lastInsertRowid);
      if (iz) iz('musteriler', id, 'ekle', null, { ad_soyad: ad, telefon: tel, tc_no: tc });
      adHaritasinaEkle({ id, ad_soyad: ad });
      yeniKartlar.add(id);
      sonuc.eklendi++;
      kars.yazilan.musteri_sayisi++;
    }
    if (bakiyeli) listedeki.add(id);
    // Veresiye devir bakiyesi bir kez islenir (tekrar aktarimda cift sayilmaz)
    const oncekiHata = sonuc.hata_kayitlari.length;
    const borc = bakiyeOku(r, sonuc, sutunStilleri.bakiye || null);
    // Borc ve alacak ayri sutunlardaysa ayni kisinin butun satirlari toplanir (hesap ekstresi / hareket listesi)
    const alacakli = Object.hasOwn(r, 'alacak');
    const alacak = alacakli ? bakiyeOku({ _satir: r._satir, bakiye: r.alacak }, sonuc, sutunStilleri.alacak || null) : null;
    if (sonuc.hata_kayitlari.length > oncekiHata) {
      sonuc.hatali++;
      farkEkle(r._satir, 'hatali', 'Bakiye okunamadı veya belirsiz');
    } else bakiyeler.ekle(id, (borc || 0) - (alacak || 0), r._satir);
  }
  bakiyeler.bitir();
  if (adlaToplanan.size) sonuc.dikkat.push(`${sayiBicim(adlaToplanan.size)} kişinin satırları yalnız ada göre birleştirildi (telefon ve TC yok). Aynı adda iki ayrı kişi varsa elle ayırın.`);
  if (adlaMevcut.size) sonuc.dikkat.push(`${sayiBicim(adlaMevcut.size)} kişi programdaki kartla yalnız ada göre eşleşti (telefon ya da TC ile doğrulanamadı); bakiyenin doğru kişiye yazıldığını kontrol edin.`);
  sonuc.bakiye_aktarilan = Math.round(sonuc.bakiye_aktarilan * 100) / 100;
  sonuc.karsilastirma = karsilastirmaFarkHesapla(kars);
  return sonuc;
}

function tedarikciAktar(satirlar, { subeId, kullaniciId, aktarimId, sutunStilleri = {}, bakiyeKipi: kip = { kip: 'liste' } }) {
  const sonuc = { eklendi: 0, guncellendi: 0, atlandi: 0, hatali: 0, bakiye_aktarilan: 0, hatalar: [], hata_kayitlari: [], dikkat: [] };
  const kars = bosKarsilastirma();
  const farkEkle = (satir, durum, neden) => {
    kars.fark_satir_sayisi++;
    if (kars.fark_satirlari.length < EN_FAZLA_FARK_SATIRI) kars.fark_satirlari.push({ satir, durum, neden });
  };
  const iz = izKaydedici(aktarimId);
  const vknIle = db.prepare('SELECT * FROM tedarikciler WHERE vergi_no = ?');
  const idIle = db.prepare('SELECT * FROM tedarikciler WHERE id = ?');
  const ekle = db.prepare('INSERT INTO tedarikciler (firma_adi, yetkili, telefon, email, vergi_no, vade_gun) VALUES (?, ?, ?, ?, ?, ?)');
  const hareket = db.prepare("INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, aciklama, kullanici_id) VALUES (?, ?, ?, ?, 'Veri taşıma: devir bakiyesi', ?)");
  const devirVar = db.prepare("SELECT 1 FROM tedarikci_hareketleri WHERE tedarikci_id = ? AND aciklama = 'Veri taşıma: devir bakiyesi'");
  const devirYaz = (id, bakiye, satir) => {
    if (devirVar.get(id)) {
      farkEkle(satir, 'atlandi', 'Tedarikçide devir bakiyesi zaten var, tekrar yazılmadı');
      return;
    }
    const thId = Number(hareket.run(id, subeId, bakiye > 0 ? 'fatura' : 'odeme', Math.abs(bakiye), kullaniciId).lastInsertRowid);
    if (iz) iz('tedarikci_hareketleri', thId, 'ekle', null, { tedarikci_id: id, sube_id: subeId, tip: bakiye > 0 ? 'fatura' : 'odeme', tutar: Math.abs(bakiye) });
    sonuc.bakiye_aktarilan += bakiye;
    kars.yazilan.tedarikci_bakiyesi += bakiye;
  };
  const bakiyeler = bakiyeToplayici(kip, { sonuc, kars, karsAlani: 'tedarikci_bakiyesi', farkEkle, yaz: devirYaz });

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
      kars.dosya.tedarikci_sayisi++;
      kars.dosya.tedarikci_bakiyesi += paraSonuc(r.bakiye, sutunStilleri.bakiye || null).deger || 0;
      farkEkle(r._satir, 'atlandi', 'Firma adı boş');
      continue;
    }
    let vkn = rakam(r.vergi_no);
    if (vkn && !/^\d{10,11}$/.test(vkn)) vkn = null;
    // Ayni adli ama farkli vergi numarali firma baska firmadir; bakiyesi ona yazilmaz
    const adAdaylari = () => (adHaritasi.get(normallestir(ad)) || []).map((tid) => idIle.get(tid)).filter(Boolean);
    const mevcut = (vkn && vknIle.get(vkn)) || adAdaylari().find((t) => !vkn || !t.vergi_no || t.vergi_no === vkn);
    const vade = sinirliTamSayi(r.vade_gun, 365, sutunStilleri.vade_gun);
    if (vade.neden) hataEkle(sonuc, r._satir, 'vade_gun', r.vade_gun, 'vade günü 0–365 arası tam sayı olmalı');
    kars.dosya.tedarikci_sayisi++;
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
        const eskiAlanlar = Object.fromEntries(k.map((x) => [x, mevcut[x] ?? null]));
        db.prepare(`UPDATE tedarikciler SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map((x) => alanlar[x]), id);
        if (iz) iz('tedarikciler', id, 'guncelle', eskiAlanlar, alanlar);
        sonuc.guncellendi++;
      } else sonuc.atlandi++;
      kars.yazilan.tedarikci_sayisi++;
    } else {
      id = Number(ekle.run(ad, metin(r.yetkili, 120), telefonTemiz(r.telefon), metin(r.email, 120), vkn, vade.deger ?? 30).lastInsertRowid);
      if (iz) iz('tedarikciler', id, 'ekle', null, { firma_adi: ad, vergi_no: vkn });
      adHaritasinaEkle({ id, firma_adi: ad });
      sonuc.eklendi++;
      kars.yazilan.tedarikci_sayisi++;
    }
    // Depoya borcumuz: 'fatura' (borc artar), alacak: 'odeme'
    const oncekiHata = sonuc.hata_kayitlari.length;
    const bakiye = bakiyeOku(r, sonuc, sutunStilleri.bakiye || null);
    if (sonuc.hata_kayitlari.length > oncekiHata) {
      sonuc.hatali++;
      farkEkle(r._satir, 'hatali', 'Bakiye okunamadı veya belirsiz');
    } else bakiyeler.ekle(id, bakiye, r._satir);
  }
  bakiyeler.bitir();
  sonuc.bakiye_aktarilan = Math.round(sonuc.bakiye_aktarilan * 100) / 100;
  sonuc.karsilastirma = karsilastirmaFarkHesapla(kars);
  return sonuc;
}

const AKTARICI = { urun: urunAktar, musteri: musteriAktar, tedarikci: tedarikciAktar };
const SAYI_ALANLARI = new Set(['satis_fiyati', 'alis_fiyati', 'bakiye', 'alacak', 'stok', 'kritik_stok', 'vade_gun', 'adet', 'tutar', 'birim_fiyat']);

function sutunStilleriniHesapla(tablo, eslestirme) {
  const stiller = {};
  for (const [i, alan] of Object.entries(eslestirme || {})) {
    // Kaynağı sayı olan sütunda biçim aranmaz: değer zaten sayıdır
    if (SAYI_ALANLARI.has(alan) && !sayiSutunuMu(tablo, i)) {
      stiller[alan] = sutunSayiStili(tablo.satirlar, Number(i));
    }
  }
  return stiller;
}

// Metin sütunundaki bütün sayılar "12.000" biçimindeyse binlik mi üç ondalık basamak mı olduğu dosyadan anlaşılmaz.
// Adet alanında binlik sayılır; bu varsayım kuru çalıştırmada açıkça söylenir.
function sutunUyarilari(tablo, eslestirme, sutunStilleri) {
  const uyarilar = [];
  for (const [i, alan] of Object.entries(eslestirme || {})) {
    if (!MIKTAR_ALANLARI.has(alan) || sutunStilleri[alan] || sayiSutunuMu(tablo, i)) continue;
    let ornek = null;
    let hepsi = true;
    for (const s of tablo.satirlar) {
      const v = s[i];
      if (!doluMu(v) || String(v).trim() === '0') continue;
      if (typeof v !== 'string' || !/^\s*[1-9]\d{0,2}[.,]\d{3}\s*$/.test(v)) { hepsi = false; break; }
      ornek ??= v.trim();
    }
    if (hepsi && ornek) uyarilar.push(`${alanEtiketi(alan)} sütunundaki bütün sayılar "${ornek}" biçiminde; binlik sayıldı (${ornek.replace(/[.,]/, '')} adet). Eski programda ${ornek.slice(0, -4)} adet görünüyorsa aktarmayın, listeyi ondalıksız alın.`);
  }
  return uyarilar;
}

// On izlemede ilk 200 satirda sayi, tarih ve barkod okuyucularini calistirir;
// satir bazinda { satir, alan, ham, neden } uyarilarini doner.
function onizleUyarilari(tur, tablo, eslestirme, sutunStilleri, haric) {
  const incelenen = Math.min(tablo.satirlar.length, ONIZLEME_SATIR_SINIRI);
  const alanlar = Object.entries(eslestirme || {}).filter(([, a]) => Boolean(a));
  const esleyici = tur === 'urun' ? urunEsleyiciOlustur(db) : null;
  const oku = hucreOkuyucu(tablo);
  const haricMi = haricDenetimi(tablo, haric);
  const uyarilar = [];
  const uyariliSatirlar = new Set();
  const ekle = (satir, alan, ham, neden) => {
    uyariliSatirlar.add(satir);
    uyarilar.push({ satir, alan, ham: ham === null || ham === undefined ? '' : String(ham).trim(), neden });
  };

  for (let sira = 0; sira < incelenen; sira++) {
    const satirVerisi = tablo.satirlar[sira];
    if (haricMi(satirVerisi)) continue;
    const satirNo = sira + 2;
    const r = {};
    for (const [i, alan] of alanlar) r[alan] = oku(satirVerisi, Number(i));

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
        // Fiyatı olan kayıtlı ürün 0 ile değişmez; yeni ürün 0 TL fiyatla eklenir (kuru çalıştırma onu önceden eklemiş olur)
        else if (alan === 'satis_fiyati' && kurus(p.deger) === 0 && !(esleyici.mevcutUrunBul(barkodOku(r.barkod).barkod, metin(r.ad, 200)).mevcut?.satis_fiyati > 0)) {
          ekle(satirNo, alan, r[alan], 'Satış fiyatı 0');
        }
      }
      const stok = sayiOku(r.stok, { tamSayi: true, sutunStili: sutunStilleri.stok || null });
      if (doluMu(r.stok)) {
        if (stok.belirsiz || stok.gecersiz || stok.deger === null) ekle(satirNo, 'stok', r.stok, 'Sayı okunamadı');
        else if (stok.deger < 0) ekle(satirNo, 'stok', r.stok, 'Değer negatif olamaz');
        else if (stok.deger > URUN_SINIRLARI.EN_BUYUK_ADET) ekle(satirNo, 'stok', r.stok, 'Değer çok büyük');
        else if (!Number.isInteger(tamaYakin(stok.deger))) ekle(satirNo, 'stok', r.stok, 'Stok tam sayı değil; yuvarlanmaz, stok aktarılmaz');
      }
      const kritik = sinirliTamSayi(r.kritik_stok, URUN_SINIRLARI.EN_BUYUK_ADET, sutunStilleri.kritik_stok);
      if (kritik.neden) ekle(satirNo, 'kritik_stok', r.kritik_stok, kritik.neden);
      if (doluMu(r.skt) && !tarihBosMu(r.skt, EN_ESKI_YIL.skt) && !tarih(r.skt)) {
        ekle(satirNo, 'skt', r.skt, 'Tarih okunamadı');
      }
    } else {
      if (tur === 'musteri' && doluMu(r.dogum_tarihi) && !tarihBosMu(r.dogum_tarihi) && !tarih(r.dogum_tarihi)) {
        ekle(satirNo, 'dogum_tarihi', r.dogum_tarihi, 'Tarih okunamadı');
      }
      if (tur === 'musteri' && doluMu(r.tc_no) && !gecerliTc(rakam(r.tc_no))) {
        ekle(satirNo, 'tc_no', '', 'TC geçersiz, boş bırakılacak');
      }
      for (const alan of ['bakiye', 'alacak']) {
        if (bakiyeBosMu(r[alan])) continue;
        const p = paraSonuc(r[alan], sutunStilleri[alan] || null);
        if (p.belirsiz) ekle(satirNo, alan, r[alan], 'Belirsiz sayı (binlik mi ondalık mı anlaşılamadı)');
        else if (p.deger === null) ekle(satirNo, alan, r[alan], 'Sayı okunamadı');
      }
      if (tur === 'tedarikci' && sinirliTamSayi(r.vade_gun, 365, sutunStilleri.vade_gun).neden) {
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

function aktar(tur, tablo, eslestirme, secenekler = {}) {
  if (tur === 'gecmis_satis') return require('./gecmisSatis')[secenekler.kuru ? 'kuru' : 'aktar'](tablo, eslestirme, secenekler);
  const sutunStilleri = sutunStilleriniHesapla(tablo, eslestirme);
  const { haric } = secenekler;
  const aktarSecenek = { ...secenekler, sutunStilleri, bakiyeKipi: tur === 'urun' ? null : bakiyeKipi(tur, tablo, eslestirme) };
  const satirlar = satirNesneleri(tablo, eslestirme, secenekler.ilerleme, haric);
  const bitir = (s) => {
    for (const [alan, n] of Object.entries(s.bosTarih || {})) {
      s.dikkat.push(`${alanEtiketi(alan)}: ${sayiBicim(n)} satırdaki 1900-01-01 gibi "girilmemiş" tarih boş sayıldı.`);
    }
    delete s.bosTarih;
    s.dikkat.push(...sutunUyarilari(tablo, eslestirme, sutunStilleri));
    if (haric?.length) {
      const haricMi = haricDenetimi(tablo, haric);
      s.haric_satir = tablo.satirlar.reduce((n, x) => n + (haricMi(x) ? 1 : 0), 0);
      if (s.haric_satir) s.dikkat.push(`${sayiBicim(s.haric_satir)} satır silinmiş ya da pasif işaretli olduğu için dışarıda bırakıldı.`);
    }
    return kesmeBilgisiEkle(s, tablo);
  };
  if (secenekler.kuru) {
    // Kuru calistirma: kopya mantik yerine gercek aktariciyi ROLLBACK ile calistirir, hicbir sey yazmaz
    const icIslem = secenekler.icIslem !== false;
    if (icIslem) db.exec('BEGIN IMMEDIATE');
    try {
      const s = AKTARICI[tur](satirlar, { ...aktarSecenek, aktarimId: null });
      s.hatali_satirlar = (s.hata_kayitlari || [])
        .slice(0, EN_FAZLA_FARK_SATIRI)
        .map(({ satir, alan, alan_adi, ham, neden }) => ({ satir, alan, alan_adi: alan_adi || alanEtiketi(alan), ham, neden }));
      delete s.hata_kayitlari;
      Object.assign(s, onizleUyarilari(tur, tablo, eslestirme, sutunStilleri, haric));
      return bitir(s);
    } finally {
      if (icIslem) db.exec('ROLLBACK');
    }
  }
  // IMMEDIATE: yazma kilidi bastan alinir. Ertelenmis BEGIN'de once okunup sonra yazilirken baska bir baglanti
  // (kasadaki satis, oturum kaydi) araya yazarsa WAL'da bekleme suresine bakilmadan "database is locked" ile duser.
  db.exec('BEGIN IMMEDIATE');
  try {
    const s = AKTARICI[tur](satirlar, aktarSecenek);
    db.exec('COMMIT');
    return bitir(s);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Birden fazla tabloyu tek ROLLBACK isleminde kuru calistirir; tur basina sayilar, hatali satirlar ve karsilastirma doner
function kuruCalistir(hazir, secenekler = {}) {
  const tablolar = [];
  const turler = {};
  const icIslem = secenekler.icIslem !== false;
  if (icIslem) db.exec('BEGIN IMMEDIATE');
  try {
    for (const { t, tur, eslestirme, haric } of hazir) {
      const s = aktar(tur, t, eslestirme, { ...secenekler, haric, kuru: true, icIslem: false });
      const rapor = { kaynak: t.kaynak, tur, ...s };
      tablolar.push(rapor);
      if (!turler[tur]) turler[tur] = { eklendi: 0, guncellendi: 0, atlandi: 0, hatali: 0 };
      turler[tur].eklendi += s.eklendi || 0;
      turler[tur].guncellendi += s.guncellendi || 0;
      turler[tur].atlandi += s.atlandi || 0;
      turler[tur].hatali += s.hatali || 0;
    }
  } finally {
    if (icIslem) db.exec('ROLLBACK');
  }
  return { tablolar, turler, karsilastirma: karsilastirmaBirlestir(tablolar) };
}

// ---- İşçide kuru çalıştırma ----
// İşçinin bağlantısı salt okunurdur. Aktarıcının yazdığı tablolar bağlantının geçici alanına (bellek) kopyalanır;
// şemasız yazılan tablo adı önce orada aranır. Aynı aktarıcı kopyaya yazar: asıl dosyada yazma kilidi alınmaz, kasalar beklemez.
// Değer kopyalanacak satırların koşuludur; aktarıcının yalnız eklediği tablolar boş açılır. Listede olmayan tabloya yazmak hata verir.
const DENEME_TABLOLARI = {
  urun: { ilaclar: '1', ilac_stok: '1', ilac_partileri: '1', stok_hareketleri: '0', fiyat_gecmisi: '0' },
  musteri: { musteriler: '1', cari_hareketler: "aciklama = 'Veri taşıma: devir bakiyesi'" },
  tedarikci: { tedarikciler: '1', tedarikci_hareketleri: "aciklama = 'Veri taşıma: devir bakiyesi'" }
};
function denemeTablolariKur(turler) {
  // Kopyada şube ve kullanıcı tabloları yoktur; yabancı anahtar denetimi ancak işlem dışında kapanır
  db.exec('COMMIT; PRAGMA foreign_keys = OFF; PRAGMA temp_store = MEMORY; BEGIN');
  for (const tur of new Set(turler)) {
    for (const [tablo, kosul] of Object.entries(DENEME_TABLOLARI[tur])) {
      const sema = db.prepare("SELECT type, sql FROM main.sqlite_schema WHERE tbl_name = ? AND type IN ('table', 'index') AND sql IS NOT NULL ORDER BY type DESC").all(tablo);
      const [asil, ...dizinler] = sema.map((s) => s.sql);
      db.exec(asil.replace(/^CREATE TABLE /i, 'CREATE TEMP TABLE '));
      const kolonlar = db.prepare('SELECT name FROM pragma_table_info(?)').all(tablo).map((k) => sqlAd(k.name)).join(', ');
      db.exec(`INSERT INTO temp.${tablo} (${kolonlar}) SELECT ${kolonlar} FROM main.${tablo} WHERE ${kosul}`);
      for (const sql of dizinler) db.exec(sql.replace(/^CREATE (UNIQUE )?INDEX /i, 'CREATE $1INDEX temp.'));
      // Silinmiş kaydın numarası yeniden verilmesin
      db.prepare('DELETE FROM temp.sqlite_sequence WHERE name = ?').run(tablo);
      db.prepare('INSERT INTO temp.sqlite_sequence (name, seq) SELECT name, seq FROM main.sqlite_sequence WHERE name = ?').run(tablo);
    }
  }
}
const agirIsler = {
  // tek: tek tablonun raporu (/onizle). İşçisiz bellek veritabanında deneme eskisi gibi geri alınan işlemle yapılır.
  kuru: (baglanti, { hazir, secenekler, tek }) => {
    const kopyada = !isMainThread && baglanti.isTransaction;
    if (kopyada) denemeTablolariKur(hazir.map((h) => h.tur));
    const s = { ...secenekler, kuru: true, icIslem: !kopyada };
    if (!tek) return kuruCalistir(hazir, s);
    const [{ t, tur, eslestirme, haric }] = hazir;
    return aktar(tur, t, eslestirme, { ...s, haric });
  }
};

// ---- Aktarim gecmisi, cift kayit denetimi ve geri alma ----
function sonHareketIdleri() {
  return {
    satis_id: db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM satislar').get().n,
    stok_hareket_id: db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM stok_hareketleri').get().n,
    cari_hareket_id: db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM cari_hareketler').get().n,
    tedarikci_hareket_id: db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM tedarikci_hareketleri').get().n
  };
}

function oncekiAktarimBul(dosyaOzeti, tekilOzetler = []) {
  const ozetler = [...new Set([dosyaOzeti, ...tekilOzetler].filter(Boolean))];
  if (!ozetler.length) return null;
  const yer = ozetler.map(() => '?').join(', ');
  return db.prepare(
    'SELECT id, dosya_adi, dosya_ozeti, durum, zaman FROM veri_aktarimlari a ' +
    "WHERE durum IN ('tamamlandi', 'kismi_geri_alindi') AND (dosya_ozeti IN (" + yer + ') ' +
    "OR EXISTS (SELECT 1 FROM json_each(a.sayilar, '$.dosya_ozetleri') WHERE value IN (" + yer + '))) ' +
    'ORDER BY id DESC LIMIT 1'
  ).get(...ozetler, ...ozetler) || null;
}

function aktarimKaydiOlustur({ subeId, kullaniciId, dosyaAdi, dosyaOzeti, tekilOzetler, yedekDosyasi }) {
  const sayilar = JSON.stringify({ baslangic_idleri: sonHareketIdleri(), dosya_ozetleri: [...new Set(tekilOzetler)] });
  const info = db.prepare(
    "INSERT INTO veri_aktarimlari (sube_id, kullanici_id, dosya_adi, dosya_ozeti, yedek_dosyasi, sayilar, durum) VALUES (?, ?, ?, ?, ?, ?, 'hatali')"
  ).run(subeId, kullaniciId || null, String(dosyaAdi || 'dosya').slice(0, 200), dosyaOzeti, yedekDosyasi || null, sayilar);
  return Number(info.lastInsertRowid);
}

function aktarimSayilariTopla(sonuclar) {
  const turler = {};
  for (const s of sonuclar || []) {
    if (!s?.tur) continue;
    if (!turler[s.tur]) turler[s.tur] = { eklendi: 0, guncellendi: 0, atlandi: 0, hatali: 0 };
    turler[s.tur].eklendi += s.eklendi || 0;
    turler[s.tur].guncellendi += s.guncellendi || 0;
    turler[s.tur].atlandi += s.atlandi || 0;
    turler[s.tur].hatali += s.hatali || 0;
  }
  return turler;
}

function aktarimKaydiTamamla(aktarimId, sonuclar, { hatali = false } = {}) {
  const turler = aktarimSayilariTopla(sonuclar);
  const karsilastirma = karsilastirmaBirlestir(sonuclar);
  const onceki = jsonCoz(db.prepare('SELECT sayilar FROM veri_aktarimlari WHERE id = ?').get(aktarimId)?.sayilar, {});
  const yazildi = db.prepare('SELECT 1 FROM veri_aktarim_kayitlari WHERE aktarim_id = ? LIMIT 1').get(aktarimId) || require('./gecmisSatis').gecmisVarMi(aktarimId);
  const tumuHata = (hatali || sonuclar.some((s) => s.hata)) && !yazildi;
  const durum = tumuHata ? 'hatali' : 'tamamlandi';
  db.prepare('UPDATE veri_aktarimlari SET sayilar = ?, karsilastirma = ?, durum = ? WHERE id = ?').run(
    JSON.stringify({ ...onceki, turler, ...(sonuclar.some((s) => s.iptal) && { iptal: true }) }),
    JSON.stringify(karsilastirma),
    durum,
    aktarimId
  );
  return { durum, turler, karsilastirma };
}

function jsonCoz(metin, varsayilan) {
  if (!metin) return varsayilan;
  try {
    return JSON.parse(metin);
  } catch {
    return varsayilan;
  }
}

function aktarimlariListele(limit = 50, subeId = null) {
  aktarimIzleriniTemizle();
  const satirlar = db
    .prepare(
      `SELECT a.id, a.sube_id, a.kullanici_id, k.ad_soyad AS kullanici_adi, a.dosya_adi, a.dosya_ozeti,
              a.sayilar, a.karsilastirma, a.yedek_dosyasi, a.durum, a.zaman, a.geri_alma_zamani, a.geri_alma_ozeti,
              a.durum = 'tamamlandi' AND (${aktarimGuncelMiSql('a.zaman')}
                OR EXISTS (SELECT 1 FROM gecmis_satis_aktarimlari g WHERE g.aktarim_id = a.id AND g.durum = 'tamam')) AS geri_alinabilir
       FROM veri_aktarimlari a
       LEFT JOIN kullanicilar k ON k.id = a.kullanici_id
       WHERE ? IS NULL OR a.sube_id = ?
       ORDER BY a.id DESC LIMIT ?`
    )
    .all(yerelGun(-90), subeId, subeId, Math.max(1, Math.min(200, Math.trunc(Number(limit)) || 50)));
  return satirlar.map((r) => {
    const sayilarObj = jsonCoz(r.sayilar, {});
    return {
      id: r.id,
      sube_id: r.sube_id,
      kullanici_id: r.kullanici_id,
      kullanici_adi: r.kullanici_adi || null,
      dosya_adi: r.dosya_adi,
      dosya_ozeti: r.dosya_ozeti,
      sayilar: sayilarObj.turler || sayilarObj || {},
      karsilastirma: jsonCoz(r.karsilastirma, null),
      yedek_dosyasi: r.yedek_dosyasi || null,
      durum: r.durum,
      iptal_edildi: Boolean(sayilarObj.iptal),
      geri_alinabilir: Boolean(r.geri_alinabilir && sayilarObj.baslangic_idleri),
      zaman: r.zaman,
      geri_alma_zamani: r.geri_alma_zamani || null,
      geri_alma_ozeti: jsonCoz(r.geri_alma_ozeti, null)
    };
  });
}

const GUNCELLEME_KOLONLARI = {
  ilaclar: new Set(['ad', 'barkod', 'kategori', 'uretici', 'receteli', 'recete_turu', 'kritik_stok', 'alis_fiyati', 'satis_fiyati', 'skt', 'etken_madde', 'raf_konumu']),
  musteriler: new Set(['ad_soyad', 'telefon', 'email', 'tc_no', 'adres', 'dogum_tarihi', 'saglik_notu']),
  tedarikciler: new Set(['firma_adi', 'yetkili', 'telefon', 'email', 'vergi_no', 'vade_gun'])
};

class GeriAlmaHatasi extends Error {
  constructor(mesaj, status = 400) {
    super(mesaj);
    this.status = status;
  }
}

const KAYIT_SAHIBI = {
  ilaclar: 'ilaclar', ilac_stok: 'ilaclar', ilac_partileri: 'ilaclar', stok_hareketleri: 'ilaclar', fiyat_gecmisi: 'ilaclar',
  musteriler: 'musteriler', cari_hareketler: 'musteriler',
  tedarikciler: 'tedarikciler', tedarikci_hareketleri: 'tedarikciler'
};

const IZLEME_ALANI = {
  ilaclar: 'ilac_id', musteriler: 'musteri_id', tedarikciler: 'tedarikci_id'
};

const SILINEBILEN_COCUKLAR = ['ilac_stok', 'ilac_partileri', 'stok_hareketleri', 'fiyat_gecmisi'];
const sqlAd = (ad) => '"' + ad.replaceAll('"', '""') + '"';

function bagliKayitSorgulari() {
  // Gercek yabanci anahtarlar kullanilir; yeni bir bagli tablo da silmeye karsi korunur.
  const baglar = db.prepare(
    "SELECT m.name AS tablo, f.[from] AS alan, f.[table] AS ana FROM sqlite_schema m, pragma_foreign_key_list(m.name) f WHERE m.type = 'table'"
  ).all();
  const sorgular = new Map();
  for (const { tablo, alan, ana } of baglar) {
    if (!Object.hasOwn(IZLEME_ALANI, ana) && ana !== 'ilac_partileri') continue;
    // Eski program satışı ürünün silinmesini engellemez: satır kendi adı ve barkoduyla kalır
    if (tablo === 'gecmis_satislar' && ana === 'ilaclar') continue;
    const izAnahtari = tablo === 'ilac_stok' ? "b.ilac_id || ':' || b.sube_id" : 'CAST(b.id AS TEXT)';
    const izKosulu = SILINEBILEN_COCUKLAR.includes(tablo)
      ? ' AND NOT EXISTS (SELECT 1 FROM veri_aktarim_kayitlari WHERE aktarim_id = ? AND tablo = ? AND kayit_id = ' + izAnahtari + " AND islem = 'ekle')"
      : '';
    const liste = sorgular.get(ana) || [];
    // Müşteri bağı sonradan kurulamaz; başka bir aktarımla gelen geçmişi olan kart korunur
    if (tablo === 'gecmis_satislar') {
      const baska = db.prepare("SELECT 1 FROM gecmis_satislar b JOIN gecmis_satis_aktarimlari g ON g.id = b.gecmis_aktarim_id WHERE b.musteri_id = ? AND g.durum = 'tamam' AND g.aktarim_id <> ? LIMIT 1");
      sorgular.set(ana, [...liste, (id, aktarim) => baska.get(id, aktarim)]);
      continue;
    }
    const sorgu = db.prepare('SELECT 1 FROM ' + sqlAd(tablo) + ' b WHERE b.' + sqlAd(alan) + ' = ?' + izKosulu + ' LIMIT 1');
    liste.push(izKosulu ? (id, aktarim) => sorgu.get(id, aktarim, tablo) : (id) => sorgu.get(id));
    sorgular.set(ana, liste);
  }
  return (ana, id, aktarim) => sorgular.get(ana)?.some((sorgu) => sorgu(id, aktarim));
}

function guncelDegerFarkli(mevcut, beklenen) {
  if (!mevcut || !beklenen) return true;
  if (beklenen.satir_ozeti) return degerOzeti(mevcut) !== beklenen.satir_ozeti;
  return Object.entries(beklenen).some(([alan, deger]) => (mevcut[alan] ?? null) !== (deger ?? null));
}

function aktarimiGeriAl(aktarimId, kullaniciId) {
  const id = Number(aktarimId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new GeriAlmaHatasi('Geçersiz aktarım kimliği', 400);
  aktarimIzleriniTemizle();
  const gecmisSatis = require('./gecmisSatis');
  db.exec('BEGIN IMMEDIATE');
  try {
    const aktarim = db.prepare('SELECT *, ' + aktarimGuncelMiSql('zaman') + ' AS guncel FROM veri_aktarimlari WHERE id = ?').get(yerelGun(-90), id);
    if (!aktarim) throw new GeriAlmaHatasi('Aktarım kaydı bulunamadı', 404);
    const gecmisVar = gecmisSatis.gecmisVarMi(id);
    if (!aktarim.guncel && !gecmisVar) throw new GeriAlmaHatasi('Aktarımın 90 günlük geri alma süresi dolmuş', 409);
    if (aktarim.durum !== 'tamamlandi') throw new GeriAlmaHatasi('Bu aktarım geri alınamaz', 409);
    const bas = jsonCoz(aktarim.sayilar, {}).baslangic_idleri;
    if (!bas) throw new GeriAlmaHatasi('Bu aktarım için güvenli geri alma bilgisi yok', 409);

    const bagliKayitVar = bagliKayitSorgulari();
    const bakiye = bakiyeSorgulari();
    const stokOku = db.prepare('SELECT * FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?');
    const stokSil = db.prepare('DELETE FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?');
    const stokGeriYaz = db.prepare('UPDATE ilac_stok SET stok = ? WHERE ilac_id = ? AND sube_id = ?');
    const sorgular = new Map();
    const oku = (tablo, kayit) => {
      if (tablo === 'ilac_stok') return stokOku.get(...kayit.split(':').map(Number));
      if (!sorgular.has(tablo)) sorgular.set(tablo, db.prepare('SELECT * FROM ' + tablo + ' WHERE id = ?'));
      return sorgular.get(tablo).get(Number(kayit));
    };

    const izler = db.prepare('SELECT tablo, kayit_id, islem, eski_deger, yeni_deger FROM veri_aktarim_kayitlari WHERE aktarim_id = ? ORDER BY id DESC');
    const gruplar = new Map();
    const sonDegerler = new Set();
    for (const { tablo, kayit_id: kayit, islem, yeni_deger } of izler.iterate(id)) {
      if (!Object.hasOwn(KAYIT_SAHIBI, tablo)) continue;
      const ana = KAYIT_SAHIBI[tablo];
      const yeni = JSON.parse(yeni_deger);
      const anaId = Number(tablo === ana ? kayit : yeni[IZLEME_ALANI[ana]]);
      const anahtar = ana + ':' + anaId;
      let grup = gruplar.get(anahtar);
      if (!grup) {
        grup = { ana, anaId, eklendi: false, neden: null, devir: null };
        gruplar.set(anahtar, grup);
      }
      if (tablo === ana && islem === 'ekle') grup.eklendi = true;
      if (tablo === 'cari_hareketler' || tablo === 'tedarikci_hareketleri') grup.devir = (grup.devir || 0) + (['borc', 'fatura'].includes(yeni.tip) ? yeni.tutar : -yeni.tutar);
      if (grup.neden) continue;
      if (tablo === 'cari_hareketler' || tablo === 'tedarikci_hareketleri') {
        grup.neden = 'Mali kayıt korunuyor (devir bakiyesi)';
        continue;
      }
      const izAnahtari = tablo + ':' + kayit;
      if (!sonDegerler.has(izAnahtari)) {
        sonDegerler.add(izAnahtari);
        if (guncelDegerFarkli(oku(tablo, kayit), yeni)) {
          grup.neden = 'Sonradan değişti (kayıt düzenlenmiş)';
        } else if (yeni.bakiye_ozeti && degerOzeti(bakiye[tablo].all(anaId)) !== yeni.bakiye_ozeti) {
          grup.neden = 'Sonradan değişti (bakiye değişmiş)';
        }
      }
      if (!grup.neden && tablo === 'ilac_partileri' && islem === 'ekle' && bagliKayitVar(tablo, Number(kayit), id)) {
        grup.neden = 'Sonradan değişti (parti başka işlemde kullanılmış)';
      }
    }

    sonDegerler.clear();
    const stokHareketi = db.prepare(
      "SELECT 1 FROM stok_hareketleri h WHERE h.ilac_id = ? AND h.id > ? AND NOT EXISTS (SELECT 1 FROM veri_aktarim_kayitlari WHERE aktarim_id = ? AND tablo = 'stok_hareketleri' AND kayit_id = CAST(h.id AS TEXT)) LIMIT 1"
    );
    const satisKalemi = db.prepare('SELECT 1 FROM satis_kalemleri WHERE ilac_id = ? AND satis_id > ? LIMIT 1');
    const musteriSatisi = db.prepare('SELECT 1 FROM satislar WHERE musteri_id = ? AND id > ? LIMIT 1');
    const tcIleSatis = db.prepare('SELECT 1 FROM satislar WHERE id > ? AND hasta_tc = ? LIMIT 1');
    const cariSorgusu = (tablo, alan) => db.prepare(
      'SELECT 1 FROM ' + tablo + ' h WHERE h.' + alan + ' = ? AND h.id > ? ' +
      'AND NOT EXISTS (SELECT 1 FROM veri_aktarim_kayitlari WHERE aktarim_id = ? AND tablo = ? AND kayit_id = CAST(h.id AS TEXT)) LIMIT 1'
    );
    const musteriCarisi = cariSorgusu('cari_hareketler', 'musteri_id');
    const tedarikciCarisi = cariSorgusu('tedarikci_hareketleri', 'tedarikci_id');
    const korunanlar = [];
    for (const grup of gruplar.values()) {
      const { ana, anaId, eklendi } = grup;
      let hareket;
      if (ana === 'ilaclar') hareket = satisKalemi.get(anaId, bas.satis_id) || stokHareketi.get(anaId, bas.stok_hareket_id, id);
      if (ana === 'musteriler') {
        const tc = oku(ana, String(anaId))?.tc_no;
        hareket = musteriSatisi.get(anaId, bas.satis_id) || musteriCarisi.get(anaId, bas.cari_hareket_id, id, 'cari_hareketler')
          || (tc && tcIleSatis.get(eklendi ? 0 : bas.satis_id, tc));
      }
      if (ana === 'tedarikciler') hareket = tedarikciCarisi.get(anaId, bas.tedarikci_hareket_id, id, 'tedarikci_hareketleri');
      if (hareket && (!grup.neden || grup.neden.startsWith('Mali'))) grup.neden = 'Sonradan değişti (satış, stok veya cari hareketi var)';
      if (!grup.neden && eklendi && bagliKayitVar(ana, anaId, id)) grup.neden = 'Sonradan değişti (başka işlemde kullanılmış)';
      if (grup.neden) korunanlar.push({ tablo: ana, kayit_id: String(anaId), neden: grup.neden });
    }

    // Devir bakiyesi yüzünden hesapta kalan müşteri ve tedarikçilerin sayısı ve bakiye toplamı
    // (müşterinin açılış borcu sonradan düzeltildiyse düzeltilmiş tutarıyla)
    const kalanDevir = {};
    const duzeltme = db.prepare(`SELECT COALESCE(SUM(CASE WHEN tip = 'borc' THEN tutar ELSE -tutar END), 0) AS t
      FROM cari_hareketler WHERE musteri_id = ? AND ${acilisDuzeltmesi()}`);
    for (const { ana, anaId, devir: tasinan } of gruplar.values()) {
      if (tasinan === null) continue;
      const devir = tasinan + (ana === 'musteriler' ? duzeltme.get(anaId).t : 0);
      const k = kalanDevir[ana] ||= { adet: 0, toplam: 0 };
      k.adet += 1;
      k.toplam = Math.round((k.toplam + devir) * 100) / 100;
    }

    // Ters sırada önce stok ve parti, sonra kart geri alınır.
    const silinen = new Set();
    const donen = new Set();
    const yaz = new Map();
    for (const { tablo, kayit_id: kayit, islem, eski_deger, yeni_deger } of izler.iterate(id)) {
      if (!Object.hasOwn(KAYIT_SAHIBI, tablo)) continue;
      const ana = KAYIT_SAHIBI[tablo];
      const anaKayit = tablo === ana;
      const anaId = anaKayit ? kayit : JSON.parse(yeni_deger)[IZLEME_ALANI[ana]];
      const grup = gruplar.get(ana + ':' + anaId);
      if (grup.neden) continue;
      const eski = JSON.parse(eski_deger);
      if (tablo === 'ilac_stok') {
        const kimlik = kayit.split(':').map(Number);
        if (islem === 'ekle') stokSil.run(...kimlik);
        else stokGeriYaz.run(eski.stok, ...kimlik);
      } else if (islem === 'ekle' && (anaKayit || SILINEBILEN_COCUKLAR.includes(tablo))) {
        const sql = 'DELETE FROM ' + tablo + ' WHERE id = ?';
        if (!yaz.has(sql)) yaz.set(sql, db.prepare(sql));
        if (yaz.get(sql).run(Number(kayit)).changes && anaKayit) silinen.add(grup);
      } else if (eski) {
        const izinli = tablo === 'ilac_partileri' ? new Set(['miktar', 'giris_miktari']) : GUNCELLEME_KOLONLARI[tablo];
        const alanlar = Object.keys(eski).filter((alan) => izinli?.has(alan));
        if (!alanlar.length) continue;
        const sql = 'UPDATE ' + tablo + ' SET ' + alanlar.map((alan) => alan + ' = ?').join(', ') + ' WHERE id = ?';
        if (!yaz.has(sql)) yaz.set(sql, db.prepare(sql));
        if (yaz.get(sql).run(...alanlar.map((alan) => eski[alan]), Number(kayit)).changes) donen.add(grup);
      }
      if (!grup.eklendi && tablo === 'ilac_stok') donen.add(grup);
    }

    const gecmisSatir = gecmisVar ? gecmisSatis.gizle(id) : 0;
    // 90 gün geçtiyse yalnız geçmiş satışlar kalkar; aynı aktarımın ürün, müşteri ve depo kayıtları yerinde durur
    const suresiDolan = !aktarim.guncel && Object.keys(jsonCoz(aktarim.sayilar, {}).turler || {}).some((t) => t !== 'gecmis_satis');
    const durum = korunanlar.length || suresiDolan ? 'kismi_geri_alindi' : 'geri_alindi';
    const ozet = {
      ...(gecmisVar && { gecmis_satis: gecmisSatir }), ...(suresiDolan && { suresi_dolan: true }),
      silinen: silinen.size, eski_haline_donen: donen.size, korunan_sayisi: korunanlar.length, kalan_devir: kalanDevir,
      korunanlar: korunanlar.slice(0, EN_FAZLA_FARK_SATIRI)
    };
    db.prepare(
      "UPDATE veri_aktarimlari SET durum = ?, geri_alma_zamani = datetime('now'), geri_alan_id = ?, geri_alma_ozeti = ? WHERE id = ?"
    ).run(durum, kullaniciId || null, JSON.stringify(ozet), id);
    db.prepare('DELETE FROM veri_aktarim_kayitlari WHERE aktarim_id = ?').run(id);
    db.exec('COMMIT');
    if (gecmisVar) gecmisSatis.arkadaTemizle();
    return { id, durum, ...ozet };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Geri almadan önce gösterilen döküm: bu aktarımdan gelen kayıt sayıları
function geriAlmaOnizleme(aktarimId) {
  const a = db.prepare('SELECT id, dosya_adi, durum, zaman, sayilar, ' + aktarimGuncelMiSql('zaman') + ' AS guncel FROM veri_aktarimlari WHERE id = ?').get(yerelGun(-90), Number(aktarimId) || 0);
  if (!a) throw new GeriAlmaHatasi('Aktarım kaydı bulunamadı', 404);
  const say = db.prepare("SELECT COUNT(*) AS n FROM veri_aktarim_kayitlari WHERE aktarim_id = ? AND tablo = ? AND islem = 'ekle'");
  const digerTurler = Object.keys(jsonCoz(a.sayilar, {}).turler || {}).some((t) => t !== 'gecmis_satis');
  return {
    id: a.id, dosya_adi: a.dosya_adi, zaman: a.zaman, durum: a.durum, suresi_dolan: !a.guncel && digerTurler,
    eklenen: Object.fromEntries(['ilaclar', 'musteriler', 'tedarikciler'].map((t) => [t, say.get(a.id, t).n]))
  };
}

function eksikAlan(tur, eslestirme) {
  const a = new Set(Object.values(eslestirme).filter(Boolean));
  if (tur === 'gecmis_satis') {
    if (!a.has('tarih')) return 'Satış tarihi sütunu seçilmeli';
    if (!a.has('barkod') && !a.has('ad')) return 'Barkod ya da ürün adı sütunu seçilmeli';
    if (!a.has('adet')) return 'Satılan adet sütunu seçilmeli';
    if (!a.has('tutar') && !a.has('birim_fiyat')) return 'Satır tutarı ya da birim fiyat sütunu seçilmeli';
  }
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
    if (tur === 'urun' && t.hareket_uyarisi) continue;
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

module.exports = {
  hareketListesiMi,
  buyukTabloMu,
  gecmisYasakBaslik,
  geriAlmaOnizleme,
  haricDenetimi,
  sutunStilleriniHesapla,
  sutunUyarilari,
  hataEkle,
  telefonTemiz,
  bakiyeKipi,
  bayrakDegeri,
  HAREKET_UYARISI,
  ALANLAR,
  ALAN_ADLARI,
  alanEtiketi,
  TUR_ADLARI,
  baslikImzasi,
  eslestir,
  turTahmin,
  aktar,
  kuruCalistir,
  agirIsler,
  karsilastirmaBirlestir,
  tabloOzeti,
  dosyaOzetiHesapla,
  oncekiAktarimBul,
  aktarimKaydiOlustur,
  aktarimKaydiTamamla,
  aktarimlariListele,
  aktarimiGeriAl,
  GeriAlmaHatasi,
  eksikAlan,
  tarih,
  sayi,
  sayiOku,
  sutunSayiStili,
  barkodOku,
  barkodAdaylari,
  hatalarCsv,
  kucuk,
  otomatikSecim,
  katalogDuzenle
};
