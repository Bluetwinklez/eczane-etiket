const { yerelGun, sqlYerelGun, gecerliGun } = require('../zaman');
const express = require('express');
const { servisYaniti, yanitla } = require('../servis');
const { db } = require('../db');
const { globKalibi, sqlTurkceSira } = require('../aramaMetni');
const { requireRole } = require('../auth');
const { cariDonemOku, cariDonemi, cariHareketleri, cariBakiye, hareketGunu } = require('../cariDonem');
const { kurus, para } = require('../faturaMaliyet');
const { tutarOku } = require('../girdi');
const KC = require('../depoKasaCikisi');
const { ayniFaturaBorcu } = require('../faturaHareketi');
const { tedarikciFiyatUygunlugu } = require('../alisGecmisi');
const { hareketIslemi, tahsisleriOku, istekOzeti, hareketAlanlari, tahsisGorunumu, vadeListesi } = require('../odemeTahsis');

const yonetici = requireRole('admin', 'eczaci');
const { ODEME_SEKILLERI: TED_ODEME_SEKILLERI, tedarikciVadesi } = require('../odemeSekli');

// Tedarikçi varsayılan ödeme şekli ve haftalık ödeme günü (1 Pazartesi … 7 Pazar)
function odemeVarsayilaniOku(b, mevcut = {}) {
  const sekil = b.varsayilan_odeme_sekli === undefined ? (mevcut.varsayilan_odeme_sekli ?? null)
    : (b.varsayilan_odeme_sekli === null || b.varsayilan_odeme_sekli === '' ? null : b.varsayilan_odeme_sekli);
  if (sekil !== null && !TED_ODEME_SEKILLERI.includes(sekil)) return { hata: 'Varsayılan ödeme şekli geçersiz' };
  const hamGun = b.haftalik_odeme_gunu === undefined ? (mevcut.haftalik_odeme_gunu ?? null) : b.haftalik_odeme_gunu;
  const gun = hamGun === null || hamGun === '' ? null : Number(hamGun);
  if (gun !== null && !(Number.isInteger(gun) && gun >= 1 && gun <= 7)) return { hata: 'Haftalık ödeme günü 1-7 arasında olmalı' };
  return { sekil, gun };
}
const TARIH = require('../zaman').GUN_DENETIMI;
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const istegeBagliMetin = (v, sinir = 200) => {
  if (v === undefined || v === null || v === '') return { deger: null };
  if (typeof v !== 'string') return { hata: true };
  const temiz = v.trim();
  return temiz.length <= sinir ? { deger: temiz || null } : { hata: true };
};

function vadeGunOku(deger, varsayilan) {
  if (deger === undefined) return varsayilan;
  if (typeof deger !== 'number' && !(typeof deger === 'string' && deger.trim())) return NaN;
  const n = Number(deger);
  return Number.isInteger(n) && n >= 0 && n <= 365 ? n : NaN;
}

const router = express.Router();

function tedarikcileriAra(q) {
  const sira = sqlTurkceSira('firma_adi');
  const aranan = typeof q === 'string' ? q.trim().slice(0, 100) : '';
  if (aranan) {
    const kalip = globKalibi(aranan);
    return db.prepare(`SELECT * FROM tedarikciler WHERE firma_adi GLOB ? OR yetkili GLOB ? ORDER BY ${sira}, id`).all(kalip, kalip);
  }
  return db.prepare(`SELECT * FROM tedarikciler ORDER BY ${sira}, id`).all();
}

// Kasiyer yalnız ad ve kimliği görür; iletişim, vade ve ödeme varsayılanları yönetici/eczacıya açık
const tamYetkili = (req) => ['admin', 'eczaci'].includes(req.user && req.user.rol);
router.get('/', (req, res) => {
  const liste = tedarikcileriAra(req.query.q);
  res.json(tamYetkili(req) ? liste : liste.map((t) => ({ id: t.id, firma_adi: t.firma_adi })));
});

function acikFaturalar(tedarikciId, subeId) {
  return tahsisGorunumu(subeId, tedarikciId).faturalar.filter((f) => f.kalan > 0);
}

const VADE_ARALIKLARI = new Map([['bugun', 0], ['yarin', 1], ['7', 7], ['15', 15], ['30', 30], ['gecikmis', 0], ['tumu', 0]]);
router.get('/vadeler/liste', yonetici, (req, res) => {
  const { aralik } = req.query;
  if (aralik !== undefined && !VADE_ARALIKLARI.has(aralik)) return res.status(400).json({ error: 'Geçersiz vade aralığı' });
  const gun = VADE_ARALIKLARI.get(aralik) ?? Math.min(Math.max(Math.floor(Number(req.query.gun)) || 30, 1), 365);
  res.json(vadeListesi(acikFaturalar(null, req.user.sube_id), aralik, gun));
});

router.get('/:id/cari', yonetici, (req, res) => {
  const t = db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
  const donem = cariDonemOku(req.query);
  if (donem.hata) return res.status(400).json({ error: donem.hata });
  const sube = req.user.sube_id;
  const hareketler = cariHareketleri(sube, t.id);
  const tahsis = tahsisGorunumu(sube, t.id, hareketler);
  const pesinler = new Set(hareketler.filter((h) => h.tip === 'odeme' && /^pesin:/.test(h.istek_anahtari || '')).map((h) => h.id));
  const kasadakiler = new Set(db.prepare(`SELECT k.tedarikci_hareket_id AS id FROM kasa_hareketleri k JOIN tedarikci_hareketleri h ON h.id = k.tedarikci_hareket_id
    WHERE h.sube_id = ? AND h.tedarikci_id = ?`).all(sube, t.id).map((k) => k.id));
  res.json({
    tedarikci: t,
    bugun: yerelGun(),
    bakiye: cariBakiye(t.id, sube, hareketler),
    acik_faturalar: tahsis.faturalar.filter((f) => f.kalan > 0),
    tahsis_bakiyeleri: tahsis.bakiyeler,
    cari_donem: cariDonemi(sube, donem, hareketler),
    // kaynak_belirsiz: faturayla birlikte yazılan, parası nereden çıktığı söylenmemiş nakit ödeme
    hareketler: tahsis.hareketler.reverse().map((h) => ({ ...h, kasadan: kasadakiler.has(h.id),
      kaynak_belirsiz: pesinler.has(h.id) && h.odeme_sekli === 'nakit' && !h.geri_alindi && !kasadakiler.has(h.id) }))
  });
});

// Cari mutabakat yazisi verisi: secilen gun sonundaki bakiye (para birimi basina) ve yil basindan beri hareket ozeti
router.get('/:id/mutabakat', yonetici, (req, res) => {
  const t = db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
  const veri = require('../cariCiktilar').mutabakatVerisi(t, req.user.sube_id, req.query.tarih);
  if (veri.hata) return res.status(400).json({ error: veri.hata });
  res.json(veri);
});

const { kilitTarihi, kilitHatasi, kilitliyseReddet } = require('../donemKilidi');
const ODEME_SEKILLERI = ['havale', 'eft', 'nakit', 'kredi_karti', 'cek', 'senet', 'diger'];
// Makul tek işlem üst sınırı: 10.000.000 TL (1.000.000.000 kuruş)
const EN_YUKSEK_HAREKET_KURUS = 1000000000n;
const trTl = (n) => `${Number(n).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;

function hareketYaniti(id, tedarikci, sube, durum, ek = {}) {
  const hareket = hareketAlanlari(db.prepare('SELECT * FROM tedarikci_hareketleri WHERE id = ?').get(id));
  return servisYaniti(durum, { hareket, bakiye: cariBakiye(tedarikci, sube), ...ek });
}

// Tedarikçi hareketinin (fatura ya da ödeme) girdisi okunur; yazım ayrıdır. Cari ekranı ve banka mutabakatı aynı yolu kullanır.
function hareketHazirla(t, govde) {
  const { tip } = govde;
  const tutarKurus = Number.isNaN(tutarOku(govde.tutar)) ? null : kurus(govde.tutar);
  if (!['fatura', 'odeme'].includes(tip)) return { hata: 'Hareket tipi fatura veya ödeme olmalı' };
  // Üst sınır: tek hareketle akıl dışı bir tutar cari bakiyeyi kullanılmaz hale getirmesin
  if (tutarKurus === null || tutarKurus <= 0n) return { hata: 'Geçerli bir tutar girin' };
  if (tutarKurus > EN_YUKSEK_HAREKET_KURUS) return { hata: 'Tek işlem tutarı 10.000.000 TL sınırını aşamaz' };
  for (const [alan, sinir] of [['belge_no', 60], ['aciklama', 500]]) {
    const v = govde[alan];
    if (v != null && !((typeof v === 'string' || typeof v === 'number') && String(v).length <= sinir)) {
      return { hata: 'Belge no ya da açıklama geçersiz' };
    }
  }
  if (govde.belge_tarihi != null && typeof govde.belge_tarihi !== 'string') return { hata: 'Belge tarihi geçersiz' };
  const belgeTarihi = govde.belge_tarihi || yerelGun();
  if (!TARIH.test(belgeTarihi)) return { hata: 'Belge tarihi geçersiz' };
  let vade = null;
  if (tip === 'fatura') {
    if (govde.vade_tarihi != null && typeof govde.vade_tarihi !== 'string') return { hata: 'Vade tarihi geçersiz' };
    vade = govde.vade_tarihi || tedarikciVadesi(belgeTarihi, t, 30);
    if (!TARIH.test(vade)) return { hata: 'Vade tarihi geçersiz' };
  }
  const odemeSekli = tip === 'odeme' ? govde.odeme_sekli || 'havale' : null;
  if (odemeSekli && !ODEME_SEKILLERI.includes(odemeSekli)) return { hata: 'Geçersiz ödeme şekli' };
  if (govde.kasadan != null && typeof govde.kasadan !== 'boolean') return { hata: 'Kasadan ödendi bilgisi geçersiz' };
  // Gönderilmeyen alan (eski istemci) kasaya dokunmaz. Kasa hareketi yalnız bugüne yazılabilir.
  const kasadan = govde.kasadan === true && odemeSekli === 'nakit';
  if (kasadan && belgeTarihi !== yerelGun()) {
    return { hata: 'Kasadan çıkış yalnızca bugünün kasasına yazılır. Ödeme tarihi bugün değilse "Kasadan ödendi" kutusunu kaldırın.' };
  }
  const tahsisler = tahsisleriOku(govde.tahsisler, tutarKurus);
  const anahtar = govde.istek_anahtari ?? null;
  if (tahsisler === false || (tahsisler !== null && (tip !== 'odeme' || anahtar === null))) {
    return { hata: 'Geçersiz ödeme tahsisi veya eksik istek anahtarı' };
  }
  if (anahtar !== null && (tip !== 'odeme' || typeof anahtar !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(anahtar))) {
    return { hata: 'Geçersiz istek anahtarı' };
  }
  const tutar = para(tutarKurus);
  const belgeNo = govde.belge_no || null;
  const aciklama = govde.aciklama || null;
  const otomatikDagit = tip === 'odeme' && govde.otomatik_dagit === true;
  const ozet = anahtar === null ? null : istekOzeti([
    tutar, belgeNo, govde.belge_tarihi || null, odemeSekli, aciklama, tahsisler,
    ...(otomatikDagit ? [true] : []), ...(kasadan ? ['kasadan'] : [])
  ]);
  // Ekran kasa_sor ile sorulmayı ister (pesin_sor gibi); onay alanı istek özetine girmez
  const kasaSor = govde.kasa_sor === true && govde.kasa_asimi_onay !== true;
  return { kasadan, kasaSor, tip, tutarKurus, tutar, belgeNo, belgeTarihi, vade, odemeSekli, aciklama, tahsisler, otomatikDagit, anahtar, ozet };
}

// hareketIslemi içinde çağrılır; { id, durum, ek } ya da { hata, donem_kilidi? } döner
function hareketYaz(t, veri, kullanici) {
  const { kasadan, kasaSor, tip, tutarKurus, tutar, belgeNo, belgeTarihi, vade, odemeSekli, aciklama, tahsisler, otomatikDagit, anahtar, ozet } = veri;
  const sube = kullanici.sube_id;
  if (anahtar !== null) {
    const onceki = db.prepare(`SELECT id, istek_ozeti FROM tedarikci_hareketleri
      WHERE sube_id = ? AND tedarikci_id = ? AND istek_anahtari = ?`).get(sube, t.id, anahtar);
    if (onceki) return onceki.istek_ozeti === ozet
      ? { id: onceki.id, durum: 200 }
      : { hata: 'Bu istek anahtarı farklı bir ödeme için kullanılmış' };
  }
  const kilit = kilitHatasi(belgeTarihi);
  if (kilit) return kilit;
  const kasaEngeli = kasadan ? KC.yazmaEngeli(sube) : null;
  if (kasaEngeli) return kasaEngeli;
  const acikTry = tip === 'odeme' ? acikFaturalar(t.id, sube).filter((f) => f.para_birimi === 'TRY') : [];
  const acikBorcKurus = acikTry.reduce((s, f) => s + kurus(f.kalan), 0n);
  let efektifTahsisler = tahsisler;
  if (tahsisler?.length) {
    const kalanlar = new Map(acikTry.map((f) => [f.id, kurus(f.kalan)]));
    if (tahsisler.some((s) => kurus(s.tutar) > (kalanlar.get(s.fatura_hareket_id) ?? 0n))) {
      return { hata: 'Tahsis yalnızca bu tedarikçinin aynı şubedeki açık TL belgelerine ve kalan tutarı kadar yapılabilir' };
    }
  } else if (otomatikDagit && acikTry.length) {
    let kalanOdeme = tutarKurus;
    efektifTahsisler = [];
    for (const f of acikTry) {
      if (kalanOdeme <= 0n) break;
      const fKalan = kurus(f.kalan);
      const pay = kalanOdeme < fKalan ? kalanOdeme : fKalan;
      if (pay > 0n) {
        efektifTahsisler.push({ fatura_hareket_id: f.id, tutar: para(pay) });
        kalanOdeme -= pay;
      }
    }
  }
  // Kasada görünenden fazlası engellenmez, yalnız sorulur
  if (kasadan && kasaSor) {
    const kasada = require('./kasaKapanislari').kasaDurumu(kullanici, yerelGun()).beklenen_nakit;
    if (tutarKurus > BigInt(Math.round(kasada * 100))) {
      return { hata: `Kasada ${trTl(kasada)} görünüyor; ödenecek tutar ${trTl(tutar)}.`, kod: 'kasa_asimi', kasadaki_nakit: kasada, tutar };
    }
  }
  const tahsisVerisi = efektifTahsisler === null ? null : JSON.stringify(efektifTahsisler.map((s) => ({
    fatura_hareket_id: s.fatura_hareket_id, tutar_kurus: Number(kurus(s.tutar))
  })));
  const { lastInsertRowid: id } = db.prepare(`INSERT INTO tedarikci_hareketleri
    (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, vade_tarihi, odeme_sekli, aciklama, kullanici_id,
     tahsis_verisi, istek_anahtari, istek_ozeti) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(t.id, sube, tip, tutar, belgeNo, belgeTarihi, vade, odemeSekli, aciklama, kullanici.id, tahsisVerisi, anahtar, ozet);
  if (kasadan) KC.yaz({ hareketId: id, subeId: sube, tutar, firma: t.firma_adi, belgeNo, kullaniciId: kullanici.id });
  let ek = {};
  if (tip === 'odeme') {
    const dagitilanKurus = (efektifTahsisler || []).reduce((s, x) => s + kurus(x.tutar), 0n);
    const borcuAsti = tutarKurus > acikBorcKurus;
    const avansKurus = efektifTahsisler !== null
      ? (tutarKurus > dagitilanKurus ? tutarKurus - dagitilanKurus : 0n)
      : (tutarKurus > acikBorcKurus ? tutarKurus - acikBorcKurus : 0n);
    ek = {
      ...(kasadan ? { kasadan: true } : {}),
      borcu_asti: borcuAsti,
      acik_borc: para(acikBorcKurus),
      avans_tutari: para(avansKurus),
      ...(borcuAsti ? {
        uyari: `Ödeme tutarı (${trTl(tutar)}) açık borcu (${trTl(para(acikBorcKurus))}) aşıyor; ${trTl(para(avansKurus))} avans olarak kaydedildi.`
      } : {})
    };
  }
  return { id, durum: 201, ek };
}

function tedarikciHareketiEkle(user, id, govde) {
  if (!duzNesneMi(govde)) return servisYaniti(400, { error: 'Geçersiz istek gövdesi' });
  const t = db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(id);
  if (!t) return servisYaniti(404, { error: 'Tedarikçi bulunamadı' });
  const veri = hareketHazirla(t, govde);
  if (veri.hata) return servisYaniti(400, { error: veri.hata });
  const sonuc = hareketIslemi(() => {
    // Aynı faturanın borcu ikinci kez, ancak ekrandaki onayla yazılır
    const onceki = veri.tip === 'fatura' && govde.mukerrer_onay !== true ? ayniFaturaBorcu(user.sube_id, t.id, veri.belgeNo) : null;
    return onceki ? {
      kod: 'mukerrer_fatura_borcu',
      hata: `${onceki.belge_no} numaralı fatura bu depoya ${String(onceki.belge_tarihi || '').split('-').reverse().join('.')} tarihiyle ${trTl(onceki.tutar)} borç yazılmış.`
    } : hareketYaz(t, veri, user);
  });
  if (sonuc.hata) return servisYaniti(409, { error: sonuc.hata, kod: sonuc.kod, donem_kilidi: sonuc.donem_kilidi,
    kasadaki_nakit: sonuc.kasadaki_nakit, tutar: sonuc.kasadaki_nakit === undefined ? undefined : sonuc.tutar });
  return hareketYaniti(sonuc.id, t.id, user.sube_id, sonuc.durum, sonuc.ek);
}

router.post('/:id/hareketler', yonetici, (req, res) => yanitla(res, tedarikciHareketiEkle(req.user, req.params.id, req.body)));

// Faturayla birlikte yazılan peşin ödemenin parası nereden çıktı: { kaynak: 'kasa' | 'banka' }
router.post('/hareketler/:id/pesin-kaynak', yonetici, (req, res) => {
  const sonuc = hareketIslemi(() => require('../odemeSekliServis').pesinKaynakTamamla({ id: req.params.id, kaynak: req.body?.kaynak, kullanici: req.user }));
  if (sonuc.hata) return res.status(sonuc.durum).json({ error: sonuc.hata, kod: sonuc.kod, donem_kilidi: sonuc.donem_kilidi });
  res.json({ ok: true, kasadan: sonuc.kasadan });
});

// Dağıtılmamış ödeme avanslarını vadesi en yakın açık TL faturalara otomatik dağıtır
router.post('/:id/avans-dagit', yonetici, (req, res) => {
  const t = db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
  const sube = req.user.sube_id;
  const sonuc = hareketIslemi(() => {
    const hareketler = cariHareketleri(sube, t.id);
    const terslenen = new Set(hareketler.flatMap((h) => [h.ters_odeme_id, h.ters_hareket_id]).filter(Boolean));
    const tahsis = tahsisGorunumu(sube, t.id, hareketler);
    const acikTry = tahsis.faturalar.filter((f) => f.para_birimi === 'TRY' && f.kalan > 0);
    if (!acikTry.length) return { dagitilan: 0, kapanan: 0 };

    const faturaKalan = new Map(acikTry.map((f) => [f.id, kurus(f.kalan)]));
    const odemeler = hareketler.filter((h) => h.para_birimi === 'TRY' && h.hareket_turu === 'odeme'
      && h.tahsis_verisi !== null && !terslenen.has(h.id) && !h.ters_odeme_id && kurus(h.tutar) > 0n);

    let toplamDagitilan = 0n;
    const guncelle = db.prepare('UPDATE tedarikci_hareketleri SET tahsis_verisi = ? WHERE id = ?');
    for (const o of odemeler) {
      let liste;
      try { liste = JSON.parse(o.tahsis_verisi); } catch { continue; }
      if (!Array.isArray(liste)) continue;
      const mevcutToplam = liste.reduce((s, x) => s + BigInt(x.tutar_kurus || 0), 0n);
      let bosAvans = kurus(o.tutar) - mevcutToplam;
      if (bosAvans <= 0n) continue;

      let degisti = false;
      const harita = new Map(liste.map((x) => [x.fatura_hareket_id, BigInt(x.tutar_kurus || 0)]));
      for (const f of acikTry) {
        if (bosAvans <= 0n) break;
        const fKalan = faturaKalan.get(f.id) || 0n;
        if (fKalan <= 0n) continue;
        const pay = bosAvans < fKalan ? bosAvans : fKalan;
        harita.set(f.id, (harita.get(f.id) || 0n) + pay);
        faturaKalan.set(f.id, fKalan - pay);
        bosAvans -= pay;
        toplamDagitilan += pay;
        degisti = true;
      }
      if (degisti) {
        const yeniVeri = [...harita.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([fatura_hareket_id, tutar_kurus]) => ({ fatura_hareket_id, tutar_kurus: Number(tutar_kurus) }));
        guncelle.run(JSON.stringify(yeniVeri), o.id);
      }
    }
    const kapanan = acikTry.filter((f) => (faturaKalan.get(f.id) || 0n) === 0n).length;
    return { dagitilan: para(toplamDagitilan), kapanan };
  });
  res.json({ ...sonuc, bakiye: cariBakiye(t.id, sube) });
});

// Hareket geri alınır: ödemeye ters kayıt açılır, diğer kayıt silinir. hareketIslemi içinde çağrılır.
function hareketGeriAl(id, kullanici) {
  const h = db.prepare(`SELECT *, ${sqlYerelGun('tarih')} AS kayit_gunu
    FROM tedarikci_hareketleri WHERE id = ? AND sube_id = ?`).get(id, kullanici.sube_id);
  if (!h) return { durum: 404, hata: 'Hareket bulunamadı' };
  if (h.mal_kabul_id) return { durum: 409, hata: 'Mal kabulden oluşan fatura buradan silinemez' };
  if (h.ters_odeme_id) return { durum: 409, hata: 'Ödeme geri alma kaydı silinemez' };
  if (h.ters_hareket_id) return { durum: 409, hata: 'Ters kayıt silinemez' };
  if (db.prepare('SELECT 1 FROM tedarikci_hareketleri WHERE ters_odeme_id = ?').get(h.id)) return { durum: 204 };
  // Ters işlemle kapatılmış hareket ikinci kez geri alınmaz ya da silinmez (ters kaydı sahipsiz kalmasın)
  if (db.prepare('SELECT 1 FROM tedarikci_hareketleri WHERE ters_hareket_id = ?').get(h.id)) {
    return h.tip === 'odeme' ? { durum: 204 } : { durum: 409, hata: 'Ters işlemle kapatılmış hareket silinemez' };
  }
  if (h.cek_senet_id) return { durum: 409, hata: 'Bu ödeme çek/senet kaydından geldi; Çek / Senet ekranından geri alın.' };
  const gun = hareketGunu(h);
  const kilit = kilitHatasi(gun);
  if (kilit) return { durum: 409, ...kilit };
  const kasaEngeli = KC.geriAl(h.id, h.sube_id);
  if (kasaEngeli) return { durum: 409, ...kasaEngeli };
  if (h.tip === 'odeme' && h.tutar > 0 && h.odeme_sekli !== 'iade' && h.aciklama !== 'Veri taşıma: devir bakiyesi') {
    db.prepare(`INSERT INTO tedarikci_hareketleri
      (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, odeme_sekli, kullanici_id, ters_odeme_id)
      VALUES (?, ?, 'odeme', ?, ?, ?, 'geri_alma', ?, ?)`)
      .run(h.tedarikci_id, h.sube_id, -h.tutar, h.belge_no, [gun, yerelGun()].sort().at(-1), kullanici.id, h.id);
  } else {
    if (db.prepare(`SELECT 1 FROM tedarikci_odeme_tahsisleri
      WHERE sube_id = ? AND tedarikci_id = ? AND fatura_hareket_id = ?`).get(h.sube_id, h.tedarikci_id, h.id)) {
      return { durum: 409, hata: 'Ödeme tahsisi geçmişi olan belge silinemez' };
    }
    db.prepare('DELETE FROM tedarikci_hareketleri WHERE id = ?').run(h.id);
  }
  require('../bankaMutabakat').kopuklariCoz(h.sube_id);
  return { durum: 204 };
}

router.delete('/hareketler/:id', requireRole('admin'), (req, res) => {
  const sonuc = hareketIslemi(() => hareketGeriAl(req.params.id, req.user));
  if (sonuc.hata) return res.status(sonuc.durum).json({ error: sonuc.hata, kod: sonuc.kod, donem_kilidi: sonuc.donem_kilidi });
  res.status(sonuc.durum).end();
});

// ---- Tedarikci kampanya kosullari (satis kampanyalarindan ayri) ----
const kampanya = require('../tedarikKampanyasi');

function donemOku(q) {
  const bas = q.bas ?? q.baslangic;
  const bit = q.bit ?? q.bitis;
  if (bas === undefined && bit === undefined) {
    const bugun = yerelGun();
    return { bas: `${bugun.slice(0, 7)}-01`, bit: bugun };
  }
  if (typeof bas !== 'string' || typeof bit !== 'string' || !gecerliGun(bas) || !gecerliGun(bit) || bit < bas) return { hata: 'Dönem başlangıç ve bitiş günü geçersiz' };
  return { bas, bit };
}

function kimlikOku(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

router.get('/kampanyalar', yonetici, (req, res) => {
  const tedarikciId = req.query.tedarikci_id === undefined ? null : kimlikOku(req.query.tedarikci_id);
  if (req.query.tedarikci_id !== undefined && !tedarikciId) return res.status(400).json({ error: 'Tedarikçi geçersiz' });
  const tarih = req.query.tarih;
  if (tarih !== undefined && (typeof tarih !== 'string' || !gecerliGun(tarih))) return res.status(400).json({ error: 'Tarih geçersiz' });
  res.json(kampanya.kampanyalariListele(req.user.sube_id, { tedarikciId, tarih: tarih || null, tumu: req.query.tumu === '1' }));
});

router.get('/kampanyalar/eksikler', yonetici, (req, res) => {
  const d = donemOku(req.query);
  if (d.hata) return res.status(400).json({ error: d.hata });
  const tedarikciId = req.query.tedarikci_id === undefined ? null : kimlikOku(req.query.tedarikci_id);
  if (req.query.tedarikci_id !== undefined && !tedarikciId) return res.status(400).json({ error: 'Tedarikçi geçersiz' });
  res.json(kampanya.donemKampanyaOzeti(req.user.sube_id, d.bas, d.bit, tedarikciId));
});

router.get('/kampanyalar/fatura/:faturaId', yonetici, (req, res) => {
  const f = db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(kimlikOku(req.params.faturaId), req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Fatura bulunamadı' });
  const kalemler = db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira, id').all(f.id);
  res.json({ fatura_id: f.id, ...kampanya.faturaKampanyaKontrolu(f, kalemler) });
});

function kampanyaYaz(req, res, mevcut) {
  const hazir = kampanya.kampanyaHazirla(req.body, mevcut);
  if (hazir.hata) return res.status(400).json({ error: hazir.hata });
  if (!db.prepare('SELECT 1 FROM tedarikciler WHERE id = ?').get(hazir.kampanya.tedarikci_id)) return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
  if (!kampanya.urunlerGecerliMi(hazir.urunler)) return res.status(400).json({ error: 'Kampanya ürünü katalogda bulunamadı' });
  if (hazir.kampanya.tur === 'mf' && hazir.urunler === null && mevcut && !mevcut.urunler.length) {
    return res.status(400).json({ error: 'MF kampanyası en az bir ürüne bağlı olmalı' });
  }
  return hazir;
}

router.post('/kampanyalar', yonetici, (req, res) => {
  const hazir = kampanyaYaz(req, res, null);
  if (!hazir || res.headersSent) return;
  const id = kampanya.kampanyaEkle(req.user.sube_id, req.user.id, hazir);
  res.status(201).json(kampanya.kampanyaGetir(id, req.user.sube_id));
});

router.put('/kampanyalar/:kid', yonetici, (req, res) => {
  const mevcut = kampanya.kampanyaGetir(kimlikOku(req.params.kid), req.user.sube_id);
  if (!mevcut) return res.status(404).json({ error: 'Kampanya bulunamadı' });
  if (!duzNesneMi(req.body) || Number(req.body.revizyon) !== mevcut.revizyon) {
    return res.status(409).json({ error: 'Kampanya başka bir yerde değiştirildi; yeniden açıp tekrar deneyin.', kod: 'revizyon', revizyon: mevcut.revizyon });
  }
  const hazir = kampanyaYaz(req, res, mevcut);
  if (!hazir || res.headersSent) return;
  if (!kampanya.kampanyaGuncelle(mevcut, req.user.id, hazir)) {
    return res.status(409).json({ error: 'Kampanya başka bir yerde değiştirildi; yeniden açıp tekrar deneyin.', kod: 'revizyon' });
  }
  res.json(kampanya.kampanyaGetir(mevcut.id, req.user.sube_id));
});

// Silme yerine pasife alinir: gecmis faturalarin kampanya kaniti korunur
router.delete('/kampanyalar/:kid', yonetici, (req, res) => {
  const sonuc = db.prepare(`UPDATE tedarik_kampanyalari SET aktif = 0, revizyon = revizyon + 1, guncelleme = datetime('now')
    WHERE id = ? AND sube_id = ? AND aktif = 1`).run(kimlikOku(req.params.kid), req.user.sube_id);
  if (!sonuc.changes && !db.prepare('SELECT 1 FROM tedarik_kampanyalari WHERE id = ? AND sube_id = ?').get(kimlikOku(req.params.kid), req.user.sube_id)) {
    return res.status(404).json({ error: 'Kampanya bulunamadı' });
  }
  res.status(204).end();
});

router.get('/:id/kampanya-uyumu', yonetici, (req, res) => {
  const t = db.prepare('SELECT id FROM tedarikciler WHERE id = ?').get(kimlikOku(req.params.id));
  if (!t) return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
  const d = req.query.bas === undefined && req.query.bit === undefined
    ? { bas: `${Number(yerelGun().slice(0, 4)) - 1}${yerelGun().slice(4)}`, bit: yerelGun() }
    : donemOku(req.query);
  if (d.hata) return res.status(400).json({ error: d.hata });
  res.json(kampanya.kampanyaUyumu(req.user.sube_id, t.id, d.bas, d.bit));
});

// Paket 11: eşdeğer geçmiş alışlara göre fiyat uygunluğu; yeterli kıyas yoksa değerlendirme yok
router.get('/:id/fiyat-uygunlugu', yonetici, (req, res) => {
  const t = db.prepare('SELECT id, firma_adi, vergi_no FROM tedarikciler WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
  const v = tedarikciFiyatUygunlugu(db, req.user.sube_id, t, { ...req.query, bugun: undefined });
  if (v.hata) return res.status(400).json({ error: v.hata });
  res.json({ tedarikci_id: t.id, ...v });
});

router.get('/:id', yonetici, (req, res) => {
  const row = db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
  res.json(row);
});

router.post('/', yonetici, (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const { firma_adi } = req.body;
  if (typeof firma_adi !== 'string' || !firma_adi.trim()) return res.status(400).json({ error: 'Firma adı zorunludur' });
  const yetkili = istegeBagliMetin(req.body.yetkili, 200);
  const telefon = istegeBagliMetin(req.body.telefon, 50);
  const email = istegeBagliMetin(req.body.email, 200);
  if (yetkili.hata || telefon.hata || email.hata) return res.status(400).json({ error: 'Tedarikçi iletişim bilgisi geçersiz' });
  const vadeGun = vadeGunOku(req.body.vade_gun, 30);
  if (Number.isNaN(vadeGun)) return res.status(400).json({ error: 'Vade günü 0-365 arasında olmalı' });
  const odemeV = odemeVarsayilaniOku(req.body);
  if (odemeV.hata) return res.status(400).json({ error: odemeV.hata });

  const vergiHam = req.body.vergi_no;
  if (vergiHam != null && vergiHam !== '' && typeof vergiHam !== 'string' && typeof vergiHam !== 'number') {
    return res.status(400).json({ error: 'Vergi/TC kimlik no geçersiz' });
  }
  const vergiNo = vergiHam != null && vergiHam !== '' ? String(vergiHam).replace(/\D/g, '') : null;
  if (vergiNo && !/^\d{10,11}$/.test(vergiNo)) return res.status(400).json({ error: 'Vergi/TC kimlik no 10 veya 11 haneli olmalı' });
  const info = db
    .prepare('INSERT INTO tedarikciler (firma_adi, yetkili, telefon, email, vade_gun, vergi_no, varsayilan_odeme_sekli, haftalik_odeme_gunu) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(firma_adi.trim(), yetkili.deger, telefon.deger, email.deger, vadeGun, vergiNo, odemeV.sekil, odemeV.gun);
  res.status(201).json(db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(info.lastInsertRowid));
});

function tedarikciGuncelle(user, id, govde) {
  if (!duzNesneMi(govde)) return servisYaniti(400, { error: 'Geçersiz istek gövdesi' });
  const existing = db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(id);
  if (!existing) return servisYaniti(404, { error: 'Tedarikçi bulunamadı' });

  const { firma_adi } = govde;
  if (typeof firma_adi !== 'string' || !firma_adi.trim()) return servisYaniti(400, { error: 'Firma adı zorunludur' });
  const yetkili = istegeBagliMetin(govde.yetkili, 200);
  const telefon = istegeBagliMetin(govde.telefon, 50);
  const email = istegeBagliMetin(govde.email, 200);
  if (yetkili.hata || telefon.hata || email.hata) return servisYaniti(400, { error: 'Tedarikçi iletişim bilgisi geçersiz' });
  if (govde.vergi_no != null && govde.vergi_no !== '' && typeof govde.vergi_no !== 'string' && typeof govde.vergi_no !== 'number') {
    return servisYaniti(400, { error: 'Vergi/TC kimlik no geçersiz' });
  }
  const vadeGun = vadeGunOku(govde.vade_gun, existing.vade_gun);
  if (Number.isNaN(vadeGun)) return servisYaniti(400, { error: 'Vade günü 0-365 arasında olmalı' });
  const odemeV = odemeVarsayilaniOku(govde, existing);
  if (odemeV.hata) return servisYaniti(400, { error: odemeV.hata });

  db.prepare('UPDATE tedarikciler SET firma_adi=?, yetkili=?, telefon=?, email=?, vade_gun=?, varsayilan_odeme_sekli=?, haftalik_odeme_gunu=? WHERE id=?').run(
    firma_adi.trim(),
    yetkili.deger,
    telefon.deger,
    email.deger,
    vadeGun,
    odemeV.sekil,
    odemeV.gun,
    id
  );
  return servisYaniti(200, db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(id));
}

router.put('/:id', yonetici, (req, res) => yanitla(res, tedarikciGuncelle(req.user, req.params.id, req.body)));

router.delete('/:id', yonetici, (req, res) => {
  const existing = db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
  if (db.prepare('SELECT 1 FROM tedarik_kampanyalari WHERE tedarikci_id = ? LIMIT 1').get(existing.id)) {
    return res.status(409).json({ error: 'Kampanya koşulu kayıtlı tedarikçi silinemez' });
  }
  const hareketler = cariHareketleri(undefined, existing.id);
  if (hareketler.some((h) => h.istek_anahtari !== null || h.ters_odeme_id !== null || h.cek_senet_id !== null)) {
    return res.status(409).json({ error: 'Ödeme işlem geçmişi olan tedarikçi silinemez' });
  }
  const kilit = kilitTarihi();
  const kilitli = kilit && hareketler.find((h) => h.hareket_gunu && h.hareket_gunu <= kilit);
  if (kilitli && kilitliyseReddet(res, kilitli.hareket_gunu)) return;
  const subeler = Map.groupBy(hareketler, (h) => h.sube_id);
  if ([...subeler].some(([sube, satirlar]) => {
    const d = cariDonemi(sube, { bas: '0000-01-01', bit: '9999-12-31' }, satirlar);
    return d.kontrol_bekliyor || d.para_birimleri.some((g) => g.kapanis_bakiyesi !== 0);
  })) {
    return res.status(409).json({ error: 'Cari bakiyesi kapanmamış tedarikçi silinemez' });
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM tedarikciler WHERE id = ?').run(req.params.id);
    for (const sube of subeler.keys()) require('../bankaMutabakat').kopuklariCoz(sube);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.status(204).end();
});

module.exports = router;
module.exports.cariBakiye = cariBakiye;
module.exports.acikFaturalar = acikFaturalar;
module.exports.hareketHazirla = hareketHazirla;
module.exports.hareketYaz = hareketYaz;
module.exports.hareketGeriAl = hareketGeriAl;
module.exports.tedarikcileriAra = tedarikcileriAra;
module.exports.servis = { tedarikciGuncelle, tedarikciHareketiEkle };
