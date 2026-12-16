const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');

// Satis ekrani: klavye kisayolu modul duzeyinde bir kapanista tutulmaz (son POS ekranini bellekte
// tutardi); sayfa omruna bagli belgeDinleyicisi ile baglanir.
const kaynak = readFileSync(require.resolve('../public/js/views/satis.js'), 'utf8');

test('satış kısayolu modül düzeyinde kapanış tutmaz, sayfa yaşam döngüsüne bağlanır', () => {
  assert.doesNotMatch(kaynak, /^\s{2}let\s+genelKisayolDinleyici\b/m);
  assert.doesNotMatch(kaynak, /document\.addEventListener\('keydown'/);
  assert.match(kaynak, /SayfaIsleri\.belgeDinleyicisi\(container, 'keydown'/);
});
