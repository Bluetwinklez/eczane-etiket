const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const kaynak = readFileSync(require.resolve('../public/js/satirMenu'), 'utf8');

function hazirla() {
  const olaylar = {};
  const kutu = { top: 700, bottom: 744, left: 280, right: 380 };
  const liste = { style: {}, getBoundingClientRect: () => ({ width: 170, height: 160 }) };
  const ozet = { getBoundingClientRect: () => kutu, focus() {} };
  const menu = { open: true, hasAttribute: () => true, querySelector: (s) => s === 'summary' ? ozet : liste };
  const eskiMenu = { ...menu, hasAttribute: () => false };
  runInNewContext(kaynak, {
    document: { querySelectorAll: () => [menu, eskiMenu].filter((m) => m.open), addEventListener() {} },
    window: { innerWidth: 390, innerHeight: 844, addEventListener: (ad, fn) => { olaylar[ad] = fn; } }
  });
  return { menu, eskiMenu, kutu, liste, olaylar };
}

test('odak kaydırmasında görünür takip menüsü kapanmaz ve ekran içine yerleşir', () => {
  const { menu, eskiMenu, liste, olaylar } = hazirla();
  olaylar.scroll();
  assert.equal(menu.open, true);
  assert.equal(eskiMenu.open, false, 'diğer sayfaların mevcut kaydırma davranışı korunur');
  assert.equal(liste.style.top, '534px');
  assert.equal(liste.style.left, '210px');
});

test('işlem düğmesi ekran dışına çıkınca ya da boyut değişince takip menüsü kapanır', () => {
  const { menu, kutu, olaylar } = hazirla();
  kutu.top = 900; kutu.bottom = 944;
  olaylar.scroll();
  assert.equal(menu.open, false);
  menu.open = true;
  olaylar.resize();
  assert.equal(menu.open, false);
});
