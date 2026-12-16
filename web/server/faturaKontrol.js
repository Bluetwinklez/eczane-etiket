// Alis faturasi onaydan once kontrol listesi.
// Okunan (ya da elle girilen) fatura su bes acidan denetlenir; sorunlu maddeleri eczaci
// tek tek isaretlemeden fatura onaylanamaz (ekranda ve sunucuda ayni liste kullanilir).
const { db } = require('./db');
const { kurus, para, satirMaliyeti } = require('./faturaMaliyet');
const { gecerliGun, yerelGun } = require('./zaman');
const { kampanyaKontrolMaddesi } = require('./tedarikKampanyasi');

const y2 = (n) => Math.round(n * 100) / 100;
// Yuvarlama payi: satir satir yuvarlanan tutarlar fatura toplamindan birkac kurus sapabilir
const TOPLAM_PAYI_KURUS = 100n;
// Turkiye'de ilac ve eczane urunlerinde kullanilan KDV oranlari
const GECERLI_KDV = [0, 1, 10, 20];
// Katalogdaki alis fiyatina gore bu kadar (yuzde) degisim fiyat maddesine girer; ekrandaki rozetlerle ayni esik
const FIYAT_ESIGI = 1;
const EN_FAZLA_DETAY = 12;

const kucuk = (m) => String(m || '').toLocaleLowerCase('tr-TR');
const sozcukler = (m) =>
  kucuk(m)
    .replace(/[^0-9a-zçğıöşüâîû]+/g, ' ')
    .split(' ')
    .filter((s) => s.length >= 2);

// Kataloga baglanamayan satir icin ada gore en fazla 3 oneri (yalnizca katalogda olan urunler)
function adaGoreOneri(ad) {
  const aranan = sozcukler(ad);
  const anahtar = aranan.find((s) => s.length >= 3 && !/^\d+$/.test(s));
  if (!anahtar) return [];
  const adaylar = db.prepare('SELECT id, ad, barkod FROM ilaclar WHERE instr(arama_metni, ?) > 0 LIMIT 200').all(anahtar);
  const kume = new Set(aranan);
  return adaylar
    .map((u) => {
      const us = new Set(sozcukler(u.ad));
      let ortak = 0;
      for (const s of kume) if (us.has(s)) ortak++;
      return { ...u, puan: ortak / Math.max(kume.size, us.size, 1) };
    })
    .filter((u) => u.puan > 0)
    .sort((a, b) => b.puan - a.puan || a.ad.localeCompare(b.ad, 'tr'))
    .slice(0, 3)
    .map(({ id, ad: urunAd, barkod }) => ({ id, ad: urunAd, barkod }));
}

const kisalt = (dizi) => (dizi.length > EN_FAZLA_DETAY ? [...dizi.slice(0, EN_FAZLA_DETAY), `+${dizi.length - EN_FAZLA_DETAY} satır daha`] : dizi);

// fatura: faturalar satiri (sube_id, id, tedarikci_*, fatura_no, kdv_haric, kdv, toplam)
// kalemler: fatura_kalemleri satirlari (sira, urun_adi, barkod, miktar, mf, birim_fiyat, iskonto_orani, kdv_orani, kdv_tutari, tutar, ilac_id)
function kontrolListesi(fatura, kalemler) {
  const maddeler = [];
  const sira = (k, i) => k.sira || i + 1;
  const maliyetler = kalemler.map((k) => satirMaliyeti({ ...k, para_birimi: fatura.para_birimi }));

  // 1) Satir toplamlari fatura toplamlarini tutuyor mu?
  {
    const toplam = (alan) => maliyetler.reduce((t, k) => {
      const deger = kurus(k[alan]);
      return t === null || deger === null ? null : t + deger;
    }, 0n);
    const net = toplam('tutar');
    const kdv = toplam('kdv_tutari');
    const detay = [];
    let sorun = false;
    const fark = (ad, satir, belgeTutari) => {
      const beklenen = kurus(belgeTutari);
      if (beklenen === null) return;
      if (satir === null) {
        detay.push(`${ad}: tutarı eksik satır var, toplam karşılaştırılamadı.`);
        sorun = true;
        return;
      }
      const farkKurus = satir - beklenen;
      if (farkKurus) detay.push(`${ad}: satırların toplamı ${para(satir).toFixed(2)}, faturada ${para(beklenen).toFixed(2)} (fark ${para(farkKurus).toFixed(2)})`);
      sorun ||= farkKurus > TOPLAM_PAYI_KURUS || farkKurus < -TOPLAM_PAYI_KURUS;
    };
    if (!kalemler.length) {
      detay.push('Faturada ürün satırı yok.');
      sorun = true;
    } else {
      fark('KDV hariç', net, fatura.kdv_haric);
      fark('KDV', kdv, fatura.kdv);
      fark('Genel toplam', net === null || kdv === null ? null : net + kdv, fatura.toplam);
      maliyetler.forEach((m, i) => {
        if (fatura.kaynak === 'xml' || m.bildirilen_tutar === null || m.hesaplanan_tutar === null) return;
        const farkKurus = kurus(m.hesaplanan_tutar) - kurus(m.bildirilen_tutar);
        if (farkKurus) detay.push(`${sira(kalemler[i], i)}. satır (${kalemler[i].urun_adi}): tutar ${m.bildirilen_tutar.toFixed(2)}, hesaplanan ${m.hesaplanan_tutar.toFixed(2)} (fark ${para(farkKurus).toFixed(2)})`);
        sorun ||= farkKurus > TOPLAM_PAYI_KURUS || farkKurus < -TOPLAM_PAYI_KURUS;
      });
      if ([fatura.kdv_haric, fatura.kdv, fatura.toplam].every((x) => x === null || x === undefined)) {
        detay.push('Faturanın toplam tutarları girilmemiş; satırlarla karşılaştırılamadı.');
        sorun = true;
      }
    }
    const bilgi = detay.length && !sorun ? 'Tutar farkı yuvarlama payı içinde.' : null;
    maddeler.push({ kod: 'toplam', baslik: 'Satır toplamları fatura toplamını tutuyor', sorun_baslik: 'Satır toplamları fatura toplamını tutmuyor', sorun, detay: kisalt(detay), ...(bilgi ? { bilgi } : {}) });
  }

  // 2) KDV oranlari mantikli mi?
  {
    const detay = [];
    kalemler.forEach((k, i) => {
      const oran = k.kdv_orani;
      if (oran === null || oran === undefined) {
        detay.push(`${sira(k, i)}. satır (${k.urun_adi}): KDV oranı boş`);
        return;
      }
      if (!GECERLI_KDV.includes(Number(oran))) {
        detay.push(`${sira(k, i)}. satır (${k.urun_adi}): KDV %${oran} olağan değil (%0, %1, %10 ya da %20 beklenir)`);
        return;
      }
      if (maliyetler[i].tutar !== null && k.kdv_tutari != null) {
        const beklenen = satirMaliyeti({ tutar: maliyetler[i].tutar, kdv_orani: oran }).kdv_tutari;
        if (Math.abs(para(kurus(beklenen) - kurus(k.kdv_tutari))) > Math.max(0.5, Math.abs(beklenen) * 0.02))
          detay.push(`${sira(k, i)}. satır (${k.urun_adi}): KDV tutarı ${Number(k.kdv_tutari).toFixed(2)}, %${oran} ile ${beklenen.toFixed(2)} olmalı`);
      }
    });
    maddeler.push({ kod: 'kdv', baslik: 'KDV oranları ve tutarları mantıklı', sorun_baslik: 'Olağan dışı KDV oranı ya da tutarı var', sorun: detay.length > 0, detay: kisalt(detay) });
  }

  // 3) Ayni tedarikciden ayni fatura numarasi daha once girildi mi?
  {
    const detay = [];
    const no = String(fatura.fatura_no || '').trim();
    const vkn = String(fatura.tedarikci_vkn || '').trim();
    const ad = kucuk(fatura.tedarikci_ad).replace(/\s+/g, ' ').trim();
    const bilgi = no && !vkn && !ad ? 'Tedarikçi bilgisi boş; aynı fatura numarası denetlenemedi.' : null;
    if (!no) detay.push('Fatura numarası boş; daha önce girilip girilmediği denetlenemedi.');
    else if (!bilgi) {
      const ayni = db.prepare(`
        SELECT id, tarih, mal_kabul_id, tedarikci_ad, tedarikci_vkn FROM faturalar
        WHERE sube_id = ? AND id <> ? AND lower(trim(fatura_no)) = lower(?)
          AND (? = '' OR COALESCE(trim(tedarikci_vkn), '') IN ('', ?))
        ORDER BY id
      `).all(fatura.sube_id, fatura.id || 0, no, vkn, vkn);
      for (const x of ayni) {
        const xv = String(x.tedarikci_vkn || '').trim();
        const eslesti = vkn && xv ? vkn === xv : ad && kucuk(x.tedarikci_ad).replace(/\s+/g, ' ').trim() === ad;
        if (eslesti) detay.push(`Aynı numara #${x.id} numaralı faturada da var${x.tarih ? ` (${x.tarih})` : ''}${x.mal_kabul_id ? ', o fatura stoğa alınmış' : ''}.`);
      }
    }
    maddeler.push({ kod: 'mukerrer', baslik: 'Bu fatura daha önce girilmemiş', sorun_baslik: 'Bu fatura numarası daha önce girilmiş olabilir', sorun: detay.length > 0, detay: kisalt(detay), ...(bilgi ? { bilgi } : {}) });
  }

  // 4) Kataloga baglanamayan urun var mi? (ada gore oneri)
  {
    const baglanmamis = kalemler.filter((k) => !k.ilac_id);
    const satirlar = baglanmamis.slice(0, 30).map((k) => ({ sira: k.sira, urun_adi: k.urun_adi, barkod: k.barkod || null, oneriler: adaGoreOneri(k.urun_adi) }));
    const detay = baglanmamis.map((k) => `${k.sira}. satır (${k.urun_adi})${k.barkod ? ` · barkod ${k.barkod}` : ' · barkod yok'}: katalogdaki bir ürüne bağlı değil`);
    maddeler.push({ kod: 'katalog', baslik: 'Bütün ürünler katalogdaki bir ürüne bağlı', sorun_baslik: 'Katalogdaki bir ürüne bağlı olmayan satır var', sorun: baglanmamis.length > 0, detay: kisalt(detay), satirlar, kalan: Math.max(0, baglanmamis.length - satirlar.length) });
  }

  // 5) Alis fiyati degisen urunler (bilgi; zam varsa satis fiyatina bakilsin)
  {
    const urun = db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id = ?');
    const detay = [];
    for (const [i, k] of kalemler.entries()) {
      if (fatura.para_birimi !== 'TRY' || !k.ilac_id || !k.miktar) continue;
      const u = urun.get(k.ilac_id);
      const yeni = maliyetler[i].birim_maliyet_dahil;
      if (!u || !(u.alis_fiyati > 0) || yeni === null) continue;
      const degisim = y2(((yeni - u.alis_fiyati) / u.alis_fiyati) * 100);
      if (Math.abs(degisim) >= FIYAT_ESIGI) detay.push(`${k.urun_adi}: alış ${u.alis_fiyati.toFixed(2)} → ${yeni.toFixed(2)} (${degisim > 0 ? '+' : ''}%${degisim})`);
    }
    maddeler.push({ kod: 'fiyat', baslik: 'Alış fiyatı değişen ürün yok', sorun_baslik: 'Alış fiyatı değişen ürün var', sorun: detay.length > 0, detay: kisalt(detay) });
  }

  // 6) Miadi gecmis SKT iceren satirlar (yalnizca gecmis SKT varsa onay listesine eklenir)
  {
    const bugun = yerelGun();
    const detay = [];
    kalemler.forEach((k, i) => {
      if (typeof k.skt === 'string' && gecerliGun(k.skt) && k.skt < bugun) {
        detay.push(`${sira(k, i)}. satır (${k.urun_adi}): SKT ${k.skt} geçmiş görünüyor`);
      }
    });
    if (detay.length) {
      maddeler.push({ kod: 'skt', baslik: 'Miadı geçmiş SKT yok', sorun_baslik: 'Miadı geçmiş SKT içeren satır var', sorun: true, detay: kisalt(detay) });
    }
  }

  // 7) Kayitli tedarikci kampanyasina uyum (yalnizca faturanin tarihinde gecerli kampanya varsa eklenir)
  {
    const madde = kampanyaKontrolMaddesi(fatura, kalemler);
    if (madde) maddeler.push({ ...madde, detay: kisalt(madde.detay) });
  }

  return maddeler;
}

// Onay isteginde: sorunlu her madde isaretlenmis olmali. Eksik olanlarin kodlarini dondurur.
function isaretsizSorunlar(maddeler, isaretlenen) {
  const set = new Set(Array.isArray(isaretlenen) ? isaretlenen.filter((x) => typeof x === 'string') : []);
  return maddeler.filter((m) => m.sorun && !set.has(m.kod)).map((m) => m.kod);
}

module.exports = { kontrolListesi, isaretsizSorunlar, adaGoreOneri, GECERLI_KDV };
