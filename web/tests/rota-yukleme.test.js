const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Rotalar yüklenirken gerçek veritabanı açılmasın.
process.env.ECZANEM_DB_PATH = ':memory:';

const rotaDizini = path.join(__dirname, '../server/routes');
const rotaDosyalari = fs.readdirSync(rotaDizini).filter((dosya) => dosya.endsWith('.js'));

test('sunucu rota modüllerinin tümü yüklenebilir', async (t) => {
  assert.ok(rotaDosyalari.length > 0);
  for (const dosya of rotaDosyalari) {
    await t.test(dosya, () => {
      require(path.join(rotaDizini, dosya));
    });
  }
});
