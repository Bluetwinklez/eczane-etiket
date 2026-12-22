const { aktar } = require('./veriTasima');

function tablolariAktar(hazir, secenekler, ilerleme = () => {}, tabloBitti = () => {}) {
  const sonuclar = [];
  let tamamlanan = 0;
  for (const { t, tur, eslestirme, haric } of hazir) {
    const sonuc = { kaynak: t.kaynak, tur };
    try {
      Object.assign(sonuc, aktar(tur, t, eslestirme, {
        ...secenekler, haric, ilerleme: (islenen) => ilerleme(tamamlanan + islenen)
      }));
    } catch {
      sonuc.hata = 'Bu tablo aktarılamadı; hiçbir kaydı değiştirilmedi.';
    }
    tamamlanan += t.satirlar.length;
    ilerleme(tamamlanan);
    sonuclar.push(sonuc);
    tabloBitti(sonuc);
  }
  return sonuclar;
}

module.exports = { tablolariAktar };
