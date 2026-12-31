const { yerelGun, sqlYerelGun } = require('../zaman');
const express = require('express');
const { servisYaniti, yanitla } = require('../servis');
const { tutarOku } = require('../girdi');
const { db } = require('../db');
const { TAHSILAT_ODEMELERI, alinanTahsilat, acilisDuzeltmesi, ilkBorcTarihi, tahsilatTarihi, musteriBakiyesi, NAKIT_IADE, nakitIadelerleBirlestir, veresiyeAlacagi, cariHareketEkle, yuvarla } = require('../cari');
const { requireRole } = require('../auth');
const { musteriAramaKosulu } = require('../aramaMetni');
const { sayfaIstendi, tutarliSayfa, sayfaBilgisi, diziSayfasi } = require('../sayfalama');
const OP = require('../odemePlani');
const CC = require('../cariCiktilar');
const TG = require('../tahsilatGeriAl');
const AD = require('../acilisDuzeltme');
const BAKIYE_SQL = "ROUND(SUM(CASE WHEN c.tip = 'borc' THEN c.tutar ELSE -c.tutar END), 2)";

const router = express.Router();
const yonetim = requireRole('admin', 'eczaci');
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Son tahsilattan (hic yoksa ilk borctan) bu yana gecen gun: takip onceligi icin
function bekleyenGun(r) {
  const referans = r.son_tahsilat || r.ilk_borc;
  return r.bakiye > 0 && referans ? Math.floor((Date.now() - new Date(referans.replace(' ', 'T') + 'Z')) / 86400000) : 0;
}

// Telefon: yalnız borçlular, arama sunucuda, sayfa sayfa. toplam ve toplam_borc sayfanın değil, aramaya uyan bütün borçlularındır.
function borcluSayfasi(req, res) {
  const q = String(req.query.q || '').trim();
  const arama = q ? musteriAramaKosulu(q) : { sql: '1', degerler: [] };
  const borclular = db
    .prepare(
      `SELECT m.id, m.ad_soyad, m.telefon, ${BAKIYE_SQL} AS bakiye,
              MAX(CASE WHEN ${alinanTahsilat('c')} THEN ${tahsilatTarihi('c')} END) AS son_tahsilat,
              ${ilkBorcTarihi('c')} AS ilk_borc
       FROM musteriler m
       JOIN cari_hareketler c ON c.musteri_id = m.id
       WHERE ${arama.sql}
       GROUP BY m.id
       HAVING bakiye > 0.001
       ORDER BY bakiye DESC, m.id`
    )
    .all(...arama.degerler);
  const sayfa = tutarliSayfa(req.query, () => borclular.map((m) => m.id));
  const { satirlar, toplam } = diziSayfasi(borclular, sayfa);
  res.json({
    musteriler: satirlar.map((r) => ({ id: r.id, ad_soyad: r.ad_soyad, telefon: r.telefon, bakiye: r.bakiye, bekleyen_gun: bekleyenGun(r) })),
    toplam,
    toplam_borc: yuvarla(borclular.reduce((t, r) => t + r.bakiye, 0)),
    ...sayfaBilgisi(sayfa)
  });
}

// Bakiyesi olan (veya hic hareketi olan) musteriler, en yuksek borc once
router.get('/', (req, res) => {
  if (sayfaIstendi(req.query)) return borcluSayfasi(req, res);
  const tumu = req.query.tumu === '1';
  const rows = db
    .prepare(
      `SELECT m.id, m.ad_soyad, m.telefon, m.veresiye_limiti,
              ${BAKIYE_SQL} AS bakiye,
              MAX(c.tarih) AS son_hareket,
              MAX(CASE WHEN ${alinanTahsilat('c')} THEN ${tahsilatTarihi('c')} END) AS son_tahsilat,
              ${ilkBorcTarihi('c')} AS ilk_borc
       FROM musteriler m
       JOIN cari_hareketler c ON c.musteri_id = m.id
       GROUP BY m.id
       ${tumu ? '' : 'HAVING ABS(bakiye) > 0.001'}
       ORDER BY bakiye DESC`
    )
    .all();

  const planlar = Map.groupBy(OP.acikPlanlar(), (p) => p.musteri_id);
  const sonuc = rows.map((r) => {
    // Eski kayıtlarda birden çok açık plan olabilir: tutarlar toplanır, en yakın taksit gösterilir
    const planlari = planlar.get(r.id) || [];
    const plan = planlari.toSorted((a, b) => a.sonraki_taksit.vade.localeCompare(b.sonraki_taksit.vade))[0];
    const planToplami = (alan) => yuvarla(planlari.reduce((t, p) => t + p[alan], 0));
    return {
      ...r,
      bekleyen_gun: bekleyenGun(r),
      limit_asimi: r.veresiye_limiti != null && r.bakiye > r.veresiye_limiti,
      plan: plan
        ? { id: plan.id, kalan: planToplami('kalan'), geciken_tutar: planToplami('geciken_tutar'), geciken_taksit: planToplami('geciken_taksit'), sonraki_taksit: plan.sonraki_taksit }
        : null
    };
  });

  const ayBasi = yerelGun().slice(0, 7) + '-01';
  const buAyTahsilat = db
    .prepare(`SELECT COALESCE(SUM(tutar), 0) AS t FROM cari_hareketler WHERE ${alinanTahsilat()} AND ${sqlYerelGun('tarih')} >= ?`)
    .get(ayBasi).t;

  res.json({
    musteriler: sonuc,
    ozet: {
      toplam_alacak: veresiyeAlacagi(),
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
  const kayit = db.prepare('SELECT id, ad_soyad, telefon, veresiye_limiti, anonimlestirme_tarihi FROM musteriler WHERE id = ?').get(req.params.musteriId);
  if (!kayit) return res.status(404).json({ error: 'Müşteri bulunamadı' });
  const { anonimlestirme_tarihi: anonim, ...musteri } = kayit;
  const hareketler = db
    .prepare(
      `SELECT c.*, ${acilisDuzeltmesi('c')} AS acilis_duzeltme, u.ad_soyad AS kullanici_adi, s.ad AS sube_adi
       FROM cari_hareketler c
       LEFT JOIN kullanicilar u ON u.id = c.kullanici_id
       LEFT JOIN subeler s ON s.id = c.sube_id
       WHERE c.musteri_id = ?
       ORDER BY c.tarih, c.id`
    )
    .all(musteri.id);

  // Her satira o ana kadarki yuruyen bakiyeyi ekle
  let yuruyen = 0;
  const detay = nakitIadelerleBirlestir(musteri.id, hareketler).map((h) => {
    if (h.tip !== NAKIT_IADE) yuruyen = yuvarla(yuruyen + (h.tip === 'borc' ? h.tutar : -h.tutar));
    return { ...h, bakiye: yuruyen };
  });
  const planlar = OP.musteriPlanlari(musteri.id);
  // Açılış borcunu yalnız yönetici düzeltir; düğme bu alan doluysa görünür
  const acilis = req.user.rol === 'admin' && !anonim ? AD.acilisBorcu(musteri.id) : null;
  res.json({ musteri, bakiye: musteriBakiyesi(musteri.id), acilis_borcu: acilis, hareketler: TG.satirBilgisi(req, detay).reverse(), plan: planlar.at(-1) || null, planlar });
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
    if (OP.musteriPlanlari(musteri.id).some((p) => !p.tamamlandi)) return res.status(409).json({ error: 'Müşterinin bitmemiş bir ödeme planı var; önce onu iptal edin' });
    OP.planlariKapat(musteri.id);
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

// Eski programdan yanlış taşınan açılış borcunu düzelt: fark yeni satır olarak yazılır (kurallar acilisDuzeltme.js)
router.post('/:musteriId/acilis-duzelt', requireRole('admin'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  db.exec('BEGIN IMMEDIATE');
  let kaydedildi = false;
  try {
    const sonuc = AD.duzelt(req.params.musteriId, req.body, req.user.id);
    if (sonuc.status === 201) {
      db.exec('COMMIT');
      kaydedildi = true;
    }
    res.status(sonuc.status).json(sonuc.govde);
  } finally {
    if (!kaydedildi) db.exec('ROLLBACK');
  }
});

function tahsilatEkle(user, musteriId, govde) {
  if (!duzNesneMi(govde)) return servisYaniti(400, { error: 'Geçersiz istek gövdesi' });
  const { istek_id: istekId } = govde;
  const subeId = user.sube_id;
  const tutar = yuvarla(tutarOku(govde.tutar));
  if (!(tutar > 0)) return servisYaniti(400, { error: 'Geçerli bir tutar girin' });
  const odemeTipi = govde.odeme_tipi || 'nakit';
  if (!TAHSILAT_ODEMELERI.includes(odemeTipi)) return servisYaniti(400, { error: 'Geçersiz ödeme tipi' });
  if (istekId != null && (typeof istekId !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/.test(istekId))) {
    return servisYaniti(400, { error: 'Geçersiz tahsilat kimliği' });
  }
  if (govde.aciklama != null && (typeof govde.aciklama !== 'string' || govde.aciklama.length > 500)) {
    return servisYaniti(400, { error: 'Açıklama en fazla 500 karakterlik metin olmalı' });
  }
  const aciklama = (govde.aciklama && govde.aciklama.trim()) || 'Tahsilat';

  db.exec('BEGIN IMMEDIATE');
  let kaydedildi = false;
  try {
    const musteri = db.prepare('SELECT id, anonimlestirme_tarihi FROM musteriler WHERE id = ?').get(musteriId);
    if (!musteri) return servisYaniti(404, { error: 'Müşteri bulunamadı' });
    if (musteri.anonimlestirme_tarihi) {
      return servisYaniti(409, { error: 'Anonimleştirilen müşteri kartına tahsilat eklenemez' });
    }

    const bakiye = musteriBakiyesi(musteri.id);
    if (istekId != null) {
      const onceki = db.prepare(
        'SELECT id, musteri_id, tutar, odeme_tipi, aciklama, kullanici_id FROM cari_hareketler WHERE sube_id = ? AND tahsilat_istek_id = ?'
      ).get(subeId, istekId);
      if (onceki) {
        if (onceki.musteri_id !== musteri.id || onceki.tutar !== tutar || onceki.odeme_tipi !== odemeTipi ||
            onceki.aciklama !== aciklama || onceki.kullanici_id !== user.id) {
          return servisYaniti(409, { error: 'Tahsilat kimliği başka bir işlem için kullanılmış' });
        }
        return servisYaniti(200, { id: onceki.id, bakiye });
      }
    }
    if (tutar > bakiye + 0.001) {
      return servisYaniti(400, { error: `Tahsilat borçtan fazla olamaz (borç: ${bakiye.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL)` });
    }
    const id = cariHareketEkle({
      musteri_id: musteri.id,
      sube_id: subeId,
      tip: 'tahsilat',
      tutar,
      odeme_tipi: odemeTipi,
      aciklama,
      kullanici_id: user.id,
      tahsilat_istek_id: istekId
    });
    const kalanBakiye = musteriBakiyesi(musteri.id);
    db.exec('COMMIT');
    kaydedildi = true;
    return servisYaniti(201, { id, bakiye: kalanBakiye, ...require('../kasaKapanisSonrasi').kapaliBilgisi(subeId) });
  } finally {
    if (!kaydedildi) db.exec('ROLLBACK');
  }
}

router.post('/:musteriId/tahsilat', (req, res) => yanitla(res, tahsilatEkle(req.user, req.params.musteriId, req.body)));

module.exports = router;
module.exports.servis = { tahsilatEkle };
