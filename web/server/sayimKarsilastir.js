// Sayim sonucu ile sistem stogunun karsilastirmasi (saf hesap; veritabanina dokunmaz).
// Fark = (sayilan + sayildiktan sonraki net hareket) - sistem stogu. Sayim surerken satis ya da mal kabul
// olursa sayilan adet eskir; bu yuzden sonraki net hareket eklenir (sayimlar.js ile ayni kural).
// Kapanmis sayimda kapanis anindaki kayitli fark kullanilir.

const { gecerliGun } = require('./zaman');

const SINIFLAR = ['esit', 'eksik', 'fazla'];
const VARSAYILAN_SKT_ESIKLERI = Object.freeze([30, 60, 90, 180]);
const GUN_MS = 86400000;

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
    seri_yok_kutu: 0, fark_degeri: 0, eksik_degeri: 0, fazla_degeri: 0, sistemde_yok: sistemdeYok, sistemde_yok_kutu: sistemdeYokKutu, sayilmayan
  };
  let kurus = 0;
  let eksikKurus = 0;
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
    const deger = Math.round(fark * Number(s.alis_fiyati || 0) * 100);
    kurus += deger;
    if (deger < 0) eksikKurus -= deger;
  }
  ozet.fark_degeri = kurus / 100;
  ozet.eksik_degeri = eksikKurus / 100;
  ozet.fazla_degeri = (kurus + eksikKurus) / 100;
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

// Ayarlanabilir SKT gün eşiklerini ayrıştırır (varsayılan: 30, 60, 90, 180).
function sktEsikleriCoz(giris) {
  if (giris == null || giris === '') return [...VARSAYILAN_SKT_ESIKLERI];
  const ham = Array.isArray(giris) ? giris : String(giris).split(/[\s,;]+/).filter(Boolean);
  const benzersiz = new Set();
  for (const parca of ham) {
    const n = Number(parca);
    if (!Number.isInteger(n) || n < 1 || n > 3650) return null;
    benzersiz.add(n);
  }
  if (!benzersiz.size || benzersiz.size > 6) return null;
  return [...benzersiz].sort((a, b) => a - b);
}

// SKT'yi geçmiş, ayarlanabilir gün aralıkları (30/60/90/180), son eşiğin üstü veya belirlenemeyen sınıfına ayırır.
function sktGrubu(skt, bugun, esikler = VARSAYILAN_SKT_ESIKLERI) {
  const sinirlar = Array.isArray(esikler) && esikler.length ? esikler : VARSAYILAN_SKT_ESIKLERI;
  const sonEsik = sinirlar[sinirlar.length - 1];
  if (!skt || !gecerliGun(skt) || !gecerliGun(bugun)) {
    return { kod: 'belirsiz', etiket: 'Belirlenemeyen', kalan_gun: null, esik: null, sira: sinirlar.length + 2 };
  }
  const kalanGun = Math.round((Date.parse(`${skt}T00:00:00Z`) - Date.parse(`${bugun}T00:00:00Z`)) / GUN_MS);
  if (kalanGun < 0) {
    return { kod: 'gecmis', etiket: 'Geçmiş', kalan_gun: kalanGun, esik: 0, sira: 0 };
  }
  for (let i = 0; i < sinirlar.length; i++) {
    const gun = sinirlar[i];
    if (kalanGun <= gun) {
      return { kod: String(gun), etiket: `${gun} gün içinde`, kalan_gun: kalanGun, esik: gun, sira: i + 1 };
    }
  }
  return { kod: `${sonEsik}_ustu`, etiket: `${sonEsik} günden uzun`, kalan_gun: kalanGun, esik: sonEsik, sira: sinirlar.length + 1 };
}

// Kutuları aynı kutu iki kez sayılmadan (gtin+seri tekilliği) ürün, raf, parti, şube, SKT ve adede göre gruplar.
function sktGrupla(kutular, { bugun, esikler = VARSAYILAN_SKT_ESIKLERI } = {}) {
  const sinirlar = Array.isArray(esikler) && esikler.length ? esikler : VARSAYILAN_SKT_ESIKLERI;
  const sonEsik = sinirlar[sinirlar.length - 1];
  const ustKod = `${sonEsik}_ustu`;
  const gorulenKutular = new Set();
  const gruplar = new Map();
  const ozet = {
    toplam_kutu: 0,
    toplam_grup: 0,
    gecmis: 0,
    belirsiz: 0,
    [ustKod]: 0,
    araliklar: [
      { kod: 'gecmis', etiket: 'Geçmiş', kutu: 0, grup: 0 },
      ...sinirlar.map((g) => ({ kod: String(g), etiket: `${g} gün içinde`, esik: g, kutu: 0, grup: 0 })),
      { kod: ustKod, etiket: `${sonEsik} günden uzun`, esik: sonEsik, kutu: 0, grup: 0 },
      { kod: 'belirsiz', etiket: 'Belirlenemeyen', kutu: 0, grup: 0 }
    ]
  };
  for (const g of sinirlar) ozet[String(g)] = 0;
  const aralikHarita = new Map(ozet.araliklar.map((a) => [a.kod, a]));

  for (const k of kutular) {
    // Aynı seri numaralı kutu (GTIN + seri_no) asla iki kez sayılmaz; serisiz okumada okuma_id tekildir.
    const tekilAnahtar = k.seri_no
      ? `seri:${String(k.gtin || '').replace(/^0+/, '')}|${k.seri_no}`
      : k.okuma_id
        ? `okuma:${k.okuma_id}`
        : null;
    if (tekilAnahtar) {
      if (gorulenKutular.has(tekilAnahtar)) continue;
      gorulenKutular.add(tekilAnahtar);
    }
    const gecerliSkt = k.skt && gecerliGun(k.skt) ? k.skt : null;
    const sinif = sktGrubu(gecerliSkt, bugun, sinirlar);
    const urunAnahtar = k.ilac_id != null ? `i:${k.ilac_id}` : `g:${k.gtin || k.barkod || ''}`;
    const raf = k.raf || k.bolum_adi || '-';
    const parti = k.parti_no || k.parti || '-';
    const sube = k.sube_adi || k.sube || '-';
    const grupAnahtar = JSON.stringify([urunAnahtar, raf, parti, sube, gecerliSkt || '']);
    let satir = gruplar.get(grupAnahtar);
    if (!satir) {
      satir = {
        ilac_id: k.ilac_id ?? null,
        urun_adi: k.urun_adi || k.ilac_adi || k.gtin || k.barkod || 'Bilinmeyen ürün',
        barkod: k.barkod || k.gtin || null,
        gtin: k.gtin || null,
        raf,
        parti,
        sube,
        skt: gecerliSkt,
        ham_skt: gecerliSkt ? null : (k.skt || null),
        kalan_gun: sinif.kalan_gun,
        sinif: sinif.kod,
        sinif_etiket: sinif.etiket,
        sinif_sira: sinif.sira,
        adet: 0
      };
      gruplar.set(grupAnahtar, satir);
      aralikHarita.get(sinif.kod).grup++;
    }
    satir.adet++;
    ozet.toplam_kutu++;
    ozet[sinif.kod] = (ozet[sinif.kod] || 0) + 1;
    aralikHarita.get(sinif.kod).kutu++;
  }

  const satirlar = [...gruplar.values()].sort((a, b) =>
    a.sinif_sira - b.sinif_sira
    || (a.skt || '9999-99-99').localeCompare(b.skt || '9999-99-99')
    || a.urun_adi.localeCompare(b.urun_adi, 'tr')
    || a.raf.localeCompare(b.raf, 'tr')
    || a.parti.localeCompare(b.parti, 'tr')
  );
  ozet.toplam_grup = satirlar.length;
  return { esikler: sinirlar, ozet, satirlar };
}

// Birinci ve ikinci sayımı karşılaştırır (ikinci sayım birinciye eklenmez, ikisi yan yana değerlendirilir).
function ikinciSayimKarsilastir({
  birinci_sayilan: birinci,
  ikinci_sayilan: ikinci,
  sistem_stok: sistem,
  birinci_sonraki: birinciSonraki = 0,
  ikinci_sonraki: ikinciSonraki = 0,
  alis_fiyati: alis = 0,
  durum = 'acik'
}) {
  const bSay = Number(birinci || 0);
  const iSay = Number(ikinci || 0);
  const sis = Number(sistem || 0);
  const bFark = Math.max(0, bSay + Number(birinciSonraki || 0)) - sis;
  const iFark = Math.max(0, iSay + Number(ikinciSonraki || 0)) - sis;
  const turFarki = iSay - bSay;
  const kurus = (f) => Math.round(f * Number(alis || 0) * 100) / 100;
  let uyum = 'farkli';
  if (durum === 'acik' && iSay === 0) uyum = 'bekliyor';
  else if (iSay === bSay && iFark === 0) uyum = 'ikisi_de_esit';
  else if (iFark === 0) uyum = 'sistemle_esit';
  else if (iSay === bSay) uyum = 'birinci_ile_esit';
  return {
    birinci_fark: bFark,
    ikinci_fark: iFark,
    tur_farki: turFarki,
    birinci_maliyet_farki: kurus(bFark),
    ikinci_maliyet_farki: kurus(iFark),
    uyum
  };
}

module.exports = {
  VARSAYILAN_SKT_ESIKLERI,
  farkHesapla,
  siniflandir,
  ozetle,
  sktDurumu,
  sktEsikleriCoz,
  sktGrubu,
  sktGrupla,
  ikinciSayimKarsilastir
};
