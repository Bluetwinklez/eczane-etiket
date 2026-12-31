const express = require('express');
const { servisYaniti, yanitla } = require('../servis');
const { iptalsizSatis, iptalsizIade } = require('../satisIptali');
const { tutarOku } = require('../girdi');
const { db } = require('../db');
const { gecerliGun, sqlSaatFarki, yerelGun, sqlYerelGun, sqlDizinliYerelGunAraligi } = require('../zaman');
const { yuvarla, gunlukTahsilat } = require('../cari');
const { ciroFisleri } = require('../netCiro');
const { iadeOdemePaylari } = require('../satirPaylari');
const { kasaKapaliMi, sonraKosulu, sonrakiIslemler, sonrakiAdetler } = require('../kasaKapanisSonrasi');
const { saatBilgisi } = require('../saatDenetimi');

const router = express.Router();
// Kor kapanis acikken kasiyer, sayimdan once beklenen tutarlari ve kapanistan sonra farki gormez
const korMu = (req) => req.user.rol === 'kasiyer' && require('./ayarlar').isletmeAyarlari().kor_kapanis;
const { EN_YUKSEK_KASA_TUTARI } = require('../ayarDenetimi');
const { CEK_NAKDI, IADEDEN_CEK } = require('../hediyeCeki');
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function resolveSubeId(req, queryValue) {
  if (req.user.rol === 'admin' && queryValue) {
    return queryValue === 'all' ? null : Number(queryValue);
  }
  return req.user.sube_id;
}

// sonra: kapanış satırı verilirse yalnız o kapanıştan sonraki işlemler toplanır
function gununOzeti(subeId, tarih, sonra) {
  const [satisEk, satisDeger] = sonraKosulu(sonra, 'son_satis_id');
  const [saEk, saDeger] = sonraKosulu(sonra, 'son_satis_id', 'sa.');
  const [iadeEk, iadeDeger] = sonraKosulu(sonra, 'son_iade_id');
  const [iEk, iDeger] = sonraKosulu(sonra, 'son_iade_id', 'i.');
  const [cariEk, cariDeger] = sonraKosulu(sonra, 'son_cari_id');
  const rows = db
    .prepare(
      `SELECT odeme_tipi, SUM(toplam_tutar - COALESCE(hediye_ceki_tutari, 0) - COALESCE(sigorta_tutari, 0)) AS toplam, SUM(COALESCE(hediye_ceki_tutari, 0)) AS cek,
              SUM(COALESCE(sigorta_tutari, 0)) AS sig
       FROM satislar
       WHERE ${iptalsizSatis()} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')}${satisEk}
       GROUP BY odeme_tipi`
    )
    .all(subeId, tarih, tarih, tarih, tarih, ...satisDeger);

  const ozet = { nakit: 0, kart: 0, sgk: 0, veresiye: 0, hediye_ceki: 0, ozel_sigorta: 0 };
  for (const r of rows) {
    // Hediye cekiyle odenen kisim kasaya girmez ama satisin cirosudur
    ozet.hediye_ceki += r.cek || 0;
    // Ozel sigorta kurum payi: ciro, ama kurumdan alacak (kasaya girmez)
    ozet.ozel_sigorta += r.sig || 0;
    if (r.odeme_tipi === 'nakit') ozet.nakit = r.toplam;
    else if (r.odeme_tipi === 'kredi_karti') ozet.kart = r.toplam;
    else if (r.odeme_tipi === 'sgk') ozet.sgk = r.toplam;
    else if (r.odeme_tipi === 'veresiye') ozet.veresiye = r.toplam;
  }
  // Bolunmus odemeler kirilimina gore nakit ve karta dagitilir
  const karma = db
    .prepare(
      `SELECT so.odeme_tipi, SUM(so.tutar) AS toplam FROM satis_odemeleri so
       JOIN satislar sa ON sa.id = so.satis_id
       WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ? AND ${sqlDizinliYerelGunAraligi('sa.tarih')}${saEk} GROUP BY so.odeme_tipi`
    )
    .all(subeId, tarih, tarih, tarih, tarih, ...saDeger);
  for (const k of karma) {
    if (k.odeme_tipi === 'nakit') ozet.nakit += k.toplam;
    else ozet.kart += k.toplam;
  }
  // toplam: gunun satis cirosu (veresiye ve hediye cekiyle odenen dahil)
  ozet.toplam = ozet.nakit + ozet.kart + ozet.sgk + ozet.veresiye + ozet.hediye_ceki + ozet.ozel_sigorta;

  // Veresiye tahsilatlari kasaya/POS'a girer: beklenen nakit ve karta eklenir. Havale/EFT bankaya gelir,
  // cek/senet kasada para degildir: ikisi yalniz tahsilat toplamina girer
  const gt = gunlukTahsilat();
  const tahsilatlar = db
    .prepare(
      `SELECT odeme_tipi, SUM(${gt.tutar}) AS toplam FROM cari_hareketler
       WHERE ${gt.kosul} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')}${cariEk}
       GROUP BY odeme_tipi`
    )
    .all(subeId, tarih, tarih, tarih, tarih, ...cariDeger);
  ozet.tahsilat_nakit = 0;
  ozet.tahsilat_kart = 0;
  ozet.tahsilat_havale = 0;
  ozet.tahsilat_cek = 0;
  for (const t of tahsilatlar) {
    if (t.odeme_tipi === 'kredi_karti') ozet.tahsilat_kart = t.toplam;
    else if (t.odeme_tipi === 'havale') ozet.tahsilat_havale = t.toplam;
    else if (t.odeme_tipi === 'cek_senet') ozet.tahsilat_cek = t.toplam;
    else ozet.tahsilat_nakit += t.toplam;
  }
  ozet.tahsilat = ozet.tahsilat_nakit + ozet.tahsilat_kart + ozet.tahsilat_havale + ozet.tahsilat_cek;
  ozet.nakit += ozet.tahsilat_nakit;
  ozet.kart += ozet.tahsilat_kart;

  // Gun icindeki iadeler: nakit/kart iadesi kasadan/POS'tan cikar, ciro da azalir
  const iadeler = db
    .prepare(
      `SELECT odeme_tipi, SUM(toplam_tutar) AS toplam, SUM(COALESCE(hediye_ceki_tutari, 0)) AS cek, SUM(COALESCE(sigorta_tutari, 0)) AS sig FROM iadeler
       WHERE ${iptalsizIade()} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')} AND odeme_tipi != 'karma'${iadeEk} GROUP BY odeme_tipi`
    )
    .all(subeId, tarih, tarih, tarih, tarih, ...iadeDeger);
  ozet.iade = 0;
  // Bolunmus odemeli satisin iadesi, satistaki nakit/kart oraniyla dagitilir
  const karmaIadeler = db
    .prepare(
      `SELECT i.toplam_tutar - COALESCE(i.hediye_ceki_tutari, 0) - COALESCE(i.sigorta_tutari, 0) AS toplam_tutar, COALESCE(i.hediye_ceki_tutari, 0) AS cek,
              COALESCE(i.sigorta_tutari, 0) AS sig,
              (SELECT COALESCE(SUM(toplam_tutar - COALESCE(hediye_ceki_tutari, 0) - COALESCE(sigorta_tutari, 0)), 0) FROM iadeler
               WHERE satis_id = i.satis_id AND odeme_tipi = 'karma' AND id < i.id) AS onceki_iade,
              (SELECT COALESCE(SUM(tutar), 0) FROM satis_odemeleri WHERE satis_id = i.satis_id AND odeme_tipi = 'nakit') AS nakit,
              (SELECT COALESCE(SUM(tutar), 0) FROM satis_odemeleri WHERE satis_id = i.satis_id) AS toplam
       FROM iadeler i WHERE ${iptalsizIade('i')} AND i.sube_id = ? AND ${sqlDizinliYerelGunAraligi('i.tarih')} AND i.odeme_tipi = 'karma'${iEk}`
    )
    .all(subeId, tarih, tarih, tarih, tarih, ...iDeger);
  for (const k of karmaIadeler) {
    const pay = iadeOdemePaylari(k, k.onceki_iade, k.toplam_tutar);
    ozet.iade += k.toplam_tutar + k.cek + k.sig;
    ozet.hediye_ceki -= k.cek;
    ozet.ozel_sigorta -= k.sig;
    ozet.nakit -= pay.nakit;
    ozet.kart -= pay.kart;
  }
  // Ekranda veresiye ayri satirlarla yazilir: yapilan veresiye satis, borctan dusulen iade ve nakit verilen iade
  ozet.veresiye_satis = ozet.veresiye;
  for (const i of iadeler) {
    ozet.iade += i.toplam;
    ozet.hediye_ceki -= i.cek || 0;
    ozet.ozel_sigorta -= i.sig || 0;
    const kasadan = i.toplam - (i.cek || 0) - (i.sig || 0);
    if (i.odeme_tipi === 'nakit') ozet.nakit -= kasadan;
    else if (i.odeme_tipi === 'kredi_karti') ozet.kart -= kasadan;
    else if (i.odeme_tipi === 'sgk') ozet.sgk -= i.toplam;
    else if (i.odeme_tipi === 'veresiye') ozet.veresiye -= i.toplam;
  }
  ozet.toplam -= ozet.iade;
  // Veresiye iadesinde borcu asan kisim kasadan nakit verilir. Iptalin iade satiri da sayilir: tahsilat duruyor, para cikti
  ozet.veresiye_nakit_iade = db
    .prepare(`SELECT COALESCE(SUM(nakit_iade), 0) AS t FROM iadeler WHERE nakit_iade > 0 AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')}${iadeEk}`)
    .get(subeId, tarih, tarih, tarih, tarih, ...iadeDeger).t;
  ozet.nakit -= ozet.veresiye_nakit_iade;
  ozet.veresiye += ozet.veresiye_nakit_iade;
  ozet.veresiye_borctan = Math.max(0, ozet.veresiye_satis - ozet.veresiye);

  // Hediye ceki payi nakit verilen iadeler (iptaller dahil): para kasadan cikar, cek harcanmis kalir
  ozet.hediye_ceki_nakit_iade = db
    .prepare(`SELECT COALESCE(SUM(${CEK_NAKDI('i')}), 0) AS t FROM iadeler i WHERE i.hediye_ceki_tutari > 0 AND i.sube_id = ? AND ${sqlDizinliYerelGunAraligi('i.tarih')}${iEk}`)
    .get(subeId, tarih, tarih, tarih, tarih, ...iDeger).t;
  ozet.nakit -= ozet.hediye_ceki_nakit_iade;
  ozet.hediye_ceki += ozet.hediye_ceki_nakit_iade;

  // Gun ici kasa giris/cikislari (bozuk para, avans, fatura odemesi) beklenen nakdi degistirir, ciroyu degil
  // Kasa hareketi ve hediye çeki kapanıştan sonra reddedilir: "sonrası" toplamında yoktur
  const hareket = sonra ? { giris: 0, cikis: 0 } : db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN tip = 'giris' THEN tutar END), 0) AS giris,
              COALESCE(SUM(CASE WHEN tip = 'cikis' THEN tutar END), 0) AS cikis
       FROM kasa_hareketleri WHERE sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')}`
    )
    .get(subeId, tarih, tarih, tarih, tarih);
  ozet.kasa_giris = Math.round(hareket.giris * 100) / 100;
  ozet.kasa_cikis = Math.round(hareket.cikis * 100) / 100;
  ozet.nakit += ozet.kasa_giris - ozet.kasa_cikis;
  const cs = (!sonra && require('../hediyeCeki').cekSatislariGunluk(subeId, sqlYerelGun, tarih, tarih)[tarih]) || { satis_nakit: 0, satis_kart: 0, iptal_nakit: 0, iptal_kart: 0 };
  ozet.cek_satis_nakit = Math.round((cs.satis_nakit - cs.iptal_nakit) * 100) / 100;
  ozet.cek_satis_kart = Math.round((cs.satis_kart - cs.iptal_kart) * 100) / 100;
  ozet.nakit += ozet.cek_satis_nakit;
  ozet.kart += ozet.cek_satis_kart;
  // Dovizli nakit: dovizin TL karsiligi TL kasasindan dusulur (para ustu TL verildi), doviz ayri beklenir
  ozet.doviz = db
    .prepare(
      `SELECT doviz_cinsi AS cins, ROUND(SUM(doviz_tutari), 2) AS tutar, ROUND(SUM(ROUND(doviz_tutari * doviz_kuru, 2)), 2) AS tl FROM satislar
       WHERE ${iptalsizSatis()} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')} AND doviz_cinsi IS NOT NULL${satisEk} GROUP BY doviz_cinsi ORDER BY doviz_cinsi`
    )
    .all(subeId, tarih, tarih, tarih, tarih, ...satisDeger);
  ozet.doviz_tl = ozet.doviz.reduce((t, d) => t + d.tl, 0);
  ozet.nakit -= ozet.doviz_tl;
  for (const alan of ['nakit', 'kart', 'sgk', 'veresiye', 'toplam', 'iade', 'veresiye_satis', 'veresiye_borctan', 'veresiye_nakit_iade', 'hediye_ceki_nakit_iade', 'hediye_ceki', 'ozel_sigorta', 'doviz_tl', 'tahsilat', 'tahsilat_nakit', 'tahsilat_kart', 'tahsilat_havale', 'tahsilat_cek']) {
    ozet[alan] = Math.round(ozet[alan] * 100) / 100;
  }
  const satisAdedi = db
    .prepare(`SELECT COUNT(*) AS c FROM satislar WHERE ${iptalsizSatis()} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')}`)
    .get(subeId, tarih, tarih, tarih, tarih).c;
  ozet.satis_adedi = satisAdedi;
  // Iptal edilen satislar yukaridaki hicbir tutara girmez; yalnizca bilgi olarak gosterilir
  const iptal = db
    .prepare(`SELECT COUNT(*) AS adet, COALESCE(SUM(toplam_tutar), 0) AS tutar FROM satislar
       WHERE sube_id = ? AND iptal_tarihi IS NOT NULL AND ${sqlDizinliYerelGunAraligi('tarih')}`)
    .get(subeId, tarih, tarih, tarih, tarih);
  ozet.iptal_adedi = iptal.adet;
  ozet.iptal_tutari = yuvarla(iptal.tutar);
  return ozet;
}

// ---- Gun ici kasa giris/cikis hareketleri ----
function bugun() {
  return yerelGun();
}
// Kapanıştan sonraki işlemlerin adedi, nakit/kart etkisi ve listesi; saklanan kapanış değişmez
function sonrasi(kapanis) {
  const islemler = sonrakiIslemler(kapanis);
  if (!islemler.length) return null;
  const { nakit, kart } = gununOzeti(kapanis.sube_id, kapanis.tarih, kapanis);
  return { adet: islemler.length, nakit, kart, islemler };
}
// Son kapanış bundan eskiyse ilk kapanış gibi davranılır: aradaki günler listelenmez ve devredilmez
const EN_UZUN_ARA_GUN = 31;
const kurus = (n) => Math.round((n || 0) * 100);
// İki tarih arasında (uçlar hariç) nakit hareketi olan günler ve net nakitleri, eskiden yeniye
function nakitliGunler(subeId, onceki, tarih) {
  const { bas, bit } = db.prepare("SELECT date(?, '+1 day') AS bas, date(?, '-1 day') AS bit").get(onceki, tarih);
  if (bas > bit) return [];
  const gt = gunlukTahsilat();
  const kaynaklar = [
    ['satislar', 'tarih', `${iptalsizSatis()} AND odeme_tipi = 'nakit'`],
    ['satislar', 'tarih', `${iptalsizSatis()} AND odeme_tipi = 'karma' AND EXISTS (SELECT 1 FROM satis_odemeleri so WHERE so.satis_id = satislar.id AND so.odeme_tipi = 'nakit')`],
    ['iadeler', 'tarih', `${iptalsizIade()} AND (odeme_tipi = 'nakit' OR (odeme_tipi = 'karma' AND EXISTS (SELECT 1 FROM satis_odemeleri so WHERE so.satis_id = iadeler.satis_id AND so.odeme_tipi = 'nakit')))`],
    ['iadeler', 'tarih', 'nakit_iade > 0'],
    ['iadeler', 'tarih', `${CEK_NAKDI('iadeler')} > 0`],
    ['cari_hareketler', 'tarih', `${gt.kosul} AND COALESCE(odeme_tipi, 'nakit') NOT IN ('kredi_karti', 'havale', 'cek_senet')`],
    ['kasa_hareketleri', 'tarih', '1 = 1'],
    ['hediye_cekleri', 'olusturma', `odeme_tipi = 'nakit' AND NOT ${IADEDEN_CEK}`],
    ['hediye_cekleri', 'iptal_tarihi', "odeme_tipi = 'nakit' AND durum = 'iptal'"]
  ];
  const gunler = db
    .prepare(kaynaklar.map(([tablo, alan, kosul]) =>
      `SELECT ${sqlYerelGun(alan)} AS gun FROM ${tablo} WHERE sube_id = ? AND ${sqlDizinliYerelGunAraligi(alan)} AND ${kosul}`).join(' UNION ') + ' ORDER BY gun')
    .all(...kaynaklar.flatMap(() => [subeId, bas, bit, bas, bit]));
  if (!gunler.length) return [];
  // Net nakit muhasebe kasa raporundaki günlük tutardır: tek geçişte bütün aralık
  const netler = new Map(require('./muhasebe').kasaHesapla(subeId, bas, bit).map((g) => [g.tarih, g.beklenen_nakit]));
  return gunler.map(({ gun }) => ({ tarih: gun, nakit: netler.get(gun) || 0 }));
}

// Kapanışın beklenen nakdine eklenen iki devir:
//  devir_nakit: önceki kapanıştan sonra, aynı gün kasaya giren (ya da çıkan) nakit
//  devir_acik_nakit: önceki kapanıştan beri hiç kapatılmamış günlerin (acik_gunler) nakdi
// Hiç kapanış yoksa, son kapanış 31 günden eskiyse (eski_kapanis) ya da daha ileri tarihli kapanış varsa (devir ona yazılmıştır) devir yoktur.
// kapanis: kayıtlı kapanış verilirse yapıldığı andaki devir bulunur; ondan sonra yapılmış kapanışlar (id) sayılmaz.
function devir(subeId, tarih, kapanis) {
  const yok = { devir_nakit: 0, devir_tarih: null, devir_acik_nakit: 0, acik_gunler: [], eski_kapanis: null, onceki_sonrasi: null };
  const sinir = kapanis ? kapanis.id : Number.MAX_SAFE_INTEGER;
  if (db.prepare('SELECT 1 FROM kasa_kapanislari WHERE sube_id = ? AND tarih > ? AND id < ?').get(subeId, tarih, sinir)) return yok;
  const onceki = db.prepare('SELECT * FROM kasa_kapanislari WHERE sube_id = ? AND tarih < ? AND id < ? ORDER BY tarih DESC LIMIT 1').get(subeId, tarih, sinir);
  if (!onceki) return yok;
  const { ara } = db.prepare('SELECT julianday(?) - julianday(?) AS ara').get(tarih, onceki.tarih);
  if (ara > EN_UZUN_ARA_GUN) {
    // Eski sürüm uzun arada da önceki kapanışın sonrasını devrederdi: kayıtlı kapanışta saklanan tutar geçerlidir
    const eski = kapanis?.devir_nakit_sistem || 0;
    return { ...yok, devir_nakit: eski, devir_tarih: eski ? onceki.tarih : null, eski_kapanis: onceki.tarih };
  }
  // Önceki kapanıştan sonraki işlemler (kart dahil) bu kapanışın ekranında da görünür
  const son = sonrasi(onceki);
  const nakit = son?.nakit || 0;
  let gunler = nakitliGunler(subeId, onceki.tarih, tarih);
  let acik = gunler.reduce((t, g) => t + kurus(g.nakit), 0);
  if (kapanis && gunler.length) {
    // Eski sürüm açık günleri devretmezdi: saklanan devir iki devrin toplamı değilse bu günler devredilmemiştir.
    // Devredilen günün nakdi sonradan değişemediği için toplam hep tutar
    if (kapanis.son_satis_id == null || kurus(kapanis.devir_nakit_sistem) !== kurus(nakit) + acik) {
      gunler = [];
      acik = 0;
    }
  }
  return { devir_nakit: nakit, devir_tarih: nakit ? onceki.tarih : null, devir_acik_nakit: acik / 100, acik_gunler: gunler, eski_kapanis: null, onceki_sonrasi: son && { tarih: onceki.tarih, ...son } };
}
const beklenenNakit = (ozet, d) => (kurus(ozet.nakit) + kurus(d.devir_nakit) + kurus(d.devir_acik_nakit)) / 100;

// Günün nakdi sonraki bir kapanışa devredildiyse o kapanışın tarihi, yoksa null. Devredilen gün ayrıca kapatılamaz ve
// nakdi değiştirilemez: aynı para iki kez sayılırdı. Gün, kendisinden sonraki tarihe yapılan ilk kapanışa devredilir.
function devredildigiKapanis(subeId, gun) {
  const k = db.prepare('SELECT * FROM kasa_kapanislari WHERE sube_id = ? AND tarih > ? ORDER BY id LIMIT 1').get(subeId, gun);
  if (!k || db.prepare('SELECT 1 FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ? AND id < ?').get(subeId, gun, k.id)) return null;
  return devir(subeId, k.tarih, k).acik_gunler.some((g) => g.tarih === gun) ? k.tarih : null;
}
const gunMetni = (g) => g.split('-').reverse().join('.');

// Kayıtlı kapanışa eklenen kapatılmamış günler; arada gün yoksa hesap yapılmaz
function kapanisAcikDevri(k) {
  if (k.son_satis_id == null) return null;
  const { ara } = db.prepare("SELECT MAX(tarih) < date(?, '-1 day') AS ara FROM kasa_kapanislari WHERE sube_id = ? AND tarih < ? AND id < ?").get(k.tarih, k.sube_id, k.tarih, k.id);
  if (!ara) return null;
  const d = devir(k.sube_id, k.tarih, k);
  return d.acik_gunler.length ? { nakit: d.devir_acik_nakit, gunler: d.acik_gunler } : null;
}

router.get('/durum', (req, res) => res.json({ kapali: kasaKapaliMi(req.user.sube_id, bugun()) }));

router.get('/hareketler', (req, res) => {
  const tarih = req.query.tarih === undefined || req.query.tarih === '' ? bugun() : req.query.tarih;
  if (typeof tarih !== 'string' || !gecerliGun(tarih)) return res.status(400).json({ error: 'Tarih geçersiz' });
  res.json(
    db
      .prepare(
        `SELECT h.*, k.ad_soyad AS kullanici_adi FROM kasa_hareketleri h LEFT JOIN kullanicilar k ON k.id = h.kullanici_id
         WHERE h.sube_id = ? AND ${sqlDizinliYerelGunAraligi('h.tarih')} ORDER BY h.tarih DESC, h.id DESC`
      )
      .all(req.user.sube_id, tarih, tarih, tarih, tarih)
  );
});

// Kasiyerin elle yazdigi kasa cikislari gunluk toplamda sinirlanir: tutar bolunerek sinir asilamasin
function kasiyerCikisEngeli(user, tutar, haricId = 0) {
  if (user.rol !== 'kasiyer') return null;
  const gun = bugun();
  const { kurus } = db
    .prepare(
      `SELECT COALESCE(SUM(CAST(ROUND(tutar * 100) AS INTEGER)), 0) AS kurus FROM kasa_hareketleri
       WHERE sube_id = ? AND kullanici_id = ? AND tip = 'cikis' AND tedarikci_hareket_id IS NULL AND id != ? AND ${sqlDizinliYerelGunAraligi('tarih')}`
    )
    .get(user.sube_id, user.id, haricId, gun, gun, gun, gun);
  const limit = require('./ayarlar').isletmeAyarlari().kasiyer_kasa_cikis_limiti;
  if (kurus + Math.round(tutar * 100) <= Math.round(limit * 100)) return null;
  const tl = (n) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `Kasiyer bir günde en çok ${tl(limit)} TL kasa çıkışı yazabilir. Bugün ${tl(kurus / 100)} TL yazdınız. Bu çıkışı eczacı ya da yönetici kaydedebilir.`;
}

router.post('/hareketler', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const { tip } = req.body;
  const tutar = Math.round(tutarOku(req.body.tutar) * 100) / 100;
  const aciklama = typeof req.body.aciklama === 'string' ? req.body.aciklama.trim() : '';
  if (!['giris', 'cikis'].includes(tip)) return res.status(400).json({ error: 'Hareket tipi giriş veya çıkış olmalı' });
  // Ust sinir: tutar kutusuna yanlislikla barkod ya da telefon yazilirsa kasa raporu bozulmasin
  if (!(tutar > 0) || tutar > EN_YUKSEK_KASA_TUTARI) return res.status(400).json({ error: 'Geçerli bir tutar girin' });
  if (!aciklama) return res.status(400).json({ error: 'Açıklama zorunludur' });
  const engel = hareketEngeli(req.user, tip, tutar);
  if (engel) return res.status(engel.durum).json({ error: engel.hata });
  const id = hareketYaz(req.user, { tip, tutar, aciklama });
  res.status(201).json(db.prepare('SELECT * FROM kasa_hareketleri WHERE id = ?').get(id));
});

// Elle girilen kasa hareketinin kuralları; giderden yazılan kasa çıkışı da buradan geçer
function hareketEngeli(user, tip, tutar) {
  if (tutar > EN_YUKSEK_KASA_TUTARI) return { durum: 400, hata: 'Geçerli bir tutar girin' };
  if (kasaKapaliMi(user.sube_id, bugun())) return { durum: 409, hata: 'Bugünün kasası kapatıldı; hareket eklenemez' };
  const engel = tip === 'cikis' ? kasiyerCikisEngeli(user, tutar) : null;
  return engel ? { durum: 403, hata: engel } : null;
}
function hareketYaz(user, { tip, tutar, aciklama, giderId = null }) {
  return db
    .prepare('INSERT INTO kasa_hareketleri (sube_id, tip, tutar, aciklama, kullanici_id, gider_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(user.sube_id, tip, tutar, aciklama.slice(0, 200), user.id, giderId).lastInsertRowid;
}

router.delete('/hareketler/:id', (req, res) => {
  const h = db.prepare(`SELECT *, ${sqlYerelGun('tarih')} AS yerel_gun FROM kasa_hareketleri WHERE id = ? AND sube_id = ?`).get(req.params.id, req.user.sube_id);
  if (!h) return res.status(404).json({ error: 'Kasa hareketi bulunamadı' });
  const yonetici = req.user.rol === 'admin' || req.user.rol === 'eczaci';
  if (!yonetici && h.kullanici_id !== req.user.id) return res.status(403).json({ error: 'Yalnızca kendi kaydınızı silebilirsiniz' });
  if (h.gider_id) return res.status(409).json({ error: 'Bu çıkış gider kaydından geldi; Giderler sayfasında gideri düzeltin ya da silin' });
  if (h.tedarikci_hareket_id) return res.status(409).json({ error: 'Bu çıkış depo ödemesinden geldi; Tedarikçiler sayfasındaki cari hesaptan ödemeyi geri alın' });
  if (kasaKapaliMi(h.sube_id, h.yerel_gun)) return res.status(409).json({ error: 'Kasası kapatılmış günün hareketi silinemez' });
  const devredilen = devredildigiKapanis(h.sube_id, h.yerel_gun);
  if (devredilen) return res.status(409).json({ error: `Bu günün nakdi ${gunMetni(devredilen)} kapanışına devredildi; hareketi silinemez` });
  db.prepare('DELETE FROM kasa_hareketleri WHERE id = ?').run(h.id);
  res.status(204).end();
});

// X raporu: kasayi kapatmadan gun icindeki ara durum (saatlik ve kasiyer kirilimi)
router.get('/x-raporu', (req, res) => {
  if (korMu(req)) return res.status(403).json({ error: 'Kör kasa kapanışı açık: ara rapor yalnızca eczacı ve yöneticiye açık.' });
  const subeId = req.user.sube_id;
  const tarih = bugun();
  const donem = [subeId, tarih, tarih, tarih, tarih];
  const donemde = (t) => `${t}.sube_id = ? AND ${sqlDizinliYerelGunAraligi(`${t}.tarih`)}`;
  // Ciro ust toplamla ayni kuraldir: iade kendi saatinden ve satisi yapan personelden duser
  const saatlik = db
    .prepare(
      `SELECT CAST(strftime('%H', tarih, ?) AS INTEGER) AS saat, SUM(satis) AS adet, SUM(ciro) AS ciro
       FROM (${ciroFisleri(donemde('sa'), donemde('i'))}) GROUP BY saat ORDER BY saat`
    )
    .all(sqlSaatFarki(), ...donem, ...donem);
  const personel = db
    .prepare(
      `SELECT k.ad_soyad AS personel, SUM(x.satis) AS adet, SUM(x.ciro) AS ciro
       FROM (${ciroFisleri(donemde('sa'), donemde('i'), 'sa.kullanici_id')}) x LEFT JOIN kullanicilar k ON k.id = x.kullanici_id
       GROUP BY x.kullanici_id ORDER BY ciro DESC`
    )
    .all(...donem, ...donem);
  const yuvarla = (r) => ({ ...r, ciro: Math.round((r.ciro || 0) * 100) / 100 });
  const ozet = gununOzeti(subeId, tarih);
  const kapanis = db.prepare('SELECT * FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ?').get(subeId, tarih);
  const d = devir(subeId, tarih, kapanis);
  res.json({
    ...ozet,
    ...d,
    beklenen_nakit: beklenenNakit(ozet, d),
    tarih,
    olusturma: new Date().toISOString(),
    zaten_kapatildi: Boolean(kapanis),
    saatlik: saatlik.map(yuvarla),
    personel: personel.map(yuvarla),
    hareketler: db.prepare(`SELECT tip, tutar, aciklama, tarih FROM kasa_hareketleri WHERE sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')} ORDER BY tarih`).all(subeId, tarih, tarih, tarih, tarih)
  });
});

router.get('/ozet', (req, res) => {
  const subeId = req.user.sube_id;
  const tarih = req.query.tarih === undefined || req.query.tarih === '' ? yerelGun() : req.query.tarih;
  if (typeof tarih !== 'string' || !gecerliGun(tarih)) return res.status(400).json({ error: 'Tarih geçersiz' });
  const mevcutKapanis = db
    .prepare('SELECT * FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ?')
    .get(subeId, tarih);
  const d = devir(subeId, tarih, mevcutKapanis);
  const devredildi = mevcutKapanis ? null : devredildigiKapanis(subeId, tarih);
  // Kör kapanışta kapatılmamış günlerin yalnız tarihi görünür
  if (korMu(req)) {
    return res.json({ ...saatBilgisi(subeId), tarih, kor: true, zaten_kapatildi: Boolean(mevcutKapanis), devredildi, eski_kapanis: d.eski_kapanis, acik_gunler: d.acik_gunler.map((g) => ({ tarih: g.tarih })) });
  }
  const ozet = gununOzeti(subeId, tarih);
  const alanlar = ['nakit', 'kart', 'sgk', 'veresiye', 'tahsilat', 'iade', 'toplam'];
  const fark = mevcutKapanis && Object.fromEntries(alanlar.map((alan) => [
    alan, yuvarla(ozet[alan] - mevcutKapanis[alan + '_sistem'])
  ]));
  res.json({
    ...saatBilgisi(subeId), ...ozet, ...d, beklenen_nakit: beklenenNakit(ozet, d), devredildi, tarih, zaten_kapatildi: Boolean(mevcutKapanis), kapanis_farki: fark || null,
    sonrasi: mevcutKapanis ? sonrasi(mevcutKapanis) : null
  });
});

router.get('/', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  let sql = `
    SELECT k.*, s.ad AS sube_adi, u.ad_soyad AS kapatan
    FROM kasa_kapanislari k
    LEFT JOIN subeler s ON s.id = k.sube_id
    LEFT JOIN kullanicilar u ON u.id = k.kullanici_id
    WHERE 1=1
  `;
  const params = [];
  if (subeId) {
    sql += ' AND k.sube_id = ?';
    params.push(subeId);
  }
  sql += ' ORDER BY k.tarih DESC LIMIT 90';
  const satirlar = db.prepare(sql).all(...params);
  // Kor kapanista kasiyer gecmiste de sistem tutarlarini ve farki gormez
  if (korMu(req)) {
    return res.json(satirlar.map((k) => Object.fromEntries(Object.entries(k).filter(([a]) => !a.endsWith('_sistem') && !a.startsWith('son_') && a !== 'fark'))));
  }
  // Listede yalnız adet; tutarlar ve liste satır açılınca istenir
  const adetler = sonrakiAdetler(satirlar.map((k) => k.id));
  res.json(satirlar.map((k) => ({ ...k, sonrasi: adetler.get(k.id) ? { adet: adetler.get(k.id) } : null, devir_acik: kapanisAcikDevri(k) })));
});

router.get('/:id/sonrasi', (req, res) => {
  if (korMu(req)) return res.status(403).json({ error: 'Kör kapanışta tutarlar gösterilmez' });
  const k = db.prepare('SELECT * FROM kasa_kapanislari WHERE id = ?').get(Number(req.params.id) || 0);
  if (!k || (req.user.rol !== 'admin' && k.sube_id !== req.user.sube_id)) return res.status(404).json({ error: 'Kapanış bulunamadı' });
  res.json(sonrasi(k));
});

function kasayiKapat(user, govde) {
  if (!duzNesneMi(govde)) return servisYaniti(400, { error: 'Geçersiz istek gövdesi' });
  const subeId = user.sube_id;
  const tarih = govde.tarih === undefined || govde.tarih === '' ? yerelGun() : govde.tarih;
  // Gecersiz ya da ileri tarihli kapanis o gunun kasasini sonradan kapatilamaz hale getirir
  if (typeof tarih !== 'string' || !gecerliGun(tarih)) {
    return servisYaniti(400, { error: 'Kapanış tarihi geçersiz' });
  }
  if (tarih > yerelGun()) return servisYaniti(400, { error: 'İleri tarihli kasa kapanışı yapılamaz' });
  if (govde.not_metni !== undefined && govde.not_metni !== null && typeof govde.not_metni !== 'string') {
    return servisYaniti(400, { error: 'Not metni geçersiz' });
  }
  const notMetni = typeof govde.not_metni === 'string' ? govde.not_metni.trim().slice(0, 500) || null : null;
  // Bos birakilan kutu 0 sayilmaz: kapanis yanlislikla 0 TL nakitle kaydedilirdi
  const nakitSayilan = tutarOku(govde.nakit_sayilan);
  if (!Number.isFinite(nakitSayilan) || nakitSayilan < 0 || nakitSayilan > EN_YUKSEK_KASA_TUTARI) {
    return servisYaniti(400, { error: 'Geçerli bir sayılan nakit tutarı girin' });
  }

  // Okunan tutar ile yazılan kapanış arasına başka kayıt girmesin
  db.exec('BEGIN IMMEDIATE');
  let sonuc;
  try {
    sonuc = kapanisYaz({ user, body: govde }, { subeId, tarih, nakitSayilan, notMetni });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return servisYaniti(sonuc.status, sonuc.govde);
}

router.post('/', (req, res) => yanitla(res, kasayiKapat(req.user, req.body)));

function kapanisYaz(req, { subeId, tarih, nakitSayilan, notMetni }) {
  const mevcut = db.prepare('SELECT id FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ?').get(subeId, tarih);
  if (mevcut) {
    return { status: 409, govde: { error: `${tarih} tarihi için kasa zaten kapatılmış` } };
  }

  const devredilen = devredildigiKapanis(subeId, tarih);
  if (devredilen) {
    return { status: 409, govde: {
      error: `${gunMetni(tarih)} gününün nakdi ${gunMetni(devredilen)} kapanışına devredildi; ayrıca kapatılamaz`, kod: 'devredildi'
    } };
  }

  const ozet = gununOzeti(subeId, tarih);
  const d = devir(subeId, tarih);
  const beklenen = beklenenNakit(ozet, d);
  // Ekranda onaylanan tutar bu arada değiştiyse kayıt yapılmaz. Kör kapanışta yanıt tutarı ele vermesin diye bakılmaz
  const gorulen = req.body.beklenen_nakit;
  if (gorulen !== undefined && gorulen !== null && !korMu(req) && kurus(tutarOku(gorulen)) !== kurus(beklenen)) {
    return { status: 409, govde: { error: 'Beklenen nakit bu arada değişti. Yeni tutarı kontrol edip yeniden kapatın.', kod: 'beklenen_degisti', beklenen_nakit: beklenen } };
  }
  const devirNakit = (kurus(d.devir_nakit) + kurus(d.devir_acik_nakit)) / 100;
  const fark = (kurus(nakitSayilan) - kurus(beklenen)) / 100;

  const info = db
    .prepare(
      `INSERT INTO kasa_kapanislari
       (sube_id, kullanici_id, tarih, nakit_sistem, kart_sistem, sgk_sistem, veresiye_sistem, tahsilat_sistem, iade_sistem, toplam_sistem, nakit_sayilan, fark, not_metni,
        kasa_giris_sistem, kasa_cikis_sistem, devir_nakit_sistem, son_satis_id, son_iade_id, son_cari_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
         (SELECT COALESCE(MAX(id), 0) FROM satislar), (SELECT COALESCE(MAX(id), 0) FROM iadeler), (SELECT COALESCE(MAX(id), 0) FROM cari_hareketler))`
    )
    .run(
      subeId,
      req.user.id,
      tarih,
      ozet.nakit,
      ozet.kart,
      ozet.sgk,
      ozet.veresiye,
      ozet.tahsilat,
      ozet.iade,
      ozet.toplam,
      nakitSayilan,
      fark,
      notMetni,
      ozet.kasa_giris,
      ozet.kasa_cikis,
      devirNakit
    );

  const kapanis = db.prepare('SELECT * FROM kasa_kapanislari WHERE id = ?').get(info.lastInsertRowid);
  if (korMu(req)) return { status: 201, govde: { id: kapanis.id, tarih: kapanis.tarih, nakit_sayilan: kapanis.nakit_sayilan, kor: true } };
  return { status: 201, govde: { ...kapanis, devir_acik: kapanisAcikDevri(kapanis) } };
}

module.exports = router;
module.exports.devredildigiKapanis = devredildigiKapanis;
module.exports.gununOzeti = gununOzeti;
module.exports.hareketEngeli = hareketEngeli;
module.exports.hareketYaz = hareketYaz;
module.exports.kasiyerCikisEngeli = kasiyerCikisEngeli;
// Muhasebe kasa raporu: kapanıştan sonra o günün kasasına giren (eksiyse çıkan) nakit
module.exports.kapanisSonrasiNakit = (subeId, tarih) => {
  const k = db.prepare('SELECT * FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ?').get(subeId, tarih);
  return (k && sonrasi(k)?.nakit) || 0;
};
module.exports.korKasaMi = (user) => Boolean(korMu({ user }));
// Asistan için /ozet ile aynı beklenen nakit ve kapanış durumu
module.exports.kasaDurumu = (user, tarih) => {
  const kapanis = db.prepare('SELECT * FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ?').get(user.sube_id, tarih);
  const durum = { tarih, kapali: Boolean(kapanis), devredildi: kapanis ? null : devredildigiKapanis(user.sube_id, tarih) };
  if (korMu({ user })) return { ...durum, kor: true };
  return { ...durum, beklenen_nakit: beklenenNakit(gununOzeti(user.sube_id, tarih), devir(user.sube_id, tarih, kapanis)), sayilan: kapanis?.nakit_sayilan ?? null };
};
// Gün sonu özeti için: muhasebe kasa raporundaki gün nakdine (gununOzeti ile aynı tutar) kapanışa devredilen nakdi ekler
module.exports.devirliNakit = (subeId, tarih, gunNakdi) =>
  beklenenNakit({ nakit: gunNakdi }, devir(subeId, tarih, db.prepare('SELECT * FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ?').get(subeId, tarih)));
module.exports.servis = { kasayiKapat };
