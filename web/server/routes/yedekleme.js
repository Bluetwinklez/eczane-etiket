const express = require('express');
const { YedekHatasi, yedekDogrula, yedekSurumuDenetle, sonYedekDogrulama, sonYedekEksigi, yedekTestiKaydetIscide, geriYukle, disaAktar, gunlukYedekAl, otomatikYedekAyari, yerelYedekSifreliMi, otomatikYedekleriListele, yedekDosyaYolu } = require('../yedek');
const agirIs = require('../agirIs');
const { tutarOku } = require('../girdi');
const B = require('../bulutYedek');
const Y = require('../yerelKaynak');
const A = require('../yedekAkisi');
const { bakimBasladi } = require('../yazmaKilidi');
const path = require('path');
const fs = require('fs');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');

const router = express.Router();



void A.geciciKalintilariSil();

router.get('/export', async (req, res) => {
  const damga = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const sifre = process.env.ECZAM_YEDEK_SIFRESI;
  const uzanti = sifre ? '.eczam' : '.json';
  res.set('Cache-Control', 'no-store');
  const dizin = await mkdtemp(path.join(tmpdir(), 'eczam-yedek-export-'));
  try {
    const { yol, eksik } = await disaAktar(path.join(dizin, 'yedek' + uzanti));
    // İndirme sayfasız sürer; dışarıda kalan dosya olduğu indirilen dosyanın adından anlaşılır
    const dosya = `eczanem-yedek-${damga}${eksik ? `-${eksik.belge + eksik.fatura}-dosya-eksik` : ''}${uzanti}`;
    if (res.destroyed) return;
    res.attachment(dosya);
    res.type(sifre ? 'application/octet-stream' : 'application/json; charset=utf-8');
    await new Promise((resolve, reject) => {
      res.sendFile(yol, { acceptRanges: false, cacheControl: false, lastModified: false }, (err) => {
        if (err && !res.destroyed) reject(err);
        else resolve();
      });
    });
  } finally {
    await rm(dizin, { recursive: true, force: true });
  }
});

// Otomatik (zamanlanmis) yedekler: listeleme, hemen alma, indirme
router.get('/otomatik', (req, res) => {
  res.json(otomatikYedekleriListele());
});

router.get('/otomatik/ayar', (req, res) => res.json({ ...otomatikYedekAyari(), sifreli: yerelYedekSifreliMi(), eksik_dosya: sonYedekEksigi() }));

// Elle yedek de günlük yedekle aynı işçi yolundan çalışır (kasalar donmaz); aynı anda tek yedek sürer.
router.post('/otomatik/simdi', async (req, res) => {
  const sonuc = await gunlukYedekAl({ zorla: true });
  if (!sonuc.alindi) return res.status(409).json({ error: 'Bir yedekleme zaten sürüyor, bitmesini bekleyin' });
  res.status(201).json(sonuc);
});

router.get('/otomatik/:dosya', (req, res) => {
  const yol = yedekDosyaYolu(req.params.dosya);
  if (!yol) return res.status(404).json({ error: 'Yedek bulunamadı' });
  res.download(yol, req.params.dosya);
});

// Diskte duran belgeler güvenlik yedeğine sığmadıysa üzerlerine yazılmaz: geri yükleme onları yok ederdi
const belgeKorunmadi = ({ eksik }) => Boolean(eksik?.belge) && eksik.neden !== 'dosya';
const BELGE_KORUNMADI = 'Mevcut reçete ve rapor belgeleri güvenlik yedeğine alınamadı. Yedek diskinde yer açıp yeniden deneyin. Mevcut veri değiştirilmedi.';

// Dogrulama -> guvenlik yedegi -> geri yukleme. Dogrulama hatasinda hicbir sey degismez.
// hazirGuvenlik: önceden alınıp sınanmış güvenlik yedeğinin dosya adı (bu bilgisayardan geri yükleme; bakımı çağıran
// yürütür). Yoksa bakım burada başlar: güvenlik yedeği işçide alınırken yazılan kayıt kaybolurdu.
async function geriYukleVeYanitla(res, veri, ek = {}, hazirGuvenlik) {
  const { belge_dosyalari: belgeDosyalari, belge_disarida: belgeDisarida, totp_kasasi: totpKasasi, ayarlar, fatura_ozgun_dosyalari: ozgunDosyalari } = veri;
  let { tablolar } = veri;
  let yerlestir;
  let ozgunYerlestir;
  try {
    yedekSurumuDenetle(veri);
    tablolar = require('../totpYedek').yedekTotpAc(tablolar, totpKasasi);
    yedekDogrula(tablolar);
    yerlestir = await require('../belgeDosyalari').yuklemeyeHazirla(tablolar, belgeDosyalari, { disarida: belgeDisarida, parcali: true });
    // Özgün fatura belgeleri (Paket 16): içerik adresli yazılır, mevcut dosyaların üzerine yazılmaz
    ozgunYerlestir = await require('../faturaBelge').yuklemeyeHazirla(tablolar, ozgunDosyalari, { parcali: true });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  const eksik = { belge: belgeDisarida?.length || 0, fatura: ozgunDosyalari?.disarida?.length || 0 };
  if (eksik.belge || eksik.fatura) ek = { ...ek, eksik_dosya: eksik };
  if (hazirGuvenlik) return yerineKoy(res, { tablolar, ayarlar, yerlestir, ozgunYerlestir }, ek, hazirGuvenlik);
  let bakimBitti;
  try {
    bakimBitti = await bakimBasladi();
    let guvenlik;
    try {
      const alinan = await gunlukYedekAl({ zorla: true, bekle: true });
      if (belgeDosyalari && belgeKorunmadi(alinan)) return res.status(507).json({ error: BELGE_KORUNMADI, guvenlik_yedegi: alinan.dosya });
      guvenlik = alinan.dosya;
    } catch (err) {
      return res.status(500).json({ error: 'Geri yüklemeden önce mevcut verinin güvenlik yedeği alınamadı: ' + err.message });
    }
    await yerineKoy(res, { tablolar, ayarlar, yerlestir, ozgunYerlestir }, ek, guvenlik);
  } catch (err) {
    if (err.code !== 'BAKIM_MESGUL') throw err;
    res.status(409).json({ error: `${err.message} Mevcut veri değiştirilmedi.` });
  } finally {
    bakimBitti?.();
  }
}

async function yerineKoy(res, { tablolar, ayarlar, yerlestir, ozgunYerlestir }, ek, guvenlik) {
  let dosyaIslemi;
  let ozgunIslemi;
  let sonuc;
  try {
    dosyaIslemi = await yerlestir?.();
    ozgunIslemi = await ozgunYerlestir?.();
    sonuc = geriYukle(tablolar, ayarlar);
  } catch (err) {
    ozgunIslemi?.geriAl();
    dosyaIslemi?.geriAl();
    if (A.yerHatasiMi(err)) return res.status(507).json({ error: `${A.YER_YOK} Mevcut veri değiştirilmedi.`, guvenlik_yedegi: guvenlik });
    if (err instanceof YedekHatasi) return res.status(400).json({ error: err.message, guvenlik_yedegi: guvenlik });
    return res.status(500).json({ error: 'Yedek geri yüklenemedi: ' + err.message, guvenlik_yedegi: guvenlik });
  }
  await dosyaIslemi?.tamamla();
  ozgunIslemi?.tamamla();
  // Kullanici tablosu degisti: eski oturumlar baska bir kullaniciya denk gelmesin diye kapatilir.
  // Geri yukleyen yoneticinin oturumu, ayni numarada yine ayni yonetici varsa acik kalir.
  if (process.env.ECZAM_DEMO !== '1') {
    const req = res.req;
    const ben = req.user && require('../db').db.prepare('SELECT kullanici_adi, rol, aktif FROM kullanicilar WHERE id = ?').get(req.user.id);
    const ayniKisi = Boolean(ben && ben.aktif && ben.rol === 'admin' && ben.kullanici_adi === req.user.kullanici_adi);
    require('../db').baseDb.prepare('DELETE FROM oturumlar WHERE sid != ?').run(ayniKisi ? req.sessionID : '');
    if (!ayniKisi && req.session) req.session.destroy(() => {});
  }
  res.json({ ok: true, mesaj: 'Yedek basariyla geri yuklendi', guvenlik_yedegi: guvenlik, ...sonuc, ...ek });
}

router.post('/import', async (req, res) => {
  await geriYukleVeYanitla(res, req.body || {});
});

const BUYUK_YEDEK = 'Bu yedek 300 MB’tan büyük, tarayıcıdan gönderilemez. Dosyayı Eczam’ın kurulu olduğu bilgisayara kopyalayın ve “Eczam bilgisayarından seç” bölümünden geri yükleyin. Geri yükleme bitene kadar eski bilgisayardaki web\\data klasörünü saklayın.';

// Dosyayla geri yukleme: duz JSON, .json.gz ya da sifreli .eczam (sifre X-Yedek-Sifre basliginda)
router.post('/import-dosya', express.raw({ type: 'application/octet-stream', limit: '300mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Dosya gönderilmedi' });
  let veri;
  try {
    veri = JSON.parse(B.yedegiAc(req.body, req.get('x-yedek-sifre') ? decodeURIComponent(req.get('x-yedek-sifre')) : ''));
  } catch (err) {
    if (B.BUYUK_KODLARI.has(err.code)) return res.status(413).json({ error: BUYUK_YEDEK });
    return res.status(400).json({ error: err.kullanici ? err.message : 'Geçersiz yedek dosyası' });
  }
  if (!veri || typeof veri.tablolar !== 'object') return res.status(400).json({ error: 'Geçersiz yedek dosyası' });
  await geriYukleVeYanitla(res, veri, { olusturma_tarihi: veri.olusturma_tarihi || null });
});

// Bu bilgisayardaki dosyayla geri yükleme: boyut sınırı yoktur, dosya tarayıcıdan geçmez. Klasör ve dosya, veri
// taşımadaki klasör seçicinin izin verdiği yerlerden olmalıdır (ağ yolu, kısayol ve sistem klasörü reddedilir).
function sunucuYedekYolu({ klasor, dosya } = {}) {
  if (typeof klasor !== 'string' || typeof dosya !== 'string' || path.basename(dosya) !== dosya || dosya.includes(':')) return null;
  const dizin = Y.gezginYolu(klasor);
  return dizin && Y.gezginYolu(path.join(dizin, dosya), undefined, true);
}
const boyut = (yol) => fs.statSync(yol, { throwIfNoEntry: false })?.size || 0;
let sunucuGeriYukleniyor = false;

router.post('/import-sunucu', async (req, res) => {
  const ortam = Y.desteklenirMi();
  if (!ortam.destek) return res.status(403).json({ error: ortam.neden });
  const yol = sunucuYedekYolu(req.body);
  if (!yol) return res.status(400).json({ error: 'Bu dosya seçilemez. Yedeği bu bilgisayarın kendi diskindeki bir klasöre kopyalayıp listeden seçin.' });
  if (!/\.(?:json|gz|eczam)$/i.test(yol)) return res.status(400).json({ error: 'Bu dosya bir Eczam yedeği değil. .json, .json.gz ya da .eczam uzantılı Eczam yedeğini seçin.' });
  let sifre;
  try {
    sifre = decodeURIComponent(req.get('x-yedek-sifre') || '');
  } catch {
    return res.status(400).json({ error: 'Yedek şifresi okunamadı' });
  }
  if (sunucuGeriYukleniyor) return res.status(409).json({ error: 'Bir geri yükleme zaten sürüyor, bitmesini bekleyin' });
  sunucuGeriYukleniyor = true;
  const iptal = new AbortController();
  const birak = () => iptal.abort();
  res.once('close', birak);
  let dizin;
  let asama;
  let bakimBitti;
  try {
    dizin = await mkdtemp(path.join(tmpdir(), 'eczam-yedek-buyuk-'));
    // 1) Dosya işçide okunur ve geçici bir veritabanına yüklenerek denenir; kasalar çalışmayı sürdürür.
    const { ozet } = await agirIs.calistir('yedekHazirla', { yol, sifre, dizin }, { signal: iptal.signal, zamanAsimi: 60 * 60 * 1000 });
    res.off('close', birak);
    if (res.destroyed) return;
    const vt = require('../db').db.prepare("SELECT file FROM pragma_database_list WHERE name = 'main'").get()?.file;
    const yedekKlasoru = otomatikYedekAyari().klasor;
    fs.mkdirSync(yedekKlasoru, { recursive: true, mode: 0o700 });
    for (const d of [vt && path.dirname(vt), yedekKlasoru]) if (d) A.alanDenetle(d, 2 * ozet.bayt + 2 * boyut(vt || ''));
    // 2) Güvenlik yedeği alınıp sınanır. Bu andan sonra yazılan kayıt kaybolacağı için yazma istekleri geri çevrilir,
    // süren arka plan işlerinin bitmesi beklenir ve yenileri başlatılmaz.
    bakimBitti = await bakimBasladi();
    let guvenlik;
    try {
      guvenlik = await gunlukYedekAl({ zorla: true });
    } catch (err) {
      if (A.yerHatasiMi(err)) throw err;
      return res.status(500).json({ error: `Geri yüklemeden önce mevcut verinin güvenlik yedeği alınamadı: ${err.message}. Mevcut veri değiştirilmedi.` });
    }
    if (!guvenlik.alindi) return res.status(409).json({ error: 'Bir yedekleme zaten sürüyor, bitmesini bekleyin. Mevcut veri değiştirilmedi.' });
    if (ozet.belgeler && belgeKorunmadi(guvenlik)) return res.status(507).json({ error: BELGE_KORUNMADI, guvenlik_yedegi: guvenlik.dosya });
    let sinama = sonYedekDogrulama();
    if (sinama?.dosya !== guvenlik.dosya) sinama = await yedekTestiKaydetIscide(guvenlik.dosya);
    if (!sinama.basarili) {
      return res.status(500).json({ error: `Mevcut verinin güvenlik yedeği doğrulanamadı: ${sinama.hata} Mevcut veri değiştirilmedi.`, guvenlik_yedegi: guvenlik.dosya });
    }
    // 3) Yüklenen dosyayla aynı geri yükleme; satırlar hazırlık dosyasından sırayla gelir.
    asama = A.asamaAc(dizin, ozet);
    await geriYukleVeYanitla(res, asama.veri, { olusturma_tarihi: asama.veri.olusturma_tarihi || null }, guvenlik.dosya);
  } catch (err) {
    if (res.destroyed || res.headersSent) return;
    // Geri yükleme adımı başladıysa kendi hatalarını kendisi geri alıp yanıtlar; buraya düşen hata kayıttan sonradır.
    if (asama) {
      require('../hataGunlugu').hataKaydet('yedek', 'Geri yükleme sonrası: ' + err.message);
      return res.status(500).json({ error: 'Yedek yüklendi ama son temizlik tamamlanamadı. Programı yeniden başlatıp kayıtları kontrol edin. Önceki veri güvenlik yedeğinde duruyor.' });
    }
    const sonuc = (kod, metin) => res.status(kod).json({ error: `${metin} Mevcut veri değiştirilmedi.` });
    if (err.code === 'BAKIM_MESGUL') sonuc(409, err.message);
    else if (err.code === 'YEDEK_GECERSIZ') sonuc(400, err.message.replace(/([^.!?])$/, '$1.'));
    else if (A.yerHatasiMi(err)) sonuc(507, A.YER_YOK);
    else if (err.code === 'AGIR_IS_SIRA_DOLU') sonuc(503, 'Program şu anda meşgul; biraz sonra yeniden deneyin.');
    else if (err.code === 'AGIR_IS_KAPANDI') sonuc(503, 'Program kapanıyor; geri yükleme yapılmadı.');
    else if (err.code === 'AGIR_IS_ZAMAN_ASIMI') sonuc(500, 'Yedek bir saatte denetlenemedi. Dosyayı bu bilgisayarın kendi diskine kopyalayıp yeniden deneyin.');
    else {
      require('../hataGunlugu').hataKaydet('yedek', 'Bu bilgisayardan geri yükleme: ' + err.message);
      sonuc(500, 'Geri yükleme tamamlanamadı.');
    }
  } finally {
    res.off('close', birak);
    asama?.kapat();
    bakimBitti?.();
    sunucuGeriYukleniyor = false;
    if (dizin) await rm(dizin, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  }
});

// Bulut yedegi (esitleme klasoru) ayarlari
router.get('/bulut', (req, res) => {
  const a = B.ayarlar();
  res.json({ ...B.disaAcik(a), adaylar: B.klasorAdaylari(), dosyalar: B.bulutYedekleri(a.klasor).slice(0, 10) });
});

router.put('/bulut', (req, res) => {
  const b = req.body || {};
  const yeni = {};
  if ('klasor' in b) {
    if (b.klasor != null && typeof b.klasor !== 'string') return res.status(400).json({ error: 'Klasör yolu yazı olmalı' });
    const k = String(b.klasor || '').trim();
    if (k.length > 500) return res.status(400).json({ error: 'Klasör yolu çok uzun' });
    if (k && !path.isAbsolute(k)) return res.status(400).json({ error: 'Klasör tam yol olmalı (örn. C:\\Users\\Ad\\OneDrive\\Eczam Yedekleri)' });
    if (k) {
      try {
        fs.mkdirSync(k, { recursive: true });
        const deneme = path.join(k, '.eczam-yazma-denemesi');
        fs.writeFileSync(deneme, 'ok');
        fs.unlinkSync(deneme);
      } catch (err) {
        return res.status(400).json({ error: 'Klasöre yazılamıyor: ' + err.message });
      }
    }
    yeni.klasor = k;
  }
  if (b.sifre_kaldir) yeni.sifre = '';
  else if (b.sifre) {
    // Yazi olmayan deger "[object Object]" sifresine donusurdu: eczaci bildigi sifreyle yedegi acamazdi
    if (typeof b.sifre !== 'string' || b.sifre.length < 8) return res.status(400).json({ error: 'Yedek şifresi en az 8 karakter olmalı' });
    if (b.sifre.length > 200) return res.status(400).json({ error: 'Yedek şifresi en fazla 200 karakter olabilir' });
    yeni.sifre = b.sifre;
  }
  if ('sakla' in b) {
    const n = tutarOku(b.sakla);
    if (!Number.isInteger(n) || n < 1 || n > 3650) return res.status(400).json({ error: 'Saklanacak yedek sayısı 1-3650 olmalı' });
    yeni.sakla = n;
  }
  if ('aktif' in b) {
    if (typeof b.aktif !== 'boolean') return res.status(400).json({ error: 'Bulut yedeği seçimi açık ya da kapalı olmalı' });
    yeni.aktif = b.aktif;
  }
  const a = { ...B.ayarlar(), ...yeni };
  if (a.aktif && !a.klasor) {
    return res.status(400).json({ error: 'Önce bulut klasörünü seçin' });
  }
  res.json(B.disaAcik(B.ayarlariYaz(yeni)));
});

// Sinirdan buyuk yedek: genel "veri cok buyuk" yerine ne yapilacagi soylenir
router.use((err, req, res, next) => {
  if (err.type !== 'entity.too.large') return next(err);
  res.status(413).json({ error: BUYUK_YEDEK });
});

module.exports = router;
