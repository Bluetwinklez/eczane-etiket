const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { Script } = require('node:vm');

const oku = (dosya) => readFileSync(join(__dirname, '..', dosya), 'utf8');

test('sayfa geçişi, fatura ve veri taşıma dosyaları ayrıştırılabilir', () => {
  for (const dosya of [
    'e2e/sekme-gecis.spec.js', 'tests/sekme-gecis.test.js', 'e2e/web.spec.js',
    'public/js/views/faturalar.js', 'public/js/views/veriTasima.js'
  ]) {
    assert.doesNotThrow(() => new Script(oku(dosya), { filename: dosya }), dosya);
  }
});

test('üst arama paleti açar ve Playwright iki test dosyasını da seçer', () => {
  const app = oku('public/js/app.js');
  assert.doesNotThrow(() => new Script(app));
  assert.match(app, /getElementById\('ez-top-search'\)\??\.addEventListener\('click', \(\) => CommandPalette\.ac\(\)\)/);
  const { testMatch } = require('../playwright.config').projects.find((proje) => proje.name === 'web');
  assert.ok(testMatch.includes('sekme-gecis.spec.js'));
  assert.ok(testMatch.includes('komut-paleti.spec.js'));
});

test('palet ve arka perdesi ortak gündüz ve gece değişkenlerini kullanır', () => {
  const css = oku('public/css/style.css');
  assert.match(css, /\.cp-box\s*\{\s*background:\s*var\(--ez-surface\);\s*color:\s*var\(--ez-text\);/);
  assert.match(css, /\.cp-dialog::backdrop\s*\{\s*background:\s*var\(--ez-perde\);/);
  assert.match(css, /\.cp-item\.cp-secili\s*\{\s*background:\s*var\(--ez-surface-2\);[^}]*var\(--ez-accent\)/);
});

test('palet stilleri çakışma işareti ve sabit renk içermez, sayfa renkleri korunur', () => {
  const css = oku('public/css/style.css');
  const palet = css.split('/* ---- Komut paleti (Ctrl+K) ---- */')[1].split('.sifre-kural')[0];
  assert.doesNotMatch(palet, /^(?:<{7}|={7}|>{7})/m);
  assert.doesNotMatch(palet, /\.cp-backdrop\b/);
  assert.doesNotMatch(palet, /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b|\brgba?\s*\(/i);
  assert.match(css, /\.badge\.recete-kirmizi\s*\{\s*background:\s*var\(--ez-crit-soft\);\s*color:\s*var\(--ez-crit\);/);
});
