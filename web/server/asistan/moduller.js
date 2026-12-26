// Asistan izinlerindeki bölümler. Her aracın bölümü adının ilk parçasından bulunur; okuma ve yazma ayrı kapatılır.
// Rol ve ekran sınırı aracın kendi rollerindedir: buradaki ayar yetkiyi yalnız daraltır, genişletmez.
const MODULLER = [
  ['urun', 'Ürün kartı ve fiyat'],
  ['stok', 'Stok, parti ve miat'],
  ['satis', 'Satış, iade ve kampanya'],
  ['kasa', 'Kasa'],
  ['fatura', 'Fatura ve mal kabul'],
  ['tedarikci', 'Tedarikçi'],
  ['odeme', 'Ödeme, çek ve banka'],
  ['siparis', 'Sipariş ve transfer'],
  ['sayim', 'Sayım ve kalite'],
  ['rapor', 'Raporlar'],
  ['gider', 'Giderler'],
  ['gorev', 'Görev, not ve vardiya'],
  ['musteri', 'Müşteri ve veresiye'],
  ['ayar', 'İşletme bilgileri'],
];
const ON_EKLER = { iade: 'satis', iptal: 'satis', kampanya: 'satis', alacak: 'satis', finans: 'fatura', malkabul: 'fatura', cek: 'odeme', banka: 'odeme',
  transfer: 'siparis', depoiade: 'siparis', kalite: 'sayim', etiket: 'stok', not: 'gorev', vardiya: 'gorev', nobet: 'gorev',
  veresiye: 'musteri', istek: 'musteri', hatirlatma: 'musteri' };
const ADLAR = new Set(MODULLER.map(([ad]) => ad));

function modulu(aracAdi) {
  const on = aracAdi.split('.')[0];
  const ad = ON_EKLER[on] ?? on;
  return ADLAR.has(ad) ? ad : null;
}

const MODUL_IZINLERI = MODULLER.flatMap(([ad]) => [`${ad}.okuma`, `${ad}.yazma`]);

module.exports = { MODULLER, MODUL_IZINLERI, modulu };
