// Ortam ayarlarinin denetimi: yazim hatasi olan ad, gecersiz deger ve yarim birakilmis ayar ciftleri
// acilista gunluge ve Sistem > Kurulum listesine yazilir. Uyarilarda yalnizca ayar ADI gecer, deger gecmez.

const acKapa = (v) => v === '0' || v === '1';
const tamSayi = (en, enCok) => (v) => /^-?\d+$/.test(v) && Number(v) >= en && Number(v) <= enCok;
const port = tamSayi(1, 65535);
const herhangi = () => true;

// Bilinen ayarlar. gizli: deger sifre/anahtar; ornek: web/.env.example dosyasinda yer alir
const AYARLAR = {
  PORT: { denet: port, beklenen: '1-65535 arası sayı', ornek: true },
  HTTPS_PORT: { denet: port, beklenen: '1-65535 arası sayı', ornek: true },
  ECZAM_HTTPS: { denet: acKapa, beklenen: '0 ya da 1', ornek: true },
  ECZAM_HTTP_YONLENDIR: { denet: acKapa, beklenen: '0 ya da 1', ornek: true },
  ECZAM_TLS_CERT: { denet: herhangi, ornek: true },
  ECZAM_TLS_KEY: { denet: herhangi, ornek: true },
  ECZAM_TLS_KLASORU: { denet: herhangi, ornek: true },
  COOKIE_SECURE: { denet: acKapa, beklenen: '0 ya da 1', ornek: true },
  TRUST_PROXY: { denet: acKapa, beklenen: '0 ya da 1', ornek: true },
  SESSION_SECRET: { denet: (v) => v.length >= 16, beklenen: 'en az 16 karakter', gizli: true, ornek: true },
  ECZANEM_DB_PATH: { denet: herhangi, ornek: true },
  ECZANEM_SAAT_FARKI: { denet: tamSayi(-12, 14), beklenen: '-12 ile 14 arası tam sayı', ornek: true },
  ECZANEM_OTOMATIK_YEDEK: { denet: acKapa, beklenen: '0 ya da 1', ornek: true },
  ECZANEM_YEDEK_DIZINI: { denet: herhangi, ornek: true },
  ECZANEM_YEDEK_SAKLA: { denet: tamSayi(1, 3650), beklenen: '1-3650 arası tam sayı', ornek: true },
  ECZAM_YEDEK_SIFRESI: { denet: (v) => v.length >= 8, beklenen: 'en az 8 karakter', gizli: true, ornek: true },
  ECZAM_TOTP_YEDEK_ANAHTARI: { denet: (v) => v.length >= 16, beklenen: 'en az 16 karakter', gizli: true, ornek: true },
  ECZANEM_KAYIT_SAKLAMA_GUN: { denet: tamSayi(0, 36500), beklenen: '0 ya da daha büyük tam sayı', ornek: true },
  ECZANEM_HATA_GUNLUGU: { denet: herhangi, ornek: true },
  ECZANEM_GUN_SONU: { denet: acKapa, beklenen: '0 ya da 1', ornek: true },
  ECZANEM_GIZLILIK_EPOSTA: { denet: (v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), beklenen: 'e-posta adresi', ornek: true },
  ECZAM_BELGE_DIZINI: { denet: herhangi, ornek: true },
  ECZAM_FATURA_KLASORU: { denet: herhangi, ornek: true },
  ECZAM_FATURA_OZGUN_DIZINI: { denet: herhangi },
  ECZAM_FATURA_KUYRUK_DIZINI: { denet: herhangi },
  ECZAM_FATURA_KUYRUK_ESZAMANLI: { denet: tamSayi(1, 4), beklenen: '1-4 arası tam sayı' },
  ECZAM_FATURA_KUYRUK_KOTA_MB: { denet: tamSayi(10, 100000), beklenen: '10-100000 arası tam sayı' },
  ECZAM_GORSEL_KLASORU: { denet: herhangi, ornek: true },
  ECZAM_TARAMA_KOKLERI: { denet: herhangi, ornek: true },
  MEDULA_KULLANICI: { denet: herhangi, ornek: true },
  MEDULA_SIFRE: { denet: herhangi, gizli: true, ornek: true },
  ITS_KULLANICI: { denet: herhangi, ornek: true },
  ITS_SIFRE: { denet: herhangi, gizli: true, ornek: true },
  SMTP_HOST: { denet: herhangi, ornek: true },
  SMTP_PORT: { denet: port, beklenen: '1-65535 arası sayı', ornek: true },
  SMTP_SECURE: { denet: (v) => v === 'true' || v === 'false', beklenen: 'true ya da false', ornek: true },
  SMTP_USER: { denet: herhangi, ornek: true },
  SMTP_PASS: { denet: herhangi, gizli: true, ornek: true },
  SMTP_FROM: { denet: herhangi, ornek: true },
  ECZAM_EPOSTA_SIFRE: { denet: herhangi, gizli: true, ornek: true },
  SMS_SAGLAYICI: { denet: (v) => ['netgsm', 'webhook'].includes(v.toLowerCase()), beklenen: 'netgsm ya da webhook', ornek: true },
  NETGSM_KULLANICI: { denet: herhangi, ornek: true },
  NETGSM_SIFRE: { denet: herhangi, gizli: true, ornek: true },
  NETGSM_BASLIK: { denet: (v) => v.length >= 3 && v.length <= 11, beklenen: '3-11 karakter', ornek: true },
  NETGSM_YONTEM: { denet: (v) => ['rest', 'get'].includes(v.toLowerCase()), beklenen: 'rest ya da get', ornek: true },
  SMS_WEBHOOK_URL: { denet: (v) => /^https:\/\//.test(v), beklenen: 'https:// ile başlayan adres', ornek: true },
  SMS_WEBHOOK_TOKEN: { denet: herhangi, gizli: true, ornek: true },
  ANTHROPIC_API_KEY: { denet: herhangi, gizli: true, ornek: true },
  ANTHROPIC_AUTH_TOKEN: { denet: herhangi, gizli: true },
  OPENAI_API_KEY: { denet: herhangi, gizli: true, ornek: true },
  ECZAM_AI_MODEL: { denet: herhangi, ornek: true },
  ECZAM_OPENAI_MODEL: { denet: herhangi, ornek: true },
  ECZAM_AI_ANAHTAR_DOSYASI: { denet: herhangi, ornek: true },
  ECZAM_DEPO_AYAR_ANAHTARI: { denet: (v) => v.length >= 32, beklenen: 'en az 32 karakter', gizli: true, ornek: true },
  ECZAM_APNS_KEY_ID: { denet: herhangi },
  ECZAM_APNS_TEAM_ID: { denet: herhangi },
  ECZAM_APNS_PRIVATE_KEY: { denet: herhangi, gizli: true },
  ECZAM_APNS_TOPIC: { denet: herhangi },
  ECZAM_APNS_SANDBOX: { denet: acKapa, beklenen: '0 ya da 1' },
  ECZAM_FCM_SERVICE_ACCOUNT: { denet: (v) => Boolean(require('./fcm').hesapCoz(v)), beklenen: 'hizmet hesabı JSON metni (tek satır)', gizli: true },
  ECZAM_FCM_SERVICE_ACCOUNT_FILE: { denet: herhangi },
  ECZAM_BULUT: { denet: acKapa, beklenen: '0 ya da 1' },
  ECZAM_DEMO: { denet: acKapa, beklenen: '0 ya da 1' },
  ECZAM_TITCK_OTOMATIK: { denet: acKapa, beklenen: '0 ya da 1' },
  ECZAM_ORNEK_VERI: { denet: acKapa, beklenen: '0 ya da 1' },
  // 0: panel özeti gölge satış özeti yerine ham defterden hesaplanır (server/satisOzeti.js)
  ECZAM_SATIS_OZETI: { denet: acKapa, beklenen: '0 ya da 1' },
  // 0: veritabanı bakımı (WAL denetimi, optimize, gece boş alan bakımı) zamanlanmaz (server/db.js)
  ECZAM_VT_BAKIMI: { denet: acKapa, beklenen: '0 ya da 1' },
  ECZANEM_RAF_ETIKETI: { denet: acKapa, beklenen: '0 ya da 1' },
  ECZANEM_RAF_STOK_KARSILASTIRMA: { denet: acKapa, beklenen: '0 ya da 1' },
  ECZANEM_RAF_YANLIS_RAF_UYARISI: { denet: acKapa, beklenen: '0 ya da 1' },
  ECZANEM_SKT_FARK_ANALIZI: { denet: acKapa, beklenen: '0 ya da 1' },
  ECZAM_DEMO_KULLANICI: { denet: herhangi },
  ECZAM_DEMO_SIFRE: { denet: herhangi, gizli: true },
  ECZAM_ADMIN_SIFRE: { denet: herhangi, gizli: true },
  // Ağır okuma işçisi: is (iş başına), 1 ya da 2 kalıcı işçi
  ECZAM_AGIR_ISCI_KIP: { denet: (v) => ['is', '1', '2'].includes(v), beklenen: 'is, 1 ya da 2' },
  // Kod disinda (test, kurulum betigi, barindirma) kullanilanlar
  ECZAM_CHROMIUM_PATH: { denet: herhangi },
  ECZAM_CHROMIUM: { denet: herhangi },
  ECZAM_KLASOR: { denet: herhangi }
};

// Birlikte verilmesi gereken ayarlar: biri varsa digerleri de olmali
const TAKIMLAR = [
  ['MEDULA_KULLANICI', 'MEDULA_SIFRE'],
  ['ITS_KULLANICI', 'ITS_SIFRE'],
  ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'],
  ['ECZAM_TLS_CERT', 'ECZAM_TLS_KEY'],
  ['ECZAM_APNS_KEY_ID', 'ECZAM_APNS_TEAM_ID', 'ECZAM_APNS_PRIVATE_KEY']
];
const SUBEYE_OZEL = /^(MEDULA|ITS)_(KULLANICI|SIFRE)_(\d+)$/;
const SERBEST = /^ECZAM_(?:DEPO_KIMLIK_[A-Z0-9_]+|EPOSTA_SIFRE_\d+)$/;
const BIZIM = /^(ECZAM_|ECZANEM_|MEDULA_|ITS_|SMTP_|SMS_|NETGSM_)/;

function denetle(ortam = process.env) {
  const uyarilar = [];
  const dolu = (ad) => ortam[ad] !== undefined && String(ortam[ad]).trim() !== '';
  for (const ad of Object.keys(ortam)) {
    if (!dolu(ad)) continue;
    const tanim = AYARLAR[ad];
    if (tanim) {
      if (!tanim.denet(String(ortam[ad]).trim())) uyarilar.push(`${ad} değeri geçersiz (beklenen: ${tanim.beklenen}); varsayılan kullanılır ya da ayar çalışmaz`);
    } else if (BIZIM.test(ad) && !SUBEYE_OZEL.test(ad) && !SERBEST.test(ad)) {
      uyarilar.push(`${ad} tanınmayan bir ayar; yazım hatası olabilir`);
    }
  }
  for (const takim of TAKIMLAR) {
    const var_ = takim.filter(dolu);
    if (var_.length && var_.length < takim.length) uyarilar.push(`${var_.join(', ')} verilmiş ama ${takim.filter((a) => !dolu(a)).join(', ')} eksik`);
  }
  // Subeye ozel hesaplar da cift olmali
  const subeler = new Map();
  for (const ad of Object.keys(ortam)) {
    const m = SUBEYE_OZEL.exec(ad);
    if (m && dolu(ad)) subeler.set(`${m[1]}_${m[3]}`, [...(subeler.get(`${m[1]}_${m[3]}`) || []), m[2]]);
  }
  for (const [anahtar, alanlar] of subeler) {
    if (alanlar.length < 2) {
      const [servis, sube] = anahtar.split('_');
      uyarilar.push(`${servis}_${alanlar[0]}_${sube} verilmiş ama ${servis}_${alanlar[0] === 'KULLANICI' ? 'SIFRE' : 'KULLANICI'}_${sube} eksik`);
    }
  }
  if (String(ortam.SMS_SAGLAYICI || '').toLowerCase() === 'netgsm') {
    const eksik = ['NETGSM_KULLANICI', 'NETGSM_SIFRE', 'NETGSM_BASLIK'].filter((a) => !dolu(a));
    if (eksik.length) uyarilar.push(`SMS_SAGLAYICI=netgsm için ${eksik.join(', ')} eksik`);
  }
  if (String(ortam.SMS_SAGLAYICI || '').toLowerCase() === 'webhook' && !dolu('SMS_WEBHOOK_URL')) uyarilar.push('SMS_SAGLAYICI=webhook için SMS_WEBHOOK_URL eksik');
  return uyarilar;
}

const nesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const EN_YUKSEK_KASA_TUTARI = 1e9;
const VARSAYILAN_KASA_CIKIS_LIMITI = 500;
const kasaCikisLimitiMi = (v) => Number.isFinite(v) && v >= 0 && v <= EN_YUKSEK_KASA_TUTARI;

function isletmeAyariniCoz(ham) {
  const kayitli = require('./ayarJson').nesneOku(ham);
  const limit = kayitli.kasiyer_indirim_limiti;
  return {
    kasiyer_indirim_limiti: Number.isFinite(limit) && limit >= 0 && limit <= 100 ? limit : 10,
    kor_kapanis: kayitli.kor_kapanis === true,
    // Bir kasiyerin bir gunde elle yazabilecegi kasa cikisi toplami (TL); 0: hic yazamaz
    kasiyer_kasa_cikis_limiti: kasaCikisLimitiMi(kayitli.kasiyer_kasa_cikis_limiti) ? kayitli.kasiyer_kasa_cikis_limiti : VARSAYILAN_KASA_CIKIS_LIMITI
  };
}

// Yalnızca taşınabilir, kişisel veri içermeyen veritabanı ayarları.
const AKTARILABILIR_AYARLAR = Object.freeze({
  // Eski surumlerin ayar dosyasinda kasa cikis siniri yoktur
  isletme_ayarlari: (v) => nesneMi(v) && Object.keys(v).length === (Object.hasOwn(v, 'kasiyer_kasa_cikis_limiti') ? 3 : 2) &&
    (!Object.hasOwn(v, 'kasiyer_kasa_cikis_limiti') || kasaCikisLimitiMi(v.kasiyer_kasa_cikis_limiti)) &&
    typeof v.kor_kapanis === 'boolean' && Number.isFinite(v.kasiyer_indirim_limiti) &&
    v.kasiyer_indirim_limiti >= 0 && v.kasiyer_indirim_limiti <= 100,
  yedek_belgeler_dahil: (v) => typeof v === 'boolean'
});

function aktarimAyarlariGecerliMi(ayarlar) {
  return nesneMi(ayarlar) && Object.entries(ayarlar).every(([anahtar, deger]) =>
    Object.hasOwn(AKTARILABILIR_AYARLAR, anahtar) && AKTARILABILIR_AYARLAR[anahtar](deger));
}

module.exports = { AYARLAR, denetle, AKTARILABILIR_AYARLAR, aktarimAyarlariGecerliMi, isletmeAyariniCoz, EN_YUKSEK_KASA_TUTARI, VARSAYILAN_KASA_CIKIS_LIMITI, kasaCikisLimitiMi };
