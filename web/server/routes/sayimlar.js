const { randomUUID } = require('node:crypto');
const express = require('express');
const { db } = require('../db');
const { sqlTurkceKucuk } = require('../aramaMetni');
const { partiGiris } = require('../partiler');
const { sayimCikisi, sayimUyarilari } = require('../geriCagirma');
const { subeErisimi } = require('../subeErisim');
const { rafOkumasiCoz } = require('../../public/mobil/gs1.js');
const { sktDurumu } = require('../sayimKarsilastir');
const { gecerliGun, yerelGun } = require('../zaman');
const { gtinAnahtar } = require('../its');
const { itsListesiCoz } = require('./its');
const { utsListesiCoz, utsKiyasla, lotsuzuUrunleKiyasla, lotsuzNotu } = require('../utsStokKiyas');
const { sendCsv } = require('../export');
const { URUN_TIPLERI, URUN_SINIRLARI: SINIRLAR } = require('../sabitler');

const router = express.Router();
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const yoneticiRolMu = (req) => ['admin', 'eczaci'].includes(req?.user?.rol);
const KIMLIK = /^[A-Za-z0-9._-]{4,64}$/;

function korSayimAktifMi(req) {
  if (!req?.user || yoneticiRolMu(req)) return false;
  return Boolean(db.prepare("SELECT 1 FROM sayimlar WHERE sube_id = ? AND durum = 'acik' LIMIT 1").get(req.user.sube_id));
}

function sayimSurumArtir(sayimId) {
  db.prepare('UPDATE sayimlar SET surum = COALESCE(surum, 1) + 1 WHERE id = ?').run(sayimId);
}

function islemGecmisiYaz({
  sayimId, subeId, bolumId = null, ilacId = null, islem,
  kullaniciId = null, onaylayanId = null, oncekiMiktar = null, yeniMiktar = null, neden = null, detay = null
}) {
  db.prepare(`
    INSERT INTO sayim_islem_gecmisi
      (sayim_id, sube_id, bolum_id, ilac_id, islem, kullanici_id, onaylayan_id, onceki_miktar, yeni_miktar, neden, detay)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    sayimId, subeId, bolumId, ilacId, islem,
    kullaniciId, onaylayanId, oncekiMiktar, yeniMiktar,
    neden, detay == null ? null : (typeof detay === 'string' ? detay : JSON.stringify(detay))
  );
}

// Karara bağlanmamış ikinci sayımda hareket sınırı boşsa iki okutma arasında stok değişmiştir: ürün baştan sayılmalıdır.
const IKINCI_BOZUK = "s2.durum IN ('acik', 'tamamlandi') AND s2.ikinci_hareket_sinir IS NULL";

// Sayım tamamlanmadan önce bekleyen raf, eksik aktarım, çözülmemiş kontrol ve yeniden sayım engellerini döner.
// Eski masaüstü sayımlarında (hiç bölüm/kontrol kaydı yoksa) boş liste döner ve eski akışı bozmaz.
function tamamlamaEngelleri(sayimId) {
  const engeller = [];
  const bolumler = db.prepare(`
    SELECT b.id, b.ad, b.durum, b.atanmis, b.cevrimdisi_taslak, b.beklenen_kayit, b.paket_surumu,
           (SELECT COUNT(*) FROM sayim_okuma_yanitlari y WHERE y.bolum_id = b.id) AS yanit_sayisi,
           (SELECT COALESCE(MAX(y.sira), 0) FROM sayim_okuma_yanitlari y WHERE y.bolum_id = b.id) AS son_sira,
           (SELECT COUNT(*) FROM sayim_karekodlari c WHERE c.bolum_id = b.id) +
           (SELECT COUNT(*) FROM sayim_barkod_okumalari o WHERE o.bolum_id = b.id) AS okuma_sayisi
    FROM sayim_bolumleri b
    WHERE b.sayim_id = ? AND b.durum != 'iptal'
    ORDER BY b.id
  `).all(sayimId);

  for (const b of bolumler) {
    if (b.cevrimdisi_taslak || b.durum === 'cevrimdisi_bekleyen') {
      engeller.push({ kod: 'CEVRIMDISI_TASLAK_BEKLIYOR', bolum_id: b.id, raf: b.ad, mesaj: `"${b.ad}" çevrimdışı taslağı henüz eşleştirilmedi.` });
    } else if (b.durum === 'atanmis') {
      engeller.push({ kod: 'RAF_TESLIM_EDILMEDI', bolum_id: b.id, raf: b.ad, mesaj: `Atanmış "${b.ad}" rafı henüz teslim edilmedi.` });
    } else if (b.durum === 'acik') {
      engeller.push({ kod: 'RAF_ACIK', bolum_id: b.id, raf: b.ad, mesaj: `"${b.ad}" rafı hâlâ açık. Stok onayından önce rafı kapatın.` });
    } else if (b.durum === 'duraklatildi') {
      engeller.push({ kod: 'RAF_DURAKLATILDI', bolum_id: b.id, raf: b.ad, mesaj: `"${b.ad}" rafı duraklatılmış durumda. Devam edip teslim edin veya gerekçeyle iptal edin.` });
    } else {
      const aktarilan = b.paket_surumu != null ? b.yanit_sayisi : b.okuma_sayisi;
      const paketEksik = b.paket_surumu != null && b.son_sira !== b.yanit_sayisi;
      const beklenenEksik = b.beklenen_kayit != null && aktarilan < b.beklenen_kayit;
      if (paketEksik || beklenenEksik) {
        engeller.push({ kod: 'RAF_EKSIK_AKTARIM', bolum_id: b.id, raf: b.ad, mesaj: `"${b.ad}" rafındaki okumalar eksik aktarılmış.` });
      }
    }
  }

  const acikKontroller = db.prepare(`
    SELECT id, tur, kod, ilac_id, aciklama
    FROM sayim_kontrol_kayitlari
    WHERE sayim_id = ? AND durum = 'acik'
    ORDER BY id
  `).all(sayimId);
  if (acikKontroller.length) {
    engeller.push({
      kod: 'KONTROL_COZULMEDI',
      adet: acikKontroller.length,
      turler: [...new Set(acikKontroller.map((k) => k.tur))],
      mesaj: `${acikKontroller.length} adet çözülmemiş kontrol kaydı var. Stok onayından önce inceleyip “Gerekçeyle çöz” düğmesiyle çözün.`
    });
  }

  const yenidenSayimlar = db.prepare(`
    SELECT k.ilac_id, i.ad, CASE WHEN s2.id IS NULL THEN k.yeniden_sayim_nedeni
           ELSE 'ikinci sayımda iki okutma arasında stok değişti' END AS yeniden_sayim_nedeni
    FROM sayim_kalemleri k
    JOIN ilaclar i ON i.id = k.ilac_id
    LEFT JOIN sayim_ikinci_sayimlar s2 ON s2.sayim_id = k.sayim_id AND s2.ilac_id = k.ilac_id AND ${IKINCI_BOZUK}
    WHERE k.sayim_id = ? AND (k.yeniden_sayim = 1 OR s2.id IS NOT NULL)
    ORDER BY k.id
  `).all(sayimId);
  if (yenidenSayimlar.length) {
    engeller.push({
      kod: 'YENIDEN_SAYIM_GEREKLI',
      adet: yenidenSayimlar.length,
      urunler: yenidenSayimlar.map((u) => ({ ilac_id: u.ilac_id, ad: u.ad, neden: u.yeniden_sayim_nedeni })),
      mesaj: `Sayım sürerken stoğu değişen ${yenidenSayimlar.length} ürünü yeniden sayın: ` +
        yenidenSayimlar.slice(0, 5).map((u) => u.ad + (u.yeniden_sayim_nedeni ? ` (${u.yeniden_sayim_nedeni})` : '')).join(', ') +
        (yenidenSayimlar.length > 5 ? ` ve ${yenidenSayimlar.length - 5} ürün daha` : '')
    });
  }

  const acikIkinciSayimlar = db.prepare(`
    SELECT s2.ilac_id, i.ad, s2.durum
    FROM sayim_ikinci_sayimlar s2
    JOIN ilaclar i ON i.id = s2.ilac_id
    WHERE s2.sayim_id = ? AND s2.durum IN ('acik', 'tamamlandi')
    ORDER BY s2.id
  `).all(sayimId);
  if (acikIkinciSayimlar.length) {
    engeller.push({
      kod: 'IKINCI_SAYIM_ACIK',
      adet: acikIkinciSayimlar.length,
      urunler: acikIkinciSayimlar.map((u) => ({ ilac_id: u.ilac_id, ad: u.ad, durum: u.durum })),
      mesaj: `Karara bağlanmamış ${acikIkinciSayimlar.length} adet ikinci sayım kaydı var. Stok onayından önce inceleyin.`
    });
  }

  return engeller;
}

function sayimGetir(id, req) {
  const sayim = db
    .prepare(
      `SELECT s.*, u.ad_soyad AS kullanici_adi, sb.ad AS sube_adi, o.ad_soyad AS onaylayan_adi
       FROM sayimlar s
       LEFT JOIN kullanicilar u ON u.id = s.kullanici_id
       LEFT JOIN kullanicilar o ON o.id = s.onaylayan_id
       LEFT JOIN subeler sb ON sb.id = s.sube_id
       WHERE s.id = ?`
    )
    .get(id);
  return subeErisimi(req, sayim) ? sayim : null;
}

// Urun sayildiktan sonra olan net stok hareketi (giris arti, cikis eksi). Sayim surerken satis ya da mal kabul
// yapilirsa sayilan adet eskimis olur; beklenen stok = sayilan + bu net hareket.
const SONRAKI_NET = `COALESCE((SELECT SUM(CASE WHEN h.tip = 'giris' THEN h.adet ELSE -h.adet END) FROM stok_hareketleri h
  WHERE h.ilac_id = ? AND h.sube_id = ? AND h.id > ?), 0)`;
const sonrakiNet = (ilacId, subeId, sinir) => (sinir == null ? 0 : db.prepare(`SELECT ${SONRAKI_NET} AS n`).get(ilacId, subeId, sinir).n);
const sonHareket = () => db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM stok_hareketleri').get().id;

const hareketMetni = (hareketler) => ['cikis', 'giris'].map((tip) => [tip, hareketler.filter((h) => h.tip === tip).reduce((t, h) => t + h.adet, 0)])
  .filter(([, adet]) => adet).map(([tip, adet]) => `${adet} kutu ${tip === 'cikis' ? 'çıktı' : 'girdi'}`).join(', ');

// Önceki okumadan sonra oluşan ve sayılan adetten kesin düşülemeyen hareketler (yoksa boş metin).
// Satılan kutuların serileri bu sayımda okutulmuşsa kutu sayılana dahildir: sonraki net hareket onu doğru düşer.
// İkinci sayım kendi okumalarına bakar: birinci sayımda okutulan kutu ikincide henüz okutulmamış olabilir.
function taramaArasiHareket(sayimId, subeId, ilacId, sinir, { ikinci = false } = {}) {
  const hareketler = db.prepare('SELECT tip, adet, aciklama FROM stok_hareketleri WHERE ilac_id = ? AND sube_id = ? AND id > ? ORDER BY id')
    .all(ilacId, subeId, sinir);
  const satislar = new Map();
  for (const h of hareketler) {
    const satisId = h.tip === 'cikis' && /^Satış #(\d+)$/.exec(h.aciklama || '')?.[1];
    if (!satisId) return hareketMetni(hareketler);
    satislar.set(satisId, (satislar.get(satisId) || 0) + h.adet);
  }
  const okutulan = db.prepare(`SELECT COUNT(DISTINCT h.seri_no) AS n FROM karekod_hareketleri h
    JOIN ${ikinci ? 'sayim_ikinci_sayim_okumalari' : 'sayim_karekodlari'} c ON c.sayim_id = ? AND c.ilac_id = h.ilac_id AND c.seri_no = h.seri_no
    WHERE h.satis_id = ? AND h.sube_id = ? AND h.ilac_id = ? AND h.tip = 'satis'`);
  for (const [satisId, adet] of satislar) {
    if (okutulan.get(sayimId, Number(satisId), subeId, ilacId).n !== adet) return hareketMetni(hareketler);
  }
  return '';
}

// Üstüne ekleyen okuma. Hareket sınırı ilk okumada kalır; iki okuma arasındaki satış ya da giriş hesaptan düşmez.
// Satılan kutunun sayılan raftan mı çıktığı bilinmiyorsa ürün "yeniden sayın" durumuna geçer.
function sayimaEkle(sayim, ilacId, adet, sinir, kullaniciId) {
  const onceki = db.prepare('SELECT sayilan, hareket_sinir FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, ilacId);
  const hareket = onceki?.sayilan > 0 && onceki.hareket_sinir != null
    ? taramaArasiHareket(sayim.id, sayim.sube_id, ilacId, onceki.hareket_sinir) : '';
  const neden = hareket ? `İki okuma arasında ${hareket}` : null;
  const k = db.prepare(`INSERT INTO sayim_kalemleri (sayim_id, ilac_id, sayilan, hareket_sinir) VALUES (?, ?, ?, ?)
    ON CONFLICT(sayim_id, ilac_id) DO UPDATE SET
      hareket_sinir = CASE WHEN sayim_kalemleri.sayilan > 0 THEN COALESCE(sayim_kalemleri.hareket_sinir, excluded.hareket_sinir) ELSE excluded.hareket_sinir END,
      sayilan = sayim_kalemleri.sayilan + excluded.sayilan,
      yeniden_sayim = CASE WHEN ? IS NULL THEN yeniden_sayim ELSE 1 END,
      yeniden_sayim_nedeni = COALESCE(?, yeniden_sayim_nedeni)
    RETURNING sayilan, yeniden_sayim, yeniden_sayim_nedeni`).get(sayim.id, ilacId, adet, sinir, neden, neden);
  if (neden) {
    islemGecmisiYaz({ sayimId: sayim.id, subeId: sayim.sube_id, ilacId, islem: 'hareket_uyarisi', kullaniciId, neden });
  }
  return k;
}

// Kör sayımda (yönetici olmayan) hareket adedi yazılmaz.
const yenidenSayimMesaji = (req, ad, neden) => `${ad}: ${yoneticiRolMu(req) && neden ? neden : 'Sayım sürerken stoğu değişti'}. ` +
  'Bu ürünün bütün raflardaki kutularını yeniden sayıp toplam adedi yazın.';

function sktIncelemesiGerekli(sayimId, bugun = yerelGun()) {
  const tarihler = db.prepare('SELECT DISTINCT skt FROM sayim_karekodlari WHERE sayim_id = ? AND ilac_id IS NOT NULL').iterate(sayimId);
  for (const { skt } of tarihler) {
    if (!gecerliGun(skt) || sktDurumu(skt, bugun) !== 'iyi') return true;
  }
  return false;
}

// Kapsam: { kategori } veya { urun_tipi } ya da bos (tum urunler)
function kapsamSorgusu(sayim) {
  const kapsam = sayim.kapsam ? JSON.parse(sayim.kapsam) : {};
  let sql = `
    SELECT i.id, i.ad, i.barkod, i.kategori, i.urun_tipi, i.alis_fiyati, COALESCE(st.stok, 0) AS sistem_stok,
           k.sayilan, COALESCE(k.yeniden_sayim, 0) AS yeniden_sayim, k.yeniden_sayim_nedeni,
           k.fark AS kayitli_fark, k.sistem_stok AS kapanis_stok, k.sonraki_hareket AS kapanis_sonraki,
           CASE WHEN k.hareket_sinir IS NULL THEN 0 ELSE COALESCE((SELECT SUM(CASE WHEN h.tip = 'giris' THEN h.adet ELSE -h.adet END)
             FROM stok_hareketleri h WHERE h.ilac_id = i.id AND h.sube_id = ? AND h.id > k.hareket_sinir), 0) END AS sonraki
    FROM ilaclar i
    LEFT JOIN ilac_stok st ON st.ilac_id = i.id AND st.sube_id = ?
    LEFT JOIN sayim_kalemleri k ON k.ilac_id = i.id AND k.sayim_id = ?
    WHERE 1=1`;
  const params = [sayim.sube_id, sayim.sube_id, sayim.id];
  if (kapsam.kategori) {
    sql += ' AND i.kategori = ?';
    params.push(kapsam.kategori);
  }
  if (kapsam.urun_tipi) {
    sql += ' AND i.urun_tipi = ?';
    params.push(kapsam.urun_tipi);
  }
  return { sql, params };
}

router.get('/', (req, res) => {
  const kor = !yoneticiRolMu(req);
  const sube = req.user.rol === 'admin' && req.query.sube_id ? Number(req.query.sube_id) : req.user.sube_id;
  if (kor && !db.prepare("SELECT 1 FROM sayimlar WHERE sube_id = ? AND tur = 'karekod' AND durum = 'acik'").get(sube)) {
    return res.status(403).json({ error: 'Sayım listesine erişim yetkiniz yok' });
  }
  let sql = `
    SELECT s.id, s.sube_id, s.kullanici_id, s.durum, s.kapsam, s.aciklama, s.baslangic, s.bitis, s.tur, u.ad_soyad AS kullanici_adi,
           (SELECT COUNT(*) FROM sayim_kalemleri k WHERE k.sayim_id = s.id) AS sayilan_urun,
           (SELECT COUNT(*) FROM sayim_kalemleri k WHERE k.sayim_id = s.id AND k.fark != 0) AS farkli_urun,
           (SELECT COALESCE(SUM(k.fark * i.alis_fiyati), 0) FROM sayim_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id
             WHERE k.sayim_id = s.id) AS fark_degeri
    FROM sayimlar s
    LEFT JOIN kullanicilar u ON u.id = s.kullanici_id
    WHERE 1=1`;
  sql += ' AND s.sube_id = ?';
  if (kor) sql += " AND s.tur = 'karekod' AND s.durum = 'acik'";
  const params = [sube];
  sql += ' ORDER BY s.id DESC LIMIT 100';
  const liste = db.prepare(sql).all(...params).map((s) => {
    if (kor) return { ...s, farkli_urun: null, fark_degeri: null };
    if (s.durum !== 'acik') return s;
    const temel = kapsamSorgusu(s);
    const fark = '(MAX(0, sayilan + sonraki) - sistem_stok)';
    const canli = db.prepare(`
      SELECT COALESCE(SUM(CASE WHEN sayilan IS NOT NULL AND ${fark} != 0 THEN 1 ELSE 0 END), 0) AS farkli_urun,
             ROUND(COALESCE(SUM(CASE WHEN sayilan IS NOT NULL THEN ROUND(${fark} * alis_fiyati, 2) ELSE 0 END), 0), 2) AS fark_degeri
      FROM (${temel.sql})
    `).get(...temel.params);
    return {
      ...s,
      farkli_urun: canli.farkli_urun,
      fark_degeri: Object.is(canli.fark_degeri, -0) ? 0 : canli.fark_degeri
    };
  });
  res.json(liste);
});

router.post('/', (req, res) => {
  if (!yoneticiRolMu(req)) return res.status(403).json({ error: 'Sayım başlatma yetkiniz yok', kod: 'YETKISIZ' });
  if (req.body !== undefined && !duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const b = req.body || {};
  const acik = db.prepare("SELECT id FROM sayimlar WHERE sube_id = ? AND durum = 'acik'").get(req.user.sube_id);
  if (acik) return res.status(409).json({ error: `Bu şubede zaten açık bir sayım var (#${acik.id})` });

  const tur = b.tur ?? 'adet';
  if (!['adet', 'karekod'].includes(tur)) return res.status(400).json({ error: 'Geçersiz sayım türü' });
  const kapsam = {};
  if (b.kategori != null && b.kategori !== '') {
    if (typeof b.kategori !== 'string' || b.kategori.length > 100) return res.status(400).json({ error: 'Kategori geçersiz' });
    kapsam.kategori = b.kategori.trim();
  }
  if (b.urun_tipi) {
    if (!Object.prototype.hasOwnProperty.call(URUN_TIPLERI, b.urun_tipi)) {
      return res.status(400).json({ error: 'Geçersiz ürün tipi' });
    }
    kapsam.urun_tipi = b.urun_tipi;
  }
  const aciklama = b.aciklama;
  if (aciklama != null && (typeof aciklama !== 'string' || aciklama.length > 500)) {
    return res.status(400).json({ error: 'Açıklama en fazla 500 karakter olabilir' });
  }
  const raflar = [];
  if (b.raflar !== undefined) {
    if (!Array.isArray(b.raflar) || b.raflar.length > 200) return res.status(400).json({ error: 'Raf listesi geçersiz' });
    for (const r of b.raflar) {
      const nesne = typeof r === 'string' ? { ad: r } : r;
      if (!duzNesneMi(nesne) || typeof nesne.ad !== 'string' || !nesne.ad.trim() || nesne.ad.trim().length > 80) {
        return res.status(400).json({ error: 'Raf/bölüm adı 1-80 karakter olmalı' });
      }
      if (nesne.istemci_id !== undefined && (typeof nesne.istemci_id !== 'string' || !KIMLIK.test(nesne.istemci_id))) {
        return res.status(400).json({ error: 'Raf kimliği geçersiz' });
      }
      if (nesne.cihaz_id !== undefined && nesne.cihaz_id !== null && (typeof nesne.cihaz_id !== 'string' || !KIMLIK.test(nesne.cihaz_id))) {
        return res.status(400).json({ error: 'Cihaz kimliği geçersiz' });
      }
      raflar.push({
        ad: nesne.ad.trim(),
        istemci_id: nesne.istemci_id || `raf-${randomUUID()}`,
        atanan_kullanici_id: Number.isSafeInteger(nesne.atanan_kullanici_id) ? nesne.atanan_kullanici_id : null,
        cihaz_id: nesne.cihaz_id || null,
        cihaz_adi: typeof nesne.cihaz_adi === 'string' ? nesne.cihaz_adi.trim().slice(0, 80) : null
      });
    }
  }
  const cihazlar = [];
  if (b.cihazlar !== undefined) {
    if (!Array.isArray(b.cihazlar) || b.cihazlar.length > 50) return res.status(400).json({ error: 'Cihaz listesi geçersiz' });
    for (const c of b.cihazlar) {
      if (!duzNesneMi(c) || typeof c.cihaz_id !== 'string' || !KIMLIK.test(c.cihaz_id)) {
        return res.status(400).json({ error: 'Cihaz kimliği geçersiz' });
      }
      cihazlar.push({
        cihaz_id: c.cihaz_id,
        cihaz_adi: typeof c.cihaz_adi === 'string' ? c.cihaz_adi.trim().slice(0, 80) : null,
        kullanici_id: Number.isSafeInteger(c.kullanici_id) ? c.kullanici_id : req.user.id
      });
    }
  }

  let sayimId;
  db.exec('BEGIN IMMEDIATE');
  try {
    const info = db
      .prepare('INSERT INTO sayimlar (sube_id, kullanici_id, kapsam, aciklama, tur) VALUES (?, ?, ?, ?, ?)')
      .run(req.user.sube_id, req.user.id, Object.keys(kapsam).length ? JSON.stringify(kapsam) : null, aciklama?.trim() || null, tur);
    sayimId = Number(info.lastInsertRowid);
    if (tur === 'karekod' && process.env.ECZANEM_RAF_STOK_KARSILASTIRMA !== '0') {
      db.prepare(`INSERT INTO sayim_baslangic_stoklari (sayim_id, ilac_id, stok)
        SELECT ?, i.id, COALESCE(st.stok, 0)
        FROM ilaclar i LEFT JOIN ilac_stok st ON st.ilac_id = i.id AND st.sube_id = ?
        WHERE (? IS NULL OR i.kategori = ?) AND (? IS NULL OR i.urun_tipi = ?)`)
        .run(sayimId, req.user.sube_id, kapsam.kategori ?? null, kapsam.kategori ?? null,
          kapsam.urun_tipi ?? null, kapsam.urun_tipi ?? null);
    }
    islemGecmisiYaz({
      sayimId, subeId: req.user.sube_id, islem: 'sayim_baslat', kullaniciId: req.user.id,
      neden: aciklama?.trim() || null, detay: { tur, raf_sayisi: raflar.length, cihaz_sayisi: cihazlar.length }
    });
    const cihazEkle = db.prepare(`
      INSERT INTO sayim_cihazlari (sayim_id, sube_id, cihaz_id, cihaz_adi, kullanici_id)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(sayim_id, cihaz_id) DO UPDATE SET cihaz_adi = COALESCE(excluded.cihaz_adi, sayim_cihazlari.cihaz_adi), son_gorulme = datetime('now')
    `);
    for (const c of cihazlar) {
      cihazEkle.run(sayimId, req.user.sube_id, c.cihaz_id, c.cihaz_adi, c.kullanici_id);
      islemGecmisiYaz({
        sayimId, subeId: req.user.sube_id, islem: 'cihaz_katil', kullaniciId: req.user.id,
        detay: { cihaz_id: c.cihaz_id, cihaz_adi: c.cihaz_adi }
      });
    }
    const rafEkle = db.prepare(`
      INSERT INTO sayim_bolumleri (sayim_id, istemci_id, ad, durum, kullanici_id, atanan_kullanici_id, cihaz_id, cihaz_adi, atanmis)
      VALUES (?, ?, ?, 'atanmis', ?, ?, ?, ?, 1) RETURNING id
    `);
    for (const r of raflar) {
      if (r.cihaz_id) cihazEkle.run(sayimId, req.user.sube_id, r.cihaz_id, r.cihaz_adi, r.atanan_kullanici_id || req.user.id);
      const { id: bolumId } = rafEkle.get(sayimId, r.istemci_id, r.ad, r.atanan_kullanici_id, r.atanan_kullanici_id, r.cihaz_id, r.cihaz_adi);
      islemGecmisiYaz({
        sayimId, subeId: req.user.sube_id, bolumId, islem: 'raf_ata', kullaniciId: req.user.id,
        detay: { raf: r.ad, cihaz_id: r.cihaz_id, atanan_kullanici_id: r.atanan_kullanici_id }
      });
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* İşlem zaten kapanmış olabilir. */ }
    throw err;
  }
  const kayit = db.prepare('SELECT * FROM sayimlar WHERE id = ?').get(sayimId);
  const atananRaflar = db.prepare('SELECT id, istemci_id, ad, durum, atanmis, cihaz_id, cihaz_adi, atanan_kullanici_id FROM sayim_bolumleri WHERE sayim_id = ? ORDER BY id').all(sayimId);
  const kayitliCihazlar = db.prepare('SELECT id, cihaz_id, cihaz_adi, kullanici_id, durum FROM sayim_cihazlari WHERE sayim_id = ? ORDER BY id').all(sayimId);
  res.status(201).json({ ...kayit, raflar: atananRaflar, cihazlar: kayitliCihazlar });
});

router.get('/:id', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (!yoneticiRolMu(req) && (sayim.tur !== 'karekod' || sayim.durum !== 'acik')) {
    return res.status(403).json({ error: 'Sayım ayrıntısına erişim yetkiniz yok' });
  }
  const temel = kapsamSorgusu(sayim);
  const kapali = sayim.durum === 'tamamlandi';
  const sayfali = req.query.limit !== undefined;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  const filtre = q ? ` AND (instr(${sqlTurkceKucuk('i.ad')},?)>0 OR instr(i.barkod,?)>0)` : '';
  const filtreParametreleri = q ? [q.toLocaleLowerCase('tr-TR'), q] : [];
  const gorunenSql = temel.sql + (kapali ? ' AND k.sayilan IS NOT NULL' : '') + filtre;
  const gorunenParametreler = [...temel.params, ...filtreParametreleri];
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 100));
  const offset = Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Number.parseInt(req.query.offset, 10) || 0));
  const kor = !yoneticiRolMu(req);
  const urunler = db.prepare(gorunenSql + ' ORDER BY i.ad COLLATE NOCASE, i.id' + (sayfali ? ' LIMIT ? OFFSET ?' : ''))
    .all(...gorunenParametreler, ...(sayfali ? [limit, offset] : [])).map((u) => {
    if (kor) {
      return { id: u.id, ad: u.ad, barkod: u.barkod, kategori: u.kategori, urun_tipi: u.urun_tipi, sayilan: u.sayilan, yeniden_sayim: u.yeniden_sayim };
    }
    // Acik sayimda fark guncel stoga gore; tamamlanmista kapanistaki kayda gore
    // Sayildiktan sonraki satis/giris hesaba katilir: fark = (sayilan + sonraki hareket) - sistem
    const fark = sayim.durum === 'tamamlandi' ? u.kayitli_fark : u.sayilan == null ? null : Math.max(0, u.sayilan + u.sonraki) - u.sistem_stok;
    return { ...u, sonraki: kapali ? u.kapanis_sonraki ?? 0 : u.sonraki, kapanis_sonraki: undefined, fark, fark_degeri: fark == null ? null : Math.round(fark * u.alis_fiyati * 100) / 100 };
  });
  const fark = kapali ? 'kayitli_fark' : '(MAX(0, sayilan + sonraki) - sistem_stok)';
  const hamOzet = db.prepare(`
    SELECT COUNT(*) AS toplam_urun, COUNT(sayilan) AS sayilan_urun,
           COALESCE(SUM(${fark}>0),0) AS fazla, COALESCE(SUM(${fark}<0),0) AS eksik,
           ROUND(COALESCE(SUM(ROUND(${fark}*alis_fiyati,2)),0),2) AS fark_degeri
    FROM (${temel.sql})`
  ).get(...temel.params);
  const ozet = kor ? { toplam_urun: hamOzet.toplam_urun, sayilan_urun: hamOzet.sayilan_urun } : hamOzet;
  const toplam = sayfali ? db.prepare(`SELECT COUNT(*) AS n FROM (${gorunenSql})`).get(...gorunenParametreler).n : urunler.length;
  const sktInceleme = !kor && sayim.durum === 'acik' && sktIncelemesiGerekli(sayim.id);
  res.json({ ...sayim, kor, its_stok_listesi: undefined, its_listesi_var: Boolean(sayim.its_stok_listesi), uts_stok_listesi: undefined, uts_listesi_var: Boolean(sayim.uts_stok_listesi), kapsam: sayim.kapsam ? JSON.parse(sayim.kapsam) : null, urunler, ozet, toplam, skt_inceleme: sktInceleme,
    geri_cagirma: !kor && sayim.durum === 'acik' ? sayimUyarilari(sayim.id, sayim.sube_id) : [] });
});

router.put('/:id/karekod', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const giris = req.body.karekodlar;
  if (!Array.isArray(giris) || !giris.length || giris.length > 500 ||
      giris.some((k) => typeof k !== 'string' || !k.length || k.length > 240)) {
    return res.status(400).json({ error: 'En fazla 500 karekod içeren bir liste gönderin' });
  }
  const okumalar = giris.map(rafOkumasiCoz);
  if (okumalar.some((o) => o.hata === 'skt_belirsiz')) {
    return res.status(400).json({ error: 'Karekoddaki tarih eksik veya geçersiz. Kutuyu kontrol edin.', kod: 'SKT_BELIRSIZ' });
  }
  const kodlar = okumalar.map((o) => o.karekod);
  if (kodlar.some((k) => !k)) return res.status(400).json({ error: 'Seri numaralı ilaç karekodu gerekli' });
  const kapali = sayim.durum !== 'acik';
  if (kapali) return res.status(409).json({ error: 'Sayım kapanmış' });
  const { sql, params } = kapsamSorgusu(sayim);
  const ilacBul = db.prepare(sql + " AND ltrim(i.barkod, '0') = ? ORDER BY i.id LIMIT 1");
  const hazir = kodlar.map((k) => ({ ...k, gtin: gtinAnahtar(k.gtin) })).map((k) => ({ ...k, ilac: ilacBul.get(...params, k.gtin) }));
  if (hazir.some((k) => !k.ilac)) return res.status(400).json({ error: 'Ürün bu sayımın kapsamında değil veya katalogda yok' });
  // Seri numarası yalnız ilaçta zorunlu; tıbbi cihaz gibi diğer ürünlerde kutu telefondaki gibi serisiz sayılır
  if (hazir.some((k) => !k.seri_no && (k.ilac.urun_tipi || 'ilac') === 'ilac')) return res.status(400).json({ error: 'Seri numaralı ilaç karekodu gerekli' });

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım kapanmış' });
    }
    const ekle = db.prepare(`INSERT INTO sayim_karekodlari (sayim_id, gtin, seri_no, parti_no, skt, ilac_id, kullanici_id)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`);
    const serisizEkle = db.prepare(`INSERT INTO sayim_barkod_okumalari (sayim_id, okuma_id, barkod, parti_no, skt, ilac_id, kullanici_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    const sinir = sonHareket();
    const oku = db.prepare('SELECT sayilan, yeniden_sayim, yeniden_sayim_nedeni FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?');
    const sonuclar = hazir.map((k) => {
      const yeni = Boolean((k.seri_no
        ? ekle.run(sayim.id, k.gtin, k.seri_no, k.parti_no, k.skt, k.ilac.id, req.user.id)
        : serisizEkle.run(sayim.id, randomUUID(), k.barkod, k.parti_no, k.skt, k.ilac.id, req.user.id)).changes);
      const kSatir = yeni ? sayimaEkle(sayim, k.ilac.id, 1, sinir, req.user.id) : oku.get(sayim.id, k.ilac.id);
      return { ilac_id: k.ilac.id, ilac_adi: k.ilac.ad, skt: k.skt, sayilan: kSatir?.sayilan ?? 0, zaten_sayildi: !yeni,
        ...(kSatir?.yeniden_sayim ? { yeniden_sayim: true, yeniden_sayim_mesaji: yenidenSayimMesaji(req, k.ilac.ad, kSatir.yeniden_sayim_nedeni) } : {}) };
    });
    if (hazir.some((k) => k.seri_no)) db.prepare("UPDATE sayimlar SET tur = 'karekod' WHERE id = ?").run(sayim.id);
    db.prepare('UPDATE sayimlar SET surum = COALESCE(surum, 1) + 1 WHERE id = ?').run(sayim.id);
    db.exec('COMMIT');
    res.json({ eklenen: sonuclar.filter((k) => !k.zaten_sayildi).length, zaten_sayildi: sonuclar.filter((k) => k.zaten_sayildi).length, sonuclar });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

const ITS_DURUMLARI = { eslesen: 'Eşleşen', rafta_var: 'Rafta var, İTS’de yok', its_var: 'İTS’de var, rafta yok' };

function seriKarsilastir(sayim, liste) {
  const { sql, params } = kapsamSorgusu(sayim);
  const katalog = new Map(db.prepare(sql + ' AND i.barkod IS NOT NULL').all(...params).map((u) => [gtinAnahtar(u.barkod), u.ad]));
  const raf = db.prepare(`SELECT c.gtin, c.seri_no, c.parti_no, c.skt, i.urun_tipi FROM sayim_karekodlari c
    LEFT JOIN ilaclar i ON i.id = c.ilac_id WHERE c.sayim_id = ? ORDER BY c.id`).all(sayim.id);
  const anahtar = (k) => JSON.stringify([k.gtin, k.seri_no]);
  const its = new Map(liste.filter((k) => !sayim.kapsam || katalog.has(k.gtin)).map((k) => [anahtar(k), k]));
  const sonuc = { eslesen: [], rafta_var: [], its_var: [], kapsam_disi: liste.length - its.size, tibbi_cihaz: 0 };
  for (const { urun_tipi: tip, ...k } of raf) {
    const durum = its.delete(anahtar(k)) ? 'eslesen' : 'rafta_var';
    // Tıbbi cihaz İTS'de değil ÜTS'de izlenir: İTS dosyasında olmaması fark sayılmaz
    if (durum === 'rafta_var' && tip === 'medikal') { sonuc.tibbi_cihaz++; continue; }
    sonuc[durum].push({ ...k, ilac_adi: katalog.get(k.gtin) || null });
  }
  for (const k of its.values()) sonuc.its_var.push({ ...k, ilac_adi: katalog.get(k.gtin) || null });
  return sonuc;
}

router.post('/:id/its-karsilastir', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.tur !== 'karekod' || sayim.durum === 'iptal') return res.status(400).json({ error: 'Karşılaştırma için geçerli bir karekod sayımı gerekli' });
  if (typeof req.body.metin !== 'string') return res.status(400).json({ error: 'İTS stok dosyası gerekli' });
  const cozum = itsListesiCoz(req.body.metin, { seriGerekli: true });
  if (cozum.hata) return res.status(400).json({ error: cozum.hata });
  db.prepare('UPDATE sayimlar SET its_stok_listesi = ? WHERE id = ?').run(JSON.stringify(cozum.kodlar), sayim.id);
  res.json(seriKarsilastir(sayim, cozum.kodlar));
});

router.get('/:id/its-karsilastir', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (!sayim.its_stok_listesi || sayim.durum === 'iptal') return res.status(404).json({ error: 'Karşılaştırma dosyası bulunamadı' });
  const sonuc = seriKarsilastir(sayim, JSON.parse(sayim.its_stok_listesi));
  if (req.query.format !== 'csv') return res.json(sonuc);
  const csvMetni = (v) => /^[\s]*[=+@-]/.test(v || '') ? "'" + v : v;
  const satirlar = Object.entries(ITS_DURUMLARI).flatMap(([alan, durum]) => sonuc[alan].map((k) => ({
    ...k, durum, ilac_adi: csvMetni(k.ilac_adi), seri_no: csvMetni(k.seri_no), parti_no: csvMetni(k.parti_no)
  })));
  sendCsv(res, `sayim-its-${sayim.id}.csv`, satirlar, [
    { alan: 'durum', baslik: 'Durum' }, { alan: 'ilac_adi', baslik: 'Ürün' }, { alan: 'gtin', baslik: 'GTIN' },
    { alan: 'seri_no', baslik: 'Seri no' }, { alan: 'parti_no', baslik: 'Parti no' }, { alan: 'skt', baslik: 'SKT' }
  ]);
});

const UTS_DURUMLARI = {
  adet_farkli: 'Adet farklı', skt_farkli: 'SKT farklı', sayimda_var: 'Sayımda var, ÜTS’de yok', uts_var: 'ÜTS’de var, sayımda yok',
  lot_okunmadi: 'Lot numarası okunmadı', eslesen: 'Eşleşen'
};

// Yerel ÜTS defteri (uts_bildirimleri) satış bildirimidir, stok tutmaz; karşılaştırma yalnız yüklenen dosyayla yapılır.
function utsKarsilastir(sayim, { kayitlar, gtin_disi: gtinDisi }) {
  const { sql, params } = kapsamSorgusu(sayim);
  const katalog = new Map(db.prepare(sql + ' AND i.barkod IS NOT NULL').all(...params).map((u) => [gtinAnahtar(u.barkod), u]));
  const liste = kayitlar.filter((k) => !sayim.kapsam || katalog.has(k.gtin));
  const utste = new Set(liste.map((k) => k.gtin));
  const okunan = db.prepare(`
    SELECT c.gtin, c.seri_no, c.parti_no, c.skt, 1 AS adet, c.ilac_id FROM sayim_karekodlari c WHERE c.sayim_id = @sayim
    UNION ALL
    SELECT ltrim(o.barkod, '0'), NULL, o.parti_no, o.skt, COUNT(*), o.ilac_id FROM sayim_barkod_okumalari o
      WHERE o.sayim_id = @sayim GROUP BY ltrim(o.barkod, '0'), o.parti_no, o.skt, o.ilac_id`).all({ sayim: sayim.id });
  const okunanAdet = new Map();
  for (const k of okunan) if (k.ilac_id) okunanAdet.set(k.ilac_id, (okunanAdet.get(k.ilac_id) || 0) + k.adet);
  // Elle yazılan ya da düz barkodla eklenen adedin lotu bilinmez
  for (const u of katalog.values()) {
    const elle = (u.sayilan || 0) - (okunanAdet.get(u.id) || 0);
    if (elle > 0) okunan.push({ gtin: gtinAnahtar(u.barkod), seri_no: null, parti_no: null, skt: null, adet: elle, ilac_id: u.id });
  }
  const tipler = new Map([...katalog.values()].map((u) => [u.id, u.urun_tipi]));
  const raf = [];
  let bilinmeyen = 0;
  for (const k of okunan) {
    // İlaç ÜTS'de aranmaz; katalogda olmayan kodun cihaz olup olmadığı bilinemez
    if (tipler.get(k.ilac_id) === 'medikal' || utste.has(k.gtin)) raf.push(k);
    else if (!k.ilac_id) bilinmeyen += k.adet;
  }
  return { ...lotsuzuUrunleKiyasla(utsKiyasla(raf, liste, (gtin) => katalog.get(gtin)?.ad || null)), kapsam_disi: kayitlar.length - liste.length, bilinmeyen, gtin_disi: gtinDisi };
}

router.post('/:id/uts-karsilastir', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum === 'iptal') return res.status(400).json({ error: 'İptal edilen sayım karşılaştırılamaz' });
  if (typeof req.body.metin !== 'string') return res.status(400).json({ error: 'ÜTS stok dosyası gerekli' });
  const cozum = utsListesiCoz(req.body.metin);
  if (cozum.hata) return res.status(400).json({ error: cozum.hata });
  db.prepare('UPDATE sayimlar SET uts_stok_listesi = ? WHERE id = ?').run(JSON.stringify(cozum), sayim.id);
  res.json(utsKarsilastir(sayim, cozum));
});

router.get('/:id/uts-karsilastir', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (!sayim.uts_stok_listesi || sayim.durum === 'iptal') return res.status(404).json({ error: 'Karşılaştırma dosyası bulunamadı' });
  const sonuc = utsKarsilastir(sayim, JSON.parse(sayim.uts_stok_listesi));
  if (req.query.format !== 'csv') return res.json(sonuc);
  sendCsv(res, `sayim-uts-${sayim.id}.csv`, Object.entries(UTS_DURUMLARI).flatMap(([alan, durum]) => sonuc[alan].map((k) => ({ ...k, durum, not: lotsuzNotu(k) }))), [
    { alan: 'durum', baslik: 'Durum' }, { alan: 'ilac_adi', baslik: 'Ürün' }, { alan: 'gtin', baslik: 'Ürün no' },
    { alan: 'seri_no', baslik: 'Seri no' }, { alan: 'parti_no', baslik: 'Lot no' }, { alan: 'sayilan', baslik: 'Sayılan' },
    { alan: 'uts_adet', baslik: 'ÜTS adedi' }, { alan: 'skt', baslik: 'Sayılan SKT' }, { alan: 'uts_skt', baslik: 'ÜTS SKT' },
    { alan: 'not', baslik: 'Not' }
  ]);
});

// Sayilan adedi yazar; arti: true ise mevcut sayima ekler (barkod okutma)
router.put('/:id/kalemler', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(400).json({ error: 'Sayım kapanmış' });

  const hamIlacId = req.body.ilac_id;
  const ilacId = typeof hamIlacId === 'number' || typeof hamIlacId === 'string' ? Number(hamIlacId) : NaN;
  if (!Number.isSafeInteger(ilacId) || ilacId <= 0) return res.status(400).json({ error: 'Ürün seçimi geçersiz' });
  const kapsam = kapsamSorgusu(sayim);
  const urun = db.prepare(kapsam.sql + ' AND i.id=?').get(...kapsam.params, ilacId);
  if (!urun) {
    return res.status(400).json({ error: 'Ürün bu sayımın kapsamında değil' });
  }
  // Yeniden sayılması istenen ürünün toplamı elle yazılabilir; okutulan seriler yeniden okutulunca sayılmaz.
  const toplamYaziliyor = urun.yeniden_sayim && !req.body.arti && req.body.sayilan !== null && req.body.sayilan !== '';
  if (!toplamYaziliyor && db.prepare('SELECT 1 FROM sayim_karekodlari WHERE sayim_id = ? AND ilac_id = ? LIMIT 1').get(sayim.id, ilacId)) {
    return res.status(409).json({ error: 'Seri numarasıyla sayılmış ürünü karekodla okutun' });
  }
  if (req.body.sayilan === null || req.body.sayilan === '') {
    db.prepare('DELETE FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').run(sayim.id, ilacId);
    sayimSurumArtir(sayim.id);
    return res.json({ ilac_id: ilacId, sayilan: null });
  }
  const sayilan = req.body.sayilan;
  const miktar = typeof sayilan === 'number' || (typeof sayilan === 'string' && sayilan.trim() !== '') ? Number(sayilan) : NaN;
  if (!Number.isInteger(miktar) || miktar < 0) return res.status(400).json({ error: 'Sayılan adet 0 veya pozitif tam sayı olmalı' });
  // Adet kutusuna yanlislikla barkod okutulursa (13 haneli sayi) stok trilyonlara cekilmesin
  const onceki = req.body.arti ? db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, ilacId)?.sayilan || 0 : 0;
  if (miktar + onceki > SINIRLAR.EN_BUYUK_ADET) {
    return res.status(400).json({ error: `Sayılan adet en fazla ${SINIRLAR.EN_BUYUK_ADET.toLocaleString('tr-TR')} olabilir. Adet kutusuna barkod okutmuş olabilirsiniz.` });
  }

  // Elle yazilan adet o anki rafi gosterir: sonraki stok hareketleri bu andan itibaren izlenir
  const sinir = sonHareket();
  if (req.body.arti) {
    sayimaEkle(sayim, ilacId, miktar, sinir, req.user.id);
  } else {
    db.prepare(
      `INSERT INTO sayim_kalemleri (sayim_id, ilac_id, sayilan, hareket_sinir, yeniden_sayim, yeniden_sayim_nedeni) VALUES (?, ?, ?, ?, 0, NULL)
       ON CONFLICT(sayim_id, ilac_id) DO UPDATE SET sayilan = excluded.sayilan, hareket_sinir = excluded.hareket_sinir, yeniden_sayim = 0, yeniden_sayim_nedeni = NULL`
    ).run(sayim.id, ilacId, miktar, sinir);
    db.prepare(`UPDATE sayim_kontrol_kayitlari SET durum = 'yeniden_sayildi', cozen_id = ?, cozum_zamani = datetime('now'),
      cozum_gerekce = COALESCE(cozum_gerekce, 'Masaüstü sayımında yeniden sayıldı')
      WHERE sayim_id = ? AND ilac_id = ? AND tur = 'hareket_belirsiz' AND durum = 'acik'`).run(req.user.id, sayim.id, ilacId);
  }
  sayimSurumArtir(sayim.id);
  const k = db.prepare('SELECT sayilan, yeniden_sayim, yeniden_sayim_nedeni FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, ilacId);
  // Telefonla sayimda renkli uyari icin: bu subedeki en yakin SKT (stokta olan partiler)
  const p = db.prepare('SELECT MIN(skt) AS skt FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND miktar > 0 AND skt IS NOT NULL').get(ilacId, sayim.sube_id);
  res.json({ ilac_id: ilacId, sayilan: k.sayilan, en_yakin_skt: p ? p.skt : null,
    ...(k.yeniden_sayim ? { yeniden_sayim: true, yeniden_sayim_mesaji: yenidenSayimMesaji(req, urun.ad, k.yeniden_sayim_nedeni) } : {}) });
});

// Yalnizca sayilan urunler duzeltilir; fark tamamlama anindaki stoga gore hesaplanir.
// Güncel durum, şube, yetki, sayım sürümü, tüm raf teslimleri ve kontrol kayıtları tek veritabanı işlemi içinde doğrulanır.
router.post('/:id/tamamla', (req, res) => {
  if (!yoneticiRolMu(req)) return res.status(403).json({ error: 'Stok onay yetkiniz yok', kod: 'YETKISIZ' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (req.body?.sube_id != null && Number(req.body.sube_id) !== sayim.sube_id) {
    return res.status(403).json({ error: 'Şube uyuşmazlığı: bu sayım başka bir şubeye ait', kod: 'SUBE_UYUSMAZLIGI' });
  }
  const istenenSurum = req.body?.surum;
  if (istenenSurum !== undefined && (!Number.isSafeInteger(istenenSurum) || istenenSurum < 1)) {
    return res.status(400).json({ error: 'Sayım sürümü geçersiz' });
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const guncel = db.prepare('SELECT id, sube_id, durum, COALESCE(surum, 1) AS surum FROM sayimlar WHERE id = ?').get(sayim.id);
    if (!guncel) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Sayım bulunamadı' });
    }
    if (guncel.sube_id !== req.user.sube_id && req.user.rol !== 'admin') {
      db.exec('ROLLBACK');
      return res.status(403).json({ error: 'Şube uyuşmazlığı: bu sayımı onaylayamazsınız', kod: 'SUBE_UYUSMAZLIGI' });
    }
    if (guncel.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım zaten kapanmış', kod: 'SAYIM_KAPALI' });
    }
    if (istenenSurum !== undefined && istenenSurum !== guncel.surum) {
      db.exec('ROLLBACK');
      return res.status(409).json({
        error: 'Sayım siz inceledikten sonra değişti. Güncel farkları yeniden inceleyip onaylayın.',
        kod: 'SAYIM_SURUM_UYUSMAZLIGI',
        guncel_surum: guncel.surum
      });
    }
    const kalemler = db.prepare('SELECT * FROM sayim_kalemleri WHERE sayim_id = ?').all(sayim.id);
    if (!kalemler.length) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: 'Hiç ürün sayılmamış' });
    }
    const engeller = tamamlamaEngelleri(sayim.id);
    if (engeller.length) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: engeller[0].mesaj, kod: engeller[0].kod, engeller });
    }
    if (req.body?.skt_incelendi !== true && sktIncelemesiGerekli(sayim.id)) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Stok güncellemesinden önce SKT uyarılarını ve kullanılabilir adedi inceleyin.', kod: 'SKT_INCELEME' });
    }
    const onayGuncelle = db.prepare(
      "UPDATE sayimlar SET durum = 'tamamlandi', bitis = datetime('now'), onaylayan_id = ?, onay_zamani = datetime('now'), surum = COALESCE(surum, 1) + 1 WHERE id = ? AND durum = 'acik' AND COALESCE(surum, 1) = ?"
    ).run(req.user.id, sayim.id, guncel.surum);
    if (onayGuncelle.changes !== 1) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım başka bir işlemle tamamlandı veya güncellendi', kod: 'SAYIM_KAPALI' });
    }
    const stokOku = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?');
    for (const k of kalemler) {
      const sistem = (stokOku.get(k.ilac_id, guncel.sube_id) || { stok: 0 }).stok;
      // Urun sayildiktan sonra satis ya da giris olduysa sayilan adet eskidir: stok sayilana degil,
      // sayilan + sonraki net harekete cekilir (yoksa sayimdan sonra satilan kutular stoga geri eklenirdi)
      const sonraki = sonrakiNet(k.ilac_id, guncel.sube_id, k.hareket_sinir);
      const beklenen = Math.max(0, k.sayilan + sonraki);
      const fark = beklenen - sistem;
      db.prepare('UPDATE sayim_kalemleri SET sistem_stok = ?, fark = ?, sonraki_hareket = ? WHERE id = ?').run(sistem, fark, sonraki, k.id);
      if (fark === 0) continue;
      db.prepare(
        `INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)
         ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = excluded.stok`
      ).run(k.ilac_id, guncel.sube_id, beklenen);
      if (fark > 0) partiGiris(k.ilac_id, guncel.sube_id, fark, { kaynak: `sayım #${sayim.id}` });
      else sayimCikisi(sayim.id, guncel.sube_id, k, -fark);
      db.prepare('INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, ?, ?, ?)').run(
        k.ilac_id,
        guncel.sube_id,
        fark > 0 ? 'giris' : 'cikis',
        Math.abs(fark),
        `Sayım farkı (sayım #${sayim.id})`
      );
      islemGecmisiYaz({
        sayimId: sayim.id, subeId: guncel.sube_id, ilacId: k.ilac_id, islem: 'stok_onay',
        kullaniciId: req.user.id, onaylayanId: req.user.id, oncekiMiktar: sistem, yeniMiktar: beklenen,
        neden: `Sayım farkı onayı (${fark > 0 ? '+' : ''}${fark})`, detay: { sayilan: k.sayilan, sonraki, fark }
      });
    }
    if (!kalemler.some((k) => {
      const s = db.prepare('SELECT fark FROM sayim_kalemleri WHERE id = ?').get(k.id)?.fark;
      return s && s !== 0;
    })) {
      islemGecmisiYaz({
        sayimId: sayim.id, subeId: guncel.sube_id, islem: 'stok_onay',
        kullaniciId: req.user.id, onaylayanId: req.user.id, neden: 'Farksız sayım onayı'
      });
    }
    db.exec('COMMIT');
  } catch {
    try { db.exec('ROLLBACK'); } catch { /* İşlem zaten kapanmış olabilir. */ }
    return res.status(500).json({ error: 'Sayım tamamlanamadı' });
  }
  res.json({ ...db.prepare('SELECT * FROM sayimlar WHERE id = ?').get(sayim.id), its_stok_listesi: undefined, uts_stok_listesi: undefined, geri_cagirma: sayimUyarilari(sayim.id, sayim.sube_id) });
});

router.post('/:id/iptal', (req, res) => {
  if (!yoneticiRolMu(req)) return res.status(403).json({ error: 'Sayım iptal yetkiniz yok', kod: 'YETKISIZ' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum === 'tamamlandi') {
    return res.status(409).json({ error: 'Onaylanmış sayım iptal edilemez veya silinemez', kod: 'ONAYLANMIS_SAYIM' });
  }
  if (sayim.durum !== 'acik') return res.status(400).json({ error: 'Sayım zaten kapanmış' });
  const neden = typeof req.body?.gerekce === 'string' ? req.body.gerekce.trim().slice(0, 300) : null;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare("UPDATE sayimlar SET durum = 'iptal', bitis = datetime('now'), surum = COALESCE(surum, 1) + 1 WHERE id = ?").run(sayim.id);
    islemGecmisiYaz({ sayimId: sayim.id, subeId: sayim.sube_id, islem: 'sayim_iptal', kullaniciId: req.user.id, neden });
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* İşlem zaten kapanmış olabilir. */ }
    throw err;
  }
  res.json({ ...db.prepare('SELECT * FROM sayimlar WHERE id = ?').get(sayim.id), its_stok_listesi: undefined, uts_stok_listesi: undefined });
});

module.exports = router;
// Karekodla raf sayımı (rafSayim.js) aynı kapsam, erişim, kör sayım ve hareket sınırı kurallarını kullanır.
module.exports.yardimcilar = {
  sayimGetir, kapsamSorgusu, sonHareket, sonrakiNet, sktIncelemesiGerekli,
  IKINCI_BOZUK, taramaArasiHareket, hareketMetni, sayimaEkle, yenidenSayimMesaji, yoneticiRolMu, korSayimAktifMi, sayimSurumArtir, islemGecmisiYaz, tamamlamaEngelleri,
  seriKarsilastir, utsKarsilastir, ITS_DURUMLARI, UTS_DURUMLARI
};
