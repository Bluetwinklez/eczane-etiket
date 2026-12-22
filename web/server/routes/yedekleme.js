const express = require('express');
const { YedekHatasi, yedekDogrula, geriYukle, otomatikYedekAl, gunlukYedekAl, otomatikYedekAyari, otomatikYedekleriListele, yedekDosyaYolu } = require('../yedek');
const agirIs = require('../agirIs');
const { tutarOku } = require('../girdi');
const B = require('../bulutYedek');
const path = require('path');
const fs = require('fs');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');

const router = express.Router();



// Sunucu bir dışa aktarım sırasında kapanırsa geçici yedek dosyası diskte kalabilir; içinde eczane verisi
// olduğu için açılışta eski geçici klasörler silinir.
(async () => {
  try {
    const { readdir, stat } = require('node:fs/promises');
    for (const ad of await readdir(tmpdir())) {
      if (!ad.startsWith('eczam-yedek-export-')) continue;
      // Yalnizca bir saatten eski klasorler: baska bir surecin o an suren disa aktarimi silinmesin
      const yol = path.join(tmpdir(), ad);
      const { mtimeMs } = await stat(yol);
      if (Date.now() - mtimeMs > 60 * 60 * 1000) await rm(yol, { recursive: true, force: true });
    }
  } catch {
    // Geçici klasör okunamıyorsa temizlik atlanır
  }
})();

router.get('/export', async (req, res) => {
  const damga = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const sifre = process.env.ECZAM_YEDEK_SIFRESI;
  const dosya = `eczanem-yedek-${damga}${sifre ? '.eczam' : '.json'}`;
  res.set('Cache-Control', 'no-store');
  const dizin = await mkdtemp(path.join(tmpdir(), 'eczam-yedek-export-'));
  const yol = path.join(dizin, dosya);
  try {
    await agirIs.calistir('yedekExport', { yol, sifre });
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

router.get('/otomatik/ayar', (req, res) => res.json(otomatikYedekAyari()));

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

// Dogrulama -> guvenlik yedegi -> geri yukleme. Dogrulama hatasinda hicbir sey degismez.
function geriYukleVeYanitla(res, tablolar, ek = {}, belgeDosyalari, totpKasasi, ayarlar, ozgunDosyalari) {
  let yerlestir;
  let ozgunYerlestir;
  try {
    tablolar = require('../totpYedek').yedekTotpAc(tablolar, totpKasasi);
    yedekDogrula(tablolar);
    yerlestir = require('../belgeDosyalari').yuklemeyeHazirla(tablolar, belgeDosyalari);
    // Özgün fatura belgeleri (Paket 16): içerik adresli yazılır, mevcut dosyaların üzerine yazılmaz
    ozgunYerlestir = require('../faturaBelge').yuklemeyeHazirla(tablolar, ozgunDosyalari);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  let guvenlik;
  try {
    guvenlik = otomatikYedekAl({ zorla: true }).dosya;
  } catch (err) {
    return res.status(500).json({ error: 'Geri yüklemeden önce mevcut verinin güvenlik yedeği alınamadı: ' + err.message });
  }
  let dosyaIslemi;
  let ozgunIslemi;
  let sonuc;
  try {
    dosyaIslemi = yerlestir?.();
    ozgunIslemi = ozgunYerlestir?.();
    sonuc = geriYukle(tablolar, ayarlar);
  } catch (err) {
    ozgunIslemi?.geriAl();
    dosyaIslemi?.geriAl();
    if (err instanceof YedekHatasi) return res.status(400).json({ error: err.message, guvenlik_yedegi: guvenlik });
    return res.status(500).json({ error: 'Yedek geri yüklenemedi: ' + err.message, guvenlik_yedegi: guvenlik });
  }
  dosyaIslemi?.tamamla();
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

router.post('/import', (req, res) => {
  const { tablolar, belge_dosyalari, totp_kasasi, ayarlar, fatura_ozgun_dosyalari } = req.body || {};
  geriYukleVeYanitla(res, tablolar, {}, belge_dosyalari, totp_kasasi, ayarlar, fatura_ozgun_dosyalari);
});

const BUYUK_YEDEK = 'Bu yedek 300 MB’tan büyük, ekrandan geri yüklenemiyor. Eski bilgisayar çalışıyorsa Yedekleme ekranında “Reçete ve rapor belgelerini yedeğe dahil et” seçeneğini kapatıp yeni bir yedek alın. Belgeler o yedekte olmaz; eski bilgisayardaki web\\data klasörünü saklayın.';

// Dosyayla geri yukleme: duz JSON, .json.gz ya da sifreli .eczam (sifre X-Yedek-Sifre basliginda)
router.post('/import-dosya', express.raw({ type: 'application/octet-stream', limit: '300mb' }), (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Dosya gönderilmedi' });
  let veri;
  try {
    veri = JSON.parse(B.yedegiAc(req.body, req.get('x-yedek-sifre') ? decodeURIComponent(req.get('x-yedek-sifre')) : ''));
  } catch (err) {
    return res.status(400).json({ error: err.kullanici ? err.message : 'Geçersiz yedek dosyası' });
  }
  if (!veri || typeof veri.tablolar !== 'object') return res.status(400).json({ error: 'Geçersiz yedek dosyası' });
  geriYukleVeYanitla(res, veri.tablolar, { olusturma_tarihi: veri.olusturma_tarihi || null }, veri.belge_dosyalari, veri.totp_kasasi, veri.ayarlar, veri.fatura_ozgun_dosyalari);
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
