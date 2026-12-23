const { yerelGun, sqlYerelGun } = require('../zaman');
const express = require('express');
const { tutarOku } = require('../girdi');
const { db } = require('../db');
const { TAHSILAT_ODEMELERI, gecerliTahsilat, musteriBakiyesi, cariHareketEkle, yuvarla } = require('../cari');
const { requireRole } = require('../auth');
const OP = require('../odemePlani');
const CC = require('../cariCiktilar');
const TG = require('../tahsilatGeriAl');
const BAKIYE_SQL = "ROUND(SUM(CASE WHEN c.tip = 'borc' THEN c.tutar ELSE -c.tutar END), 2)";

function veresiyeToplami(subeId) {
  const { toplam } = db.prepare(`
    SELECT COALESCE(SUM(bakiye), 0) AS toplam FROM (
      SELECT ${BAKIYE_SQL} AS bakiye FROM cari_hareketler c
      WHERE c.sube_id = ? GROUP BY c.musteri_id HAVING bakiye > 0
    )
  `).get(subeId);
  return { toplam_alacak: yuvarla(toplam) };
}

const router = express.Router();
const yonetim = requireRole('admin', 'eczaci');
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Bakiyesi olan (veya hic hareketi olan) musteriler, en yuksek borc once
router.get('/', (req, res) => {
  const tumu = req.query.tumu === '1';
  const rows = db
    .prepare(
      `SELECT m.id, m.ad_soyad, m.telefon, m.veresiye_limiti,
              ${BAKIYE_SQL} AS bakiye,
              MAX(c.tarih) AS son_hareket,
              MAX(CASE WHEN ${gecerliTahsilat('c')} THEN c.tarih END) AS son_tahsilat,
              MIN(CASE WHEN c.tip = 'borc' AND c.ters_hareket_id IS NULL THEN c.tarih END) AS ilk_borc
       FROM musteriler m
       JOIN cari_hareketler c ON c.musteri_id = m.id
       GROUP BY m.id
       ${tumu ? '' : 'HAVING ABS(bakiye) > 0.001'}
       ORDER BY bakiye DESC`
    )
    .all();

  const planlar = new Map(OP.acikPlanlar().map((p) => [p.musteri_id, p]));
  const bugun = Date.now();
  const sonuc = rows.map((r) => {
    const plan = planlar.get(r.id);
    // Son tahsilattan (hic yoksa ilk borctan) bu yana gecen gun: takip onceligi icin
    const referans = r.son_tahsilat || r.ilk_borc;
    const bekleyenGun = referans ? Math.floor((bugun - new Date(referans.replace(' ', 'T') + 'Z')) / 86400000) : 0;
    return {
      ...r,
      bekleyen_gun: r.bakiye > 0 ? bekleyenGun : 0,
      limit_asimi: r.veresiye_limiti != null && r.bakiye > r.veresiye_limiti,
      plan: plan
        ? { id: plan.id, kalan: plan.kalan, geciken_tutar: plan.geciken_tutar, geciken_taksit: plan.geciken_taksit, sonraki_taksit: plan.sonraki_taksit }
        : null
    };
  });

  const ayBasi = yerelGun().slice(0, 7) + '-01';
  const buAyTahsilat = db
    .prepare(`SELECT COALESCE(SUM(tutar), 0) AS t FROM cari_hareketler WHERE ${gecerliTahsilat()} AND ${sqlYerelGun('tarih')} >= ?`)
    .get(ayBasi).t;

  res.json({
    musteriler: sonuc,
    ozet: {
      toplam_alacak: yuvarla(sonuc.reduce((t, r) => t + Math.max(0, r.bakiye), 0)),
      borclu_musteri: sonuc.filter((r) => r.bakiye > 0.001).length,
      bu_ay_tahsilat: yuvarla(buAyTahsilat),
      otuz_gun_ustu: sonuc.filter((r) => r.bekleyen_gun > 30).length,
      geciken_taksitli: sonuc.filter((r) => r.plan && r.plan.geciken_taksit > 0).length
    }
  });
});

// Acik odeme planlari (taksit takibi), gecikenler once
router.get('/planlar', (req, res) => {
  const planlar = OP.acikPlanlar().sort((a, b) => b.geciken_tutar - a.geciken_tutar || a.id - b.id);
  res.json({
    planlar,
    ozet: {
      acik_plan: planlar.length,
      geciken_plan: planlar.filter((p) => p.geciken_taksit > 0).length,
      geciken_tutar: yuvarla(planlar.reduce((t, p) => t + p.geciken_tutar, 0)),
      kalan_tutar: yuvarla(planlar.reduce((t, p) => t + p.kalan, 0))
    }
  });
});

// Odeme plani iptali (taksitler silinmez, plan pasife alinir; borc degismez)
router.delete('/plan/:id', yonetim, (req, res) => {
  const plan = db.prepare('SELECT id, durum FROM odeme_planlari WHERE id = ?').get(req.params.id);
  if (!plan) return res.status(404).json({ error: 'Ödeme planı bulunamadı' });
  if (plan.durum !== 'aktif') return res.status(409).json({ error: 'Plan zaten iptal edilmiş' });
  db.prepare("UPDATE odeme_planlari SET durum = 'iptal', iptal_tarihi = datetime('now') WHERE id = ?").run(plan.id);
  res.json({ ok: true });
});

router.get('/:musteriId', (req, res) => {
  const musteri = db.prepare('SELECT id, ad_soyad, telefon, veresiye_limiti FROM musteriler WHERE id = ?').get(req.params.musteriId);
  if (!musteri) return res.status(404).json({ error: 'Müşteri bulunamadı' });
  const hareketler = db
    .prepare(
      `SELECT c.*, u.ad_soyad AS kullanici_adi, s.ad AS sube_adi
       FROM cari_hareketler c
       LEFT JOIN kullanicilar u ON u.id = c.kullanici_id
       LEFT JOIN subeler s ON s.id = c.sube_id
       WHERE c.musteri_id = ?
       ORDER BY c.tarih, c.id`
    )
    .all(musteri.id);

  // Her satira o ana kadarki yuruyen bakiyeyi ekle
  let yuruyen = 0;
  const detay = hareketler.map((h) => {
    yuruyen = yuvarla(yuruyen + (h.tip === 'borc' ? h.tutar : -h.tutar));
    return { ...h, bakiye: yuruyen };
  });
  const aktif = OP.aktifPlan(musteri.id);
  res.json({ musteri, bakiye: musteriBakiyesi(musteri.id), hareketler: TG.satirBilgisi(req, detay).reverse(), plan: aktif ? OP.planDurumu(aktif) : null });
});

// Veresiye ekstresi: donem acilisi, hareketler, kapanis. Cari hesap ekraniyla ayni roller gorur.
router.get('/:musteriId/ekstre', async (req, res, next) => {
  try {
    const musteri = db.prepare('SELECT id, ad_soyad FROM musteriler WHERE id = ?').get(req.params.musteriId);
    if (!musteri) return res.status(404).json({ error: 'Müşteri bulunamadı' });
    const donem = CC.ekstreDonemi(req.query);
    if (donem.hata) return res.status(400).json({ error: donem.hata });
    const bicim = req.query.bicim === undefined || req.query.bicim === '' ? 'json' : req.query.bicim;
    if (!CC.EKSTRE_BICIMLERI.includes(bicim)) return res.status(400).json({ error: 'Bilinmeyen çıktı biçimi' });
    const ekstre = CC.veresiyeEkstresi(musteri.id, donem);
    const eczane = CC.eczaneBasligi(req.user.sube_id);
    if (bicim === 'json') return res.json({ musteri, eczane, ...ekstre });
    const cikti = await CC.ekstreCiktisi(musteri, ekstre, eczane, bicim);
    res.setHeader('Content-Type', cikti.tip);
    res.setHeader('Cache-Control', 'no-store');
    // Yazdirma gorunumu: betik, form ve dis kaynak yok; yalniz satir ici stil
    if (!cikti.dosya) res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
    else res.setHeader('Content-Disposition', `attachment; filename="${cikti.dosya}"`);
    res.send(Buffer.from(cikti.govde));
  } catch (err) {
    next(err);
  }
});

// Borcu taksitlere bol: ayni anda tek aktif plan; tamamlanmis plan yenisiyle degistirilebilir
router.post('/:musteriId/plan', yonetim, (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  db.exec('BEGIN IMMEDIATE');
  let kaydedildi = false;
  try {
    const musteri = db.prepare('SELECT id, anonimlestirme_tarihi FROM musteriler WHERE id = ?').get(req.params.musteriId);
    if (!musteri) return res.status(404).json({ error: 'Müşteri bulunamadı' });
    if (musteri.anonimlestirme_tarihi) return res.status(409).json({ error: 'Anonimleştirilen müşteriye plan yapılamaz' });
    const bakiye = musteriBakiyesi(musteri.id);
    if (!(bakiye > 0.001)) return res.status(400).json({ error: 'Müşterinin borcu yok' });
    const eski = OP.aktifPlan(musteri.id);
    if (eski) {
      if (!OP.planDurumu(eski).tamamlandi) return res.status(409).json({ error: 'Müşterinin bitmemiş bir ödeme planı var; önce onu iptal edin' });
      db.prepare("UPDATE odeme_planlari SET durum = 'iptal', iptal_tarihi = datetime('now') WHERE id = ?").run(eski.id);
    }
    const g = OP.planGovdesiDenetle(req.body || {}, bakiye);
    if (g.hata) return res.status(400).json({ error: g.hata });
    const sonHareket = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM cari_hareketler WHERE musteri_id = ?').get(musteri.id).id;
    const planId = Number(
      db
        .prepare('INSERT INTO odeme_planlari (musteri_id, toplam, taksit_sayisi, baslangic_hareket_id, notlar, kullanici_id) VALUES (?, ?, ?, ?, ?, ?)')
        .run(musteri.id, g.toplam, g.sayi, sonHareket, g.notlar, req.user.id).lastInsertRowid
    );
    const ekle = db.prepare('INSERT INTO odeme_plani_taksitleri (plan_id, sira, vade, tutar) VALUES (?, ?, ?, ?)');
    for (const t of OP.taksitleriBol(g.toplam, g.sayi, g.ilkVade)) ekle.run(planId, t.sira, t.vade, t.tutar);
    db.exec('COMMIT');
    kaydedildi = true;
    res.status(201).json(OP.planDurumu(db.prepare('SELECT * FROM odeme_planlari WHERE id = ?').get(planId)));
  } finally {
    if (!kaydedildi) db.exec('ROLLBACK');
  }
});

// Yanlış tahsilatı geri al: asıl satır kalır, aynı güne ters satır yazılır (kurallar tahsilatGeriAl.js)
router.post('/tahsilat/:id/geri-al', yonetim, (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  if (req.body.neden != null && (typeof req.body.neden !== 'string' || req.body.neden.length > 200)) {
    return res.status(400).json({ error: 'Neden en fazla 200 karakterlik metin olmalı' });
  }
  db.exec('BEGIN IMMEDIATE');
  let kaydedildi = false;
  try {
    const sonuc = TG.geriAl(req);
    if (sonuc.status === 201) {
      db.exec('COMMIT');
      kaydedildi = true;
    }
    res.status(sonuc.status).json(sonuc.govde);
  } finally {
    if (!kaydedildi) db.exec('ROLLBACK');
  }
});

router.post('/:musteriId/tahsilat', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const { istek_id: istekId } = req.body;
  const subeId = req.user.sube_id;
  const tutar = yuvarla(tutarOku(req.body.tutar));
  if (!(tutar > 0)) return res.status(400).json({ error: 'Geçerli bir tutar girin' });
  const odemeTipi = req.body.odeme_tipi || 'nakit';
  if (!TAHSILAT_ODEMELERI.includes(odemeTipi)) return res.status(400).json({ error: 'Geçersiz ödeme tipi' });
  if (istekId != null && (typeof istekId !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/.test(istekId))) {
    return res.status(400).json({ error: 'Geçersiz tahsilat kimliği' });
  }
  if (req.body.aciklama != null && (typeof req.body.aciklama !== 'string' || req.body.aciklama.length > 500)) {
    return res.status(400).json({ error: 'Açıklama en fazla 500 karakterlik metin olmalı' });
  }
  const aciklama = (req.body.aciklama && req.body.aciklama.trim()) || 'Tahsilat';

  db.exec('BEGIN IMMEDIATE');
  let kaydedildi = false;
  try {
    const musteri = db.prepare('SELECT id, anonimlestirme_tarihi FROM musteriler WHERE id = ?').get(req.params.musteriId);
    if (!musteri) return res.status(404).json({ error: 'Müşteri bulunamadı' });
    if (musteri.anonimlestirme_tarihi) {
      return res.status(409).json({ error: 'Anonimleştirilen müşteri kartına tahsilat eklenemez' });
    }

    const bakiye = musteriBakiyesi(musteri.id);
    if (istekId != null) {
      const onceki = db.prepare(
        'SELECT id, musteri_id, tutar, odeme_tipi, aciklama, kullanici_id FROM cari_hareketler WHERE sube_id = ? AND tahsilat_istek_id = ?'
      ).get(subeId, istekId);
      if (onceki) {
        if (onceki.musteri_id !== musteri.id || onceki.tutar !== tutar || onceki.odeme_tipi !== odemeTipi ||
            onceki.aciklama !== aciklama || onceki.kullanici_id !== req.user.id) {
          return res.status(409).json({ error: 'Tahsilat kimliği başka bir işlem için kullanılmış' });
        }
        return res.json({ id: onceki.id, bakiye });
      }
    }
    if (tutar > bakiye + 0.001) {
      return res.status(400).json({ error: `Tahsilat borçtan fazla olamaz (borç: ${bakiye.toFixed(2)} TL)` });
    }
    const id = cariHareketEkle({
      musteri_id: musteri.id,
      sube_id: subeId,
      tip: 'tahsilat',
      tutar,
      odeme_tipi: odemeTipi,
      aciklama,
      kullanici_id: req.user.id,
      tahsilat_istek_id: istekId
    });
    const kalanBakiye = musteriBakiyesi(musteri.id);
    db.exec('COMMIT');
    kaydedildi = true;
    res.status(201).json({ id, bakiye: kalanBakiye, ...require('../kasaKapanisSonrasi').kapaliBilgisi(subeId) });
  } finally {
    if (!kaydedildi) db.exec('ROLLBACK');
  }
});

module.exports = router;
module.exports.veresiyeToplami = veresiyeToplami;
