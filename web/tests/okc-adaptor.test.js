const { test } = require('node:test');
const assert = require('node:assert/strict');
const { okcOlustur } = require('../server/okc');
const { testAdaptoru } = require('../server/okc/testAdaptoru');

const satis = {
  terminal: 'deneme-kasa', islemId: 'ornek-satis', toplamKurus: 2599,
  kalemler: [{ urunKodu: '1001', adet: 1, tutarKurus: 2599, kdvBazPuan: 1000 }],
  odemeler: [{ tur: 'nakit', tutarKurus: 2599 }]
};

test('ÖKC varsayılan olarak kapalıdır ve bağlanan adaptör sözleşmesi denetlenir', async () => {
  const kapali = okcOlustur();
  assert.deepEqual(await kapali.satisGonder(satis), { durum: 'kapali', fisNo: null });
  assert.deepEqual(await kapali.durumSorgula(satis.terminal, satis.islemId), { durum: 'kapali', fisNo: null });
  assert.throws(() => okcOlustur({ satisGonder() {} }), /durum sorgusu/);

  let girdi;
  const deneme = okcOlustur({
    satisGonder(istek) { girdi = istek; return { durum: 'onaylandi', fisNo: 'TEST-1' }; },
    durumSorgula() { return { durum: 'bulunamadi', fisNo: null }; }
  });
  await deneme.satisGonder({ ...satis, musteri: 'Örnek', odemeler: [{ ...satis.odemeler[0], kartVerisi: 'Örnek' }] });
  assert.deepEqual(girdi, satis);
  await assert.rejects(deneme.satisGonder({ ...satis, toplamKurus: 2500 }), /toplamları/);
  await assert.rejects(deneme.satisGonder({ ...satis, toplamKurus: 2599.5 }), /tutarı/);
});

test('ÖKC test adaptörü kayıp yanıtı, fiş sorgusunu ve tekrar gönderimi ayırır', async () => {
  const deneme = testAdaptoru({ yanitiKaybet: true });
  assert.equal((await deneme.durumSorgula(satis.terminal, satis.islemId)).durum, 'bulunamadi');
  assert.deepEqual(await deneme.satisGonder(satis), { durum: 'belirsiz', fisNo: null, test: true });
  const onceki = await deneme.durumSorgula(satis.terminal, satis.islemId);
  assert.deepEqual(onceki, { durum: 'onaylandi', fisNo: 'TEST-1', test: true });
  assert.deepEqual(await deneme.satisGonder(satis), onceki);
  await assert.rejects(deneme.satisGonder({ ...satis, odemeler: [{ tur: 'kart', tutarKurus: 2599 }] }), /başka bir içerik/);
  assert.equal((await deneme.durumSorgula('baska-kasa', satis.islemId)).durum, 'bulunamadi');
  const ret = testAdaptoru({ reddet: true });
  assert.deepEqual(await ret.satisGonder(satis), { durum: 'reddedildi', fisNo: null, test: true });
});
