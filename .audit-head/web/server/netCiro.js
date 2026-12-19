// Kalemin gercek (tahsil edilen) cirosu: satis_kalemleri.ara_toplam kampanya sonrasi tutardir; satis geneline
// uygulanan yuzde indirim ve puanla odenen kisim kaleme yazilmaz. Kar raporlari ve mobil ozet bunu saymazsa
// indirimli satis oldugundan buyuk gorunur. Oran iade hesabiyla aynidir (routes/iadeler.js genelIndirimCarpani).
// Sorguda satislar tablosu "sa" adiyla gecmelidir.
const INDIRIM_CARPANI = `(CASE WHEN sa.ara_toplam - COALESCE(sa.kampanya_indirimi, 0) > 0
  THEN 1.0 - (COALESCE(sa.indirim_tutari, 0) + COALESCE(sa.puan_indirimi, 0)) / (sa.ara_toplam - COALESCE(sa.kampanya_indirimi, 0)) ELSE 1 END)`;
const netCiro = (k = 'sk') => `(${k}.ara_toplam * ${INDIRIM_CARPANI})`;

module.exports = { INDIRIM_CARPANI, netCiro };
