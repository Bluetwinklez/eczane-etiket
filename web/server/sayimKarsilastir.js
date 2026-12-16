// Sayim sonucu ile sistem stogunun karsilastirmasi (saf hesap; veritabanina dokunmaz).
// Fark = (sayilan + sayildiktan sonraki net hareket) - sistem stogu. Sayim surerken satis ya da mal kabul
// olursa sayilan adet eskir; bu yuzden sonraki net hareket eklenir (sayimlar.js ile ayni kural).
// Kapanmis sayimda kapanis anindaki kayitli fark kullanilir.

const SINIFLAR = ['esit', 'eksik', 'fazla'];

function farkHesapla({ sayilan, sistem_stok: sistem, sonraki = 0, kayitli_fark: kayitli }, { kapali = false } = {}) {
  if (sayilan == null) return null;
  if (kapali && kayitli != null) return kayitli;
  return Math.max(0, Number(sayilan) + Number(sonraki || 0)) - Number(sistem || 0);
}

function siniflandir(fark) {
  if (fark == null) return 'sayilmayan';
  return fark === 0 ? 'esit' : fark < 0 ? 'eksik' : 'fazla';
}

// satirlar: sayilan urunler. ekler: { sistemdeYok: grup sayisi, sistemdeYokKutu, sayilmayan: stokta gorunup okunmayan urun sayisi }
function ozetle(satirlar, { sistemdeYok = 0, sistemdeYokKutu = 0, sayilmayan = 0, kapali = false } = {}) {
  const ozet = {
    sayilan_urun: 0, sayilan_kutu: 0, esit: 0, eksik: 0, fazla: 0, eksik_adet: 0, fazla_adet: 0,
    seri_yok_kutu: 0, fark_degeri: 0, sistemde_yok: sistemdeYok, sistemde_yok_kutu: sistemdeYokKutu, sayilmayan
  };
  let kurus = 0;
  for (const s of satirlar) {
    const fark = farkHesapla(s, { kapali });
    const sinif = siniflandir(fark);
    if (!SINIFLAR.includes(sinif)) continue;
    ozet.sayilan_urun++;
    ozet.sayilan_kutu += Number(s.sayilan) || 0;
    ozet.seri_yok_kutu += Number(s.seri_yok_adet) || 0;
    ozet[sinif]++;
    if (sinif === 'eksik') ozet.eksik_adet += -fark;
    if (sinif === 'fazla') ozet.fazla_adet += fark;
    kurus += Math.round(fark * Number(s.alis_fiyati || 0) * 100);
  }
  ozet.fark_degeri = kurus / 100;
  return ozet;
}

// GS1 SKT uyarisi: gecmis, yakin (varsayilan 6 ay) ya da iyi. bugun: YYYY-AA-GG (yerel gun)
function sktDurumu(skt, bugun, ayEsigi = 6) {
  if (!skt || !/^\d{4}-\d{2}-\d{2}$/.test(skt)) return null;
  if (skt < bugun) return 'gecmis';
  const [y, a, g] = bugun.split('-').map(Number);
  const sinir = new Date(Date.UTC(y, a - 1 + ayEsigi, g)).toISOString().slice(0, 10);
  return skt < sinir ? 'yakin' : 'iyi';
}

module.exports = { farkHesapla, siniflandir, ozetle, sktDurumu };
