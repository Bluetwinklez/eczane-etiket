// Alış faturası fotoğraf yükleme: aynı belge (409 kesin_mukerrer) mesajı ve mevcut faturaya bağlantı verisi
const test = require('node:test');
const assert = require('node:assert/strict');
const FaturalarView = require('../public/js/views/faturalar.js');

test('kesin_mukerrer 409 yanıtı Türkçe mesaj ve mevcut fatura kimliğini verir', () => {
  const hata = FaturalarView.yuklemeHatasi(409, { kod: 'kesin_mukerrer', fatura_id: 42, error: 'Bu özgün belge daha önce #42 numaralı faturaya yüklenmiş.' });
  assert.equal(hata.message, 'Bu belge daha önce yüklenmiş.');
  assert.equal(hata.kod, 'kesin_mukerrer');
  assert.equal(hata.faturaId, 42);
  assert.equal(hata.status, 409);
});

test('adaylı kesin_mukerrer yanıtında fatura_id yoksa ilk adayın kimliği kullanılır', () => {
  const hata = FaturalarView.yuklemeHatasi(409, { kod: 'kesin_mukerrer', adaylar: [{ id: 7 }] });
  assert.equal(hata.faturaId, 7);
});

test('diğer 409 hatalarında sunucunun metni gösterilir ve kimlik yoktur', () => {
  const hata = FaturalarView.yuklemeHatasi(409, { kod: 'mukerrer', error: 'Bu tedarikçinin bu numaralı faturası zaten var' });
  assert.equal(hata.message, 'Bu tedarikçinin bu numaralı faturası zaten var');
  assert.equal(hata.faturaId, null);
});

test('diğer hata kodlarında metin ya da varsayılan mesaj kullanılır', () => {
  assert.equal(FaturalarView.yuklemeHatasi(400, { error: 'Geçersiz' }).message, 'Geçersiz');
  assert.equal(FaturalarView.yuklemeHatasi(500, null).message, 'Fatura gönderilemedi');
  assert.equal(FaturalarView.yuklemeHatasi(500, null).faturaId, null);
});
