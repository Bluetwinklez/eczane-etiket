const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat } = require('./helpers');

test('statik: HTML tazelenir, js/css surumlu ve bir yil onbellekte, sikistirma acik', async () => {
  const s = await sunucuBaslat();
  try {
    const sayfa = await fetch(s.base + '/', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(sayfa.headers.get('cache-control'), 'no-cache');
    assert.equal(sayfa.headers.get('content-encoding'), 'gzip');
    const html = await sayfa.text();
    const m = html.match(/src="js\/app\.js\?v=([0-9a-f]{10})"/);
    assert.ok(m, 'app.js surumlu baglanmali');
    assert.match(html, new RegExp(`href="css/tema-mavi\\.css\\?v=${m[1]}"`));
    const js = await fetch(`${s.base}/js/app.js?v=${m[1]}`, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(js.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(js.headers.get('content-encoding'), 'gzip');
    assert.equal((await fetch(s.base + '/js/app.js')).headers.get('cache-control'), 'no-cache', 'surumsuz istek dogrulanir');
    assert.equal((await fetch(s.base + '/mobil/sw.js')).headers.get('cache-control'), 'no-cache', 'service worker her zaman taze');
    assert.match((await fetch(s.base + '/fonts/manrope-latin.woff2')).headers.get('cache-control'), /max-age=604800/);
    const login = await (await fetch(s.base + '/login.html')).text();
    assert.match(login, /css\/cam\.css\?v=[0-9a-f]{10}/);
  } finally {
    await s.kapat();
  }
});
