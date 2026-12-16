const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const session = require('express-session');

const { requireLogin, requireRole } = require('./auth');
const { db, baseDb, ayarOku, ayarYaz } = require('./db');
const demo = require('./demo');
const SqliteOturumDeposu = require('./oturumDeposu');
const { partileriEsitle } = require('./partiler');
const { islemKaydiMiddleware } = require('./islemKaydi');
const authRoutes = require('./routes/auth');
const ilaclarRoutes = require('./routes/ilaclar');
const satislarRoutes = require('./routes/satislar');
const musterilerRoutes = require('./routes/musteriler');
const tedarikcilerRoutes = require('./routes/tedarikciler');
const raporlarRoutes = require('./routes/raporlar');
const kaliteRoutes = require('./routes/kalite');
const ayarlarRoutes = require('./routes/ayarlar');
const sistemRoutes = require('./routes/sistem');
const mobilRoutes = require('./routes/mobil');
const onerilerRoutes = require('./routes/oneriler');
const kullanicilarRoutes = require('./routes/kullanicilar');
const subelerRoutes = require('./routes/subeler');
const bildirimlerRoutes = require('./routes/bildirimler');
const yedeklemeRoutes = require('./routes/yedekleme');
const kasaKapanislariRoutes = require('./routes/kasaKapanislari');
const giderlerRoutes = require('./routes/giderler');
const cekSenetRoutes = require('./routes/cekSenet');
const kamuBaglantiRoutes = require('./routes/kamuBaglanti');
const muhasebeRoutes = require('./routes/muhasebe');
const itsRoutes = require('./routes/its');
const ilacBilgiRoutes = require('./routes/ilacBilgi');
const titckRoutes = require('./routes/titck');
const takipRoutes = require('./routes/takip');
const sgkRoutes = require('./routes/sgk');
const receteOkuRoutes = require('./routes/receteOku');
const fiyatListesiRoutes = require('./routes/fiyatListesi');
const depoIadeRoutes = require('./routes/depoIade');
const eArsivRoutes = require('./routes/eArsiv');
const gunSonuRoutes = require('./routes/gunSonu');
const musteriEkrani = require('./routes/musteriEkrani');
const siparislerRoutes = require('./routes/siparisler');
const gorevlerRoutes = require('./routes/gorevler');
const nobetlerRoutes = require('./routes/nobetler');
const islemKayitlariRoutes = require('./routes/islemKayitlari');
const kampanyalarRoutes = require('./routes/kampanyalar');
const veresiyeRoutes = require('./routes/veresiye');
const iadelerRoutes = require('./routes/iadeler');
const etkilesimlerRoutes = require('./routes/etkilesimler');
const hatirlatmalarRoutes = require('./routes/hatirlatmalar');
const sayimlarRoutes = require('./routes/sayimlar');
const transferlerRoutes = require('./routes/transferler');
const malKabulRoutes = require('./routes/malKabul');
const isteklerRoutes = require('./routes/istekler');
const emanetlerRoutes = require('./routes/emanetler');
const hedeflerRoutes = require('./routes/hedefler');
const vardiyalarRoutes = require('./routes/vardiyalar');
const bildirimMerkeziRoutes = require('./routes/bildirimMerkezi');

// Parti kayitlari ile toplam stoklari baslangicta esitle (eski veritabanlari icin)
partileriEsitle();

const app = express();
app.locals.yavasIstek = require('./yavasIstek').yavasIstekOlustur();

// SESSION_SECRET verilmemisse uretilen anahtar DB'de saklanir; boylece
// sunucu yeniden basladiginda acik oturumlar gecersiz olmaz.
function oturumAnahtari() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  let anahtar = ayarOku('session_secret');
  if (!anahtar) {
    anahtar = crypto.randomBytes(32).toString('hex');
    ayarYaz('session_secret', anahtar);
  }
  return anahtar;
}

// Express 4 varsayılanlarını mevcut API istemcileri için koru.
app.set('query parser', 'extended');
app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false);
app.disable('x-powered-by');
app.use('/api', app.locals.yavasIstek.araKatman);
// Metin yanitlari (HTML, JS, CSS, JSON) sikistirilir; SSE akislarina dokunulmaz
app.use(require('compression')({ filter: (req, res) => !/text\/event-stream/.test(String(res.getHeader('Content-Type') || '')) && require('compression').filter(req, res) }));
// Guvenlik basliklari: baska sitede cerceve icinde acilma (clickjacking), MIME tahmini ve
// adres sizdirmaya karsi. Kamera yalnizca kendi sayfalarimizda (barkod okuma) kullanilabilir.
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  // OCR iscisinin WebAssembly derlemesine yalnizca kendi kaynak yanitinda izin verilir.
  const scriptSrc = req.path === '/ocr/worker.min.js' ? "script-src 'self' 'wasm-unsafe-eval'" : "script-src 'self'";
  res.set('Content-Security-Policy', [
    "default-src 'self'", scriptSrc, "style-src 'self' 'unsafe-inline'", "style-src-elem 'self'",
    "img-src 'self' data: blob:", "connect-src 'self'", "object-src 'none'",
    "frame-ancestors 'self'", "base-uri 'self'", "form-action 'self'"
  ].join('; '));
  res.set('Referrer-Policy', 'same-origin');
  res.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  if (req.secure && (app.locals.hsts || process.env.COOKIE_SECURE === '1')) res.set('Strict-Transport-Security', 'max-age=15552000');
  next();
});
app.use(
  session({
    name: 'eczanem.sid',
    secret: oturumAnahtari(),
    store: new SqliteOturumDeposu(baseDb),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      // HTTPS'ten gelen oturumda cerez 'Secure' olur; HTTP (telefon uygulamasi) eskisi gibi calisir
      secure: process.env.COOKIE_SECURE === '1' ? true : 'auto',
      maxAge: 8 * 60 * 60 * 1000
    }
  })
);

const statik = require('./statik').statikSunucu();
app.use((req, res, next) => /^\/api(?:\/|$)/i.test(req.path) ? next() : statik(req, res, next));
app.locals.olcum = require('./olcum').olcumOlustur();
app.use(app.locals.olcum.araKatman);
app.locals.apiSinirlayici = require('./apiSinirlayici').sinirlayiciOlustur();
app.use('/api', app.locals.apiSinirlayici);
// Fatura sayfa fotograflari kendi (daha buyuk) sinirlariyla routes/faturalar.js'te okunur
const genelJson = express.json({ limit: '10mb' });
const girissizJson = express.json({ limit: '256kb' });
app.use((req, res, next) => {
  // Hasta istek formu kendi kucuk govde siniriyla routes/hastaIstek.js'te okunur
  if (req.method === 'POST' && (req.path === '/api/faturalar' || req.path.startsWith('/api/hasta-istek/') || /^\/api\/kalite\/sensor\/?$/.test(req.path))) return next();
  // Giris yapmamis istekler (giris formu, Medula koprusu) kucuk govdeyle sinirlidir
  (req.session && req.session.userId ? genelJson : girissizJson)(req, res, next);
});
app.use((req, res, next) => {
  req.body ??= {};
  next();
});
// Veri tasima iscisi tabloyu yazarken yazma istekleri kilidi olay dongusunu durdurmadan bekler
app.use('/api', require('./yazmaKilidi').araKatman);

app.use(require('./demoSpaces'));
app.use(require('./mobileIdempotency'));
// Hasta formuna girilen kisisel bilgiler ve takip numarasi genel islem kaydina yazilmaz.
app.use('/api/hasta-istek', require('./routes/hastaIstek'));
app.use('/api/kalite/sensor', require('./routes/sogukSensor'));
app.use('/api', islemKaydiMiddleware);
app.use('/api/medula-kopru', require('./routes/medulaKopru'));
app.use('/api/auth', authRoutes);
app.use('/api/mobil-eslesme', require('./routes/mobilEslesme').acik, require('./routes/mobilEslesme').oturumlu);
app.use('/api/ilaclar', requireLogin, ilaclarRoutes);
app.use('/api/satislar', requireLogin, satislarRoutes);
app.use('/api/belgeler', requireLogin, requireRole('admin', 'eczaci'), require('./routes/belgeler'));
app.use('/api/okc', requireLogin, requireRole('admin', 'eczaci'), require('./routes/okc'));
const kvkk = require('./routes/kvkk');
app.use('/api/musteriler/kvkk', requireLogin, requireRole('admin'), kvkk.router);
app.use('/api/musteriler', requireLogin, musterilerRoutes);
app.use('/api/musteri-gruplari', requireLogin, requireRole('admin', 'eczaci'), require('./routes/musteriGruplari'));
app.get('/kvkk-aydinlatma.html', kvkk.aydinlatma);
app.use('/api/tedarikciler', requireLogin, tedarikcilerRoutes);
app.use('/api/raporlar', requireLogin, requireRole('admin', 'eczaci'), raporlarRoutes);
app.use('/api/kullanicilar', requireLogin, requireRole('admin'), kullanicilarRoutes);
app.use('/api/subeler', requireLogin, subelerRoutes);
app.use('/api/bildirimler', requireLogin, bildirimlerRoutes);
app.use('/api/bildirim-cihazlari', requireLogin, require('./routes/bildirimCihazlari'));
app.use('/api/yedekleme', requireLogin, requireRole('admin'), yedeklemeRoutes);
app.use('/api/kasa-kapanislari', requireLogin, kasaKapanislariRoutes);
app.use('/api/giderler', requireLogin, requireRole('admin', 'eczaci'), giderlerRoutes);
app.use('/api/cek-senet', requireLogin, requireRole('admin', 'eczaci'), cekSenetRoutes);
app.use('/api/kamu', requireLogin, requireRole('admin', 'eczaci'), kamuBaglantiRoutes);
app.use('/api/ilac-bilgi', requireLogin, ilacBilgiRoutes);
app.use('/api/titck', requireLogin, titckRoutes);
app.use('/api/takip', requireLogin, takipRoutes);
app.use('/api/sgk', requireLogin, sgkRoutes);
app.use('/api/sgk-mali', requireLogin, requireRole('admin', 'eczaci'), require('./routes/sgkMali'));
app.use('/api/sgk-donem', requireLogin, requireRole('admin', 'eczaci'), require('./routes/sgkDonem'));
app.use('/api/recete-oku', requireLogin, receteOkuRoutes);
app.use('/api/recete-kontrol', requireLogin, require('./routes/receteKontrol'));
app.use('/api/capraz-satis', requireLogin, require('./routes/caprazSatis'));
app.use('/api/stok-analizi', requireLogin, requireRole('admin', 'eczaci'), require('./routes/stokAnalizi'));
app.use('/api/fiyat-listesi', requireLogin, fiyatListesiRoutes);
app.use('/api/depo-iade', requireLogin, depoIadeRoutes);
app.use('/api/e-arsiv', requireLogin, eArsivRoutes);
app.use('/api/gun-sonu', requireLogin, gunSonuRoutes);
app.use('/api/aylik-rapor', requireLogin, requireRole('admin'), require('./routes/aylikRapor'));
// Musteri ekrani: canli akis girissiz (gizli anahtarla), kasa tarafi girisli
app.use('/api/musteri-ekrani/akis', musteriEkrani.akis);
app.use('/api/musteri-ekrani', ...musteriEkrani.kasa);
app.use('/api/its', requireLogin, requireRole('admin', 'eczaci'), itsRoutes);
app.use('/api/muhasebe', requireLogin, requireRole('admin', 'eczaci'), muhasebeRoutes);
app.use('/api/kampanyalar', requireLogin, kampanyalarRoutes);
app.use('/api/hediye-cekleri', requireLogin, require('./routes/hediyeCekleri'));
app.use('/api/ozel-sigorta', requireLogin, require('./routes/ozelSigorta'));
app.use('/api/banka', requireLogin, requireRole('admin', 'eczaci'), require('./routes/banka'));
app.use('/api/uts', requireLogin, requireRole('admin', 'eczaci'), require('./routes/uts'));
app.use('/api/veresiye', requireLogin, veresiyeRoutes);
app.use('/api/iadeler', requireLogin, requireRole('admin', 'eczaci'), iadelerRoutes);
app.use('/api/etkilesimler', requireLogin, etkilesimlerRoutes);
app.use('/api/hatirlatmalar', requireLogin, hatirlatmalarRoutes);
app.use('/api/sayimlar', requireLogin, requireRole('admin', 'eczaci'), sayimlarRoutes);
app.use('/api/transferler', requireLogin, requireRole('admin', 'eczaci'), transferlerRoutes);
app.use('/api/mal-kabul', requireLogin, requireRole('admin', 'eczaci'), malKabulRoutes);
app.use('/api/istekler', requireLogin, isteklerRoutes);
app.use('/api/emanetler', requireLogin, requireRole('admin', 'eczaci'), emanetlerRoutes);
app.use('/api/hedefler', requireLogin, hedeflerRoutes);
app.use('/api/vardiyalar', requireLogin, vardiyalarRoutes);
app.use('/api/bildirim-merkezi', requireLogin, bildirimMerkeziRoutes);
app.use('/api/siparisler', requireLogin, requireRole('admin', 'eczaci'), siparislerRoutes);
app.use('/api/gorevler', requireLogin, gorevlerRoutes);
app.use('/api/nobetler', requireLogin, nobetlerRoutes);
app.use('/api/islem-kayitlari', requireLogin, requireRole('admin'), islemKayitlariRoutes);

app.use('/api/kalite', requireLogin, kaliteRoutes);
app.use('/api/ayarlar', requireLogin, ayarlarRoutes);
app.use('/api/sistem', requireLogin, sistemRoutes);
app.use('/api/mobil', requireLogin, mobilRoutes);
app.use('/api/oneriler', requireLogin, onerilerRoutes);
// Asistan akışını ilk oturumlu istekte yükle.
app.use('/api/asistan', requireLogin, (req, res, next) => require('./routes/asistan')(req, res, next));
app.use('/api/veri-tasima', requireLogin, requireRole('admin'), require('./routes/veriTasima'));
app.use('/api/urun-rehberi', requireLogin, require('./routes/urunRehberi'));
app.use('/api/faturalar', requireLogin, requireRole('admin', 'eczaci'), (req, res, next) => {
  // Fatura verileri ve sayfa görselleri oturumlar arasında tarayıcı önbelleğinden sızmamalıdır.
  res.set('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Vary', 'Cookie');
  next();
}, require('./routes/faturalar'));

// Saglik kontrolu; Eczam Mobil (iOS) yerel agda sunucuyu bunu yoklayarak bulur.
// Kimlik bilgisi tasimadigi icin her kaynaktan okunabilir (capacitor://localhost dahil).
app.get('/api/health', (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  const sube = db.prepare('SELECT ad FROM subeler ORDER BY id LIMIT 1').get();
  const govde = { ok: true, uygulama: 'eczam', ad: sube ? sube.ad : null };
  // Demo sunucusunda giris ekranlari "Demo hesabiyla gir" dugmesini gosterir (veriler sahtedir)
  if (demo.demoAcikMi()) govde.demo = demo.demoHesabi();
  res.json(govde);
});

// Eczanenin yerel sertifika yetkilisi (CA) sertifikasi: cihazlara kurulur. Acik anahtardir, gizli degildir.
app.get('/eczam-ca.crt', (req, res) => {
  const pem = require('./tls').caSertifikasi();
  if (!pem) return res.status(404).type('text').send('Yerel sertifika yok');
  res.type('application/x-x509-ca-cert').set('Content-Disposition', 'attachment; filename="eczam-ca.crt"').send(pem);
});

// Gizlilik politikasi (App Store zorunlu): iletisim e-postasi ECZANEM_GIZLILIK_EPOSTA ile verilir
app.get('/gizlilik.html', (req, res) => {
  const fs = require('fs');
  const sablon = fs.readFileSync(path.join(__dirname, 'sablonlar', 'gizlilik.html'), 'utf8');
  const eposta = String(process.env.ECZANEM_GIZLILIK_EPOSTA || '').trim();
  const iletisim = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(eposta)
    ? `Gizlilikle ilgili sorularınız için: <a href="mailto:${eposta}">${eposta}</a>. Eczane içi konular (hesap, müşteri verisi) için eczane yöneticinize başvurabilirsiniz.`
    : 'Gizlilikle ilgili sorularınız ve veri taleplerinizle ilgili olarak eczane yöneticinize başvurun.';
  res.type('html').send(sablon.replace('{{GUNCELLEME}}', '4 Ekim 2026').replace('{{ILETISIM}}', iletisim));
});

app.use('/api', requireLogin, (req, res) => {
  res.status(404).json({ error: 'Bulunamadı' });
});

// Beklenmeyen sunucu hatalari hata gunlugune yazilir; kullaniciya kisa bir mesaj doner
// (express'in varsayilan isleyicisi yigini HTML olarak gosterirdi)
app.use((err, req, res, next) => {
  const { hataKaydet } = require('./hataGunlugu');
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Gönderilen veri çok büyük' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'İstek gövdesi okunamadı' });
  // Ağır okuma sırası dolu ya da sunucu kapanıyor: istemci biraz sonra yeniden dener
  if ((err.code === 'AGIR_IS_SIRA_DOLU' || err.code === 'AGIR_IS_KAPANDI') && !res.headersSent) return res.status(503).json({ error: err.message });
  // Yanlis turde deger (nesne, dizi, cok buyuk sayi) veritabanina baglanamadiysa bu istemci hatasidir
  if (/cannot be bound to SQLite parameter|datatype mismatch|Unknown named parameter/i.test(String(err.message))) return res.status(400).json({ error: 'Gönderilen değerlerden biri geçersiz' });
  // Baska kayitlarda kullanilan kayit silinemez (ornegin siparisi olan tedarikci)
  if (/FOREIGN KEY constraint failed/i.test(String(err.message))) return res.status(409).json({ error: 'Bu kayıt başka kayıtlarda kullanıldığı için silinemez veya değiştirilemez' });
  hataKaydet('sunucu', err.message, { yol: `${req.method} ${req.originalUrl.split('?')[0]}`, yigin: String(err.stack || '').split('\n').slice(0, 6).join(' | ') });
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Beklenmeyen bir hata oluştu. Destek ekranından hata raporu gönderebilirsiniz.' });
});

module.exports = app;
