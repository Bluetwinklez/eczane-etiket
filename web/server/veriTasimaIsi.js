const { aktar } = require('./veriTasima');
const { satirSayisi } = require('./tabloDisk');
const gecmisSatis = require('./gecmisSatis');

const IPTAL_METNI = 'Aktarım iptal edildi; bu tablodan hiçbir kayıt yazılmadı.';

function tablolariAktar(hazir, secenekler, ilerleme = () => {}, tabloBitti = () => {}) {
  const sonuclar = [];
  let tamamlanan = 0;
  const { iptal, aktarimId, mola } = secenekler;
  const gecmisVar = hazir.some((h) => h.tur === 'gecmis_satis');
  // Yarım kalmış ya da silinmekte olan eski satırlar önce kalkar; yoksa aynı satırlar "zaten var" sayılırdı
  if (gecmisVar) gecmisSatis.yarimlariSil(null, mola);
  for (const { t, tur, eslestirme, haric } of hazir) {
    const sonuc = { kaynak: t.kaynak, tur };
    if (gecmisSatis.iptalMi(iptal)) {
      Object.assign(sonuc, { hata: IPTAL_METNI, iptal: true });
      sonuclar.push(sonuc);
      tabloBitti(sonuc);
      continue;
    }
    try {
      Object.assign(sonuc, aktar(tur, t, eslestirme, {
        ...secenekler, haric, ilerleme: (islenen) => ilerleme(tamamlanan + islenen)
      }));
    } catch (err) {
      if (err instanceof gecmisSatis.IptalHatasi) Object.assign(sonuc, { hata: IPTAL_METNI, iptal: true });
      else sonuc.hata = err?.kod === 'geri_cagirma' ? `${err.message} Onay alınmadığı için bu tablo aktarılmadı.` : 'Bu tablo aktarılamadı; hiçbir kaydı değiştirilmedi.';
    }
    tamamlanan += satirSayisi(t);
    ilerleme(tamamlanan);
    sonuclar.push(sonuc);
    tabloBitti(sonuc);
  }
  // Geçmiş satışlar hep birlikte görünür olur; iptal edildiyse önce biten geçmiş tablosu da kalmaz
  if (gecmisVar) {
    if (sonuclar.some((s) => s.iptal)) {
      gecmisSatis.yarimlariSil(aktarimId, mola);
      for (const s of sonuclar) {
        if (s.tur !== 'gecmis_satis' || s.hata) continue;
        for (const k of Object.keys(s)) if (k !== 'kaynak' && k !== 'tur') delete s[k];
        Object.assign(s, { hata: IPTAL_METNI, iptal: true });
      }
    } else gecmisSatis.yayinla(aktarimId);
  }
  return sonuclar;
}

module.exports = { tablolariAktar };
