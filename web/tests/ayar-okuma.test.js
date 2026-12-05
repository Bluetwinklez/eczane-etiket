// Kayitli ayar bozuksa guvenli varsayilana donulur; musteri ekrani anahtari her karakterle guvenle karsilastirilir
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { ayarYaz } = require('../server/db');
const { isletmeAyarlari } = require('../server/routes/ayarlar');

let sunucu;
let admin;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
after(() => sunucu.kapat());

test('bozuk kasiyer indirim limiti varsayilana doner', async () => {
  for (const bozuk of ['{"kasiyer_indirim_limiti":500}', '{"kasiyer_indirim_limiti":"100"}', '{"kasiyer_indirim_limiti":-1}', 'null', '[1]', '{bozuk', '{"kasiyer_indirim_limiti":null}']) {
    ayarYaz('isletme_ayarlari', bozuk);
    assert.equal(isletmeAyarlari().kasiyer_indirim_limiti, 10, bozuk);
  }
  assert.equal((await admin.put('/api/ayarlar', { kasiyer_indirim_limiti: 25 })).status, 200);
  assert.equal(isletmeAyarlari().kasiyer_indirim_limiti, 25);
  assert.equal((await admin.put('/api/ayarlar', { kasiyer_indirim_limiti: 0 })).status, 200);
  assert.equal(isletmeAyarlari().kasiyer_indirim_limiti, 0, 'sifir gecerli bir limittir');
  await admin.put('/api/ayarlar', { kasiyer_indirim_limiti: 10 });
});

test('musteri ekrani: ozel karakterli yanlis anahtar 403 doner (500 degil)', async () => {
  const dogru = (await admin.get('/api/musteri-ekrani/anahtar')).data;
  const uzunluk = String(dogru.anahtar || '').length || 24;
  for (const deneme of ['ş'.repeat(uzunluk), 'x'.repeat(uzunluk), '']) {
    const r = await fetch(`${sunucu.base}/api/musteri-ekrani/akis?anahtar=${encodeURIComponent(deneme)}`);
    assert.equal(r.status, 403, deneme);
    await r.arrayBuffer();
  }
});
