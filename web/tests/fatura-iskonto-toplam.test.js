const test = require('node:test');
const assert = require('node:assert/strict');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');
const { kontrolEt } = require('../server/faturaOku');

// Sentetik GİB düzeni: açık matrah satırı yok, "Mal Hizmet Toplam" iskonto öncesi brüt
const KALEMLER = `Sıra Mal Hizmet Miktar Birim Birim Fiyat İskonto Oranı İskonto Tutarı KDV Oranı KDV Tutarı Mal Hizmet Tutarı
1 DENEME ŞURUP 20 Adet 20,00 TL %10,00 40,00 TL %10,00 36,00 TL 360,00 TL
2 DENEME KREM 4 Adet 60,00 TL %20,00 48,00 TL 240,00 TL`;
const oku = (alt, kalemler = '') => metindenFaturaCoz(`SENTETİK ECZA DEPOSU A.Ş.
VKN: 3456789012
Fatura No: SYN2026000000099
Fatura Tarihi: 01.12.2026
${kalemler}
${alt}`);
const alt = (mht, iskonto, kdv, odenecek, ek = '') => `Mal Hizmet Toplam Tutarı: ${mht} TL
Toplam İskonto: ${iskonto} TL
${ek}${kdv}
Ödenecek Tutar: ${odenecek} TL`;
const KDV84 = 'Hesaplanan KDV: 84,00 TL';
const net = (metin) => oku(metin).baslik.kdv_haric;

test('matrah satırı olmayan iskontolu faturada KDV hariç toplam iskonto düşülerek okunur', () => {
  const sonuc = oku(alt('640,00', '40,00', KDV84, '684,00'), KALEMLER);
  assert.equal(sonuc.baslik.kdv_haric, 600);
  assert.equal(sonuc.baslik.mal_hizmet_toplam, 640);
  assert.equal(sonuc.baslik.iskonto, 40);
  assert.equal(sonuc.baslik.kdv, 84);
  assert.equal(sonuc.baslik.toplam, 684);
  assert.equal(sonuc.kalemler.length, 2);
  assert.deepEqual(kontrolEt(sonuc).filter((u) => /fatura toplamından|genel toplamla|ödenecek tutardan/.test(u)), []);
});

test('birden çok KDV oranı ayrı satırlarda yazılmışsa oranların toplamıyla kanıtlanır', () => {
  assert.equal(net(alt('640,00', '40,00', 'Hesaplanan KDV (%10): 36,00 TL\nHesaplanan KDV (%20): 48,00 TL', '684,00')), 600);
  assert.equal(net(alt('1.240,50', '40,25', 'Hesaplanan KDV: 120,03 TL', '1.320,28')), 1200.25);
});

test('tutmayan sayılarda iskonto düşülmez', () => {
  // Mal Hizmet Toplam zaten iskontolu
  assert.equal(net(alt('600,00', '40,00', KDV84, '684,00')), 600);
  // Bir kuruş fark
  assert.equal(net(alt('640,00', '40,00', KDV84, '684,01')), 640);
  // İki ayrı iskonto satırı: ilki tek başına denklemi kurmaz
  assert.equal(net(alt('650,00', '10,00', KDV84, '684,00', 'İskonto Toplamı: 40,00 TL\n')), 650);
  // Ek vergi
  assert.equal(net(alt('640,00', '40,00', KDV84, '694,00', 'Hesaplanan ÖTV: 10,00 TL\n')), 640);
  // KDV ya da ödenecek tutar okunamadı
  assert.equal(net(alt('640,00', '40,00', '', '684,00')), 640);
  assert.equal(net(`Mal Hizmet Toplam Tutarı: 640,00 TL\nToplam İskonto: 40,00 TL\n${KDV84}`), 640);
});

test('tevkifatlı belgede sayılar rastlantıyla tutsa da iskonto düşülmez', () => {
  assert.equal(net(alt('640,00', '40,00', KDV84, '642,00', 'KDV Tevkifatı (%50): 42,00 TL\n')), 640);
  assert.equal(net(alt('600,00', '40,00', KDV84, '644,00', 'KDV Tevkifatı: 40,00 TL\n')), 600);
  assert.equal(net(alt('640,00', '40,00', KDV84, '684,00', 'Tevkifat Tutarı: 0,00 TL\n')), 600);
});

test('açık matrah satırı her zaman önceliklidir', () => {
  for (const etiket of ['KDV Matrahı', 'KDV Hariç Toplam', 'Matrah']) {
    assert.equal(net(alt('640,00', '40,00', KDV84, '684,00', `${etiket}: 610,00 TL\n`)), 610);
  }
});
