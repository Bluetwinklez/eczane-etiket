const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('hızlı satış düğmesi zamanlayıcı kurmadan oturum ve sayfa değişimini izler', () => {
  const dugme = { setAttribute() {}, addEventListener() {} };
  const kullaniciAlani = {};
  let oturumDegisti;
  let hashDegisti;
  const ortam = {
    CURRENT_USER: null,
    location: { pathname: '/', hash: '' },
    WebDil: { t: (s) => s },
    Views: { satis: { render() {} } },
    Ikon: { svg: () => '' },
    window: { addEventListener(tur, fn) { if (tur === 'hashchange') hashDegisti = fn; } },
    document: {
      readyState: 'complete', body: { appendChild() {} }, addEventListener() {},
      createElement: () => dugme, getElementById: (id) => id === 'user-name' ? kullaniciAlani : null
    },
    setInterval: () => assert.fail('Düğme için zamanlayıcı kuruldu'),
    MutationObserver: class {
      constructor(fn) { oturumDegisti = fn; }
      observe(alan) { assert.equal(alan, kullaniciAlani); }
      disconnect() {}
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/hizliSatis.js'), 'utf8'), ortam);
  assert.equal(dugme.hidden, true);
  ortam.CURRENT_USER = {};
  oturumDegisti();
  assert.equal(dugme.hidden, false);
  ortam.location.hash = '#satis';
  hashDegisti();
  assert.equal(dugme.hidden, true);
  ortam.location.hash = '#anasayfa';
  hashDegisti();
  assert.equal(dugme.hidden, false);
});
