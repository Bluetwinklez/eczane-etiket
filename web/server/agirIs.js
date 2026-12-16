const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const { satirMaliyeti, kurus, para, adetOlcekle, birim, bolYuvarla } = require('./faturaMaliyet');
const { xlsxYaz } = require('./xlsxYaz');
const { csvTamponu } = require('./export');
const { sqlYerelGun } = require('./zaman');

const OLCEK = 100_000_000n;
const TR_SIRALA = new Intl.Collator('tr');
const DEPO_KIYAS_VARSAYILAN_LIMIT = 50;
const DEPO_KIYAS_EN_COK_LIMIT = 500;
const y2 = (n) => Math.round(n * 100) / 100;
const tekDeger = (v) => (Array.isArray(v) ? String(v[0] ?? '') : typeof v === 'string' || typeof v === 'number' ? String(v) : '');

function hizliAdetOlcekle(deger) {
  if (typeof deger === 'number' && Number.isInteger(deger) && deger >= 0 && deger <= 1e7) {
    return BigInt(deger) * OLCEK;
  }
  return adetOlcekle(deger);
}

function hizliKurus(deger) {
  if (typeof deger === 'number' && Number.isFinite(deger) && Math.abs(deger) <= 1e12) {
    const carpim = deger * 100;
    const yuvarlak = Math.round(carpim);
    if (Math.abs(carpim - yuvarlak) < 1e-6) return BigInt(yuvarlak);
  }
  return kurus(deger);
}

function depoKiyasSecenekleri(aralik = {}, { tumu = false } = {}) {
  const bas = /^\d{4}-\d{2}-\d{2}$/.test(String(aralik.bas || '')) ? String(aralik.bas) : '0000-01-01';
  const bit = /^\d{4}-\d{2}-\d{2}$/.test(String(aralik.bit || '')) ? String(aralik.bit) : '9999-12-31';
  const q = tekDeger(aralik.q).trim().slice(0, 100).toLocaleLowerCase('tr-TR');
  const tedarikci = tekDeger(aralik.tedarikci);
  const cokluHam = tekDeger(aralik.sadece_coklu ?? aralik.coklu).trim().toLocaleLowerCase('tr-TR');
  const sadeceCoklu = cokluHam === '1' || cokluHam === 'true' || cokluHam === 'evet';
  const limitHam = aralik.limit === undefined || aralik.limit === '' ? null : Number(tekDeger(aralik.limit));
  const sayfaHam = aralik.sayfa === undefined || aralik.sayfa === '' ? 1 : Number(tekDeger(aralik.sayfa));
  const limit = Number.isInteger(limitHam) && limitHam > 0
    ? Math.min(limitHam, DEPO_KIYAS_EN_COK_LIMIT)
    : DEPO_KIYAS_VARSAYILAN_LIMIT;
  const sayfa = Number.isInteger(sayfaHam) && sayfaHam > 0 ? sayfaHam : 1;
  return { bas, bit, q, tedarikci, sadeceCoklu, tumu, limit, sayfa };
}

function depoKarsilastirmaHesapla(baglanti, subeId, aralik = {}, secenekler) {
  const sec = depoKiyasSecenekleri(aralik, secenekler);
  const satirlar = baglanti
    .prepare(
      `SELECT mkk.ilac_id, i.ad, COALESCE(t.firma_adi, 'Belirtilmemiş') AS tedarikci, COALESCE(mk.fatura_tarihi, date(mk.tarih)) AS tarih,
              mkk.adet, mkk.mf, mkk.birim_maliyet,
              NULL AS birim_fiyat, NULL AS iskonto_orani, NULL AS kdv_orani, NULL AS kdv_tutari, NULL AS tutar,
              0 AS kaynak_sira, mk.id AS kaynak_id, mkk.id AS satir_id
       FROM mal_kabul_kalemleri mkk JOIN mal_kabulleri mk ON mk.id = mkk.mal_kabul_id JOIN ilaclar i ON i.id = mkk.ilac_id
       LEFT JOIN tedarikciler t ON t.id = mk.tedarikci_id
       LEFT JOIN faturalar mf ON mf.id = mk.fatura_id AND mf.sube_id = mk.sube_id
       WHERE mk.sube_id = ? AND COALESCE(mk.fatura_tarihi, date(mk.tarih)) BETWEEN ? AND ?
       AND (mk.fatura_id IS NULL OR mf.para_birimi = 'TRY')
       UNION ALL
       SELECT k.ilac_id, i.ad, COALESCE(f.tedarikci_ad, 'Belirtilmemiş'), COALESCE(f.tarih, date(f.olusturma)),
              k.miktar, COALESCE(k.mf, 0), NULL,
              k.birim_fiyat, k.iskonto_orani, k.kdv_orani, k.kdv_tutari, k.tutar,
              1 AS kaynak_sira, f.id AS kaynak_id, k.id AS satir_id
       FROM fatura_kalemleri k JOIN faturalar f ON f.id = k.fatura_id JOIN ilaclar i ON i.id = k.ilac_id
       WHERE f.sube_id = ? AND f.mal_kabul_id IS NULL AND f.belge_tipi NOT IN ('iade', 'fiyat_farki') AND f.para_birimi = 'TRY'
       AND NOT EXISTS (SELECT 1 FROM mal_kabulleri mk WHERE mk.fatura_id = f.id AND mk.sube_id = f.sube_id)
       AND k.ilac_id IS NOT NULL AND k.miktar > 0 AND COALESCE(f.tarih, date(f.olusturma)) BETWEEN ? AND ?`
    )
    .all(subeId, sec.bas, sec.bit, subeId, sec.bas, sec.bit);
  const urunler = new Map();
  for (const r of satirlar) {
    const adet = hizliAdetOlcekle(r.adet);
    const mf = hizliAdetOlcekle(r.mf ?? 0);
    if (adet === null || mf === null || adet < 0n || mf < 0n) continue;
    const gelen = adet + mf;
    if (gelen === 0n) continue;
    let birimMaliyet = r.birim_maliyet;
    let tutarKurus;
    if (birimMaliyet === null) {
      if (r.tutar !== null && r.kdv_tutari !== null) {
        const net = hizliKurus(r.tutar);
        const kdv = hizliKurus(r.kdv_tutari);
        if (net === null || kdv === null) continue;
        tutarKurus = net + kdv;
        birimMaliyet = birim(tutarKurus, gelen);
        if (birimMaliyet === null) continue;
      } else {
        const m = satirMaliyeti({
          miktar: r.adet,
          mf: r.mf,
          birim_fiyat: r.birim_fiyat,
          iskonto_orani: r.iskonto_orani,
          kdv_orani: r.kdv_orani,
          kdv_tutari: r.kdv_tutari,
          tutar: r.tutar
        });
        if (m?.birim_maliyet_dahil == null) continue;
        birimMaliyet = m.birim_maliyet_dahil;
        tutarKurus = hizliKurus(m.kdv_dahil);
      }
    } else {
      tutarKurus = hizliKurus(birimMaliyet * (r.adet + (r.mf || 0)));
    }
    if (tutarKurus === null) continue;
    let u = urunler.get(r.ilac_id);
    if (!u) {
      u = { ilac_id: r.ilac_id, ad: r.ad, depolar: new Map() };
      urunler.set(r.ilac_id, u);
    }
    let d = u.depolar.get(r.tedarikci);
    if (!d) {
      d = {
        tedarikci: r.tedarikci,
        alim: 0,
        adet: 0,
        mf: 0,
        gelen: 0n,
        tutar: 0n,
        son_tarih: null,
        son_maliyet: null,
        son_kaynak_sira: -1,
        son_kaynak_id: -1,
        son_satir_id: -1,
        en_dusuk: Infinity
      };
      u.depolar.set(r.tedarikci, d);
    }
    d.alim += 1;
    d.adet += r.adet;
    d.mf += r.mf || 0;
    d.gelen += gelen;
    d.tutar += tutarKurus;
    if (birimMaliyet < d.en_dusuk) d.en_dusuk = birimMaliyet;
    // Eski kıyasta aynı güne düşen fatura satırı, önce okunan mal kabul satırının üzerine yazılırdı.
    const dahaYeni = !d.son_tarih
      || r.tarih > d.son_tarih
      || (r.tarih === d.son_tarih && (
        r.kaynak_sira > d.son_kaynak_sira
        || (r.kaynak_sira === d.son_kaynak_sira && (
          r.kaynak_id > d.son_kaynak_id
          || (r.kaynak_id === d.son_kaynak_id && r.satir_id >= d.son_satir_id)
        ))
      ));
    if (dahaYeni) {
      d.son_tarih = r.tarih;
      d.son_maliyet = birimMaliyet;
      d.son_kaynak_sira = r.kaynak_sira;
      d.son_kaynak_id = r.kaynak_id;
      d.son_satir_id = r.satir_id;
    }
  }
  const adaylar = [];
  const ozet = new Map();
  let toplamTasarrufKurus = 0n;
  let cokluDepoUrun = 0;
  let toplamUrun = 0;
  const filtreVar = Boolean(sec.q || sec.tedarikci || sec.sadeceCoklu);

  for (const u of urunler.values()) {
    toplamUrun += 1;
    const sirali = u.depolar.size === 1
      ? [u.depolar.values().next().value]
      : [...u.depolar.values()].sort((a, b) => {
        const fark = a.tutar * b.gelen - b.tutar * a.gelen;
        return fark < 0n ? -1 : Number(fark > 0n);
      });
    const depoSayisi = sirali.length;
    const enUcuz = sirali[0];
    let toplamAdet = 0;
    let toplamTutar = 0n;
    let toplamGelen = 0n;
    let tedarikciEslesiyor = !sec.tedarikci;
    for (let i = 0; i < depoSayisi; i++) {
      const ham = sirali[i];
      toplamAdet += ham.adet + ham.mf;
      toplamTutar += ham.tutar;
      toplamGelen += ham.gelen;
      if (sec.tedarikci && ham.tedarikci === sec.tedarikci) tedarikciEslesiyor = true;
      let o = ozet.get(ham.tedarikci);
      if (!o) {
        o = { tedarikci: ham.tedarikci, urun: 0, en_ucuz: 0, tutarKurus: 0n, mf: 0, adet: 0 };
        ozet.set(ham.tedarikci, o);
      }
      o.urun += 1;
      o.tutarKurus += ham.tutar;
      o.mf += ham.mf;
      o.adet += ham.adet;
      if (depoSayisi > 1 && ham.tedarikci === enUcuz.tedarikci) o.en_ucuz += 1;
    }
    if (depoSayisi > 1) cokluDepoUrun += 1;
    const tasarrufKurus = depoSayisi > 1
      ? bolYuvarla(toplamTutar * enUcuz.gelen - enUcuz.tutar * toplamGelen, enUcuz.gelen)
      : 0n;
    const pozitifTasarruf = tasarrufKurus > 0n ? tasarrufKurus : 0n;
    toplamTasarrufKurus += pozitifTasarruf;
    if (filtreVar) {
      if (sec.sadeceCoklu && depoSayisi <= 1) continue;
      if (!tedarikciEslesiyor) continue;
      if (sec.q && !u.ad.toLocaleLowerCase('tr-TR').includes(sec.q)) continue;
    }
    adaylar.push({
      ilac_id: u.ilac_id,
      ad: u.ad,
      depoSayisi,
      tasarrufKurus: pozitifTasarruf,
      toplamAdet,
      sirali
    });
  }

  const kiyasla = (a, b) => (
    (b.tasarrufKurus > a.tasarrufKurus ? 1 : b.tasarrufKurus < a.tasarrufKurus ? -1 : 0)
    || b.depoSayisi - a.depoSayisi
    || TR_SIRALA.compare(a.ad, b.ad)
    || a.ilac_id - b.ilac_id
  );
  const filtreliUrun = adaylar.length;
  const toplamSayfa = sec.tumu ? 1 : Math.max(1, Math.ceil(filtreliUrun / sec.limit));
  const sayfa = sec.tumu ? 1 : Math.min(sec.sayfa, toplamSayfa);

  let secilenler;
  if (sec.tumu || filtreliUrun <= sayfa * sec.limit * 2) {
    adaylar.sort(kiyasla);
    secilenler = sec.tumu ? adaylar : adaylar.slice((sayfa - 1) * sec.limit, sayfa * sec.limit);
  } else {
    // Yalnizca ilk k = sayfa * limit en iyi ogeyi tut (max-heap: kokte en kotu secili oge durur).
    const k = sayfa * sec.limit;
    const yigin = [];
    for (let i = 0; i < filtreliUrun; i++) {
      const oge = adaylar[i];
      if (yigin.length < k) {
        yigin.push(oge);
        let idx = yigin.length - 1;
        while (idx > 0) {
          const ust = (idx - 1) >> 1;
          if (kiyasla(yigin[idx], yigin[ust]) <= 0) break;
          const tmp = yigin[ust];
          yigin[ust] = yigin[idx];
          yigin[idx] = tmp;
          idx = ust;
        }
      } else if (kiyasla(oge, yigin[0]) < 0) {
        yigin[0] = oge;
        let idx = 0;
        while (true) {
          const sol = idx * 2 + 1;
          const sag = sol + 1;
          let enBuyuk = idx;
          if (sol < k && kiyasla(yigin[sol], yigin[enBuyuk]) > 0) enBuyuk = sol;
          if (sag < k && kiyasla(yigin[sag], yigin[enBuyuk]) > 0) enBuyuk = sag;
          if (enBuyuk === idx) break;
          const tmp = yigin[idx];
          yigin[idx] = yigin[enBuyuk];
          yigin[enBuyuk] = tmp;
          idx = enBuyuk;
        }
      }
    }
    yigin.sort(kiyasla);
    secilenler = yigin.slice((sayfa - 1) * sec.limit, sayfa * sec.limit);
  }

  const sayfaUrunleri = secilenler.map((u) => {
    const depolar = u.sirali.map((d) => ({
      tedarikci: d.tedarikci,
      alim: d.alim,
      adet: d.adet,
      mf: d.mf,
      son_tarih: d.son_tarih,
      son_maliyet: d.son_maliyet,
      en_dusuk: d.en_dusuk,
      ort_maliyet: birim(d.tutar, d.gelen),
      mf_orani: d.adet ? y2((d.mf / d.adet) * 100) : 0,
      tutar: para(d.tutar)
    }));
    const enIyi = depolar[0];
    return {
      ilac_id: u.ilac_id,
      ad: u.ad,
      depo_sayisi: u.depoSayisi,
      en_iyi_depo: enIyi.tedarikci,
      en_iyi_maliyet: enIyi.ort_maliyet,
      fark_yuzde: u.depoSayisi <= 1 ? 0 : enIyi.ort_maliyet ? y2(((depolar[depolar.length - 1].ort_maliyet - enIyi.ort_maliyet) / enIyi.ort_maliyet) * 100) : null,
      olasi_tasarruf: para(u.tasarrufKurus),
      toplam_adet: u.toplamAdet,
      depolar
    };
  });

  return {
    urunler: sayfaUrunleri,
    depolar: [...ozet.values()]
      .map(({ tutarKurus, ...o }) => ({ ...o, tutar: para(tutarKurus), mf_orani: o.adet ? y2((o.mf / o.adet) * 100) : 0 }))
      .sort((a, b) => b.tutar - a.tutar),
    toplam_tasarruf: para(toplamTasarrufKurus),
    toplam_urun: toplamUrun,
    coklu_depo_urun: cokluDepoUrun,
    filtreli_urun: filtreliUrun,
    sayfa,
    limit: sec.tumu ? filtreliUrun : sec.limit,
    toplam_sayfa: toplamSayfa
  };
}

function depoKarsilastirmaExcelUret(baglanti, { subeId, query }) {
  const v = depoKarsilastirmaHesapla(baglanti, subeId, query, { tumu: true });
  const satir = [['Ürün', 'Depo', 'Alım', 'Adet', 'MF', 'MF %', 'Ort. birim maliyet', 'En düşük', 'Son maliyet', 'Son alım', 'Toplam tutar', 'En ucuz depo mu?']];
  for (const u of v.urunler) for (const d of u.depolar) satir.push([u.ad, d.tedarikci, d.alim, d.adet, d.mf, d.mf_orani, d.ort_maliyet, d.en_dusuk, d.son_maliyet, d.son_tarih, d.tutar, u.depo_sayisi > 1 && d.tedarikci === u.en_iyi_depo ? 'Evet' : '']);
  const ozet = [['Depo', 'Ürün sayısı', 'En ucuz olduğu ürün', 'Toplam alım', 'MF %'], ...v.depolar.map((d) => [d.tedarikci, d.urun, d.en_ucuz, d.tutar, d.mf_orani])];
  const tasarruf = [['Ürün', 'Depo sayısı', 'En ucuz depo', 'En ucuz maliyet', 'Fiyat farkı %', 'Olası tasarruf'], ...v.urunler.filter((u) => u.depo_sayisi > 1).map((u) => [u.ad, u.depo_sayisi, u.en_iyi_depo, u.en_iyi_maliyet, u.fark_yuzde, u.olasi_tasarruf])];
  return xlsxYaz([
    { ad: 'Tasarruf', satirlar: tasarruf, genislikler: [40, 10, 30, 14, 12, 14] },
    { ad: 'Depolar', satirlar: ozet, genislikler: [30, 12, 18, 16, 8] },
    { ad: 'Ürün-Depo', satirlar: satir, genislikler: [40, 30, 6, 8, 6, 7, 14, 12, 12, 12, 14, 10] }
  ]);
}

// RFM benzeri müşteri segmentleri: son alım, sıklık ve harcamaya göre
const MUSTERI_SEGMENT_ADLARI = { sadik: 'Sadık', yeni: 'Yeni', risk: 'Kaybedilmek üzere', kayip: 'Kayıp', ara: 'Ara sıra', hic: 'Alışveriş yok' };

// Tarihin bugüne göre kaç gün önce olduğu (negatif = geçmiş)
function gunFarki(tarih) {
  return -Math.floor((Date.now() - new Date(String(tarih).replace(' ', 'T') + 'Z').getTime()) / 86400000);
}

function musteriSegmentleriHesapla(baglanti, idler) {
  const rows = baglanti
    .prepare(
      `SELECT m.id, m.ad_soyad, m.telefon, m.ileti_izni,
              MIN(sa.tarih) AS ilk_alim, MAX(sa.tarih) AS son_alim,
              SUM(CASE WHEN sa.tarih >= datetime('now', '-180 days') THEN 1 ELSE 0 END) AS alim_180,
              COUNT(sa.id) AS alim_toplam,
              ROUND(COALESCE(SUM(CASE WHEN sa.tarih >= datetime('now', '-365 days') THEN sa.toplam_tutar END), 0), 2) AS harcama_365,
              CAST(julianday('now') - julianday(MAX(sa.tarih)) AS INTEGER) AS gun_once
       FROM musteriler m LEFT JOIN satislar sa ON sa.musteri_id = m.id
       ${idler ? 'WHERE m.id IN (SELECT value FROM json_each(?))' : ''}
       GROUP BY m.id ORDER BY harcama_365 DESC, m.ad_soyad`
    )
    .all(...(idler ? [JSON.stringify(idler)] : []));
  return rows.map((r) => {
    let segment;
    if (!r.alim_toplam) segment = 'hic';
    else if (gunFarki(r.ilk_alim) >= -30) segment = 'yeni';
    else if (r.gun_once <= 45 && r.alim_180 >= 4) segment = 'sadik';
    else if (r.gun_once > 120) segment = 'kayip';
    else if (r.gun_once > 45 && r.alim_toplam >= 2) segment = 'risk';
    else segment = 'ara';
    return { ...r, segment, segment_adi: MUSTERI_SEGMENT_ADLARI[segment] };
  });
}

const MUSTERI_CSV_SUTUNLARI = [
  { alan: 'ad_soyad', baslik: 'Ad Soyad' },
  { alan: 'telefon', baslik: 'Telefon' },
  { alan: 'email', baslik: 'E-posta' },
  { alan: 'dogum_tarihi', baslik: 'Doğum Tarihi' },
  { alan: 'adres', baslik: 'Adres' },
  { alan: 'ileti_izni', baslik: 'İleti İzni' },
  { alan: 'segment', baslik: 'Segment' },
  { alan: 'son_alim', baslik: 'Son Alım' },
  { alan: 'bakiye', baslik: 'Veresiye Bakiyesi (TL)' }
];

// Müşteri CSV'si: bakiye müşteri başına sorgu yerine tek gruplu sorguyla, satırlar akarak üretilir.
// TC kimlik no dosyaya yazılmaz; yetki denetimi rotadadır.
function musteriCsvUret(baglanti) {
  const segmentler = new Map(musteriSegmentleriHesapla(baglanti).map((m) => [m.id, m]));
  const bakiyeler = new Map();
  for (const r of baglanti.prepare(
    `SELECT musteri_id, SUM(CASE WHEN tip = 'borc' THEN tutar ELSE -tutar END) AS bakiye
     FROM cari_hareketler GROUP BY musteri_id`
  ).iterate()) bakiyeler.set(r.musteri_id, r.bakiye);
  function* satirlar() {
    const sorgu = baglanti.prepare(
      'SELECT id, ad_soyad, telefon, email, dogum_tarihi, adres, ileti_izni FROM musteriler ORDER BY ad_soyad, id'
    );
    for (const m of sorgu.iterate()) {
      const seg = segmentler.get(m.id);
      yield {
        ...m,
        ileti_izni: m.ileti_izni ? 'Evet' : 'Hayır',
        segment: seg ? seg.segment_adi : '',
        son_alim: seg && seg.son_alim ? seg.son_alim.slice(0, 10) : '',
        bakiye: Math.round((bakiyeler.get(m.id) ?? 0) * 100) / 100
      };
    }
  }
  return csvTamponu(satirlar(), MUSTERI_CSV_SUTUNLARI);
}

const UTS_GUN = /^\d{4}-\d{2}-\d{2}$/;
const UTS_DURUMLARI = ['bekliyor', 'bildirildi', 'gerekmez'];
const UTS_EN_COK_SATIR = 2000;
// aday² < ORAN × toplam kalem ise küçük aday kümesinden başlamak, tarih sırasıyla taramaktan ucuzdur.
const UTS_PLAN_ORANI = 1000;

// Plan seçimi (Paket 18 ölçümü, 180.000 kalem):
// - tarih: satışlardan (şube, tarih) dizini ile yeni → eski taranır, LIMIT erken biter; tarih aralığı
//   dizin aralığıyla daraltılır. Medikal satır yoğunsa en ucuz yol budur.
// - urun: medikal ürünlerden ilac_id dizini ile kaleme, oradan satışa iner. Medikal satış azsa
//   şubenin bütün kalemleri taranmaz. Şube ve tarih satış satırında denetlenir.
// - bildirim: bildirildi/gerekmez listesinde işaretli kayıtlardan başlar.
function utsPlaniSec(baglanti, subeId, durum) {
  const bekliyor = durum === 'bekliyor';
  // Toplam kalem için en büyük kimlik yeterli bir tahmindir. Aday yalnızca eşiğe kadar sayılır.
  const toplam = baglanti.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM satis_kalemleri').get().n;
  const esik = Math.ceil(Math.sqrt(UTS_PLAN_ORANI * toplam));
  const { aday } = baglanti.prepare(
    `SELECT COUNT(*) AS aday FROM (${bekliyor
      ? "SELECT 1 FROM satis_kalemleri WHERE ilac_id IN (SELECT id FROM ilaclar WHERE urun_tipi = 'medikal')"
      : 'SELECT 1 FROM uts_bildirimleri WHERE sube_id = ? AND durum = ?'} LIMIT ?)`
  ).get(...(bekliyor ? [] : [subeId, durum]), esik);
  if (aday >= esik) return 'tarih';
  return bekliyor ? 'urun' : 'bildirim';
}

const UTS_KAYNAKLARI = {
  tarih: `FROM satislar s
       CROSS JOIN satis_kalemleri k ON k.satis_id = s.id
       JOIN ilaclar i ON i.id = k.ilac_id
       LEFT JOIN uts_bildirimleri u ON u.satis_kalem_id = k.id`,
  urun: `FROM ilaclar i
       CROSS JOIN satis_kalemleri k ON k.ilac_id = i.id
       CROSS JOIN satislar s ON s.id = k.satis_id
       LEFT JOIN uts_bildirimleri u ON u.satis_kalem_id = k.id`,
  bildirim: `FROM uts_bildirimleri u
       CROSS JOIN satis_kalemleri k ON k.id = u.satis_kalem_id
       CROSS JOIN satislar s ON s.id = k.satis_id
       JOIN ilaclar i ON i.id = k.ilac_id`
};

// ÜTS defteri satırları: şube, medikal ürün tipi, yerel gün aralığı ve durum. En çok 2000 satır.
// Tarih aralığı önce geniş UTC sınırıyla dizinden daraltılır, kesin yerel gün ardından hesaplanır.
function utsSatirlari(baglanti, subeId, q = {}) {
  const gun = sqlYerelGun('s.tarih');
  const kosul = ["i.urun_tipi = 'medikal'", 's.sube_id = ?'];
  const p = [subeId];
  const bas = typeof q.bas === 'string' && UTS_GUN.test(q.bas) ? q.bas : null;
  const bit = typeof q.bit === 'string' && UTS_GUN.test(q.bit) ? q.bit : null;
  if (bas) {
    kosul.push(`s.tarih >= COALESCE(date(?, '-2 days'), '')`, `${gun} >= ?`);
    p.push(bas, bas);
  }
  if (bit) {
    kosul.push(`s.tarih < COALESCE(date(?, '+3 days'), ':')`, `${gun} <= ?`);
    p.push(bit, bit);
  }
  const durum = UTS_DURUMLARI.includes(q.durum) ? q.durum : 'bekliyor';
  kosul.push(durum === 'bekliyor' ? 'u.satis_kalem_id IS NULL' : 'u.durum = ?');
  if (durum !== 'bekliyor') p.push(durum);
  const plan = utsPlaniSec(baglanti, subeId, durum);
  return baglanti
    .prepare(
      `SELECT k.id AS kalem_id, s.id AS satis_id, ${gun} AS gun, k.ilac_adi, i.barkod, k.adet,
              k.adet - COALESCE((SELECT SUM(adet) FROM iade_kalemleri WHERE satis_kalem_id = k.id), 0) AS net_adet,
              COALESCE(s.hasta_tc, m.tc_no) AS tc, m.ad_soyad AS musteri,
              COALESCE(u.durum, 'bekliyor') AS durum, u.lot, u.seri, u.uts_no, u.notlar, u.bildirim_tarihi
       ${UTS_KAYNAKLARI[plan]}
       LEFT JOIN musteriler m ON m.id = s.musteri_id
       WHERE ${kosul.join(' AND ')}
       ORDER BY s.tarih DESC, k.id DESC LIMIT ${UTS_EN_COK_SATIR}`
    )
    .all(...p)
    .filter((r) => r.net_adet > 0 || durum !== 'bekliyor');
}

// ÜTS dosyası ; ayraçlı ve CRLF satırlıdır. Formül gibi başlayan metin (baştaki boşluk ve tırnak dahil)
// tek tırnakla metne çevrilir; ayraç, tırnak ve satır sonu içeren hücre tırnaklanır.
function utsCsvHucre(v) {
  const s = v == null ? '' : String(v);
  if (/^[\s"']*[=+\-@\t\r]/.test(s)) return `"'${s.replace(/"/g, '""')}"`;
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function utsCsvUret(baglanti, { subeId, query }) {
  const satir = ['﻿Tarih;Satış No;Ürün No (Barkod);Ürün;Lot;Seri;Adet;Alıcı TC;Durum'];
  for (const r of utsSatirlari(baglanti, subeId, query)) {
    satir.push([r.gun, r.satis_id, utsCsvHucre(r.barkod), utsCsvHucre(r.ilac_adi), utsCsvHucre(r.lot), utsCsvHucre(r.seri), r.net_adet, utsCsvHucre(r.tc), r.durum].join(';'));
  }
  return Buffer.from(satir.join('\r\n'), 'utf8');
}

const HAFIF_ISLER = new Map([
  ['depoKarsilastirma', (baglanti, { subeId, query }) => depoKarsilastirmaHesapla(baglanti, subeId, query)],
  ['depoKarsilastirmaExcel', depoKarsilastirmaExcelUret],
  ['musteriCsv', (baglanti) => musteriCsvUret(baglanti)],
  ['panelOzeti', require('./panelOzeti')],
  ['utsCsv', utsCsvUret]
]);

// Hafif isci yolu: db.js ve express'i yuklemeden yalnizca salt okunur SQLite ile calisir.
if (!isMainThread && workerData?.hafif) {
  parentPort.on('message', ({ id, isAdi, veri, veritabani }) => {
    let baglanti;
    try {
      baglanti = new DatabaseSync(veritabani, { readOnly: true });
      baglanti.exec('PRAGMA busy_timeout = 5000; BEGIN');
      let sonuc = HAFIF_ISLER.get(isAdi)(baglanti, veri);
      const tampon = Buffer.isBuffer(sonuc);
      if (tampon && sonuc.byteLength !== sonuc.buffer.byteLength) sonuc = Uint8Array.from(sonuc);
      parentPort.postMessage({ id, sonuc, tampon }, tampon ? [sonuc.buffer] : []);
    } catch (err) {
      parentPort.postMessage({ id, hata: err?.message || String(err), kod: err?.code });
    } finally {
      if (baglanti) {
        try { baglanti.close(); } catch { /* kapatma sirasindaki hata yoksayilir */ }
      }
    }
  });
} else {
  const { baseDb, dbContext } = require('./db');

  const ISCI_SINIRI = 2;
  const ZAMAN_ASIMI_MS = 5 * 60 * 1000;
  const HAFIF_BOSTA_MS = 15 * 1000;
  const sira = [];
  let calisan = 0;
  const bosHafifIsciler = [];
  let hafifIsId = 0;

  const isler = new Map([
    ['stokAnalizi', () => require('./routes/stokAnalizi').agirIsler.liste],
    ['stokExcel', () => require('./routes/stokAnalizi').agirIsler.excel],
    ['faturaExcel', () => require('./routes/faturalar').agirIsler.excel],
    ['faturaCsv', () => require('./routes/faturalar').agirIsler.csv],
    ['depoKarsilastirma', () => HAFIF_ISLER.get('depoKarsilastirma')],
    ['depoKarsilastirmaExcel', () => HAFIF_ISLER.get('depoKarsilastirmaExcel')],
    ['musteriCsv', () => HAFIF_ISLER.get('musteriCsv')],
    ['panelOzeti', () => HAFIF_ISLER.get('panelOzeti')],
    ['utsCsv', () => HAFIF_ISLER.get('utsCsv')],
    ['ilacCsv', () => require('./routes/ilaclar').agirIsler.csv],
    ['ilacTamListe', () => require('./routes/ilaclar').agirIsler.tamListe],
    ['yedekExport', () => require('./yedek').yedekDisaAktar]
  ]);

  function iptalHatasi() {
    return Object.assign(new Error('Ağır okuma işi iptal edildi'), { code: 'ABORT_ERR' });
  }

  function isiYurut(isAdi, baglanti, veri) {
    const is = isler.get(isAdi)();
    return dbContext.run(baglanti, () => is(baglanti, veri));
  }

  function hafifIsciAl() {
    if (bosHafifIsciler.length) {
      const kayit = bosHafifIsciler.pop();
      kayit.temizle();
      kayit.isci.ref();
      return kayit.isci;
    }
    return new Worker(__filename, { workerData: { hafif: true } });
  }

  function hafifIsciIadeEt(isci) {
    if (bosHafifIsciler.length >= ISCI_SINIRI) {
      void isci.terminate();
      return;
    }
    const temizle = () => {
      const konum = bosHafifIsciler.indexOf(kayit);
      if (konum !== -1) bosHafifIsciler.splice(konum, 1);
      clearTimeout(bostaZamanlayici);
      isci.off('error', temizle);
      isci.off('exit', temizle);
    };
    const kayit = { isci, temizle };
    const bostaZamanlayici = setTimeout(() => {
      temizle();
      void isci.terminate();
    }, HAFIF_BOSTA_MS);
    bostaZamanlayici.unref();
    isci.once('error', temizle);
    isci.once('exit', temizle);
    isci.unref();
    bosHafifIsciler.push(kayit);
  }

  function hafifGorevBaslat(gorev) {
    const { isAdi, veri, veritabani, signal, resolve, reject } = gorev;
    let isci;
    try {
      isci = hafifIsciAl();
    } catch (err) {
      reject(err);
      return;
    }
    calisan++;
    const isId = ++hafifIsId;
    let bitti = false;
    const temizleDinleyiciler = () => {
      clearTimeout(zamanlayici);
      if (signal) signal.removeEventListener('abort', calismaIptal);
      isci.off('message', mesajAl);
      isci.off('error', hataAl);
      isci.off('exit', cikisAl);
    };
    const bitir = (err, sonuc, iadeEt) => {
      if (bitti) return;
      bitti = true;
      temizleDinleyiciler();
      calisan--;
      if (iadeEt) hafifIsciIadeEt(isci);
      else void isci.terminate();
      if (err) reject(err);
      else resolve(sonuc);
      siradakiniBaslat();
    };
    let sonlandirmaHatasi;
    const sonlandir = (err) => {
      if (sonlandirmaHatasi) return;
      sonlandirmaHatasi = err;
      void isci.terminate();
    };
    const calismaIptal = () => sonlandir(iptalHatasi());
    if (signal) signal.addEventListener('abort', calismaIptal, { once: true });
    const zamanlayici = setTimeout(() => {
      sonlandir(Object.assign(new Error('Ağır okuma işi zaman aşımına uğradı'), { code: 'AGIR_IS_ZAMAN_ASIMI' }));
    }, ZAMAN_ASIMI_MS);
    zamanlayici.unref();
    const mesajAl = (mesaj) => {
      if (sonlandirmaHatasi || mesaj.id !== isId) return;
      if (mesaj.hata) {
        const err = new Error(mesaj.hata);
        if (mesaj.kod) err.code = mesaj.kod;
        bitir(err, null, true);
      } else {
        const { sonuc, tampon } = mesaj;
        bitir(null, tampon ? Buffer.from(sonuc.buffer, sonuc.byteOffset, sonuc.byteLength) : sonuc, true);
      }
    };
    const hataAl = (err) => { sonlandirmaHatasi ??= err; };
    const cikisAl = (kod) => bitir(sonlandirmaHatasi ?? new Error(`Ağır okuma işçisi sonuç vermeden kapandı (${kod})`), null, false);
    isci.on('message', mesajAl);
    isci.once('error', hataAl);
    isci.once('exit', cikisAl);
    try {
      isci.postMessage({ id: isId, isAdi, veri, veritabani });
    } catch (err) {
      bitir(err, null, true);
    }
  }

  function siradakiniBaslat() {
    while (calisan < ISCI_SINIRI && sira.length) {
      const gorev = sira.shift();
      const { isAdi, veri, veritabani, signal, siraIptal, resolve, reject } = gorev;
      if (signal && siraIptal) signal.removeEventListener('abort', siraIptal);
      if (signal?.aborted) {
        reject(iptalHatasi());
        continue;
      }
      if (HAFIF_ISLER.has(isAdi)) {
        hafifGorevBaslat(gorev);
        continue;
      }
      let isci;
      try {
        isci = new Worker(require.resolve('./agirIsci'), { workerData: { isAdi, veri, veritabani } });
      } catch (err) {
        reject(err);
        continue;
      }
      calisan++;
      let mesaj;
      let hata;
      const calismaIptal = () => {
        hata ??= iptalHatasi();
        void isci.terminate();
      };
      if (signal) signal.addEventListener('abort', calismaIptal, { once: true });
      const zamanlayici = setTimeout(() => {
        hata = Object.assign(new Error('Ağır okuma işi zaman aşımına uğradı'), { code: 'AGIR_IS_ZAMAN_ASIMI' });
        void isci.terminate();
      }, ZAMAN_ASIMI_MS);
      zamanlayici.unref();
      isci.once('message', (sonuc) => { mesaj = sonuc; });
      isci.once('error', (err) => { hata ??= err; });
      isci.once('exit', (kod) => {
        clearTimeout(zamanlayici);
        if (signal) signal.removeEventListener('abort', calismaIptal);
        calisan--;
        if (hata) reject(hata);
        else if (kod !== 0 || !mesaj) reject(new Error(`Ağır okuma işçisi sonuç vermeden kapandı (${kod})`));
        else {
          const { sonuc, tampon } = mesaj;
          resolve(tampon ? Buffer.from(sonuc.buffer, sonuc.byteOffset, sonuc.byteLength) : sonuc);
        }
        siradakiniBaslat();
      });
    }
  }

  async function calistir(isAdi, veri, { signal } = {}) {
    if (!isler.has(isAdi)) throw new Error(`Bilinmeyen ağır okuma işi: ${isAdi}`);
    if (signal?.aborted) throw iptalHatasi();
    const baglanti = dbContext.getStore() || baseDb;
    const veritabani = baglanti.prepare("SELECT file FROM pragma_database_list WHERE name = 'main'").get()?.file;
    // Açık bir işlemin henüz kaydedilmemiş değişikliklerini yalnızca aynı bağlantı görür.
    if (!veritabani || baglanti.isTransaction) return isiYurut(isAdi, baglanti, veri);
    return new Promise((resolve, reject) => {
      const gorev = { isAdi, veri, veritabani, signal, siraIptal: null, resolve, reject };
      if (signal) {
        gorev.siraIptal = () => {
          const konum = sira.indexOf(gorev);
          if (konum !== -1) {
            sira.splice(konum, 1);
            reject(iptalHatasi());
          }
        };
        signal.addEventListener('abort', gorev.siraIptal, { once: true });
      }
      sira.push(gorev);
      siradakiniBaslat();
    });
  }

  module.exports = {
    calistir,
    isiYurut,
    depoKarsilastirmaHesapla,
    musteriSegmentleriHesapla,
    MUSTERI_SEGMENT_ADLARI,
    utsSatirlari,
    utsCsvHucre,
    UTS_DURUMLARI
  };
}
