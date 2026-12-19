const { toCsv } = require('../export');

// Depo B2B portallarinin "dosyadan siparis" ekranlari barkod + adet sutunlarini okur
const CSV_SUTUNLARI = [
  { alan: 'barkod', baslik: 'Barkod' },
  { alan: 'ilac_adi', baslik: 'Ürün' },
  { alan: 'istenen_adet', baslik: 'Adet' },
  { alan: 'tahmini_birim_fiyat', baslik: 'Birim Fiyat' }
];

function siparisGonder(f) {
  return { durum: 'dosya', ad: `siparis-${f.siparis.id}.csv`, icerik: '\ufeff' + toCsv(f.kalemler, CSV_SUTUNLARI) };
}

module.exports = { siparisGonder };
