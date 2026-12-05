// Tarayicida "bugun" UTC ile hesaplanmaz: gece 00:00-03:00 arasi (nobetci eczane) dunun tarihi cikardi
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const kok = path.join(__dirname, '..', 'public');
function dosyalar(klasor) {
  return fs.readdirSync(klasor, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? dosyalar(path.join(klasor, d.name)) : d.name.endsWith('.js') ? [path.join(klasor, d.name)] : []
  );
}

test('ekranlar bugunun tarihini UTC ile hesaplamaz', () => {
  const kotu = dosyalar(kok).filter((f) => !f.includes(path.sep + 'vendor' + path.sep)).filter((f) => /new Date\(\)\.toISOString\(\)\.(slice|substring|substr|split)\(/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(kotu.map((f) => path.relative(kok, f)), []);
});

test('UI.bugun yerel saat farkini uygular', () => {
  const kaynak = fs.readFileSync(path.join(kok, 'js', 'ui.js'), 'utf8');
  const govde = /function bugun\(simdi = new Date\(\)\) \{([\s\S]*?)\n {2}\}/.exec(kaynak);
  assert.ok(govde, 'UI.bugun bulunamadi');
  const bugun = new Function('simdi', govde[1]);
  // Turkiye (UTC+3) saatiyle 6 Aralik 01:30 = UTC 5 Aralik 22:30
  const gece = { getTime: () => Date.UTC(2026, 11, 5, 22, 30), getTimezoneOffset: () => -180 };
  assert.equal(bugun(gece), '2026-12-06');
  const oglen = { getTime: () => Date.UTC(2026, 11, 6, 9, 0), getTimezoneOffset: () => -180 };
  assert.equal(bugun(oglen), '2026-12-06');
});
