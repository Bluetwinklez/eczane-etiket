const { db, ayarIstekBaglami } = require('./db');

// Veri degistiren her API istegini (POST/PUT/DELETE) "kim, neyi, ne zaman,
// sonuc ne oldu" olarak kaydeder. Basarisiz istekler de kaydedilir;
// yetkisiz deneme izlerini gormek icin onemlidir.
const DEGISTIREN_YONTEMLER = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const GIZLI_ALANLAR = new Set(['sifre', 'mevcut_sifre', 'yeni_sifre', 'sifre_hash', 'sifre_salt', 'anahtar']);
const MAKS_DETAY = 1000;

// Kişisel veri işlem kaydına hiç girmez: aşağıdaki alan adları, gövdenin neresinde olursa olsun, '***' yazılır.
// Kimlikler (musteri_id gibi) ve diğer alanlar durur; kayıtta ne yapıldığı görülür.
const KISISEL_ALANLAR = new Set([
  'tc', 'tckn', 'tc_no', 'hasta_tc', 'ad_soyad', 'musteri_adi', 'hasta_adi', 'alici_adi', 'doktor_adi', 'taraf', 'tanik', 'yetkili',
  'telefon', 'gsm', 'email', 'eposta', 'adres', 'adres2', 'dogum_tarihi', 'saglik_notu', 'gebelik_durumu',
  // Dosya içeriği ve okunan belge metni bütün kişisel alanları taşıyabilir
  'dosya_base64', 'icerik', 'ocr_metin'
]);
// Bu adlar altındaki her yazı kişiye aittir (ör. e-Arşiv alici nesnesi)
const KISI_NESNELERI = new Set(['alici', 'hasta', 'musteri', 'doktor']);
// Müşteri adı taşıyabilen serbest metin. Yalnız ürün, stok ve tedarik işlemlerinde kayıtta kalır.
const SERBEST_METIN = new Set([
  'aciklama', 'notlar', 'not', 'not_metni', 'neden', 'gerekce', 'mesaj', 'metin', 'etiket', 'etiketler', 'baslik', 'sikayetler',
  'itiraz_notu', 'iptal_gerekce', 'iade_nedeni', 'fiyat_farki_notu'
]);
const URUN_KAYNAKLARI = new Set([
  'ilaclar', 'faturalar', 'mal-kabul', 'siparisler', 'sayimlar', 'raf-sayim', 'tedarikciler', 'transferler', 'depo-iade', 'kalite'
]);
const EN_DERIN = 20;

function maskele(deger, { serbest, adi }, kisi = false, derinlik = 0) {
  if (deger === null || typeof deger !== 'object') return kisi && typeof deger === 'string' && deger ? '***' : deger;
  if (derinlik >= EN_DERIN) return '***';
  if (Array.isArray(deger)) return deger.map((v) => maskele(v, { serbest, adi }, kisi, derinlik + 1));
  return Object.fromEntries(Object.entries(deger).map(([k, v]) => {
    const gizli = GIZLI_ALANLAR.has(k) || KISISEL_ALANLAR.has(k) || (serbest && SERBEST_METIN.has(k)) || (adi && k === 'ad');
    if (gizli && v !== null && v !== '') return [k, '***'];
    if (kisi && (k === 'id' || k.endsWith('_id'))) return [k, v];
    return [k, maskele(v, { serbest, adi }, kisi || KISI_NESNELERI.has(k), derinlik + 1)];
  }));
}

// Reddedilen ayar isteklerinde de ham gövde kayda alınmaz.
const AYAR_YOLLARI = [
  /^\/api\/(?:ayarlar|sistem\/ayarlar)(?:\/|$)/i,
  /^\/api\/(?:gun-sonu|aylik-rapor|okc|recete-kontrol|kamu\/(?:medula|its))\/ayar\/?$/i,
  /^\/api\/(?:sistem\/(?:https|iki-adim-politikasi)|belgeler\/yedek-ayari|yedekleme\/bulut|e-arsiv\/ayarlar|musteriler\/(?:sadakat\/ayarlar|kvkk\/saklama))\/?$/i,
  /^\/api\/(?:sgk-donem\/[^/]+\/alici|siparisler\/depolar\/[^/]+\/ayar|faturalar\/(?:klasor|eposta(?:\/dene)?|depo\/[^/]+))\/?$/i
];
const EKRAN_ANAHTAR_YOLU = /^\/api\/musteri-ekrani\/anahtar\/?$/i;
const YEDEK_AKTARIM_YOLU = /^\/api\/yedekleme\/import(?:-dosya|-sunucu)?(?:[/?]|$)/i;

function detayOzetle(yol, body) {
  if (AYAR_YOLLARI.some((kalip) => kalip.test(yol.split('?')[0]))) return null;
  // SGK alacak defteri: Medula sayfası gövdeye girer; değişiklik geçmişi defterin kendi tablosundadır
  if (yol.startsWith('/api/sgk-alacak')) return null;
  if (yol.startsWith("/api/medula-kopru") || yol.startsWith("/api/recete-oku")) return null;
  if (yol.startsWith('/api/belgeler')) return null;
  if (!body || typeof body !== 'object' || /^\/api\/bildirim-cihazlari(?:[/?]|$)/i.test(yol)) return null;
  if (/^\/api\/(musteriler(?!\/kvkk)|takip)(?:[/?]|$)/i.test(yol)) return null;
  if (/^\/api\/hatirlatmalar(?:[/?]|$)/i.test(yol)) return null;
  // Yedek geri yukleme govdesi tum veritabanini icerir; sadece ozet tutulur.
  if (YEDEK_AKTARIM_YOLU.test(yol)) {
    // Bos tablolar yazilmaz; tablo sayisi arttikca ozet sismesin.
    const tablolar = body.tablolar && typeof body.tablolar === 'object' ? body.tablolar : {};
    const sayilar = Object.entries(tablolar).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0]);
    const metin = JSON.stringify({
      tablo_sayisi: sayilar.length,
      toplam_kayit: sayilar.reduce((t, [, n]) => t + n, 0),
      tablolar: Object.fromEntries(sayilar.filter(([, n]) => n > 0))
    });
    return metin.length > MAKS_DETAY ? metin.slice(0, MAKS_DETAY) + '…' : metin;
  }
  // Ham dosya gövdesi (bayt dizisi) kayda yazılmaz: içindeki adlar sayı olarak da olsa saklanmasın
  if (Buffer.isBuffer(body)) return null;
  // Kâğıt reçete bölümü (yaş karşılaştırması için doğum tarihi de taşır) kayda hiç girmez
  if (yol.startsWith('/api/recete-kontrol') && body.kagit) body = { ...body, kagit: '***' };
  // Gizleme kesmeden önce yapılır: uzun gövdede ad yarım kalarak kayda girmesin
  const kaynak = String(kaynakVeKayit(yol).kaynak || '').toLowerCase();
  // Ortak hesap adı çoğunlukla aile adıdır
  const temiz = maskele(body, { serbest: !URUN_KAYNAKLARI.has(kaynak), adi: kaynak === 'musteri-gruplari' });
  if (/^\/api\/auth\//i.test(yol) && temiz.kod !== undefined) temiz.kod = '***';
  const metin = JSON.stringify(temiz);
  return metin.length > MAKS_DETAY ? metin.slice(0, MAKS_DETAY) + '…' : metin;
}

function kaynakVeKayit(yol) {
  // /api/ilaclar/5/stok -> kaynak: ilaclar, kayit_id: 5
  const parcalar = yol.split('?')[0].split('/').filter(Boolean);
  const kaynak = parcalar[1] || null;
  const aday = kaynak === 'musteriler' && parcalar[2] === 'kvkk' ? parcalar[3] : parcalar[2];
  const kayitId = aday && /^\d+$/.test(aday) ? aday : null;
  return { kaynak, kayitId };
}


function islemKaydiMiddleware(req, res, next) {
  const yol = req.originalUrl;
  const baglam = { req, ayarYazildi: false };
  if (EKRAN_ANAHTAR_YOLU.test(yol.split('?')[0])) return ayarIstekBaglami.run(baglam, next);
  if (!DEGISTIREN_YONTEMLER.has(req.method)) return next();
  // Musteri ekrani her sepet degisiminde durum gonderir; veri degistirmez, kayda girmez
  if (req.originalUrl.startsWith('/api/musteri-ekrani')) return next();
  // "Ekran acik" sinyali (dakikada bir) veri degistirmez; kaydi doldurmasin
  if (/^\/api\/sistem\/guncelleme\/etkinlik\/?(?:\?|$)/i.test(yol)) return next();
  // Yapay zeka sohbeti veri degistirmez; soru metinleri islem kaydinda tutulmaz
  // (anahtar baglama/kaldirma islemleri ise kayda girer; anahtarin kendisi *** olarak gizlenir)
  if (/^\/api\/asistan\/?(?:\?|$)/i.test(yol)) return next();

  // Statements must belong to the current private demo database.
  const insert = db.prepare(
    `INSERT INTO islem_kayitlari
     (kullanici_id, kullanici_adi, sube_id, yontem, yol, kaynak, kayit_id, durum_kodu, detay, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const kullaniciBul = db.prepare('SELECT id, kullanici_adi, sube_id FROM kullanicilar WHERE id = ?');
  // Detay, route govdeyi degistirmeden once alinir.
  const asistanAraci = /^\/api\/asistan\/(calistir|onayla|vazgec)\/?(?:\?|$)/i.test(yol);
  const detay = asistanAraci ? null : detayOzetle(yol, req.body);
  const girisDenemesiKullanici = yol.startsWith('/api/auth/login') && req.body && typeof req.body.kullanici_adi === 'string' ? req.body.kullanici_adi.slice(0, 100) : null;
  // Cikis istegi oturumu yok eder; kullaniciyi istek basinda yakala.
  const baslangicKullaniciId = req.session ? req.session.userId : null;

  res.on('finish', () => {
    try {
      let kullanici = req.user || null;
      const oturumKullaniciId = (req.session && req.session.userId) || baslangicKullaniciId;
      if (!kullanici && oturumKullaniciId) kullanici = kullaniciBul.get(oturumKullaniciId) || null;
      const { kaynak, kayitId } = kaynakVeKayit(yol);
      const kayitDetayi = baglam.ayarYazildi && !YEDEK_AKTARIM_YOLU.test(yol) ? null : detay;
      insert.run(
        kullanici ? kullanici.id : null,
        kullanici ? kullanici.kullanici_adi : girisDenemesiKullanici || null,
        kullanici ? kullanici.sube_id : null,
        req.method,
        yol.split('?')[0].slice(0, 300),
        kaynak,
        kayitId,
        res.statusCode,
        kayitDetayi,
        req.ip
      );
    } catch (err) {
      // Kayit hatasi asil istegi etkilememeli
      console.error('Islem kaydi yazilamadi:', err.message);
    }
  });

  ayarIstekBaglami.run(baglam, next);
}

// Eski islem kayitlarini siler (varsayilan 365 gun; ECZANEM_KAYIT_SAKLAMA_GUN ile degisir, 0 = hic silme)
function saklamaGunu() {
  const n = Number(process.env.ECZANEM_KAYIT_SAKLAMA_GUN ?? 365);
  return Number.isInteger(n) && n >= 0 ? n : 365;
}
function eskiKayitlariSil(gun = saklamaGunu()) {
  if (!gun) return 0;
  return Number(db.prepare("DELETE FROM islem_kayitlari WHERE tarih < datetime('now', ?)").run(`-${gun} days`).changes);
}
function kayitTemizligiBaslat() {
  try {
    eskiKayitlariSil();
  } catch (err) {
    console.error('Islem kaydi temizligi', err.message);
  }
  setInterval(() => {
    try {
      eskiKayitlariSil();
    } catch (err) {
      console.error('Islem kaydi temizligi', err.message);
    }
  }, 24 * 60 * 60 * 1000).unref();
}

module.exports = { islemKaydiMiddleware, detayOzetle, kaynakVeKayit, eskiKayitlariSil, kayitTemizligiBaslat };
