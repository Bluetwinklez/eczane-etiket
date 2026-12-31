const { iptalsizSatis, iptalsizIade } = require('./satisIptali');
const { db } = require('./db');
const { sqlYerelGun } = require('./zaman');
const { CEK_NAKDI } = require('./hediyeCeki');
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
    ['kaynak', 'Kaynak'], ['odeme_sekli', 'Ödeme şekli'], ['vade', 'Vade']
  ],
  kasa: [
    ['tarih', 'Gün'], ['nakit', 'Nakit'], ['kart', 'Kart'], ['sgk', 'SGK'], ['veresiye', 'Veresiye'],
    ['iade', 'İade'], ['tahsilat', 'Tahsilat'], ['tahsilat_havale', 'Tahsilatın havale/EFT kısmı'], ['tahsilat_cek', 'Tahsilatın çek/senet kısmı'], ['kasa_giris', 'Kasa giriş'], ['kasa_cikis', 'Kasa çıkış'],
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
  const where = `${iptalsizSatis('s')} AND s.sube_id = ? AND ${sqlYerelGun('s.tarih')} BETWEEN ? AND ?`;
  const param = [sube, bas, bit];
  const satislar = db.prepare(
    `SELECT s.id, ${sqlYerelGun('s.tarih')} AS tarih, s.odeme_tipi, s.toplam_tutar, COALESCE(s.hediye_ceki_tutari, 0) AS hediye_ceki_tutari, COALESCE(s.sigorta_tutari, 0) AS sigorta_tutari, e.xml
     FROM satislar s LEFT JOIN e_arsiv_faturalari e ON e.satis_id = s.id WHERE ${where} ORDER BY s.id`
  ).all(...param);
  const kalemler = db.prepare(
    `SELECT k.satis_id, k.ilac_adi, k.adet, k.birim_fiyat, k.ara_toplam, i.urun_tipi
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
       CASE COALESCE(f.belge_turu, f.belge_tipi) WHEN 'iade' THEN 'İade faturası' WHEN 'fiyat_farki' THEN 'Fiyat farkı faturası' WHEN 'hizmet' THEN 'Hizmet faturası' WHEN 'genel_gider' THEN 'Gider faturası' ELSE 'Alış faturası' END AS kaynak,
       CASE COALESCE(f.odeme_sekli, 'belirsiz') WHEN 'pesin' THEN 'Peşin' WHEN 'vadeli' THEN 'Vadeli' WHEN 'haftalik' THEN 'Haftalık' ELSE 'Belirsiz' END AS odeme_sekli,
       f.vade_tarihi AS vade
     FROM faturalar f WHERE f.sube_id=? AND ${belgeGunu} BETWEEN ? AND ?
       AND f.durum IN ('okundu', 'kontrol', 'onaylandi') AND f.iptal_tarihi IS NULL
       AND COALESCE(f.belge_turu, f.belge_tipi, 'alis') <> 'irsaliye'
     UNION ALL
     SELECT ${kabulGunu}, t.firma_adi, t.vergi_no, m.fatura_no, NULL, NULL, NULL, m.toplam_tutar, 'TRY', 'Mal kabul', NULL, NULL
     FROM mal_kabulleri m LEFT JOIN tedarikciler t ON t.id=m.tedarikci_id
     WHERE m.sube_id=? AND m.geri_alma_tarihi IS NULL AND ${kabulGunu} BETWEEN ? AND ? AND NOT EXISTS (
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
      // Veresiye iadesinde nakit geri verilen kısım nakit satırına yazılır. Çek payı satış kitabındaki gibi ayrı satırdır; nakit verildiyse nakittir
      `WITH donem AS (SELECT ${sqlYerelGun('tarih')} AS tarih, odeme_tipi, toplam_tutar - COALESCE(hediye_ceki_tutari, 0) AS toplam_tutar, nakit_iade,
           COALESCE(hediye_ceki_tutari, 0) AS cek, ${CEK_NAKDI('iadeler')} AS cek_nakdi FROM iadeler
         WHERE ${iptalsizIade()} AND sube_id=? AND ${sqlYerelGun('tarih')} BETWEEN ? AND ?)
       SELECT tarih, odeme_tipi, ROUND(SUM(tutar), 2) AS toplam FROM (
         SELECT tarih, odeme_tipi, toplam_tutar - nakit_iade AS tutar FROM donem WHERE (nakit_iade = 0 AND cek = 0) OR toplam_tutar - nakit_iade > 0.004
         UNION ALL SELECT tarih, 'nakit', nakit_iade FROM donem WHERE nakit_iade > 0
         UNION ALL SELECT tarih, 'nakit', cek_nakdi FROM donem WHERE cek_nakdi > 0
         UNION ALL SELECT tarih, 'hediye_ceki', cek - cek_nakdi FROM donem WHERE cek - cek_nakdi > 0.004
       ) GROUP BY 1,2 ORDER BY 1,2`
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
  const para = (n) => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(Math.abs(n) < 0.005 ? 0 : n);
  const satirlar = [
    { alan: 'Şube ve dönem', deger: `${subeAdi} · ${bas} — ${bit}` },
    { alan: 'Brüt hasılat', deger: para(ozet.brut_hasilat) },
    { alan: 'İade tutarı', deger: para(ozet.iade_tutari) },
    { alan: 'Net hasılat', deger: para(ozet.net_hasilat) },
    { alan: 'İşletme gideri', deger: para(ozet.isletme_giderleri) },
    { alan: 'Net kâr', deger: para(ozet.net_kar) },
    ...(ozet.maliyeti_eksik ? [{ alan: 'Maliyeti eksik satış (kâra katılmadı)', deger: String(ozet.maliyeti_eksik) }] : []),
    { alan: 'KDV hesaplama', deger: 'Arşivlenmiş e-Arşiv XML’i bulunmayan satışlarda mevcut ürün KDV ayarları kullanılır.' }
  ];
  zipDosyalari.push({ ad: 'ozet.pdf', veri: await pdfOlustur('Aylık Muhasebe Özeti', satirlar, [
    { alan: 'alan', baslik: 'Kalem' }, { alan: 'deger', baslik: 'Değer' }
  ]) });
  return zip(zipDosyalari);
}

// ---------------------------------------------------------------------------------------------
// Fatura paketi 15 (şartname 30): Ay Sonu Alış Özeti'nden muhasebeci için dönem paketi.
// Özet, Excel, belge listeleri ve KDV dökümü rapor nesnesinden (arşiv sürümü ya da canlı hesap) gelir.
// Ödeme ve gider hareketleri aynı şubenin kayıtlarından listelenir ve toplamları raporla karşılaştırılır;
// uyuşmazlık paket bilgisine yazılır. Özgün belgeler (Paket 16) yalnız ayrı yetki ve açık onayla, aynı şubenin
// rapordaki faturalarından, özetleri doğrulanarak "08-Ozgun-Belgeler" klasörüne eklenir.
const ALIS_PAKET_ICERIGI = {
  ozet_pdf: { ad: 'Aylık özet PDF', yol: '01-Ozet/aylik-ozet.pdf' },
  ayrintili_excel: { ad: 'Ayrıntılı Excel', yol: '02-Excel/ayrintili-rapor.xlsx' },
  alis_faturalari: { ad: 'Alış faturaları', yol: '03-Faturalar/alis-faturalari.csv' },
  iade_faturalari: { ad: 'İade faturaları', yol: '03-Faturalar/iade-faturalari.csv' },
  fiyat_farki_faturalari: { ad: 'Fiyat farkı faturaları', yol: '03-Faturalar/fiyat-farki-faturalari.csv' },
  gider_faturalari: { ad: 'Gider kayıtları', yol: '04-Giderler/gider-kayitlari.csv' },
  odeme_hareketleri: { ad: 'Ödeme hareketleri', yol: '05-Odemeler/odeme-hareketleri.csv' },
  kdv_dokumu: { ad: 'KDV dökümü', yol: '06-KDV/kdv-dokumu.csv' },
  mutabakat_farklari: { ad: 'Mutabakat farkları', yol: '07-Mutabakat/mutabakat-farklari.csv' }
};
const ALIS_PAKET_SINIRI = 100_000;

const OZGUN_BELGELER = 'ozgun_belgeler';
// Varsayılan içerikte özgün belge yoktur. ozgun.izinli: kullanıcının ayrı yetkisi ve açık onayı (ozgun_belgeler_onay).
function alisPaketIcerigi(deger, ozgun = {}) {
  if (deger === undefined) return Object.keys(ALIS_PAKET_ICERIGI);
  if (!Array.isArray(deger) || !deger.length || deger.length > 20) return { hata: 'İçerik seçimi bir liste olmalı.' };
  if (deger.includes(OZGUN_BELGELER)) {
    if (!ozgun.yetkili) return { hata: 'Özgün belgeleri pakete ekleme yetkiniz yok.', status: 403 };
    if (!ozgun.onay) return { hata: 'Özgün belgeler yalnız açık onayla (ozgun_belgeler_onay) pakete eklenir.' };
  }
  if (!deger.every((x) => typeof x === 'string' && (x === OZGUN_BELGELER || Object.hasOwn(ALIS_PAKET_ICERIGI, x)))) return { hata: 'Bilinmeyen paket içeriği.' };
  return [...Object.keys(ALIS_PAKET_ICERIGI).filter((x) => deger.includes(x)), ...(deger.includes(OZGUN_BELGELER) ? [OZGUN_BELGELER] : [])];
}

function odemeHareketleri(subeId, { bas, bit }) {
  const { cariHareketleri } = require('./cariDonem');
  return cariHareketleri(subeId).filter((h) => ['odeme', 'iade'].includes(h.hareket_turu) && h.hareket_gunu >= bas && h.hareket_gunu <= bit);
}

// giderDonemi (alisDegisim.js) ile aynı süzgeç: tedarik kategorisi ve onaylı alış faturasına bağlı gider dışarıda.
function giderKayitlari(subeId, { bas, bit }) {
  return db.prepare(`SELECT substr(g.tarih, 1, 10) AS tarih, g.kategori, g.alt_kategori, g.aciklama, g.tutar
    FROM giderler g LEFT JOIN faturalar f ON f.id = g.kaynak_fatura_id AND f.sube_id = g.sube_id
    WHERE g.sube_id = ? AND g.kategori <> 'tedarik' AND substr(g.tarih, 1, 10) BETWEEN ? AND ?
      AND NOT (g.kaynak_fatura_id IS NOT NULL AND COALESCE(f.durum, '') = 'onaylandi')
    ORDER BY g.tarih, g.id`).all(subeId, bas, bit);
}

async function alisDonemPaketi(subeId, kaynak, icerik = Object.keys(ALIS_PAKET_ICERIGI)) {
  const { createHash } = require('node:crypto');
  const { kurus: kurusOlc, para } = require('./faturaMaliyet');
  const C = require('./alisRaporCiktilari');
  const { rapor, meta } = kaynak;
  const kimlik = C.raporKimligi(subeId, rapor.donem, kaynak.kaynak, meta, rapor);
  const ek = C.belgeEkleri(subeId, rapor);
  const T = C.tablolariKur(rapor, { kimlik, ek, meta });
  const donem = { bas: rapor.donem.bas, bit: rapor.donem.bit };
  const notlar = [];
  const genel = new Map((rapor.a_genel || []).map((g) => [g.para_birimi, g]));
  const belgeTablosu = (tip, ad) => ({ ...T.faturalar, ad,
    satirlar: T.faturalar.satirlar.filter((_, i) => rapor.belge_kimlikleri[i].belge_tipi === tip) });
  // Listelenen hareketlerin toplamı rapordaki tutarla aynı değilse paket bilgisine not düşülür.
  const toplamKontrol = (ad, satirlar, alan) => {
    const toplam = new Map();
    for (const s of satirlar) {
      const k = kurusOlc(s.tutar);
      if (k === null) { notlar.push(`${ad}: tutarı okunamayan kayıt var.`); continue; }
      toplam.set(s.para_birimi, (toplam.get(s.para_birimi) ?? 0n) + k);
    }
    for (const kod of new Set([...toplam.keys(), ...genel.keys()])) {
      const liste = para(toplam.get(kod) ?? 0n);
      const raporda = genel.get(kod)?.[alan] ?? 0;
      if (raporda === null || liste !== raporda) {
        notlar.push(`${ad} (${kod}) listesinin toplamı ${liste.toFixed(2)}, rapordaki tutar ${raporda === null ? 'hesaplanamadı' : raporda.toFixed(2)}. ` +
          'Kayıtlar rapordan sonra değişmiş olabilir; raporu yeniden hesaplayın.');
      }
    }
  };
  const sinir = (liste, ad) => {
    if (liste.length > ALIS_PAKET_SINIRI) throw Object.assign(new Error(`${ad} sayısı paket sınırını aşıyor.`), { status: 413 });
    return liste;
  };
  const uretici = {
    ozet_pdf: () => C.pdfUret(`Yönetici özeti · ${ek.subeAdi} · ${donem.bas} – ${donem.bit}`, T.bilgi, [], T, 'yonetici'),
    ayrintili_excel: () => C.xlsxUret([T.bilgi, ...C.TURLER.ayrintili.tablolar.map((k) => T[k])]),
    alis_faturalari: () => C.csvUret(belgeTablosu('alis', 'Alış faturaları')),
    iade_faturalari: () => C.csvUret(belgeTablosu('iade', 'İade faturaları')),
    fiyat_farki_faturalari: () => C.csvUret(belgeTablosu('fiyat_farki', 'Fiyat farkı faturaları')),
    gider_faturalari: () => {
      const satirlar = sinir(giderKayitlari(subeId, donem), 'Gider kaydı');
      toplamKontrol('Gider kayıtları', satirlar.map((g) => ({ tutar: g.tutar, para_birimi: 'TRY' })), 'genel_gider');
      return C.csvUret({ kolonlar: ['Tarih', 'Kategori', 'Alt kategori', 'Açıklama', 'Para birimi', 'Tutar'],
        satirlar: satirlar.map((g) => [g.tarih, g.kategori, g.alt_kategori ?? '', g.aciklama ?? '', 'TRY', C.P(g.tutar, 'TRY')]) });
    },
    odeme_hareketleri: () => {
      const hareketler = sinir(odemeHareketleri(subeId, donem), 'Ödeme hareketi');
      toplamKontrol('Ödeme hareketleri', hareketler.filter((h) => h.hareket_turu === 'odeme'), 'odeme');
      return C.csvUret({ kolonlar: ['Tarih', 'Tedarikçi', 'Tür', 'Ödeme şekli', 'Belge no', 'Para birimi', 'Tutar'],
        satirlar: hareketler.map((h) => [h.hareket_gunu, h.firma_adi ?? '', h.hareket_turu === 'iade' ? 'İade (ödeme sayılmaz)' : 'Ödeme',
          h.odeme_sekli ?? '', h.belge_no ?? '', h.para_birimi, C.P(h.tutar, h.para_birimi)]) });
    },
    kdv_dokumu: () => C.csvUret(T.kdv),
    mutabakat_farklari: () => C.csvUret({ kolonlar: ['Kalem', 'Tedarikçi', 'Ayrıntı', 'Durum'], satirlar: [
      ...((rapor.f_kontrol || []).find((x) => x.kod === 'ekstre_farki')?.kayitlar || [])
        .map((u) => ['Açık depo ekstresi farkı', typeof u.tedarikci === 'string' ? u.tedarikci : '', u.kategori ?? '', u.durum ?? '']),
      ...(rapor.haric_belgeler || []).filter((h) => h.kaynak === 'cari_hareket')
        .map((h) => ['Toplama girmeyen cari hareket', '', `${h.tarih ?? ''} · ${h.neden}`, 'Kontrol bekliyor'])
    ] })
  };
  const dosyalar = [];
  for (const kod of icerik) {
    if (kod === OZGUN_BELGELER) continue;
    dosyalar.push({ ad: ALIS_PAKET_ICERIGI[kod].yol, veri: Buffer.from(await uretici[kod]()), kod });
  }
  // Özgün belgeler: rapordaki fatura kimliklerinden, yalnız bu şubenin kayıtları; özet tutmayan dosya eklenmez
  const ozgun = icerik.includes(OZGUN_BELGELER)
    ? require('./faturaBelge').paketOzgunBelgeleri(subeId, (rapor.belge_kimlikleri || []).filter((b) => b.kaynak === 'fatura').map((b) => b.id))
    : null;
  const bilgi = {
    rapor: 'Ay Sonu Alış Özeti · muhasebe paketi',
    rapor_kimligi: kimlik,
    sube: ek.subeAdi,
    donem: rapor.donem,
    durum: rapor.durum,
    surum: meta ? { surum: meta.surum, olusturma: meta.olusturma, neden: meta.neden } : null,
    dosyalar: [
      ...dosyalar.map((d) => ({ yol: d.ad, icerik: ALIS_PAKET_ICERIGI[d.kod].ad, bayt: d.veri.length,
        sha256: createHash('sha256').update(d.veri).digest('hex') })),
      ...(ozgun?.dosyalar || []).map((d) => ({ yol: d.ad, icerik: 'Özgün belge', bayt: d.veri.length, sha256: d.sha256,
        fatura_id: d.fatura_id, belge_id: d.belge_id }))
    ],
    dahil_edilmeyen: [
      ...Object.keys(ALIS_PAKET_ICERIGI).filter((k) => !icerik.includes(k)).map((k) => ({ icerik: ALIS_PAKET_ICERIGI[k].ad, neden: 'Seçilmedi' })),
      ...(ozgun ? ozgun.disarida.map((d) => ({ icerik: 'Özgün belgeler', fatura_id: d.fatura_id, belge_id: d.belge_id, neden: d.neden }))
        : [{ icerik: 'Özgün belgeler', neden: 'Seçilmedi. Özgün belgeler ayrı yetki ve açık onayla eklenir.' }])
    ],
    notlar
  };
  for (const d of ozgun?.dosyalar || []) dosyalar.push({ ad: d.ad, veri: d.veri });
  dosyalar.push({ ad: 'paket-bilgisi.json', veri: Buffer.from(JSON.stringify(bilgi, null, 2), 'utf8') });
  const ad = `eczam-alis-paketi-${kimlik.ay ?? `${kimlik.bas}_${kimlik.bit}`}${kimlik.surum ? `-s${kimlik.surum}` : ''}.zip`;
  return { kimlik, dosya: ad, tip: 'application/zip', govde: zip(dosyalar.map(({ ad: yol, veri }) => ({ ad: yol, veri }))), notlar };
}

module.exports = { PAKET_KOLONLARI, kolonlariDogrula, paketOlustur, ALIS_PAKET_ICERIGI, alisPaketIcerigi, alisDonemPaketi };
