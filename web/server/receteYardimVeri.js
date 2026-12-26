// Reçete Kontrol yardım tablolarının hazır kayıtları (veritabanına bağlanmaz).
// Genel bilgiden yazıldı, DOĞRULANMAMIŞTIR; eczacı düzeltir ve "doğruladım" işaretler.
// "kod" sabittir: güncellemede yalnızca eksik olanlar eklenir, eczacının düzeltmeleri korunur.

// Tanı sözlüğü: hekimin yazdığı kısaltma ya da ad → aday ICD-10 kodları. Seçimi her zaman eczacı yapar.
const TANI_SOZLUGU = [
  { kod: 't-usye', kisaltma: 'ÜSYE', aciklama: 'Üst solunum yolu enfeksiyonu', icd: 'J06.9', dayanak: 'Hazır gelen örnek; ICD-10 listesiyle karşılaştırın' },
  { kod: 't-epistaksis', kisaltma: 'epistaksis', aciklama: 'Burun kanaması', icd: 'R04.0', dayanak: 'Hazır gelen örnek; ICD-10 listesiyle karşılaştırın' }
];

module.exports = { TANI_SOZLUGU };
