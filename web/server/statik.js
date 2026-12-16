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
const SURUMLU_SAYFALAR = ['index.html', 'login.html'];
const MOBIL_SAYFA = 'mobil/index.html';
const MOBIL_SW = 'mobil/sw.js';

// Aynı kaynaklı dış betik olarak sunulur. Ağ hatası sonraki denemeyi engellemez.
function ozellikleriHazirla(tarayici, surum, mobil) {
  const { document } = tarayici;
  const istekler = new Map();
  async function yukle(yol, ad, hataMetni) {
    if (!istekler.has(yol)) {
      const onceki = tarayici[ad];
      const istek = new Promise((resolve, reject) => {
        const betik = document.createElement('script');
        betik.src = `${yol}?v=${surum}`;
        const hata = () => {
          betik.remove();
          reject(new Error(hataMetni));
        };
        betik.onload = () => tarayici[ad] && tarayici[ad] !== onceki ? resolve(tarayici[ad]) : hata();
        betik.onerror = hata;
        document.head.appendChild(betik);
      });
      istekler.set(yol, istek);
    }
    try {
      return await istekler.get(yol);
    } catch (err) {
      istekler.delete(yol);
      throw err;
    }
  }

  tarayici.FaturaOCR ??= {
    async oku(...args) {
      const ocr = await yukle('/js/fatura-ocr.js', 'FaturaOCR', 'Yerel OCR için bağlantıyı kontrol edip yeniden deneyin.');
      return ocr.oku(...args);
    }
  };
  if (!mobil) {
    tarayici.EczamBelgeler ??= {
      async ac(...args) {
        try {
          const belgeler = await yukle('/js/belgeler.js', 'EczamBelgeler', 'Belgeler yüklenemedi.');
          return await belgeler.ac(...args);
        } catch (err) {
          tarayici.UI.toast(err.message, 'error');
        }
      }
    };
    return;
  }

  // Mevcut kamera ve fotoğraftan QR akışlarının eşzamanlı kurucusunu koru.
  // İpuçlarının gerçek ZXing değerlerini ilk okuma sırasında çöz.
  tarayici.ZXing ??= {
    DecodeHintType: { POSSIBLE_FORMATS: 'POSSIBLE_FORMATS', TRY_HARDER: 'TRY_HARDER' },
    BarcodeFormat: { EAN_13: 'EAN_13', EAN_8: 'EAN_8', CODE_128: 'CODE_128', QR_CODE: 'QR_CODE', DATA_MATRIX: 'DATA_MATRIX' },
    BrowserMultiFormatReader: class {
      constructor(ipuclari, aralik) {
        this.ipuclari = ipuclari;
        this.aralik = aralik;
      }

      async okuyucu() {
        const kutuphane = await yukle('/mobil/vendor/zxing.min.js', 'ZXing', 'Tarayıcı ilk kullanım için bağlantı gerektiriyor.');
        if (this.durdu) return null;
        const ipuclari = new Map([...this.ipuclari].map(([ad, deger]) => [
          kutuphane.DecodeHintType[ad],
          ad === 'POSSIBLE_FORMATS' ? deger.map((tur) => kutuphane.BarcodeFormat[tur]) : deger
        ]));
        this.asilOkuyucu = new kutuphane.BrowserMultiFormatReader(ipuclari, this.aralik);
        return this.asilOkuyucu;
      }

      async decodeFromConstraints(kisitlar, video, okundu) {
        const okuyucu = await this.okuyucu();
        if (video.isConnected) return okuyucu?.decodeFromConstraints(kisitlar, video, okundu);
      }

      async decodeFromImageUrl(url) {
        return (await this.okuyucu())?.decodeFromImageUrl(url);
      }

      reset() {
        this.durdu = true;
        this.asilOkuyucu?.reset();
      }
    }
  };
}

const BASLANGIC_OZETI = crypto.createHash('sha256').update(ozellikleriHazirla.toString()).digest('hex');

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

function varlikYollari(kok) {
  return ['js', 'css', 'mobil', 'fonts', 'img', 'index.html', 'login.html', 'favicon.svg', 'gizlilik.html']
    .map(yol => path.join(kok, yol))
    .flatMap(yol => {
      const bilgi = fs.statSync(yol, { throwIfNoEntry: false });
      return bilgi?.isDirectory() ? dosyalar(yol) : bilgi ? [yol] : [];
    })
    .map(yol => path.relative(kok, yol).split(path.sep).join('/')).sort();
}

// Göreli yollar sayesinde paket ve kurulu kopya aynı içerik sürümünü kullanır.
function surumHesapla(kok = KOK, yollar = varlikYollari(kok)) {
  const h = crypto.createHash('sha1').update(BASLANGIC_OZETI).update('\0');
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
    sema: 2,
    uygulamaSurumu: UYGULAMA_SURUMU,
    baslangicOzeti: BASLANGIC_OZETI,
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
    if (manifest?.sema === 2 && manifest.uygulamaSurumu === UYGULAMA_SURUMU && manifest.baslangicOzeti === BASLANGIC_OZETI &&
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
  const varlik = dosya === MOBIL_SAYFA
    ? /((?:src|href)=")([^/"?#]+\.(?:js|css))"/g
    : /((?:src|href)=")((?:js|css)\/[^"?#]+\.(?:js|css))"/g;
  return html.replace(varlik, `$1$2?v=${surum}"`);
}

function kutuphaneDosyasiniGonder(res, dosya, next) {
  // Sabit dosyanın üst dizini noktayla başlayabilir (ör. .codex/worktrees).
  // İstek yolunu dosya adına çevirmeden yalnız bu dosyayı kendi kökünden sun.
  res.sendFile(path.basename(dosya), { root: path.dirname(dosya), maxAge: '7d' }, (err) => { if (err) next(err); });
}

function statikSunucu({ kok = KOK, manifestYolu = MANIFEST_YOLU } = {}) {
  const surum = manifestSurumunuOku(kok, manifestYolu) ?? surumHesapla(kok);
  const sayfalar = new Map(SURUMLU_SAYFALAR.map((d) => [d, sayfaHazirla(d, surum, kok)]));
  const mobilVar = fs.existsSync(path.join(kok, MOBIL_SAYFA));
  if (mobilVar) sayfalar.set(MOBIL_SAYFA, sayfaHazirla(MOBIL_SAYFA, surum, kok));
  const swYolu = path.join(kok, MOBIL_SW);
  const sw = mobilVar && fs.existsSync(swYolu) ? fs.readFileSync(swYolu, 'utf8').replace('__STATIK_SURUM__', surum) : null;
  const hataYakalaYolu = path.join(kok, 'js/hataYakala.js');
  const hataYakala = fs.existsSync(hataYakalaYolu) ? fs.readFileSync(hataYakalaYolu, 'utf8') : '';
  const baslangicBetigi = (mobil) => `(${ozellikleriHazirla})(globalThis, ${JSON.stringify(surum)}, ${mobil});\n`;
  const baslangic = new Map([
    ['/js/baslangic.js', hataYakala + '\n' + baslangicBetigi(false)],
    ['/mobil/baslangic.js', baslangicBetigi(true)]
  ]);
  const router = express.Router();

  // Bir önceki mobil sürümün URL'sine yeni betik veya HTML yazılmasını önle.
  router.use((req, res, next) => {
    const mobilVarlik = /^\/mobil\/(?:$|index\.html$|.*\.(?:js|css)$)/i.test(req.path);
    if (req.query.v && req.query.v !== surum && (mobilVarlik || req.path === '/js/fatura-ocr.js')) {
      return res.set('Cache-Control', 'no-store').sendStatus(409);
    }
    next();
  });

  router.get(['/', '/index.html', '/login.html', '/mobil/', '/mobil/index.html'], (req, res, next) => {
    const ad = req.path === '/' ? 'index.html' : req.path === '/mobil/' ? MOBIL_SAYFA : req.path.slice(1);
    const html = sayfalar.get(ad);
    if (!html) return next();
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(html);
  });

  router.get('/mobil/sw.js', (req, res, next) => {
    if (!sw) return next();
    res.set('Cache-Control', 'no-cache').type('text/javascript').send(sw);
  });

  router.get([...baslangic.keys()], (req, res, next) => {
    const betik = baslangic.get(req.path);
    if (!betik) return next();
    res.set('Cache-Control', req.query.v === surum ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.type('text/javascript').send(betik);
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
  return router;
}

if (require.main === module) statikManifestiYaz(undefined, undefined, { kurulumIcin: true });

module.exports = { statikSunucu, surumHesapla, sayfaHazirla, statikManifestiYaz };
