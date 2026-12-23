// Ilk kurulum kontrol listesi ve yedek saglik kontrolu (yonetici paneli).
const fs = require('fs');
const path = require('path');
const { db, ayarOku, verifyPassword } = require('./db');
const { otomatikYedekleriListele, yedekDosyaYolu, sonYedekDogrulama, sonYedekEksigi, yerelYedekOku, yerelYedekSifreliMi } = require('./yedek');
const eArsiv = require('./eArsiv');
const bulut = require('./bulutYedek');
const agirIs = require('./agirIs');
const { asistanEtkinMi } = require('./asistan');

const SAAT = 3600 * 1000;
const YEDEK_DOGRULAMA_TTL_MS = 30_000;
let yedekDogrulama;
const VARSAYILAN_SIFRELER = { admin: 'admin123', eczaci: 'eczaci123', kasiyer: 'kasiyer123' };

function sayi(sql, ...p) {
  try {
    return db.prepare(sql).get(...p).n;
  } catch {
    return 0;
  }
}

// Büyük yedek işçide, belleğe bütün alınmadan okunur; ana iş parçacığında okumak kasaları saniyelerce durdururdu.
const BURADA_OKUNAN_BAYT = 8 * 1024 * 1024;
// Şifreli dosya sıkıştırılmıştır, açılınca ne kadar büyüyeceği boyutundan bilinmez: o da işçiye gider.
const iscideMi = (yol, boyut) => boyut > BURADA_OKUNAN_BAYT || String(yol).endsWith('.eczam');
async function yedekTabloSayilari(yol, sifre, boyut) {
  if (iscideMi(yol, boyut)) return agirIs.calistir('yedekOzeti', { yol, sifre }, { zamanAsimi: 60 * 60 * 1000 });
  const { tablolar } = yerelYedekOku(yol, sifre) || {};
  if (!tablolar || typeof tablolar !== 'object') throw new Error('tablolar yok');
  return Object.fromEntries(Object.entries(tablolar).filter(([, x]) => Array.isArray(x)).map(([ad, x]) => [ad, x.length]));
}

function yedekButunlugu(yol) {
  const stat = yol && fs.statSync(yol, { bigint: true, throwIfNoEntry: false });
  const kimlik = stat && [yol, stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('|');
  const sifre = process.env.ECZAM_YEDEK_SIFRESI || '';
  if (kimlik && yedekDogrulama?.kimlik === kimlik && yedekDogrulama.sifre === sifre &&
      yedekDogrulama.bitis > performance.now()) return yedekDogrulama.sonuc;

  const boyut = Number(stat?.size || 0);
  const kayit = { kimlik, sifre, bitis: Infinity };
  // Ana sayfa aynı anda iki istek yapar: dosya bir kez okunur. Büyük dosya değişmedikçe yeniden okunmaz.
  kayit.sonuc = yedekTabloSayilari(yol, sifre, boyut).then((sayilar) => {
    const eksik_tablolar = ['ilaclar', 'kullanicilar', 'satislar', 'musteriler'].filter((x) => !(x in sayilar));
    if (!iscideMi(yol, boyut)) kayit.bitis = performance.now() + YEDEK_DOGRULAMA_TTL_MS;
    return { eksik_tablolar, kayit_sayisi: Object.values(sayilar).reduce((a, n) => a + n, 0), gecerli: eksik_tablolar.length === 0 };
  }).catch((err) => {
    if (yedekDogrulama === kayit) yedekDogrulama = undefined;
    throw err;
  });
  yedekDogrulama = kimlik ? kayit : undefined;
  return kayit.sonuc;
}

// En yeni yedek bozuksa ya da geri yükleme testinden geçmediyse sağlam sayılmaz; tarih bir öncekinindir.
function sonSaglamYedek(liste, sonuc) {
  const test = sonuc.son_geri_yukleme_testi;
  const bozuk = new Set([sonuc.gecerli === false ? liste[0]?.dosya : null, test?.basarili === false ? test.dosya : null]);
  return liste.find((y) => !bozuk.has(y.dosya))?.tarih || null;
}

// Son otomatik yedegin saglik durumunu guncel ayarlar ve disk bilgisiyle olusturur.
async function yedekSaglik() {
  let liste;
  try {
    liste = otomatikYedekleriListele();
  } catch {
    liste = [];
  }
  const son = liste[0] || null;
  const sonuc = { otomatik_acik: process.env.ECZANEM_OTOMATIK_YEDEK !== '0', yedek_sayisi: liste.length, son, yas_saat: null, gecerli: null, kayit_sayisi: null, eksik_tablolar: [], hata: null, bos_alan_bayt: null };
  try {
    const h = JSON.parse(ayarOku('son_yedek_hatasi') || 'null');
    if (h) sonuc.hata = h;
  } catch {
    /* yok */
  }
  if (son) {
    sonuc.yas_saat = Math.floor((Date.now() - new Date(son.tarih).getTime()) / SAAT);
    const yol = yedekDosyaYolu(son.dosya);
    try {
      const dogrulama = await yedekButunlugu(yol);
      Object.assign(sonuc, dogrulama, { eksik_tablolar: [...dogrulama.eksik_tablolar] });
    } catch (err) {
      // Meşgul ya da kapanan işçi yedeğin bozuk olduğu anlamına gelmez; durum bilinmiyor kalır
      if (!/^AGIR_IS_/.test(err.code || '')) sonuc.gecerli = false;
      sonuc.dogrulama_hatasi = `Yedek dosyası okunamadı (${err.message})`;
    }
    try {
      const st = fs.statfsSync(path.dirname(yol));
      sonuc.bos_alan_bayt = st.bavail * st.bsize;
    } catch {
      /* desteklenmiyor */
    }
  } else yedekDogrulama = undefined;
  sonuc.yerel_sifreli = yerelYedekSifreliMi();
  sonuc.disk_sifreli = require('./diskSifreleme').diskSifreliMi();
  sonuc.son_geri_yukleme_testi = sonYedekDogrulama();
  const b = bulut.disaAcik(bulut.ayarlar());
  sonuc.bulut = { aktif: Boolean(b.aktif && b.klasor), son: b.son || null };
  // Son yedeğin ve bulut kopyasının dışında kalan belge ve fatura asılları
  sonuc.eksik_dosya = son ? sonYedekEksigi() : null;
  sonuc.bulut_eksik_dosya = (sonuc.bulut.aktif && b.son?.durum === 'tamam' && b.son.eksik) || null;
  sonuc.son_saglam = sonSaglamYedek(liste, sonuc);
  const saglamYas = sonuc.son_saglam ? (Date.now() - Date.parse(sonuc.son_saglam)) / SAAT : Infinity;
  // Günlük yedek alınamıyor: hata var ve bir günden uzun süredir sağlam yedek yok. Üç gün beklenmeden ana sayfada söylenir.
  sonuc.alinamiyor = Boolean(sonuc.hata) && saglamYas > 26;
  const bulutHatali = sonuc.bulut.aktif && b.son?.durum === 'hata';
  // Genel durum: iyi / uyari / kritik
  sonuc.durum = !sonuc.otomatik_acik || !son || sonuc.gecerli === false || sonuc.son_geri_yukleme_testi?.basarili === false || sonuc.yas_saat > 72 || sonuc.alinamiyor ? 'kritik' : sonuc.yas_saat > 26 || sonuc.hata || sonuc.eksik_dosya || sonuc.bulut_eksik_dosya || !sonuc.bulut.aktif || bulutHatali || !sonuc.yerel_sifreli ? 'uyari' : 'iyi';
  return sonuc;
}

async function kontroller() {
  const e = eArsiv.ayarlar();
  const varsayilanSifreli = db
    .prepare('SELECT kullanici_adi, sifre_salt, sifre_hash FROM kullanicilar WHERE aktif = 1')
    .all()
    .filter((u) => VARSAYILAN_SIFRELER[u.kullanici_adi] && (() => {
      try {
        return verifyPassword(VARSAYILAN_SIFRELER[u.kullanici_adi], u.sifre_salt, u.sifre_hash);
      } catch {
        return false;
      }
    })())
    .map((u) => u.kullanici_adi);
  const ilac = sayi('SELECT COUNT(*) AS n FROM ilaclar');
  const rehber = sayi('SELECT COUNT(*) AS n FROM urun_rehberi');
  const ys = await yedekSaglik();
  const ayarUyarilari = require('./ayarDenetimi').denetle();
  return [
    { k: 'eczane', ad: 'Eczane bilgileri', aciklama: 'Ünvan, VKN ve adres (fatura ve fişlerde kullanılır)', tamam: Boolean(e.unvan && e.vkn), hedef: 'e-arsiv' },
    { k: 'sifre', ad: 'Varsayılan şifreler değiştirildi', aciklama: varsayilanSifreli.length ? `Hâlâ varsayılan şifreyle girilebilen hesap: ${varsayilanSifreli.join(', ')}` : 'Tüm hesaplar kendi şifresini kullanıyor', tamam: !varsayilanSifreli.length, hedef: 'kullanicilar' },
    { k: 'kullanici', ad: 'Çalışan hesapları', aciklama: 'Eczacı ve kasiyerler için ayrı hesap açın (yetkiler ve işlem kaydı için)', tamam: sayi('SELECT COUNT(*) AS n FROM kullanicilar WHERE aktif = 1') >= 2, hedef: 'kullanicilar' },
    { k: 'veri', ad: 'Ürün kataloğu ve stok', aciklama: ilac >= 50 ? `${ilac} ürün kayıtlı` : 'Eski programdan ya da Excel listesinden ürün, stok, müşteri ve tedarikçileri aktarın', tamam: ilac >= 50, hedef: 'veri-tasima' },
    { k: 'titck', ad: 'TİTCK ilaç listesi', aciklama: 'Barkoddan ürün bilgisi, ATC, eşdeğer ve pasif ürün uyarıları için', tamam: sayi('SELECT COUNT(*) AS n FROM titck_ilaclar') > 0, hedef: 'ilac-karti' },
    { k: 'yedek', ad: 'Otomatik yedek çalışıyor', aciklama: ys.son ? `Son yedek ${ys.yas_saat} saat önce${ys.gecerli === false ? ' — dosya bozuk!' : ''}` : 'Henüz yedek alınmadı', tamam: ys.otomatik_acik && Boolean(ys.son) && ys.yas_saat <= 26 && ys.gecerli !== false, hedef: 'yedekleme' },
    { k: 'bulut', ad: 'Bulut yedeği (OneDrive / Google Drive)', aciklama: 'Bilgisayar bozulsa da veriler kaybolmasın; yedekler şifreli kopyalanır', tamam: ys.bulut.aktif, hedef: 'yedekleme' },
    { k: 'ayar', ad: 'Sunucu ayarları', aciklama: ayarUyarilari.length ? ayarUyarilari.join(' · ') : 'Ayar dosyasında (.env) yanlış yazılmış ad ya da geçersiz değer yok', tamam: ayarUyarilari.length === 0, hedef: 'sistem' },
    { k: 'yz', ad: 'Yapay zeka bağlantısı', aciklama: 'Asistan, fatura okuma ve ürün bilgileri için (isteğe bağlı)', tamam: asistanEtkinMi(), hedef: 'sistem', istege_bagli: true },
    { k: 'rehber', ad: 'Ürün kullanım bilgileri', aciklama: rehber ? `${rehber} ürünün bilgisi hazır` : 'Kasada öneri ve hasta notu için en çok satanların bilgisini hazırlayın (isteğe bağlı)', tamam: rehber >= Math.min(20, ilac), hedef: 'sistem', istege_bagli: true }
  ];
}

module.exports = { kontroller, yedekSaglik };
