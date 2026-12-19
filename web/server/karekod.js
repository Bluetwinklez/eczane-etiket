// Ilac kutularindaki karekod (GS1 DataMatrix) cozucu. Telefon uygulamasi cevrimdisi tekillestirme icin
// ayni kodu kullandigindan tek kaynak public/mobil/gs1.js dosyasidir (tarayicida window.EczamGS1).
const { karekodCoz, karekodMu, barkodMu, normallestir, tarihCevir, GS } = require('../public/mobil/gs1.js');

module.exports = { karekodCoz, karekodMu, barkodMu, normallestir, tarihCevir, GS };
