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

// Parti kayitlari ile toplam stoklari baslangicta esitle (eski veritabanlari icin)
const partiEsitleme = partileriEsitle({ detay: true });

// Rota modulleri ilk istekte yuklenir; acilista kullanilmayan agir bagimliliklar sagligi bekletmez.
function tembelRota(yukleyici) {
  let hedef = null;
  return (req, res, next) => {
    if (!hedef) {
      const sonuc = yukleyici();
      if (Array.isArray(sonuc)) {
        const alt = express.Router();
        alt.use(...sonuc);
        hedef = alt;
      } else {
        hedef = sonuc;
      }
    }
    return hedef(req, res, next);
  };
}

const app = express();
app.locals.partiEsitleme = partiEsitleme;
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
app.locals.statik = { surum: statik.surum, manifestKullanildi: statik.manifestKullanildi };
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

app.use(require('./demoSpaces'));
app.use(require('./mobileIdempotency'));
// Hasta formuna girilen kisisel bilgiler ve takip numarasi genel islem kaydina yazilmaz.
app.use('/api/hasta-istek', tembelRota(() => require('./routes/hastaIstek')));
app.use('/api/kalite/sensor', tembelRota(() => require('./routes/sogukSensor')));
app.use('/api', islemKaydiMiddleware);
app.use('/api/medula-kopru', tembelRota(() => require('./routes/medulaKopru')));
app.use('/api/auth', tembelRota(() => require('./routes/auth')));
app.use('/api/mobil-eslesme', tembelRota(() => {
  const m = require('./routes/mobilEslesme');
  return [m.acik, m.oturumlu];
}));
app.use('/api/ilaclar', requireLogin, tembelRota(() => require('./routes/ilaclar')));
app.use('/api/satislar', requireLogin, tembelRota(() => require('./routes/satislar')));
app.use('/api/belgeler', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/belgeler')));
app.use('/api/okc', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/okc')));
app.use('/api/musteriler/kvkk', requireLogin, requireRole('admin'), tembelRota(() => require('./routes/kvkk').router));
app.use('/api/musteriler', requireLogin, tembelRota(() => require('./routes/musteriler')));
app.use('/api/musteri-gruplari', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/musteriGruplari')));
app.get('/kvkk-aydinlatma.html', tembelRota(() => require('./routes/kvkk').aydinlatma));
app.use('/api/tedarikciler', requireLogin, tembelRota(() => require('./routes/tedarikciler')));
app.use('/api/raporlar', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/raporlar')));
app.use('/api/kullanicilar', requireLogin, requireRole('admin'), tembelRota(() => require('./routes/kullanicilar')));
app.use('/api/subeler', requireLogin, tembelRota(() => require('./routes/subeler')));
app.use('/api/bildirimler', requireLogin, tembelRota(() => require('./routes/bildirimler')));
app.use('/api/bildirim-cihazlari', requireLogin, tembelRota(() => require('./routes/bildirimCihazlari')));
app.use('/api/yedekleme', requireLogin, requireRole('admin'), tembelRota(() => require('./routes/yedekleme')));
app.use('/api/kasa-kapanislari', requireLogin, tembelRota(() => require('./routes/kasaKapanislari')));
app.use('/api/giderler', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/giderler')));
app.use('/api/cek-senet', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/cekSenet')));
app.use('/api/kamu', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/kamuBaglanti')));
app.use('/api/ilac-bilgi', requireLogin, tembelRota(() => require('./routes/ilacBilgi')));
app.use('/api/titck', requireLogin, tembelRota(() => require('./routes/titck')));
app.use('/api/takip', requireLogin, tembelRota(() => require('./routes/takip')));
app.use('/api/sgk', requireLogin, tembelRota(() => require('./routes/sgk')));
app.use('/api/sgk-mali', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/sgkMali')));
app.use('/api/sgk-donem', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/sgkDonem')));
app.use('/api/recete-oku', requireLogin, tembelRota(() => require('./routes/receteOku')));
app.use('/api/recete-kontrol', requireLogin, tembelRota(() => require('./routes/receteKontrol')));
app.use('/api/capraz-satis', requireLogin, tembelRota(() => require('./routes/caprazSatis')));
app.use('/api/stok-analizi', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/stokAnalizi')));
app.use('/api/fiyat-listesi', requireLogin, tembelRota(() => require('./routes/fiyatListesi')));
app.use('/api/depo-iade', requireLogin, tembelRota(() => require('./routes/depoIade')));
app.use('/api/e-arsiv', requireLogin, tembelRota(() => require('./routes/eArsiv')));
app.use('/api/gun-sonu', requireLogin, tembelRota(() => require('./routes/gunSonu')));
app.use('/api/aylik-rapor', requireLogin, requireRole('admin'), tembelRota(() => require('./routes/aylikRapor')));
// Musteri ekrani: canli akis girissiz (gizli anahtarla), kasa tarafi girisli
app.use('/api/musteri-ekrani/akis', tembelRota(() => require('./routes/musteriEkrani').akis));
app.use('/api/musteri-ekrani', tembelRota(() => require('./routes/musteriEkrani').kasa));
app.use('/api/its', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/its')));
app.use('/api/muhasebe', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/muhasebe')));
app.use('/api/kampanyalar', requireLogin, tembelRota(() => require('./routes/kampanyalar')));
app.use('/api/hediye-cekleri', requireLogin, tembelRota(() => require('./routes/hediyeCekleri')));
app.use('/api/ozel-sigorta', requireLogin, tembelRota(() => require('./routes/ozelSigorta')));
app.use('/api/banka', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/banka')));
app.use('/api/uts', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/uts')));
app.use('/api/veresiye', requireLogin, tembelRota(() => require('./routes/veresiye')));
app.use('/api/iadeler', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/iadeler')));
app.use('/api/etkilesimler', requireLogin, tembelRota(() => require('./routes/etkilesimler')));
app.use('/api/hatirlatmalar', requireLogin, tembelRota(() => require('./routes/hatirlatmalar')));
app.use('/api/sayimlar', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/sayimlar')));
app.use('/api/transferler', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/transferler')));
app.use('/api/mal-kabul', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/malKabul')));
app.use('/api/istekler', requireLogin, tembelRota(() => require('./routes/istekler')));
app.use('/api/emanetler', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/emanetler')));
app.use('/api/hedefler', requireLogin, tembelRota(() => require('./routes/hedefler')));
app.use('/api/vardiyalar', requireLogin, tembelRota(() => require('./routes/vardiyalar')));
app.use('/api/bildirim-merkezi', requireLogin, tembelRota(() => require('./routes/bildirimMerkezi')));
app.use('/api/siparisler', requireLogin, requireRole('admin', 'eczaci'), tembelRota(() => require('./routes/siparisler')));
app.use('/api/gorevler', requireLogin, tembelRota(() => require('./routes/gorevler')));
app.use('/api/nobetler', requireLogin, tembelRota(() => require('./routes/nobetler')));
app.use('/api/islem-kayitlari', requireLogin, requireRole('admin'), tembelRota(() => require('./routes/islemKayitlari')));

app.use('/api/kalite', requireLogin, tembelRota(() => require('./routes/kalite')));
app.use('/api/ayarlar', requireLogin, tembelRota(() => require('./routes/ayarlar')));
app.use('/api/sistem', requireLogin, tembelRota(() => require('./routes/sistem')));
app.use('/api/mobil', requireLogin, tembelRota(() => require('./routes/mobil')));
app.use('/api/oneriler', requireLogin, tembelRota(() => require('./routes/oneriler')));
app.use('/api/asistan', requireLogin, tembelRota(() => require('./routes/asistan')));
app.use('/api/veri-tasima', requireLogin, requireRole('admin'), tembelRota(() => require('./routes/veriTasima')));
app.use('/api/urun-rehberi', requireLogin, tembelRota(() => require('./routes/urunRehberi')));
app.use('/api/faturalar', requireLogin, requireRole('admin', 'eczaci'), (req, res, next) => {
  // Fatura verileri ve sayfa görselleri oturumlar arasında tarayıcı önbelleğinden sızmamalıdır.
  res.set('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Vary', 'Cookie');
  next();
}, tembelRota(() => require('./routes/faturalar')));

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
  // Yanlis turde deger (nesne, dizi, cok buyuk sayi) veritabanina baglanamadiysa bu istemci hatasidir
  if (/cannot be bound to SQLite parameter|datatype mismatch|Unknown named parameter/i.test(String(err.message))) return res.status(400).json({ error: 'Gönderilen değerlerden biri geçersiz' });
  // Baska kayitlarda kullanilan kayit silinemez (ornegin siparisi olan tedarikci)
  if (/FOREIGN KEY constraint failed/i.test(String(err.message))) return res.status(409).json({ error: 'Bu kayıt başka kayıtlarda kullanıldığı için silinemez veya değiştirilemez' });
  hataKaydet('sunucu', err.message, { yol: `${req.method} ${req.originalUrl.split('?')[0]}`, yigin: String(err.stack || '').split('\n').slice(0, 6).join(' | ') });
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Beklenmeyen bir hata oluştu. Destek ekranından hata raporu gönderebilirsiniz.' });
});

module.exports = app;
