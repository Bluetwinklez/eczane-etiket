// TITCK resmi ilac listesi: yukleme / indirme, barkodla arama, listeden urun ekleme, pasif urun uyarisi.
const express = require('express');
const { db, ayarOku, ayarYaz } = require('../db');
const { requireRole } = require('../auth');
const { listeyiCoz, sonListeyiIndir, atcAnaGrup } = require('../titck');
const { yerelSimdi } = require('../zaman');
const { URUN_SINIRLARI } = require('../sabitler');
const Rehber = require('../ilacRehberi');

const router = express.Router();
const yonetici = requireRole('admin', 'eczaci');

function durumBilgisi() {
  const sayim = db.prepare('SELECT durum, COUNT(*) AS adet FROM titck_ilaclar GROUP BY durum').all();
  const toplam = sayim.reduce((t, s) => t + s.adet, 0);
  return {
    yuklu: toplam > 0,
    toplam,
    aktif: (sayim.find((s) => s.durum === 'aktif') || {}).adet || 0,
    pasif: (sayim.find((s) => s.durum === 'pasif') || {}).adet || 0,
    liste_tarihi: ayarOku('titck_liste_tarihi'),
    yuklenme: ayarOku('titck_yuklenme'),
    rehber: Rehber.durum()
  };
}

// Katalogdaki urunlerin bos ATC kodunu TITCK listesinden doldurur
function atcDoldur() {
  db.prepare(
    `INSERT OR IGNORE INTO ilac_bilgi (ilac_id) SELECT i.id FROM ilaclar i JOIN titck_ilaclar t ON t.barkod = i.barkod`
  ).run();
  return Number(
    db
      .prepare(
        `UPDATE ilac_bilgi SET atc_kodu = (SELECT t.atc_kodu FROM titck_ilaclar t JOIN ilaclar i ON i.barkod = t.barkod WHERE i.id = ilac_bilgi.ilac_id),
                               guncelleme = datetime('now')
         WHERE (atc_kodu IS NULL OR atc_kodu = '')
           AND EXISTS (SELECT 1 FROM titck_ilaclar t JOIN ilaclar i ON i.barkod = t.barkod WHERE i.id = ilac_bilgi.ilac_id AND t.atc_kodu IS NOT NULL)`
      )
      .run().changes
  );
}

function listeyiKaydet(tampon, cozum = listeyiCoz(tampon)) {
  if (cozum.hata) return { hata: cozum.hata };
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('DELETE FROM titck_ilaclar');
    const ekle = db.prepare('INSERT INTO titck_ilaclar (barkod, ad, atc_kodu, atc_adi, firma, recete_turu, durum, temel_ilac) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const k of cozum.kayitlar) ekle.run(k.barkod, k.ad, k.atc_kodu, k.atc_adi, k.firma, k.recete_turu, k.durum, k.temel_ilac);
    ayarYaz('titck_liste_tarihi', cozum.liste_tarihi || '');
    ayarYaz('titck_yuklenme', yerelSimdi().toISOString().slice(0, 16).replace('T', ' '));
    const atc = atcDoldur();
    db.exec('COMMIT');
    Rehber.temizle();
    return { ...durumBilgisi(), atc_doldurulan: atc };
  } catch (err) {
    db.exec('ROLLBACK');
    return { hata: 'Liste kaydedilemedi: ' + err.message };
  }
}

router.get('/durum', (req, res) => res.json(durumBilgisi()));

// Ham .xlsx dosyasi (Content-Type: application/octet-stream)
router.post('/yukle', yonetici, express.raw({ type: 'application/octet-stream', limit: '40mb' }), (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Dosya gönderilmedi' });
  const sonuc = listeyiKaydet(req.body);
  if (sonuc.hata) return res.status(400).json({ error: sonuc.hata });
  res.json(sonuc);
});

router.post('/indir', yonetici, async (req, res) => {
  let tampon;
  try {
    tampon = await sonListeyiIndir();
  } catch (err) {
    return res.status(502).json({ error: 'TİTCK listesi indirilemedi (internet bağlantısını kontrol edin): ' + err.message });
  }
  const sonuc = listeyiKaydet(tampon);
  if (sonuc.hata) return res.status(400).json({ error: sonuc.hata });
  res.json(sonuc);
});

// Listedeki ürünün katalog bağı ve yüklenen fiyat listesindeki satış fiyatı
function satirYaz(satir) {
  const t = { ...satir };
  delete t.katli;
  const barkod = Rehber.sade(t.barkod);
  const ilac = db.prepare('SELECT id FROM ilaclar WHERE barkod IN (?, ?)').get(t.barkod, barkod);
  const fiyat = db.prepare('SELECT psf, tarih FROM liste_fiyatlari WHERE barkod = ?').get(barkod);
  return { ...t, ilac_id: ilac?.id ?? null, atc_grubu: atcAnaGrup(t.atc_kodu), katalogda: Boolean(ilac), satis_fiyati: fiyat?.psf ?? null, fiyat_tarihi: fiyat?.tarih ?? null };
}

router.get('/ara', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (q.length < 2) return res.status(400).json({ error: 'En az 2 karakter yazın' });
  res.json(Rehber.ara(q, { sadeceAktif: req.query.aktif === '1' }).map(satirYaz));
});

router.get('/barkod/:barkod', (req, res) => {
  const t = Rehber.bul(req.params.barkod);
  if (!t) return res.status(404).json({ error: 'Bu barkod ilaç listesinde yok' });
  res.json(satirYaz(t));
});

// TITCK kaydindan katalog urunu olusturur (ad, firma, ATC, recete turu, kategori dolar)
router.post('/urune-ekle', yonetici, (req, res) => {
  const t = Rehber.bul(req.body.barkod);
  if (!t) return res.status(404).json({ error: 'Bu barkod ilaç listesinde yok' });
  if (db.prepare('SELECT id FROM ilaclar WHERE barkod IN (?, ?)').get(t.barkod, Rehber.sade(t.barkod))) return res.status(409).json({ error: 'Bu barkod zaten kayıtlı' });
  // Urun kartindaki fiyat kurallari burada da gecerli: bos (null, '') fiyat 0 TL sayilmaz, Infinity ya da dev fiyat girmez
  const fiyatOku = (v) => {
    if (typeof v !== 'number' && !(typeof v === 'string' && v.trim() !== '')) return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= URUN_SINIRLARI.EN_YUKSEK_FIYAT ? n : null;
  };
  const fiyat = fiyatOku(req.body.satis_fiyati);
  if (fiyat === null) return res.status(400).json({ error: 'Geçerli bir satış fiyatı girin' });
  const alisVar = req.body.alis_fiyati !== undefined && req.body.alis_fiyati !== null && req.body.alis_fiyati !== '';
  const alis = alisVar ? fiyatOku(req.body.alis_fiyati) : 0;
  if (alis === null) return res.status(400).json({ error: 'Geçerli bir alış fiyatı girin' });

  db.exec('BEGIN IMMEDIATE');
  try {
    const id = Number(
      db
        .prepare(
          `INSERT INTO ilaclar (ad, barkod, kategori, uretici, receteli, kritik_stok, alis_fiyati, satis_fiyati, urun_tipi, recete_turu)
           VALUES (?, ?, ?, ?, 1, 10, ?, ?, 'ilac', ?)`
        )
        .run(t.ad, t.barkod, atcAnaGrup(t.atc_kodu), t.firma, alis, fiyat, t.recete_turu).lastInsertRowid
    );
    const stokEkle = db.prepare('INSERT OR IGNORE INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 0)');
    for (const s of db.prepare('SELECT id FROM subeler').all()) stokEkle.run(id, s.id);
    db.prepare('INSERT INTO ilac_bilgi (ilac_id, atc_kodu) VALUES (?, ?)').run(id, t.atc_kodu);
    db.exec('COMMIT');
    res.status(201).json({ id, ad: t.ad });
  } catch {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Ürün eklenemedi' });
  }
});

// Stokta duran ama TITCK'da pasif / pasife alinacak gorunen urunler
router.get('/pasif-stok', (req, res) => {
  const satirlar = db
    .prepare(
      `SELECT i.id, i.ad, i.barkod, COALESCE(s.stok, 0) AS stok, t.durum
       FROM ilaclar i JOIN titck_ilaclar t ON t.barkod = i.barkod
       LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
       WHERE t.durum != 'aktif' AND COALESCE(s.stok, 0) > 0
       ORDER BY s.stok DESC`
    )
    .all(req.user.sube_id);
  res.json(satirlar);
});

module.exports = router;
module.exports.atcDoldur = atcDoldur;
module.exports.listeyiKaydet = listeyiKaydet;
