const URUN_TIPLERI = {
  ilac: 'İlaç',
  dermokozmetik: 'Dermokozmetik',
  takviye: 'Gıda Takviyesi',
  medikal: 'Medikal Ürün',
  diger: 'Diğer'
};

const RECETE_TURLERI = {
  beyaz: 'Beyaz (normal)',
  kirmizi: 'Kirmizi (narkotik)',
  yesil: 'Yesil (psikotrop)',
  mor: 'Mor',
  turuncu: 'Turuncu'
};
// Bu turlerdeki ilaclar icin kontrollu ilac defteri tutulur
const KONTROLLU_TURLER = ['kirmizi', 'yesil'];

// Urun karti sinirlari: elle giris, CSV ice aktarma ve toplu fiyat ayni sinirlari kullanir
// (yanlis tusla dev fiyat ya da adet girilmesin, serbest metin kaydi sisirmesin)
const URUN_SINIRLARI = Object.freeze({
  EN_YUKSEK_FIYAT: 1e7,
  EN_BUYUK_ADET: 1000000,
  METIN: Object.freeze({ ad: 200, barkod: 64, kategori: 100, uretici: 150, etken_madde: 300, parti_no: 100 })
});

module.exports = { URUN_TIPLERI, RECETE_TURLERI, KONTROLLU_TURLER, URUN_SINIRLARI };
