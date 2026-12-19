// Statik dosya sunumu: sikistirma (gzip/br) ve onbellek.
// - HTML sayfalari her zaman tazelenir (no-cache) ve icindeki js/css baglantilarina surum (?v=...) eklenir;
//   surum dosya iceriklerinden hesaplandigi icin guncellemede tarayici yeni dosyayi hemen alir.
// - Surumlu js/css bir yil, yazi tipi ve gorseller 7 gun onbellekte kalir; surumsuz istekler ETag ile dogrulanir.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');

const KOK = path.join(__dirname, '..', 'public');
const MANIFEST_YOLU = path.join(__dirname, 'statik-manifest.json');
const UYGULAMA_SURUMU = require('../package.json').version;
const SURUMLU_SAYFALAR = ['index.html', 'login.html', 'mobil/index.html'];

// İlk ekranda yalnız Manrope (latin + latin-ext, ~39 KiB) yüklenir; Türkçe glifler korunur.
const KABUK_FONT_CSS = ":root { --font-baslik: 'Manrope', system-ui, -apple-system, 'Segoe UI', sans-serif; }\n";

// Kritik olmayan modülleri (kamera/ZXing, yerel OCR, belge/etiket/e-Arşiv pencereleri)
// ilk kullanımda sürümlü olarak yükler; çevrimdışında önbellek yoksa anlaşılır hata verir.
const TEMBEL_YUKLE_JS = `(function () {
  const surumSorgu = document.currentScript ? new URL(document.currentScript.src).search : '';
  const yuklenenler = new Map();
  function betikYukle(adres, cevrimdisiMesaj) {
    if (yuklenenler.has(adres)) return yuklenenler.get(adres);
    const istek = new Promise((tamam, hata) => {
      const s = document.createElement('script');
      s.src = adres.includes('?') ? adres : adres + surumSorgu;
      s.async = false;
      s.onload = () => tamam();
      s.onerror = () => {
        yuklenenler.delete(adres);
        s.remove();
        const cevrimdisi = typeof navigator !== 'undefined' && navigator.onLine === false;
        hata(new Error(cevrimdisi && cevrimdisiMesaj ? cevrimdisiMesaj : 'Modül yüklenemedi.'));
      };
      document.head.appendChild(s);
    });
    yuklenenler.set(adres, istek);
    return istek;
  }

  if (!window.FaturaOCR) {
    window.FaturaOCR = {
      _tembel: true,
      async oku(sayfalar, ilerleme) {
        await betikYukle('/js/fatura-ocr.js', 'Çevrimdışı durumda yerel OCR modülü henüz indirilmedi. Bağlantı varken bir kez açın.');
        if (!window.FaturaOCR || window.FaturaOCR._tembel) throw new Error('Yerel OCR modülü yüklenemedi.');
        return window.FaturaOCR.oku(sayfalar, ilerleme);
      },
      // Satır konumları ve ölçülen güvenle okuma (Paket 18)
      async okuAyrintili(sayfalar, ilerleme) {
        await betikYukle('/js/fatura-ocr.js', 'Çevrimdışı durumda yerel OCR modülü henüz indirilmedi. Bağlantı varken bir kez açın.');
        if (!window.FaturaOCR || window.FaturaOCR._tembel) throw new Error('Yerel OCR modülü yüklenemedi.');
        return window.FaturaOCR.okuAyrintili(sayfalar, ilerleme);
      }
    };
  }

  if (location.pathname.startsWith('/mobil/')) {
    if (!window.ZXing) {
      const zxingYukle = () => betikYukle('/mobil/vendor/zxing.min.js', 'Çevrimdışı durumda barkod tarayıcı kütüphanesi henüz indirilmedi. Bağlantı varken bir kez açın.');
      const ipucuCoz = (ipucu, Z) => {
        if (!(ipucu instanceof Map)) return ipucu;
        const yeni = new Map();
        for (const [k, v] of ipucu.entries()) {
          const gk = typeof k === 'string' && Z.DecodeHintType[k] !== undefined ? Z.DecodeHintType[k] : k;
          const gv = Array.isArray(v) ? v.map((x) => (typeof x === 'string' && Z.BarcodeFormat[x] !== undefined ? Z.BarcodeFormat[x] : x)) : v;
          yeni.set(gk, gv);
        }
        return yeni;
      };
      class BrowserMultiFormatReader {
        constructor(ipucu, aralik) {
          this._ipucu = ipucu;
          this._aralik = aralik;
          this._gercek = null;
          this._durdu = false;
        }
        async _hazirla() {
          await zxingYukle();
          const Z = window.ZXing;
          if (!Z || Z._tembel) throw new Error('Barkod tarayıcı kütüphanesi yüklenemedi.');
          if (this._durdu) return null;
          if (!this._gercek) this._gercek = new Z.BrowserMultiFormatReader(ipucuCoz(this._ipucu, Z), this._aralik);
          return this._gercek;
        }
        async decodeFromConstraints(kisitlar, video, geriCagir) {
          const r = await this._hazirla();
          if (!r || this._durdu) return null;
          return r.decodeFromConstraints(kisitlar, video, geriCagir);
        }
        async decodeFromImageUrl(url) {
          const r = await this._hazirla();
          if (!r || this._durdu) return null;
          return r.decodeFromImageUrl(url);
        }
        reset() {
          this._durdu = true;
          if (this._gercek) this._gercek.reset();
        }
      }
      window.ZXing = {
        _tembel: true,
        // Raf sayımı kendi kare çözücüsünü kurar; yalnız kütüphanenin yüklenmesini bekler
        yukle: zxingYukle,
        DecodeHintType: { POSSIBLE_FORMATS: 'POSSIBLE_FORMATS', TRY_HARDER: 'TRY_HARDER' },
        BarcodeFormat: { EAN_13: 'EAN_13', EAN_8: 'EAN_8', CODE_128: 'CODE_128', QR_CODE: 'QR_CODE', DATA_MATRIX: 'DATA_MATRIX' },
        BrowserMultiFormatReader
      };
    }
    return;
  }

  if (!window.EczamBelgeler) {
    window.EczamBelgeler = {
      _tembel: true,
      async ac(tur, kayitId) {
        await betikYukle('js/belgeler.js');
        if (!window.EczamBelgeler || window.EczamBelgeler._tembel) throw new Error('Belgeler modülü yüklenemedi.');
        return window.EczamBelgeler.ac(tur, kayitId);
      }
    };
  }
  if (!window.AsistanPenceresi) {
    window.AsistanPenceresi = {
      _tembel: true,
      baslat(izinliSayfalar) {
        return betikYukle('js/asistanPenceresi.js')
          .then(() => {
            if (window.AsistanPenceresi && !window.AsistanPenceresi._tembel) {
              return window.AsistanPenceresi.baslat(izinliSayfalar);
            }
            return undefined;
          })
          .catch(() => {});
      }
    };
  }
})();\n`;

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

// Yerel fatura OCR (PP-OCRv5, public/js/fatura-ocr-isci.js): onnxruntime-web paketinden yalnız tek WASM çekirdeği ve
// onu yükleyen modül sunulur. Kurulum paketi de yalnız bu iki dosyayı tutar (kurulum/sihirbaz/paket-hazirla.ps1).
// Paket "exports" alanı package.json'u açmadığı ve kurulumda dist budandığı için klasör arama yollarından bulunur.
const ortKutuphane = (require.resolve.paths('onnxruntime-web') || [])
  .map((d) => path.join(d, 'onnxruntime-web'))
  .find((d) => fs.existsSync(path.join(d, 'package.json'))) || path.join(__dirname, '..', 'node_modules', 'onnxruntime-web');
const PADDLE_ORT_DOSYALARI = ['ort.wasm.bundle.min.mjs', 'ort-wasm-simd-threaded.wasm'];
// Yalnız sunucudaki (Node) PP-OCR için gerekir, HTTP ile sunulmaz: ort.wasm.bundle.min.mjs, WASM çekirdeğini bu modülden içe aktarır
// (kurulumda ayrı tutulmazsa "Cannot find module ... ort-wasm-simd-threaded.mjs" ile sunucu OCR'ı tesseract'a düşer).
const PADDLE_ORT_SUNUCU_DOSYALARI = ['ort-wasm-simd-threaded.mjs'];
const PADDLE_DOSYALARI = Object.fromEntries(PADDLE_ORT_DOSYALARI.map((ad) => [`/ocr/paddle/${ad}`, path.join(ortKutuphane, 'dist', ad)]));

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

function varlikYollari(kok) {
  const yollar = [];
  for (const klasor of ['js', 'css']) {
    const tam = path.join(kok, klasor);
    if (fs.existsSync(tam)) yollar.push(...dosyalar(tam));
  }
  const mobilKok = path.join(kok, 'mobil');
  if (fs.existsSync(mobilKok)) {
    for (const d of fs.readdirSync(mobilKok, { withFileTypes: true })) {
      if (!d.isFile()) continue;
      const uz = path.extname(d.name).toLowerCase();
      if (uz === '.js' || uz === '.css') yollar.push(path.join(mobilKok, d.name));
    }
  }
  return yollar.map((yol) => path.relative(kok, yol).split(path.sep).join('/')).sort();
}

// Göreli yollar sayesinde paket ve kurulu kopya aynı içerik sürümünü kullanır.
function surumHesapla(kok = KOK, yollar = varlikYollari(kok)) {
  const h = crypto.createHash('sha1');
  h.update('kabuk-font.css\0').update(KABUK_FONT_CSS).update('\0');
  h.update('tembel-yukle.js\0').update(TEMBEL_YUKLE_JS).update('\0');
  for (const yol of yollar) h.update(yol).update('\0').update(fs.readFileSync(path.join(kok, yol))).update('\0');
  return h.digest('hex').slice(0, 10);
}

function dosyaBilgileri(kok, yollar) {
  return yollar.map(yol => {
    const { size, mtimeMs } = fs.statSync(path.join(kok, yol));
    return [yol, size, mtimeMs];
  });
}

function statikManifestiYaz(manifestYolu = MANIFEST_YOLU, kok = KOK, { kurulumIcin = false } = {}) {
  const yollar = varlikYollari(kok);
  if (kurulumIcin) {
    // Inno Setup zaman damgalarını iki saniyeye yuvarlar. Paket dosyalarını
    // önceden hizalayınca açılışta yaklaşık eşleşmeye gerek kalmaz.
    for (const yol of yollar) {
      const dosya = path.join(kok, yol);
      const { atime, mtimeMs } = fs.statSync(dosya);
      fs.utimesSync(dosya, atime, Math.floor(mtimeMs / 2000) * 2);
    }
  }
  const manifest = {
    sema: 1,
    uygulamaSurumu: UYGULAMA_SURUMU,
    surum: surumHesapla(kok, yollar),
    dosyalar: dosyaBilgileri(kok, yollar)
  };
  fs.writeFileSync(manifestYolu, JSON.stringify(manifest));
}

function manifestDosyalariUyuyor(kok, kayitlar) {
  const yollar = varlikYollari(kok);
  if (!Array.isArray(kayitlar) || kayitlar.length !== yollar.length) return false;
  return dosyaBilgileri(kok, yollar).every(([yol, boyut, damga], i) => {
    const kayit = kayitlar[i];
    if (!Array.isArray(kayit)) return false;
    const [paketYolu, paketBoyutu, paketDamgasi] = kayit;
    return yol === paketYolu && boyut === paketBoyutu && damga === paketDamgasi;
  });
}

function manifestSurumunuOku(kok, manifestYolu) {
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestYolu, 'utf8'));
    if (manifest?.sema === 1 && manifest.uygulamaSurumu === UYGULAMA_SURUMU &&
        typeof manifest.surum === 'string' && /^[a-f0-9]{10}$/.test(manifest.surum) &&
        manifestDosyalariUyuyor(kok, manifest.dosyalar)) {
      return manifest.surum;
    }
  } catch {
    // Eski kurulum veya yarım güncelleme: aşağıda canlı dosya özeti hesaplanır.
  }
  return null;
}

function sayfaHazirla(dosya, surum, kok = KOK) {
  const html = fs.readFileSync(path.join(kok, dosya), 'utf8');
  return html.replace(/((?:src|href)=")((?:\/?(?:js|css)\/|[a-zA-Z0-9._-]+\/)*[^"?#:<>]+\.(?:js|css))"/g, (tam, on, yol) => {
    if (/^(?:https?:)?\/\//i.test(yol)) return tam;
    return `${on}${yol}?v=${surum}"`;
  });
}

function swHazirla(surum, kok = KOK) {
  const yol = path.join(kok, 'mobil', 'sw.js');
  if (!fs.existsSync(yol)) return null;
  const kaynak = fs.readFileSync(yol, 'utf8');
  return kaynak.replace(/const SURUM = 'eczanem-mobil-[^']+';/, `const SURUM = 'eczanem-mobil-${surum}';`);
}

function kutuphaneDosyasiniGonder(res, dosya, next) {
  // Sabit dosyanın üst dizini noktayla başlayabilir (ör. .codex/worktrees).
  // İstek yolunu dosya adına çevirmeden yalnız bu dosyayı kendi kökünden sun.
  res.sendFile(path.basename(dosya), { root: path.dirname(dosya), maxAge: '7d' }, (err) => { if (err) next(err); });
}

function statikSunucu({ kok = KOK, manifestYolu = MANIFEST_YOLU } = {}) {
  const surum = manifestSurumunuOku(kok, manifestYolu) ?? surumHesapla(kok);
  const sayfalar = new Map(
    SURUMLU_SAYFALAR
      .filter((d) => fs.existsSync(path.join(kok, d)))
      .map((d) => [d, sayfaHazirla(d, surum, kok)])
  );
  const swMetni = swHazirla(surum, kok);
  const router = express.Router();

  router.get(['/', '/index.html', '/login.html'], (req, res, next) => {
    const ad = req.path === '/' ? 'index.html' : req.path.slice(1);
    const html = sayfalar.get(ad);
    if (!html) return next();
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(html);
  });

  if (sayfalar.has('mobil/index.html')) {
    router.get(['/mobil', '/mobil/', '/mobil/index.html'], (req, res) => {
      if (req.path === '/mobil') {
        const soru = req.originalUrl.indexOf('?');
        return res.redirect(301, '/mobil/' + (soru >= 0 ? req.originalUrl.slice(soru) : ''));
      }
      res.set('Cache-Control', 'no-cache');
      res.type('html').send(sayfalar.get('mobil/index.html'));
    });
  }

  if (swMetni) {
    router.get('/mobil/sw.js', (req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.type('application/javascript; charset=utf-8').send(swMetni);
    });
  }

  router.get('/css/kabuk-font.css', (req, res) => {
    res.set('Cache-Control', /[?&]v=/.test(req.originalUrl) ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.type('text/css; charset=utf-8').send(KABUK_FONT_CSS);
  });

  router.get('/js/tembel-yukle.js', (req, res) => {
    res.set('Cache-Control', /[?&]v=/.test(req.originalUrl) ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.type('application/javascript; charset=utf-8').send(TEMBEL_YUKLE_JS);
  });

  for (const [adres, dosya] of Object.entries(OCR_DOSYALARI)) {
    router.get(adres, (req, res, next) => {
      kutuphaneDosyasiniGonder(res, dosya, next);
    });
  }
  for (const [adres, dosya] of Object.entries(PADDLE_DOSYALARI)) {
    router.get(adres, (req, res, next) => {
      res.type(adres.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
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
  return router;
}

if (require.main === module) statikManifestiYaz(undefined, undefined, { kurulumIcin: true });

module.exports = { statikSunucu, surumHesapla, sayfaHazirla, swHazirla, statikManifestiYaz, PADDLE_ORT_DOSYALARI, PADDLE_ORT_SUNUCU_DOSYALARI };
