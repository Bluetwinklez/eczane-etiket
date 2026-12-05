// Ilk kurulum kontrol listesi ve yedek saglik kontrolu (yonetici paneli).
const fs = require('fs');
const path = require('path');
const { db, ayarOku, verifyPassword } = require('./db');
const { otomatikYedekleriListele, yedekDosyaYolu, sonYedekDogrulama, yerelYedekOku, yerelYedekSifreliMi } = require('./yedek');
const eArsiv = require('./eArsiv');
const bulut = require('./bulutYedek');
const { asistanEtkinMi } = require('./asistan');

const SAAT = 3600 * 1000;
const VARSAYILAN_SIFRELER = { admin: 'admin123', eczaci: 'eczaci123', kasiyer: 'kasiyer123' };

function sayi(sql, ...p) {
  try {
    return db.prepare(sql).get(...p).n;
  } catch {
    return 0;
  }
}

// Son otomatik yedek dosyasini acip butunlugunu dogrular
function yedekSaglik() {
  let liste = [];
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
    try {
      const v = yerelYedekOku(yedekDosyaYolu(son.dosya));
      const t = v && v.tablolar;
      if (!t || typeof t !== 'object') throw new Error('tablolar yok');
      // Yedek, alindigi surumdeki tablolari icerir; temel tablolar mutlaka olmali
      sonuc.eksik_tablolar = ['ilaclar', 'kullanicilar', 'satislar', 'musteriler'].filter((x) => !Array.isArray(t[x]));
      sonuc.kayit_sayisi = Object.values(t).reduce((a, x) => a + (Array.isArray(x) ? x.length : 0), 0);
      sonuc.gecerli = sonuc.eksik_tablolar.length === 0;
    } catch (err) {
      sonuc.gecerli = false;
      sonuc.dogrulama_hatasi = `Yedek dosyası okunamadı (${err.message})`;
    }
    try {
      const st = fs.statfsSync(path.dirname(yedekDosyaYolu(son.dosya)));
      sonuc.bos_alan_bayt = st.bavail * st.bsize;
    } catch {
      /* desteklenmiyor */
    }
  }
  sonuc.yerel_sifreli = yerelYedekSifreliMi();
  sonuc.disk_sifreli = require('./diskSifreleme').diskSifreliMi();
  sonuc.son_geri_yukleme_testi = sonYedekDogrulama();
  const b = bulut.disaAcik(bulut.ayarlar());
  sonuc.bulut = { aktif: Boolean(b.aktif && b.klasor), son: b.son || null };
  // Genel durum: iyi / uyari / kritik
  sonuc.durum = !sonuc.otomatik_acik || !son || sonuc.gecerli === false || sonuc.son_geri_yukleme_testi?.basarili === false || sonuc.yas_saat > 72 ? 'kritik' : sonuc.yas_saat > 26 || sonuc.hata || !sonuc.bulut.aktif || !sonuc.yerel_sifreli ? 'uyari' : 'iyi';
  return sonuc;
}

function kontroller() {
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
  const ys = yedekSaglik();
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
