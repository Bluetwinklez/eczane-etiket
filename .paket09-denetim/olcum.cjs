const path = require('node:path');
const { chromium } = require('@playwright/test');
const { performance } = require('node:perf_hooks');

const ortancaP95 = (sayilar) => {
  const s = [...sayilar].sort((a, b) => a - b);
  return [(s[9] + s[10]) / 2, s[18]].map((n) => +n.toFixed(2));
};

async function olc(browser, kok, mobil) {
  const { girisliIstemci } = require(path.join(kok, 'web/tests/helpers'));
  const app = require(path.join(kok, 'web/server/app'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  let yanitlar;
  server.prependListener('request', (req, res) => {
    if (!yanitlar || req.url.startsWith('/api/')) return;
    const kayit = { url: req.url, bayt: 0 };
    yanitlar.push(kayit);
    for (const ad of ['write', 'end']) {
      const asil = res[ad];
      res[ad] = function (parca, ...args) {
        if (typeof parca === 'string' || ArrayBuffer.isView(parca)) kayit.bayt += Buffer.byteLength(parca);
        return asil.call(this, parca, ...args);
      };
    }
    res.on('finish', () => { kayit.kontrol = res.getHeader('cache-control'); });
  });
  const ornekler = [];
  try {
    const istemci = await girisliIstemci(base, 'admin');
    const [name, ...parcalar] = istemci.cerez().split('=');
    for (let i = 0; i < 20; i++) {
      const context = await browser.newContext({ viewport: mobil ? { width: 390, height: 844 } : { width: 1366, height: 768 } });
      try {
        await context.addCookies([{ name, value: parcalar.join('='), url: base }]);
        const page = await context.newPage();
        yanitlar = [];
        const baslangic = performance.now();
        const response = await page.goto(base + (mobil ? '/mobil/' : '/'));
        if (!response.ok()) throw new Error('Navigasyon: ' + response.status());
        if (mobil) await page.locator('#alt-gezinme').waitFor();
        else await page.locator('#app-shell, main').first().waitFor();
        await page.evaluate(() => document.fonts.ready.then(() => true));
        if (mobil) {
          await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        }
        const ms = performance.now() - baslangic;
        const sayfa = await page.evaluate(async (mobil) => {
          const kaynaklar = performance.getEntriesByType('resource');
          const font = kaynaklar.filter((x) => new URL(x.name).pathname.endsWith('.woff2')).reduce((n, x) => n + x.encodedBodySize, 0);
          const gorsel = kaynaklar.filter((x) => x.initiatorType === 'img').reduce((n, x) => n + x.encodedBodySize, 0);
          const betik = document.querySelectorAll('script[src]').length;
          if (!mobil) return { font, gorsel, betik };
          const onbellekler = await caches.keys();
          const onbellek = await caches.open(onbellekler.find((ad) => ad.startsWith('eczanem-mobil-')));
          const anahtarlar = await onbellek.keys();
          const govdeler = await Promise.all(anahtarlar.map(async (istek) => (await (await onbellek.match(istek)).arrayBuffer()).byteLength));
          return { font, gorsel, betik, cache: govdeler.reduce((n, x) => n + x, 0), kayit: anahtarlar.length };
        }, mobil);
        const ag = yanitlar.reduce((n, x) => n + x.bayt, 0);
        ornekler.push({ ms, ag: ag / 1024, font: sayfa.font / 1024, gorsel: sayfa.gorsel / 1024,
          betik: sayfa.betik, ...(mobil && { cache: sayfa.cache / 1024, kayit: sayfa.kayit }) });
        if (i === 0) console.log('Başlıklar', yanitlar.filter(({ url }) => /^(?:\/$|\/mobil\/(?:$|sw\.js|mobil\.js)|\/js\/app\.js)/.test(url)).map(({ url, kontrol }) => [url.replace(/\?.*/, ''), kontrol]));
        yanitlar = undefined;
      } finally {
        await context.close();
      }
    }
    return Object.fromEntries(Object.keys(ornekler[0]).map((ad) => [ad, ortancaP95(ornekler.map((x) => x[ad]))]));
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.ECZAM_CHROMIUM_PATH });
  try {
    console.log('Chrome', browser.version());
    for (const [ad, kok] of [['önce', path.join(__dirname, 'ana')], ['sonra', path.dirname(__dirname)]]) {
      for (const mobil of [false, true]) console.log(ad, mobil ? 'mobil' : 'masaüstü', await olc(browser, kok, mobil));
    }
  } finally {
    await browser.close();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });
