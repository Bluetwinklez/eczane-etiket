// Statik dosya sunumu: sikistirma (gzip/br) ve onbellek.
// - HTML sayfalari her zaman tazelenir (no-cache) ve icindeki js/css baglantilarina surum (?v=...) eklenir;
//   surum dosya iceriklerinden hesaplandigi icin guncellemede tarayici yeni dosyayi hemen alir.
// - Surumlu js/css bir yil, yazi tipi ve gorseller 7 gun onbellekte kalir; surumsuz istekler ETag ile dogrulanir.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');

const KOK = path.join(__dirname, '..', 'public');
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

// js ve css iceriklerinin ozeti: herhangi biri degisince surum degisir
function surumHesapla() {
  const h = crypto.createHash('sha1');
  for (const yol of ['js', 'css'].flatMap((k) => dosyalar(path.join(KOK, k))).sort()) h.update(yol).update(fs.readFileSync(yol));
  return h.digest('hex').slice(0, 10);
}

function sayfaHazirla(dosya, surum) {
  const html = fs.readFileSync(path.join(KOK, dosya), 'utf8');
  return html.replace(/((?:src|href)=")((?:js|css)\/[^"?#]+\.(?:js|css))"/g, `$1$2?v=${surum}"`);
}

function kutuphaneDosyasiniGonder(res, dosya, next) {
  // Sabit dosyanın üst dizini noktayla başlayabilir (ör. .codex/worktrees).
  // İstek yolunu dosya adına çevirmeden yalnız bu dosyayı kendi kökünden sun.
  res.sendFile(path.basename(dosya), { root: path.dirname(dosya), maxAge: '7d' }, (err) => { if (err) next(err); });
}

function statikSunucu() {
  const surum = surumHesapla();
  const sayfalar = new Map(SURUMLU_SAYFALAR.map((d) => [d, sayfaHazirla(d, surum)]));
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
    express.static(KOK, {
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
  return router;
}

module.exports = { statikSunucu, surumHesapla, sayfaHazirla };
