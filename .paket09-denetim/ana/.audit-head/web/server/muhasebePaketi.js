const { db } = require('./db');
const { sqlYerelGun } = require('./zaman');
const { satirlariHesapla, ayarlar } = require('./eArsiv');
const { faturaCoz } = require('./eFatura');
const { xlsxYaz } = require('./xlsxYaz');
const { zip } = require('./zipYaz');
const { pdfOlustur } = require('./export');

const PAKET_KOLONLARI = {
  satislar: [
    ['tarih', 'Gün'], ['odeme', 'Ödeme türü'], ['oran', 'KDV %'], ['matrah', 'Matrah'],
    ['kdv', 'KDV'], ['toplam', 'KDV dahil'], ['kaynak', 'KDV kaynağı']
  ],
  'alis-faturalari': [
    ['tarih', 'Tarih'], ['tedarikci', 'Tedarikçi'], ['vkn', 'VKN'], ['fatura_no', 'Fatura no'],
    ['ettn', 'ETTN'], ['matrah', 'Matrah'], ['kdv', 'KDV'], ['toplam', 'Toplam'], ['para', 'Para birimi'],
    ['kaynak', 'Kaynak']
  ],
  kasa: [
    ['tarih', 'Gün'], ['nakit', 'Nakit'], ['kart', 'Kart'], ['sgk', 'SGK'], ['veresiye', 'Veresiye'],
    ['iade', 'İade'], ['tahsilat', 'Tahsilat'], ['kasa_giris', 'Kasa giriş'], ['kasa_cikis', 'Kasa çıkış'],
    ['beklenen_nakit', 'Beklenen nakit'], ['kapanis_farki', 'Kapanış farkı']
  ],
  giderler: [['tarih', 'Tarih'], ['kategori', 'Kategori'], ['aciklama', 'Açıklama'], ['tutar', 'Tutar']],
  'e-arsiv-faturalari': [
    ['tarih', 'Tarih'], ['fatura_no', 'Fatura no'], ['ettn', 'ETTN'], ['alici_ad', 'Alıcı'],
    ['alici_kimlik', 'Alıcı VKN/TCKN'], ['matrah', 'Matrah'], ['kdv', 'KDV'], ['toplam', 'Toplam']
  ]
};

function kolonlariDogrula(esleme) {
  const sonuc = {};
  if (!esleme || typeof esleme !== 'object' || Array.isArray(esleme)) return null;
  for (const [dosya, kolonlar] of Object.entries(esleme)) {
    if (!Object.hasOwn(PAKET_KOLONLARI, dosya) || !Array.isArray(kolonlar) || !kolonlar.length || kolonlar.length > PAKET_KOLONLARI[dosya].length) return null;
    const izinli = new Set(PAKET_KOLONLARI[dosya].map(([alan]) => alan));
    const kullanilan = new Set();
    sonuc[dosya] = [];
    for (const kolon of kolonlar) {
      if (!Array.isArray(kolon) || kolon.length !== 2) return null;
      const [alan, baslik] = kolon;
      if (!izinli.has(alan) || kullanilan.has(alan) || typeof baslik !== 'string' || !baslik.trim() || baslik.length > 80 || [...baslik].some((harf) => harf.charCodeAt(0) < 32)) return null;
      kullanilan.add(alan);
      sonuc[dosya].push([alan, baslik.trim()]);
    }
  }
  return sonuc;
}

const kurus = (n) => Math.round(Number(n || 0) * 100);

function paylastir(tutar, agirliklar) {
  const toplam = agirliklar.reduce((a, b) => a + b, 0);
  if (!toplam) return agirliklar.map(() => 0);
  let biriken = 0;
  let onceki = 0;
  return agirliklar.map((agirlik) => {
    biriken += agirlik;
    const simdiki = Math.round(tutar * biriken / toplam);
    const pay = simdiki - onceki;
    onceki = simdiki;
    return pay;
  });
}

function satisKdvSatirlari(satis, kalemler, oranlar) {
  if (satis.xml) {
    try {
      const arsiv = faturaCoz(satis.xml).satirlar.map((s) => ({
        oran: s.kdv_orani, matrah: kurus(s.tutar), kdv: kurus(s.kdv_tutari), kaynak: 'e-Arşiv XML'
      }));
      if (arsiv.length && arsiv.every((r) => Number.isFinite(r.oran)) &&
        arsiv.reduce((t, s) => t + s.matrah + s.kdv, 0) === kurus(satis.toplam_tutar)) return arsiv;
    } catch {
      // Okunamayan arsiv icin tutarlar POS ayariyla hesaplanir.
    }
  }
  if (!kalemler.length) return [{ oran: null, matrah: kurus(satis.toplam_tutar), kdv: 0, kaynak: 'KDV bilgisi yok' }];
  return satirlariHesapla(kalemler, satis.toplam_tutar, oranlar).map((r) => ({
    oran: r.kdv_orani, matrah: kurus(r.tutar), kdv: kurus(r.kdv), kaynak: 'Mevcut ürün KDV ayarı'
  }));
}

function satislariHazirla(sube, bas, bit) {
  const where = `s.sube_id = ? AND ${sqlYerelGun('s.tarih')} BETWEEN ? AND ?`;
  const param = [sube, bas, bit];
  const satislar = db.prepare(
    `SELECT s.id, ${sqlYerelGun('s.tarih')} AS tarih, s.odeme_tipi, s.toplam_tutar, COALESCE(s.hediye_ceki_tutari, 0) AS hediye_ceki_tutari, COALESCE(s.sigorta_tutari, 0) AS sigorta_tutari, e.xml
     FROM satislar s LEFT JOIN e_arsiv_faturalari e ON e.satis_id = s.id WHERE ${where} ORDER BY s.id`
  ).all(...param);
  const kalemler = db.prepare(
    `SELECT k.satis_id, k.ilac_adi, k.adet, k.birim_fiyat, i.urun_tipi
     FROM satis_kalemleri k JOIN satislar s ON s.id=k.satis_id JOIN ilaclar i ON i.id=k.ilac_id WHERE ${where} ORDER BY k.id`
  ).all(...param);
  const odemeler = db.prepare(
    `SELECT p.satis_id, p.odeme_tipi, p.tutar FROM satis_odemeleri p JOIN satislar s ON s.id=p.satis_id
     WHERE ${where} ORDER BY p.id`
  ).all(...param);
  const kalemlerId = Map.groupBy(kalemler, (r) => r.satis_id);
  const odemelerId = Map.groupBy(odemeler, (r) => r.satis_id);
  const oranlar = ayarlar().kdv;
  const gruplar = new Map();
  for (const satis of satislar) {
    const kalemler = satisKdvSatirlari(satis, kalemlerId.get(satis.id) || [], oranlar);
    const odeme = satis.odeme_tipi === 'karma' && odemelerId.get(satis.id);
    // Hediye cekiyle odenen kisim ayri odeme turu olarak raporlanir
    const cek = satis.hediye_ceki_tutari || 0;
    const sig = satis.sigorta_tutari || 0;
    const bolumler = [
      ...(odeme || [{ odeme_tipi: satis.odeme_tipi, tutar: Math.round((satis.toplam_tutar - cek - sig) * 100) / 100 }]),
      ...(cek > 0 ? [{ odeme_tipi: 'hediye_ceki', tutar: cek }] : []),
      ...(sig > 0 ? [{ odeme_tipi: 'ozel_sigorta', tutar: sig }] : [])
    ].filter((b) => b.tutar > 0);
    if (!bolumler.length) bolumler.push({ odeme_tipi: satis.odeme_tipi, tutar: satis.toplam_tutar });
    const kalan = paylastir(kurus(satis.toplam_tutar), bolumler.map((r) => kurus(r.tutar)));
    for (const k of kalemler) {
      const paylar = paylastir(k.matrah + k.kdv, kalan);
      const vergiler = paylastir(k.kdv, paylar);
      paylar.forEach((pay, i) => {
        kalan[i] -= pay;
        if (!pay) return;
        const tip = bolumler[i].odeme_tipi;
        const key = JSON.stringify([satis.tarih, tip, k.oran, k.kaynak]);
        let r = gruplar.get(key);
        if (!r) {
          r = { tarih: satis.tarih, odeme: tip, oran: k.oran, matrah: 0, kdv: 0, toplam: 0, kaynak: k.kaynak };
          gruplar.set(key, r);
        }
        r.toplam += pay;
        r.kdv += vergiler[i];
        r.matrah += pay - vergiler[i];
      });
    }
  }
  return [...gruplar.values()]
    .sort((a, b) => a.tarih.localeCompare(b.tarih) || a.odeme.localeCompare(b.odeme) || (a.oran ?? -1) - (b.oran ?? -1))
    .map((r) => ({ ...r,
      toplam: r.toplam / 100,
      kdv: r.oran === null ? null : r.kdv / 100,
      matrah: r.oran === null ? null : r.matrah / 100
    }));
}

function alislariHazirla(sube, bas, bit) {
  const belgeGunu = `COALESCE(f.tarih, ${sqlYerelGun('f.olusturma')})`;
  const kabulGunu = `COALESCE(m.fatura_tarihi, ${sqlYerelGun('m.tarih')})`;
  return db.prepare(
    `SELECT ${belgeGunu} AS tarih, f.tedarikci_ad AS tedarikci, f.tedarikci_vkn AS vkn, f.fatura_no,
       f.ettn, f.kdv_haric AS matrah, f.kdv, f.toplam, f.para_birimi AS para,
       CASE f.belge_tipi WHEN 'iade' THEN 'İade faturası' WHEN 'fiyat_farki' THEN 'Fiyat farkı faturası' ELSE 'Alış faturası' END AS kaynak
     FROM faturalar f WHERE f.sube_id=? AND ${belgeGunu} BETWEEN ? AND ?
       AND f.durum IN ('okundu', 'kontrol', 'onaylandi')
     UNION ALL
     SELECT ${kabulGunu}, t.firma_adi, t.vergi_no, m.fatura_no, NULL, NULL, NULL, m.toplam_tutar, 'TRY', 'Mal kabul'
     FROM mal_kabulleri m LEFT JOIN tedarikciler t ON t.id=m.tedarikci_id
     WHERE m.sube_id=? AND ${kabulGunu} BETWEEN ? AND ? AND NOT EXISTS (
       SELECT 1 FROM faturalar f WHERE f.sube_id=m.sube_id AND f.durum IN ('okundu', 'kontrol', 'onaylandi') AND
       (f.mal_kabul_id=m.id OR (m.fatura_no IS NOT NULL AND t.vergi_no IS NOT NULL AND f.fatura_no=m.fatura_no AND f.tedarikci_vkn=t.vergi_no))
     ) ORDER BY tarih, fatura_no`
  ).all(sube, bas, bit, sube, bas, bit);
}

function kasayiHazirla(kasaHesapla, sube, bas, bit) {
  const gunler = new Map(kasaHesapla(sube, bas, bit).map((r) => [r.tarih, r]));
  for (const { tarih, fark } of db.prepare(
    'SELECT tarih, fark FROM kasa_kapanislari WHERE sube_id=? AND tarih BETWEEN ? AND ?'
  ).all(sube, bas, bit)) {
    gunler.set(tarih, { tarih, ...gunler.get(tarih), kapanis_farki: fark });
  }
  return [...gunler.values()].sort((a, b) => a.tarih.localeCompare(b.tarih));
}

function paketVerisiniOku(sube, bas, bit) {
  const { ozetHesapla, kasaHesapla } = require('./routes/muhasebe');
  db.exec('BEGIN IMMEDIATE');
  try {
    const kitaplar = {
      satislar: satislariHazirla(sube, bas, bit),
      'alis-faturalari': alislariHazirla(sube, bas, bit),
      kasa: kasayiHazirla(kasaHesapla, sube, bas, bit),
      giderler: db.prepare('SELECT tarih,kategori,aciklama,tutar FROM giderler WHERE sube_id=? AND tarih BETWEEN ? AND ? ORDER BY tarih,id').all(sube, bas, bit),
      'e-arsiv-faturalari': db.prepare(
        `SELECT tarih, fatura_no, ettn, alici_ad, alici_kimlik, kdv_haric AS matrah, kdv, toplam
         FROM e_arsiv_faturalari WHERE sube_id=? AND date(tarih) BETWEEN ? AND ? ORDER BY tarih,id`
      ).all(sube, bas, bit)
    };
    const iadeler = db.prepare(
      `SELECT ${sqlYerelGun('tarih')} AS tarih, odeme_tipi, SUM(toplam_tutar) AS toplam FROM iadeler
       WHERE sube_id=? AND ${sqlYerelGun('tarih')} BETWEEN ? AND ? GROUP BY 1,2 ORDER BY 1,2`
    ).all(sube, bas, bit);
    const ozet = ozetHesapla(sube, bas, bit);
    const subeAdi = db.prepare('SELECT ad FROM subeler WHERE id=?').get(sube)?.ad || '';
    db.exec('COMMIT');
    return { kitaplar, iadeler, ozet, subeAdi };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

async function paketOlustur(sube, ay, secimler) {
  const bas = ay + '-01';
  const sonGun = new Date(bas + 'T00:00:00Z');
  sonGun.setUTCMonth(sonGun.getUTCMonth() + 1, 0);
  const bit = sonGun.toISOString().slice(0, 10);
  const { kitaplar, iadeler, ozet, subeAdi } = paketVerisiniOku(sube, bas, bit);
  const zipDosyalari = Object.entries(kitaplar).map(([ad, veri]) => {
    const kolon = secimler[ad] || PAKET_KOLONLARI[ad];
    const sayfalar = [{ ad, satirlar: [kolon.map((c) => c[1]), ...veri.map((r) => kolon.map(([k]) => r[k] ?? ''))] }];
    if (ad === 'satislar') sayfalar.push({ ad: 'İadeler', satirlar: [
      ['Tarih', 'Ödeme türü', 'İade tutarı'], ...iadeler.map((r) => [r.tarih, r.odeme_tipi, r.toplam])
    ] });
    return { ad: ad + '.xlsx', veri: xlsxYaz(sayfalar) };
  });
  const para = (n) => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(n);
  const satirlar = [
    { alan: 'Şube ve dönem', deger: `${subeAdi} · ${bas} — ${bit}` },
    { alan: 'Brüt hasılat', deger: para(ozet.brut_hasilat) },
    { alan: 'İade tutarı', deger: para(ozet.iade_tutari) },
    { alan: 'Net hasılat', deger: para(ozet.net_hasilat) },
    { alan: 'İşletme gideri', deger: para(ozet.isletme_giderleri) },
    { alan: 'Net kâr', deger: para(ozet.net_kar) },
    { alan: 'KDV hesaplama', deger: 'Arşivlenmiş e-Arşiv XML’i bulunmayan satışlarda mevcut ürün KDV ayarları kullanılır.' }
  ];
  zipDosyalari.push({ ad: 'ozet.pdf', veri: await pdfOlustur('Aylık Muhasebe Özeti', satirlar, [
    { alan: 'alan', baslik: 'Kalem' }, { alan: 'deger', baslik: 'Değer' }
  ]) });
  return zip(zipDosyalari);
}

module.exports = { PAKET_KOLONLARI, kolonlariDogrula, paketOlustur };
