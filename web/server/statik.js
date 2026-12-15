// Statik dosya sunumu: sikistirma (gzip/br) ve onbellek.
// - HTML sayfalari her zaman tazelenir (no-cache) ve icindeki js/css baglantilarina surum (?v=...) eklenir;
//   surum dosya iceriklerinden hesaplandigi icin guncellemede tarayici yeni dosyayi hemen alir.
// - Surumlu js/css bir yil, yazi tipi ve gorseller 7 gun onbellekte kalir; surumsuz istekler ETag ile dogrulanir.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');

const KOK = path.join(__dirname, '..', 'public');
const VARSAYILAN_MANIFEST = path.join(__dirname, 'statik-manifest.json');
const SURUMLU_SAYFALAR = ['index.html', 'login.html'];

// OCR paketlerinden yalnizca tarayicinin gerektirdigi dosyalar sunulur.
const ocrKutuphane = path.dirname(require.resolve('tesseract.js/package.json'));
const ocrCekirdek = path.dirname(require.resolve('tesseract.js-core/package.json'));
const ocrDil = path.dirname(require.resolve('@tesseract.js-data/tur/package.json'));
const OCR_DOSYALARI = {
  '/ocr/tesseract.min.js': path.join(ocrKutuphane, 'dist', 'tesseract.min.js'),
  '/ocr/worker.min.js': path.join(ocrKutuphane, 'dist', 'worker.min.js'),
  '/ocr/cekirdek/tesseract-core-lstm.wasm.js': path.join(ocrCekirdek, 'tesseract-core-lstm.wasm.js'),
  '/ocr/cekirdek/tesseract-core-simd-lstm.wasm.js': path.join(ocrCekirdek, 'tesseract-core-simd-lstm.wasm.js'),
  // tesseract.js 7: "relaxed SIMD" destekleyen tarayicilar (guncel Chrome/Edge) bu cekirdegi ister; yoksa okuma hic baslamaz
  '/ocr/cekirdek/tesseract-core-relaxedsimd-lstm.wasm.js': path.join(ocrCekirdek, 'tesseract-core-relaxedsimd-lstm.wasm.js'),
  '/ocr/dil/tur.traineddata.gz': path.join(ocrDil, '4.0.0_best_int', 'tur.traineddata.gz')
};

// PDF faturalar tarayicida resme cevrilir (pdf.js); yalnizca tarayici derlemesi sunulur
const pdfKutuphane = path.dirname(require.resolve('pdfjs-dist/package.json'));
const PDF_DOSYALARI = {
  '/pdf/pdf.min.mjs': path.join(pdfKutuphane, 'build', 'pdf.min.mjs'),
  '/pdf/pdf.worker.min.mjs': path.join(pdfKutuphane, 'build', 'pdf.worker.min.mjs')
};

function dosyalar(klasor) {
  return fs.readdirSync(klasor, { withFileTypes: true }).flatMap((d) => {
    const yol = path.join(klasor, d.name);
    return d.isDirectory() ? dosyalar(yol) : [yol];
  });
}

function goreliYol(kok, dosyaYolu) {
  return path.relative(kok, dosyaYolu).split(path.sep).join('/');
}

function statikDosyaListesi(kok = KOK) {
  return ['js', 'css']
    .flatMap((k) => {
      const klasor = path.join(kok, k);
      return fs.existsSync(klasor) ? dosyalar(klasor) : [];
    })
    .map((yol) => ({ yol, goreli: goreliYol(kok, yol) }))
    .sort((a, b) => (a.goreli < b.goreli ? -1 : a.goreli > b.goreli ? 1 : 0));
}

function paketSurumuOku() {
  try {
    return require('../package.json').version || null;
  } catch {
    return null;
  }
}

// js ve css iceriklerinin ozeti: herhangi biri degisince surum degisir
function surumHesapla(kok = KOK) {
  const h = crypto.createHash('sha1');
  for (const { yol, goreli } of statikDosyaListesi(kok)) {
    h.update(goreli).update('\0').update(fs.readFileSync(yol));
  }
  return h.digest('hex').slice(0, 10);
}

function sayfaHazirla(dosya, surum, kok = KOK) {
  const html = fs.readFileSync(path.join(kok, dosya), 'utf8');
  return html.replace(/((?:src|href)=")((?:js|css)\/[^"?#]+\.(?:js|css))"/g, `$1$2?v=${surum}"`);
}

function manifestOlustur({ kok = KOK } = {}) {
  const h = crypto.createHash('sha1');
  const liste = statikDosyaListesi(kok);
  const dosyalarBilgi = {};
  for (const { yol, goreli } of liste) {
    const icerik = fs.readFileSync(yol);
    h.update(goreli).update('\0').update(icerik);
    dosyalarBilgi[goreli] = icerik.length;
  }
  const surum = h.digest('hex').slice(0, 10);
  const sayfalar = {};
  const sayfaBoyutlari = {};
  for (const dosya of SURUMLU_SAYFALAR) {
    const ham = fs.readFileSync(path.join(kok, dosya));
    sayfaBoyutlari[dosya] = ham.length;
    sayfalar[dosya] = ham.toString('utf8').replace(/((?:src|href)=")((?:js|css)\/[^"?#]+\.(?:js|css))"/g, `$1$2?v=${surum}"`);
  }
  return {
    sema: 1,
    paketSurumu: paketSurumuOku(),
    surum,
    dosyaSayisi: liste.length,
    dosyalar: dosyalarBilgi,
    sayfaBoyutlari,
    sayfalar
  };
}

function manifestYaz({ kok = KOK, manifestYolu = VARSAYILAN_MANIFEST } = {}) {
  const manifest = manifestOlustur({ kok });
  fs.writeFileSync(manifestYolu, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return manifest;
}

function manifestOku({ kok = KOK, manifestYolu = VARSAYILAN_MANIFEST } = {}) {
  if (!manifestYolu) return null;
  let veri;
  try {
    veri = JSON.parse(fs.readFileSync(manifestYolu, 'utf8'));
  } catch {
    return null;
  }
  if (!veri || veri.sema !== 1) return null;
  if (typeof veri.surum !== 'string' || !/^[0-9a-f]{10}$/.test(veri.surum)) return null;
  const guncelPaket = paketSurumuOku();
  if (veri.paketSurumu && guncelPaket && veri.paketSurumu !== guncelPaket) return null;
  if (!veri.dosyalar || typeof veri.dosyalar !== 'object') return null;
  const girdiler = Object.entries(veri.dosyalar);
  if (girdiler.length === 0 || girdiler.length !== veri.dosyaSayisi) return null;
  if (!veri.sayfalar || typeof veri.sayfalar !== 'object' || !veri.sayfaBoyutlari || typeof veri.sayfaBoyutlari !== 'object') return null;

  // Yarim guncelleme denetimi: herhangi bir js/css veya HTML dosyasinin boyutu degistiyse canli hesaplamaya dus
  for (const [goreli, boyut] of girdiler) {
    if (typeof boyut !== 'number' || !Number.isInteger(boyut) || boyut < 0) return null;
    try {
      const st = fs.statSync(path.join(kok, goreli));
      if (!st.isFile() || st.size !== boyut) return null;
    } catch {
      return null;
    }
  }
  for (const dosya of SURUMLU_SAYFALAR) {
    if (typeof veri.sayfalar[dosya] !== 'string' || typeof veri.sayfaBoyutlari[dosya] !== 'number') return null;
    try {
      const st = fs.statSync(path.join(kok, dosya));
      if (!st.isFile() || st.size !== veri.sayfaBoyutlari[dosya]) return null;
    } catch {
      return null;
    }
  }
  return veri;
}

function kutuphaneDosyasiniGonder(res, dosya, next) {
  // Sabit dosyanın üst dizini noktayla başlayabilir (ör. .codex/worktrees).
  // İstek yolunu dosya adına çevirmeden yalnız bu dosyayı kendi kökünden sun.
  res.sendFile(path.basename(dosya), { root: path.dirname(dosya), maxAge: '7d' }, (err) => { if (err) next(err); });
}

function statikSunucu({ kok = KOK, manifestYolu = VARSAYILAN_MANIFEST } = {}) {
  const manifest = manifestOku({ kok, manifestYolu });
  const surum = manifest ? manifest.surum : surumHesapla(kok);
  const sayfalar = new Map(
    SURUMLU_SAYFALAR.map((d) => [d, manifest ? manifest.sayfalar[d] : sayfaHazirla(d, surum, kok)])
  );
  const router = express.Router();

  router.get(['/', '/index.html', '/login.html'], (req, res, next) => {
    const ad = req.path === '/' ? 'index.html' : req.path.slice(1);
    const html = sayfalar.get(ad);
    if (!html) return next();
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(html);
  });

  for (const [adres, dosya] of Object.entries(OCR_DOSYALARI)) {
    router.get(adres, (req, res, next) => {
      kutuphaneDosyasiniGonder(res, dosya, next);
    });
  }
  for (const [adres, dosya] of Object.entries(PDF_DOSYALARI)) {
    router.get(adres, (req, res, next) => {
      // Modul betigi: tarayici yalnizca JavaScript turuyle yukler
      res.type('text/javascript');
      kutuphaneDosyasiniGonder(res, dosya, next);
    });
  }

  router.use(
    express.static(kok, {
      cacheControl: false,
      setHeaders(res, dosyaYolu) {
        const uzanti = path.extname(dosyaYolu).toLowerCase();
        const surumlu = /[?&]v=/.test(res.req.originalUrl);
        if (uzanti === '.html' || dosyaYolu.endsWith(`${path.sep}sw.js`) || dosyaYolu.endsWith('.webmanifest')) res.set('Cache-Control', 'no-cache');
        else if (surumlu && (uzanti === '.js' || uzanti === '.css')) res.set('Cache-Control', 'public, max-age=31536000, immutable');
        else if (['.woff2', '.woff', '.ttf', '.png', '.jpg', '.jpeg', '.svg', '.ico', '.webp'].includes(uzanti)) res.set('Cache-Control', 'public, max-age=604800');
        else res.set('Cache-Control', 'no-cache');
      }
    })
  );
  router.surum = surum;
  router.manifestKullanildi = Boolean(manifest);
  return router;
}

module.exports = {
  statikSunucu,
  surumHesapla,
  sayfaHazirla,
  manifestOlustur,
  manifestYaz,
  manifestOku,
  VARSAYILAN_MANIFEST
};
