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
