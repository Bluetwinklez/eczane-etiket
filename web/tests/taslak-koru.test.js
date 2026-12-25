// Aynı fatura başka yerde değişince: başlıkta yazılan korunur, satırlar tahminle birleştirilmez
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cakismaCoz, bosSatir } = require('../public/js/faturaTablo');

const satir = (urun_adi, kalemId, ilac = '') => ({ ...bosSatir(), urun_adi, _anahtar: String(kalemId), _ds: { kalemId: String(kalemId), sira: '1', ilac } });
const hal = (baslik, ...satirlar) => ({ baslik: { fatura_no: 'A1', notlar: '', ...baslik }, satirlar });

test('başlık: dokunulmayan alan güncellenir, yazılan korunur; ikisi de değiştiyse bildirilir', () => {
  const r = cakismaCoz(hal({}), hal({ notlar: 'benim' }), hal({ notlar: 'diğer', fatura_no: 'A2' }));
  assert.deepEqual(r.baslik, { fatura_no: 'A2', notlar: 'benim' });
  assert.deepEqual(r.degisen, [
    { alan: 'fatura_no', onceki: 'A1', guncel: 'A2', benim: null },
    { alan: 'notlar', onceki: '', guncel: 'diğer', benim: 'benim' }
  ]);
});

test('satırlar: yalnız değişen taraf alınır, iki taraf farklı değiştiyse sorulur', () => {
  const temel = hal({}, satir('X', 1), satir('Y', 2));
  const benim = hal({}, satir('X benim', 1), satir('Y', 2));
  const diger = hal({}, satir('X', 1), satir('Y diğer', 2));
  assert.equal(cakismaCoz(temel, temel, diger).satirKaynagi, 'guncel');
  assert.equal(cakismaCoz(temel, benim, temel).satirKaynagi, 'benim');
  const ikisi = cakismaCoz(temel, benim, diger);
  assert.equal(ikisi.satirKaynagi, 'sor', 'farklı satırlar değişse de birleştirilmez');
  assert.deepEqual(ikisi.satirlar, benim.satirlar, 'seçilene kadar kullanıcının satırları durur');
  assert.equal(cakismaCoz(temel, benim, benim).satirKaynagi, 'guncel', 'aynı değişiklik sorulmaz');
  // Ürün bağlantısı da satır değişikliğidir
  assert.equal(cakismaCoz(temel, benim, hal({}, satir('X', 1), satir('Y', 2, '7'))).satirKaynagi, 'sor');
});

test('satırlar: içerik aynı, kayıt numarası yenilenmişse yazılan satır yeni numaraya bağlanır', () => {
  const temel = hal({}, satir('X', 1));
  const r = cakismaCoz(temel, hal({}, satir('X benim', 1), satir('Yeni', '')), hal({ notlar: 'n' }, satir('X', 9)));
  assert.equal(r.satirKaynagi, 'benim');
  assert.deepEqual(r.satirlar.map((s) => [s.urun_adi, s._ds.kalemId]), [['X benim', '9'], ['Yeni', '']]);
});
