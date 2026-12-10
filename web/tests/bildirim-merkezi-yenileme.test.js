const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { setImmediate: sonrakiTur } = require('node:timers/promises');

test('sayfa değişiminde 30 saniye sınırı, gizli sekmede zamanlayıcı durur', async (t) => {
  let simdi = 0;
  let istek = 0;
  let hashchange;
  let zamanlayici;
  const eleman = { hidden: true, addEventListener() {}, setAttribute() {}, classList: { toggle() {} } };
  const document = { hidden: false, getElementById: () => eleman, addEventListener() {} };
  const sandbox = {
    document, Date: { now: () => simdi }, WebDil: { t: (x) => x },
    window: { addEventListener: (_, f) => { hashchange = f; } },
    Api: { get: async () => { istek++; return { ogeler: [] }; } },
    setTimeout: (f) => f(),
    setInterval: (f, ms) => { assert.equal(ms, 60000); zamanlayici = f; }
  };
  const kaynak = fs.readFileSync(path.join(__dirname, '../public/js/bildirimMerkezi.js'), 'utf8');
  vm.runInNewContext(kaynak + '\nBildirimMerkezi.baslat();', sandbox);
  await Promise.resolve();
  simdi = 10000;
  await hashchange();
  simdi = 29999;
  await hashchange();
  t.diagnostic(`Açılış ve ilk 30 saniyede iki geçiş: ${istek} istek`);
  assert.equal(istek, 1);
  simdi = 30000;
  await hashchange();
  assert.equal(istek, 2);
  await sonrakiTur();
  document.hidden = true;
  simdi = 60000;
  await zamanlayici();
  assert.equal(istek, 2);
  document.hidden = false;
  simdi = 120000;
  await zamanlayici();
  assert.equal(istek, 3);
});
