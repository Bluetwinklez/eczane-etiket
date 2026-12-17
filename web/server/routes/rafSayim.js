// Karekodla raf sayımı: telefon raf/bölüm adıyla okur, okumaları (çevrimdışı biriktirdiği dahil) toplu gönderir,
// sonuç sistem stoğuyla karşılaştırılır. Okutma her rolde açıktır; elle düzeltme ve stoğa işleme (onay,
// /api/sayimlar/:id/tamamla) yalnız eczacı ve yöneticidedir. Kasiyer sistem stoğunu görmez (kör sayım).
// Başka şubenin sayımı "bulunamadı" (404) döner.
const express = require('express');
const { db } = require('../db');
const { requireRole } = require('../auth');
const { rafOkumasiCoz } = require('../public/mobil/gs1.js');
const { gtinAnahtar } = require('../its');
const { farkHesapla, siniflandir, ozetle, sktDurumu } = require('../sayimKarsilastir');
const { gecerliGun, yerelGun } = require('../zaman');
const { sqlTurkceKucuk } = require('../aramaMetni');
const { URUN_SINIRLARI: SINIRLAR } = require('../sabitler');
const { yardimcilar } = require('./sayimlar');

const { sayimGetir, kapsamSorgusu, sonHareket, sktIncelemesiGerekli } = yardimcilar;
const router = express.Router();
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const yoneticiMi = (req) => ['admin', 'eczaci'].includes(req.user.rol);
const KIMLIK = /^[A-Za-z0-9._-]{8,64}$/;
const BOLUM_DURUMLARI = new Set(['acik', 'duraklatildi', 'bitti']);
const SONUC_DURUMLARI = ['tumu', 'esit', 'eksik', 'fazla', 'sistemde_yok', 'sayilmayan'];
const EN_COK_OKUMA = 500;
const PAKET_BOYUTU = 200;
const geriAl = () => { try { db.exec('ROLLBACK'); } catch { /* İşlem zaten kapanmış olabilir. */ } };
const tarihUyarisi = (skt, bugun) => (skt && !gecerliGun(skt) ? 'belirsiz' : sktDurumu(skt, bugun));

function kapsamOku(sayim) {
  try { return sayim.kapsam ? JSON.parse(sayim.kapsam) : {}; } catch { return {}; }
}

// Barkod sütunu tekil dizinli: GTIN-14 / EAN-13 / EAN-8 biçimlerinin hepsi dizinle aranır (ltrim taraması yok).
function urunBulucu() {
  const sorgu = db.prepare('SELECT id, ad, barkod, kategori, urun_tipi FROM ilaclar WHERE barkod IN (?, ?, ?, ?, ?) ORDER BY id LIMIT 1');
  const onbellek = new Map();
  return (kod) => {
    const anahtar = gtinAnahtar(kod);
    if (!anahtar) return null;
    if (!onbellek.has(anahtar)) {
      onbellek.set(anahtar, sorgu.get(anahtar, anahtar.padStart(8, '0'), anahtar.padStart(12, '0'), anahtar.padStart(13, '0'), anahtar.padStart(14, '0')) || null);
    }
    return onbellek.get(anahtar);
  };
}
const kapsamdaMi = (kapsam, ilac) => Boolean(ilac) && (!kapsam.kategori || ilac.kategori === kapsam.kategori) && (!kapsam.urun_tipi || ilac.urun_tipi === kapsam.urun_tipi);

function bolumler(sayimId) {
  return db.prepare(`
    SELECT b.id, b.istemci_id, b.ad, b.durum, b.baslangic, b.guncelleme, u.ad_soyad AS kullanici_adi,
           (SELECT COUNT(*) FROM sayim_karekodlari c WHERE c.bolum_id = b.id) AS seri_okunan,
           (SELECT COUNT(*) FROM sayim_barkod_okumalari o WHERE o.bolum_id = b.id) AS seri_yok_okunan,
           (SELECT MAX(z) FROM (SELECT MAX(c.zaman) AS z FROM sayim_karekodlari c WHERE c.bolum_id = b.id
              UNION ALL SELECT MAX(o.zaman) FROM sayim_barkod_okumalari o WHERE o.bolum_id = b.id)) AS son_okuma
    FROM sayim_bolumleri b
    LEFT JOIN kullanicilar u ON u.id = b.kullanici_id
    WHERE b.sayim_id = ?
    ORDER BY b.id`).all(sayimId).map((b) => ({ ...b, okunan: b.seri_okunan + b.seri_yok_okunan }));
}

const sayimOzeti = (s) => ({
  id: s.id, durum: s.durum, tur: s.tur, aciklama: s.aciklama, baslangic: s.baslangic, bitis: s.bitis,
  kullanici_adi: s.kullanici_adi ?? null, onaylayan_adi: s.onaylayan_adi ?? null, onay_zamani: s.onay_zamani ?? null,
  kapsam: s.kapsam ? kapsamOku(s) : null
});

// Telefonun açılış bilgisi: şubedeki açık sayım, bölümleri ve kullanıcının yetkisi
router.get('/acik', (req, res) => {
  const sayim = db.prepare(`SELECT s.*, u.ad_soyad AS kullanici_adi FROM sayimlar s LEFT JOIN kullanicilar u ON u.id = s.kullanici_id
    WHERE s.sube_id = ? AND s.durum = 'acik' ORDER BY s.id DESC LIMIT 1`).get(req.user.sube_id);
  res.json({
    sayim: sayim ? sayimOzeti(sayim) : null,
    bolumler: sayim ? bolumler(sayim.id) : [],
    yetki: { baslatabilir: yoneticiMi(req), onaylayabilir: yoneticiMi(req), kor: !yoneticiMi(req) }
  });
});

function okumalariDogrula(b) {
  if (!duzNesneMi(b)) return 'Geçersiz istek gövdesi';
  if (b.bolum !== undefined && b.bolum !== null) {
    const { istemci_id: id, ad, durum } = b.bolum;
    if (!duzNesneMi(b.bolum) || typeof id !== 'string' || !KIMLIK.test(id)) return 'Bölüm kimliği geçersiz';
    if (typeof ad !== 'string' || !ad.trim() || ad.trim().length > 80) return 'Raf/bölüm adı 1-80 karakter olmalı';
    if (durum !== undefined && !BOLUM_DURUMLARI.has(durum)) return 'Bölüm durumu geçersiz';
  }
  const liste = b.okumalar ?? [];
  const sinir = b.paketli === true ? PAKET_BOYUTU : EN_COK_OKUMA;
  if (!Array.isArray(liste) || liste.length > sinir) return `Bir seferde en fazla ${sinir} okuma gönderilebilir`;
  if (b.paketli === true && (!b.bolum || b.bolum.durum === 'bitti')) return 'Paket için açık bir raf gerekli';
  if (!liste.length && !b.bolum) return 'Okuma listesi boş';
  const kimlikler = new Set();
  const siralar = new Set();
  for (const o of liste) {
    if (!duzNesneMi(o) || typeof o.id !== 'string' || !KIMLIK.test(o.id)) return 'Okuma kimliği geçersiz';
    if (typeof o.ham !== 'string' || !o.ham.trim() || o.ham.length > 240) return 'Okunan kod 1-240 karakter olmalı';
    if (kimlikler.has(o.id)) return 'Aynı okuma kimliği iki kez gönderildi';
    kimlikler.add(o.id);
    if (b.paketli === true) {
      if (!Number.isSafeInteger(o.sira) || o.sira < 1 || siralar.has(o.sira)) return 'Okuma sıra numarası geçersiz';
      siralar.add(o.sira);
    }
  }
  return null;
}

function bolumBul(sayimId, istemciId) {
  return db.prepare('SELECT id, istemci_id, ad, durum, kullanici_id, paket_surumu FROM sayim_bolumleri WHERE sayim_id = ? AND istemci_id = ?')
    .get(sayimId, istemciId);
}

function paketDurumu(bolum) {
  const { son_sira, kayit_sayisi } = db.prepare(`
    SELECT COALESCE(MAX(sira), 0) AS son_sira, COUNT(*) AS kayit_sayisi FROM sayim_okuma_yanitlari WHERE bolum_id = ?
  `).get(bolum.id);
  return { id: bolum.id, istemci_id: bolum.istemci_id, ad: bolum.ad, durum: bolum.durum, surum: bolum.paket_surumu, son_sira, kayit_sayisi };
}

// Okumalar: her biri telefonda üretilmiş kimlikle gelir. Seri numaralı kutu sayımda bir kez sayılır
// (sayım, GTIN, seri tekil); seri numarasız barkod her okumada +1'dir ama aynı okuma kimliği ikinci kez
// yazılmaz. Yanıt kaybolup telefon aynı paketi yeniden gönderirse sayaç artmaz (ayni_okuma: true).
router.post('/:id/okumalar', (req, res) => {
  const hata = okumalariDogrula(req.body);
  if (hata) return res.status(400).json({ error: hata });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
  const kapsam = kapsamOku(sayim);
  const paketli = req.body.paketli === true;
  const urunBul = urunBulucu();
  const bugun = yerelGun();

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
    }
    let bolum = null;
    let oncekiBolum;
    if (req.body.bolum) {
      const { istemci_id: istemciId, ad, durum = 'acik' } = req.body.bolum;
      oncekiBolum = bolumBul(sayim.id, istemciId);
      if ((paketli || oncekiBolum?.paket_surumu != null) && oncekiBolum && oncekiBolum.kullanici_id !== req.user.id) {
        db.exec('ROLLBACK');
        return res.status(403).json({ error: 'Bu raf başka bir kullanıcıya ait' });
      }
      if (oncekiBolum?.paket_surumu != null && (!paketli || oncekiBolum.durum === 'bitti')) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'Bu raf açık paket gönderimine uygun değil', kod: 'RAF_PAKET_DURUMU' });
      }
      bolum = db.prepare(`INSERT INTO sayim_bolumleri (sayim_id, istemci_id, ad, durum, kullanici_id) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(sayim_id, istemci_id) DO UPDATE SET ad = excluded.ad, durum = excluded.durum, guncelleme = datetime('now')
        RETURNING id, istemci_id, ad, durum`).get(sayim.id, istemciId, ad.trim(), durum, req.user.id);
    }
    const liste = req.body.okumalar || [];
    const kayitliYanitlar = new Map();
    if (paketli) {
      const oku = db.prepare('SELECT sira, okuma_id, sonuc FROM sayim_okuma_yanitlari WHERE bolum_id = ? AND (sira = ? OR okuma_id = ?)');
      for (const o of liste) {
        const kayitlar = oku.all(bolum.id, o.sira, o.id);
        if (kayitlar.some((k) => k.sira !== o.sira || k.okuma_id !== o.id)) {
          db.exec('ROLLBACK');
          return res.status(409).json({ error: 'Okuma kimliği ve sıra numarası uyuşmuyor', kod: 'RAF_SIRA_UYUSMAZLIGI' });
        }
        if (kayitlar.length) kayitliYanitlar.set(o.id, JSON.parse(kayitlar[0].sonuc));
      }
    }
    const seriEkle = db.prepare(`INSERT INTO sayim_karekodlari (sayim_id, gtin, seri_no, parti_no, skt, ilac_id, kullanici_id, bolum_id, okuma_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(sayim_id, gtin, seri_no) DO NOTHING`);
    const seriOku = db.prepare('SELECT okuma_id, ilac_id FROM sayim_karekodlari WHERE sayim_id = ? AND gtin = ? AND seri_no = ?');
    const barkodEkle = db.prepare(`INSERT INTO sayim_barkod_okumalari (sayim_id, okuma_id, bolum_id, barkod, ilac_id, kullanici_id)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(sayim_id, okuma_id) DO NOTHING`);
    const barkodOku = db.prepare('SELECT okuma_id, ilac_id FROM sayim_barkod_okumalari WHERE sayim_id = ? AND okuma_id = ?');
    const sinir = sonHareket();
    const artir = db.prepare(`INSERT INTO sayim_kalemleri (sayim_id, ilac_id, sayilan, hareket_sinir) VALUES (?, ?, 1, ?)
      ON CONFLICT(sayim_id, ilac_id) DO UPDATE SET sayilan = sayilan + 1, hareket_sinir = excluded.hareket_sinir RETURNING sayilan`);
    const kalemOku = db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?');
    let seriVar = false;

    const okuVeSay = (o) => {
      const { karekod: k, barkod: duzBarkod, hata } = rafOkumasiCoz(o.ham);
      if (hata) return { id: o.id, durum: hata === 'skt_belirsiz' ? hata : 'bozuk' };
      const kod = k ? k.gtin : duzBarkod;
      const ilac = urunBul(kod);
      const kapsamda = kapsamdaMi(kapsam, ilac);
      const ilacId = kapsamda ? ilac.id : null;
      const temel = {
        id: o.id, gtin: gtinAnahtar(kod), seri_no: k?.seri_no || null, parti_no: k?.parti_no || null, skt: k?.skt || null,
        skt_durumu: sktDurumu(k?.skt, bugun), seri_yok: !k?.seri_no, ilac_id: ilac?.id ?? null, ilac_adi: ilac?.ad ?? null
      };
      let yeni;
      let onceki;
      if (k?.seri_no) {
        seriVar = true;
        yeni = seriEkle.run(sayim.id, temel.gtin, k.seri_no, k.parti_no, k.skt, ilacId, req.user.id, bolum?.id ?? null, o.id).changes > 0;
        if (!yeni) onceki = seriOku.get(sayim.id, temel.gtin, k.seri_no);
      } else {
        yeni = barkodEkle.run(sayim.id, o.id, bolum?.id ?? null, k ? k.barkod : duzBarkod, ilacId, req.user.id).changes > 0;
        if (!yeni) onceki = barkodOku.get(sayim.id, o.id);
      }
      const sayilan = yeni && ilacId ? artir.get(sayim.id, ilacId, sinir).sayilan : ilacId ? kalemOku.get(sayim.id, ilacId)?.sayilan ?? 0 : null;
      const durum = !yeni ? 'zaten' : !ilac ? 'katalogda_yok' : !kapsamda ? 'kapsam_disi' : 'eklendi';
      const ayniOkuma = onceki?.okuma_id === o.id;
      const sayimaAlindi = durum === 'eklendi' || (ayniOkuma && onceki.ilac_id != null);
      return { ...temel, durum, ayni_okuma: ayniOkuma, sayima_alindi: sayimaAlindi, sayilan };
    };
    const yanitEkle = paketli ? db.prepare('INSERT INTO sayim_okuma_yanitlari (bolum_id, sira, okuma_id, sonuc) VALUES (?, ?, ?, ?)') : null;
    const sonuclar = liste.map((o) => {
      if (kayitliYanitlar.has(o.id)) return kayitliYanitlar.get(o.id);
      const sonuc = okuVeSay(o);
      if (paketli) yanitEkle.run(bolum.id, o.sira, o.id, JSON.stringify(sonuc));
      return sonuc;
    });
    if (paketli) {
      const degisti = liste.length > kayitliYanitlar.size || bolum.durum !== oncekiBolum?.durum || bolum.ad !== oncekiBolum?.ad;
      bolum.paket_surumu = (oncekiBolum?.paket_surumu ?? 0) + Number(degisti || oncekiBolum?.paket_surumu == null);
      db.prepare('UPDATE sayim_bolumleri SET paket_surumu = ? WHERE id = ?').run(bolum.paket_surumu, bolum.id);
      bolum = paketDurumu(bolum);
    }
    if (seriVar && sayim.tur !== 'karekod') db.prepare("UPDATE sayimlar SET tur = 'karekod' WHERE id = ?").run(sayim.id);
    db.exec('COMMIT');
    const say = (d) => sonuclar.filter((s) => s.durum === d).length;
    res.json({
      bolum, sonuclar,
      ozet: { eklenen: say('eklendi'), zaten: say('zaten'), katalogda_yok: say('katalogda_yok'), kapsam_disi: say('kapsam_disi'), bozuk: say('bozuk') + say('skt_belirsiz') }
    });
  } catch (err) {
    geriAl();
    throw err;
  }
});

router.post('/:id/bolum-kapat', (req, res) => {
  const { istemci_id: istemciId, son_sira: sonSira, kayit_sayisi: kayitSayisi, surum } = req.body || {};
  if (typeof istemciId !== 'string' || !KIMLIK.test(istemciId) ||
      ![sonSira, kayitSayisi, surum].every((n) => Number.isSafeInteger(n) && n >= 0) || surum === 0) {
    return res.status(400).json({ error: 'Raf kapanış bilgisi geçersiz' });
  }
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  db.exec('BEGIN IMMEDIATE');
  try {
    const bolum = bolumBul(sayim.id, istemciId);
    if (!bolum || bolum.kullanici_id !== req.user.id) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Raf bulunamadı', kod: 'RAF_BULUNAMADI' });
    }
    const durum = paketDurumu(bolum);
    if (surum !== durum.surum || sonSira !== durum.son_sira || kayitSayisi !== durum.kayit_sayisi || sonSira !== kayitSayisi) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Raf kayıtları ve sunucu sürümü uyuşmuyor', kod: 'RAF_KAPANIS_UYUSMAZLIGI' });
    }
    if (bolum.durum !== 'bitti') {
      if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
      }
      db.prepare("UPDATE sayim_bolumleri SET durum = 'bitti', guncelleme = datetime('now') WHERE id = ?").run(bolum.id);
      durum.durum = 'bitti';
    }
    db.exec('COMMIT');
    res.json({ bolum: durum });
  } catch (err) {
    geriAl();
    throw err;
  }
});

function sayilanSatirlar(sayim) {
  const kapali = sayim.durum === 'tamamlandi';
  return db.prepare(`
    SELECT i.id, i.ad, i.barkod, i.alis_fiyati, k.sayilan, k.fark AS kayitli_fark,
           ${kapali ? 'k.sistem_stok' : 'COALESCE(st.stok, 0)'} AS sistem_stok,
           ${kapali ? 'COALESCE(k.sonraki_hareket, 0)' : `CASE WHEN k.hareket_sinir IS NULL THEN 0 ELSE COALESCE((SELECT SUM(CASE WHEN h.tip = 'giris' THEN h.adet ELSE -h.adet END)
             FROM stok_hareketleri h WHERE h.ilac_id = i.id AND h.sube_id = @sube AND h.id > k.hareket_sinir), 0) END`} AS sonraki,
           (SELECT COUNT(*) FROM sayim_karekodlari c WHERE c.sayim_id = k.sayim_id AND c.ilac_id = i.id) AS seri_adet,
           (SELECT COUNT(*) FROM sayim_barkod_okumalari o WHERE o.sayim_id = k.sayim_id AND o.ilac_id = i.id) AS seri_yok_adet,
           (SELECT MIN(c.skt) FROM sayim_karekodlari c WHERE c.sayim_id = k.sayim_id AND c.ilac_id = i.id) AS en_yakin_skt,
           (SELECT COUNT(*) FROM sayim_duzeltmeleri d WHERE d.sayim_id = k.sayim_id AND d.ilac_id = i.id) AS duzeltme
    FROM sayim_kalemleri k
    JOIN ilaclar i ON i.id = k.ilac_id
    LEFT JOIN ilac_stok st ON st.ilac_id = i.id AND st.sube_id = @sube
    WHERE k.sayim_id = @sayim
    ORDER BY i.ad COLLATE NOCASE, i.id`).all({ sube: sayim.sube_id, sayim: sayim.id });
}

function sistemdeYokGruplari(sayim, urunBul) {
  const satirlar = db.prepare(`
    SELECT gtin AS kod, COUNT(*) AS adet, MIN(skt) AS en_yakin_skt, 1 AS seri FROM sayim_karekodlari
      WHERE sayim_id = @sayim AND ilac_id IS NULL GROUP BY gtin
    UNION ALL
    SELECT ltrim(barkod, '0') AS kod, COUNT(*) AS adet, NULL AS en_yakin_skt, 0 AS seri FROM sayim_barkod_okumalari
      WHERE sayim_id = @sayim AND ilac_id IS NULL GROUP BY ltrim(barkod, '0')`).all({ sayim: sayim.id });
  const gruplar = new Map();
  for (const s of satirlar) {
    const g = gruplar.get(s.kod) || { kod: s.kod, adet: 0, seri_adet: 0, seri_yok_adet: 0, en_yakin_skt: null };
    g.adet += s.adet;
    if (s.seri) g.seri_adet += s.adet; else g.seri_yok_adet += s.adet;
    if (s.en_yakin_skt && (!g.en_yakin_skt || s.en_yakin_skt < g.en_yakin_skt)) g.en_yakin_skt = s.en_yakin_skt;
    gruplar.set(s.kod, g);
  }
  return [...gruplar.values()].map((g) => {
    const ilac = urunBul(g.kod);
    // Katalogda olup sayımın kapsamı (kategori/ürün tipi) dışında kalan ürün de stokla karşılaştırılmaz
    return { ...g, katalog_adi: ilac?.ad ?? null, neden: ilac ? 'kapsam_disi' : 'katalogda_yok' };
  }).sort((a, b) => b.adet - a.adet || a.kod.localeCompare(b.kod));
}

const SKT_ALANLARI = ['id', 'ad', 'barkod', 'sayilan', 'seri_adet', 'seri_yok_adet', 'en_yakin_skt', 'skt_durumu', 'duzeltme'];

// Sonuç listesi: sayılan, eşit, eksik, fazla, sistemde olmayan ve (açık sayımda) stokta görünüp hiç okunmayanlar
router.get('/:id/sonuc', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const kor = !yoneticiMi(req);
  const durum = SONUC_DURUMLARI.includes(req.query.durum) ? req.query.durum : 'tumu';
  if (kor && !['tumu', 'sistemde_yok'].includes(durum)) return res.status(403).json({ error: 'Stok karşılaştırmasını eczacı görür' });
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120).toLocaleLowerCase('tr-TR') : '';
  const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 100));
  const offset = Math.min(1e9, Math.max(0, Number.parseInt(req.query.offset, 10) || 0));
  const kapali = sayim.durum === 'tamamlandi';
  const bugun = yerelGun();
  const urunBul = urunBulucu();

  const sayilanlar = sayilanSatirlar(sayim).map((s) => {
    const fark = farkHesapla(s, { kapali });
    return { ...s, fark, sinif: siniflandir(fark), skt_durumu: tarihUyarisi(s.en_yakin_skt, bugun), fark_degeri: Math.round(fark * s.alis_fiyati * 100) / 100 };
  });
  const yoklar = sistemdeYokGruplari(sayim, urunBul);
  const { sql: kapsamSql, params: kapsamParams } = kapsamSorgusu(sayim);
  const sayilmayanSql = `${kapsamSql} AND k.sayilan IS NULL AND COALESCE(st.stok, 0) > 0`;
  const sayilmayanSayisi = sayim.durum === 'acik' && !kor ? db.prepare(`SELECT COUNT(*) AS n FROM (${sayilmayanSql})`).get(...kapsamParams).n : 0;
  const ozet = ozetle(sayilanlar, { sistemdeYok: yoklar.length, sistemdeYokKutu: yoklar.reduce((t, g) => t + g.adet, 0), sayilmayan: sayilmayanSayisi, kapali });
  const { onayli } = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM sayim_karekodlari WHERE sayim_id = @sayim AND ilac_id IS NOT NULL) +
      (SELECT COUNT(*) FROM sayim_barkod_okumalari WHERE sayim_id = @sayim AND ilac_id IS NOT NULL) AS onayli
  `).get({ sayim: sayim.id });
  const okumaSayaclari = { onayli, kontrol: ozet.sistemde_yok_kutu };

  const araUygun = (...alanlar) => !q || alanlar.some((a) => String(a || '').toLocaleLowerCase('tr-TR').includes(q));
  let satirlar;
  let toplam;
  if (durum === 'sistemde_yok') {
    const liste = yoklar.filter((g) => araUygun(g.kod, g.katalog_adi));
    toplam = liste.length;
    satirlar = liste.slice(offset, offset + limit).map((g) => ({ ...g, skt_durumu: tarihUyarisi(g.en_yakin_skt, bugun) }));
  } else if (durum === 'sayilmayan') {
    const filtre = q ? ` AND (instr(${sqlTurkceKucuk('i.ad')}, ?) > 0 OR instr(i.barkod, ?) > 0)` : '';
    const params = [...kapsamParams, ...(q ? [q, q] : [])];
    toplam = sayim.durum === 'acik' ? db.prepare(`SELECT COUNT(*) AS n FROM (${sayilmayanSql}${filtre})`).get(...params).n : 0;
    satirlar = sayim.durum === 'acik'
      ? db.prepare(`${sayilmayanSql}${filtre} ORDER BY i.ad COLLATE NOCASE, i.id LIMIT ? OFFSET ?`).all(...params, limit, offset)
        .map((u) => ({ id: u.id, ad: u.ad, barkod: u.barkod, sayilan: null, sistem_stok: u.sistem_stok, fark: null, sinif: 'sayilmayan' }))
      : [];
  } else {
    const liste = sayilanlar.filter((s) => (durum === 'tumu' || s.sinif === durum) && araUygun(s.ad, s.barkod));
    toplam = liste.length;
    satirlar = liste.slice(offset, offset + limit);
    if (kor) satirlar = satirlar.map((s) => Object.fromEntries(SKT_ALANLARI.map((a) => [a, s[a]])));
  }
  const korOzet = { sayilan_urun: ozet.sayilan_urun, sayilan_kutu: ozet.sayilan_kutu, seri_yok_kutu: ozet.seri_yok_kutu, sistemde_yok: ozet.sistemde_yok, sistemde_yok_kutu: ozet.sistemde_yok_kutu };
  const tam = db.prepare(`SELECT s.*, u.ad_soyad AS kullanici_adi, o.ad_soyad AS onaylayan_adi FROM sayimlar s
    LEFT JOIN kullanicilar u ON u.id = s.kullanici_id LEFT JOIN kullanicilar o ON o.id = s.onaylayan_id WHERE s.id = ?`).get(sayim.id);
  const sktInceleme = !kor && sayim.durum === 'acik' && sktIncelemesiGerekli(sayim.id, bugun);
  res.json({ sayim: sayimOzeti(tam), kor, durum, ozet: kor ? korOzet : ozet, okuma_sayaclari: okumaSayaclari, bolumler: bolumler(sayim.id), satirlar, toplam, skt_inceleme: sktInceleme });
});

// Ürün satırına dokununca: okunan seri/SKT/parti, seri numarasız okumalar ve gerekçeli düzeltmeler
router.get('/:id/urun/:ilacId', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const ilacId = Number(req.params.ilacId);
  if (!Number.isSafeInteger(ilacId) || ilacId <= 0) return res.status(400).json({ error: 'Ürün geçersiz' });
  const urun = db.prepare(`SELECT i.id, i.ad, i.barkod, COALESCE(st.stok, 0) AS sistem_stok, k.sayilan
    FROM ilaclar i LEFT JOIN ilac_stok st ON st.ilac_id = i.id AND st.sube_id = ? LEFT JOIN sayim_kalemleri k ON k.ilac_id = i.id AND k.sayim_id = ?
    WHERE i.id = ?`).get(sayim.sube_id, sayim.id, ilacId);
  if (!urun) return res.status(404).json({ error: 'Ürün bulunamadı' });
  const bugun = yerelGun();
  const seriler = db.prepare(`SELECT c.seri_no, c.skt, c.parti_no, c.zaman, b.ad AS bolum_adi, u.ad_soyad AS kullanici_adi
    FROM sayim_karekodlari c LEFT JOIN sayim_bolumleri b ON b.id = c.bolum_id LEFT JOIN kullanicilar u ON u.id = c.kullanici_id
    WHERE c.sayim_id = ? AND c.ilac_id = ? ORDER BY c.skt IS NULL, c.skt, c.id LIMIT 2000`).all(sayim.id, ilacId)
    .map((s) => ({ ...s, skt_durumu: s.skt ? tarihUyarisi(s.skt, bugun) : 'belirsiz' }));
  const seriYok = db.prepare(`SELECT o.barkod, o.zaman, b.ad AS bolum_adi, u.ad_soyad AS kullanici_adi
    FROM sayim_barkod_okumalari o LEFT JOIN sayim_bolumleri b ON b.id = o.bolum_id LEFT JOIN kullanicilar u ON u.id = o.kullanici_id
    WHERE o.sayim_id = ? AND o.ilac_id = ? ORDER BY o.id LIMIT 2000`).all(sayim.id, ilacId);
  const duzeltmeler = db.prepare(`SELECT d.onceki, d.yeni, d.gerekce, d.zaman, u.ad_soyad AS kullanici_adi
    FROM sayim_duzeltmeleri d LEFT JOIN kullanicilar u ON u.id = d.kullanici_id WHERE d.sayim_id = ? AND d.ilac_id = ? ORDER BY d.id`).all(sayim.id, ilacId);
  if (!yoneticiMi(req)) delete urun.sistem_stok;
  res.json({ urun, seriler, seri_yok: seriYok, duzeltmeler, duzeltilebilir: yoneticiMi(req) && sayim.durum === 'acik' });
});

// Sistemde olmayan bir kodun okumaları (katalogda yok ya da sayım kapsamı dışında)
router.get('/:id/bilinmeyen/:kod', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const kod = gtinAnahtar(req.params.kod);
  if (!kod || kod.length > 14) return res.status(400).json({ error: 'Kod geçersiz' });
  const bugun = yerelGun();
  const seriler = db.prepare(`SELECT c.seri_no, c.skt, c.parti_no, c.zaman, b.ad AS bolum_adi FROM sayim_karekodlari c
    LEFT JOIN sayim_bolumleri b ON b.id = c.bolum_id WHERE c.sayim_id = ? AND c.ilac_id IS NULL AND c.gtin = ? ORDER BY c.id LIMIT 2000`)
    .all(sayim.id, kod).map((s) => ({ ...s, skt_durumu: s.skt ? tarihUyarisi(s.skt, bugun) : 'belirsiz' }));
  const seriYok = db.prepare(`SELECT o.barkod, o.zaman, b.ad AS bolum_adi FROM sayim_barkod_okumalari o
    LEFT JOIN sayim_bolumleri b ON b.id = o.bolum_id WHERE o.sayim_id = ? AND o.ilac_id IS NULL AND ltrim(o.barkod, '0') = ? ORDER BY o.id LIMIT 2000`)
    .all(sayim.id, kod);
  res.json({ kod, seriler, seri_yok: seriYok });
});

// Elle adet düzeltmesi: gerekçe zorunlu, eski ve yeni adet kayda geçer. Stok burada değişmez; onayda değişir.
router.post('/:id/duzeltme', requireRole('admin', 'eczaci'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış' });
  const ilacId = Number(req.body.ilac_id);
  const sayilan = req.body.sayilan;
  const gerekce = typeof req.body.gerekce === 'string' ? req.body.gerekce.trim() : '';
  if (!Number.isSafeInteger(ilacId) || ilacId <= 0) return res.status(400).json({ error: 'Ürün seçimi geçersiz' });
  if (!Number.isInteger(sayilan) || sayilan < 0 || sayilan > SINIRLAR.EN_BUYUK_ADET) {
    return res.status(400).json({ error: 'Sayılan adet 0 veya pozitif tam sayı olmalı' });
  }
  if (gerekce.length < 3 || gerekce.length > 300) return res.status(400).json({ error: 'Düzeltme gerekçesi 3-300 karakter olmalı' });
  const { sql, params } = kapsamSorgusu(sayim);
  if (!db.prepare(sql + ' AND i.id = ?').get(...params, ilacId)) return res.status(400).json({ error: 'Ürün bu sayımın kapsamında değil' });

  db.exec('BEGIN IMMEDIATE');
  try {
    const onceki = db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, ilacId)?.sayilan ?? null;
    if (onceki === sayilan) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: 'Adet değişmedi' });
    }
    db.prepare(`INSERT INTO sayim_kalemleri (sayim_id, ilac_id, sayilan, hareket_sinir) VALUES (?, ?, ?, ?)
      ON CONFLICT(sayim_id, ilac_id) DO UPDATE SET sayilan = excluded.sayilan, hareket_sinir = excluded.hareket_sinir`).run(sayim.id, ilacId, sayilan, sonHareket());
    db.prepare('INSERT INTO sayim_duzeltmeleri (sayim_id, ilac_id, onceki, yeni, gerekce, kullanici_id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(sayim.id, ilacId, onceki, sayilan, gerekce, req.user.id);
    db.exec('COMMIT');
  } catch (err) {
    geriAl();
    throw err;
  }
  res.json({ ilac_id: ilacId, sayilan });
});

module.exports = router;
