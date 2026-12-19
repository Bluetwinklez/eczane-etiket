// UTS (Urun Takip Sistemi) bildirim defteri: medikal urun satislari "tuketiciye verme" bildirimi icin listelenir.
// ÜTS'ye canli baglanti yoktur: liste CSV olarak alinir, ÜTS'de bildirim yapildiktan sonra satir "bildirildi" isaretlenir.
const express = require('express');
const { db } = require('../db');
const agirIs = require('../agirIs');
const { utsSatirlari, UTS_DURUMLARI } = agirIs;

const router = express.Router();
const DURUMLAR = UTS_DURUMLARI;
const metin = (v, n) => (v == null || v === '' ? null : String(v).trim().slice(0, n) || null);
const satirlar = (subeId, q) => utsSatirlari(db, subeId, q);

const maske = (tc) => (tc && /^\d{11}$/.test(tc) ? `${tc.slice(0, 3)}*****${tc.slice(-3)}` : tc || null);

router.get('/', (req, res) => {
  const liste = satirlar(req.user.sube_id, req.query).map((r) => ({ ...r, tc: maske(r.tc) }));
  // Sayım sırasızdır: medikal ürünlerden kaleme inmek şubenin tüm kalemlerini taramaktan ucuzdur.
  const bekleyen = db
    .prepare(
      `SELECT COUNT(*) AS n FROM ilaclar i CROSS JOIN satis_kalemleri k ON k.ilac_id = i.id JOIN satislar s ON s.id = k.satis_id
       LEFT JOIN uts_bildirimleri u ON u.satis_kalem_id = k.id
       WHERE s.sube_id = ? AND i.urun_tipi = 'medikal' AND u.satis_kalem_id IS NULL
         AND k.adet > COALESCE((SELECT SUM(adet) FROM iade_kalemleri WHERE satis_kalem_id = k.id), 0)`
    )
    .get(req.user.sube_id).n;
  res.json({ satirlar: liste, bekleyen });
});

// ÜTS'de elle bildirim icin: urun no (barkod), lot/seri, adet, tarih, alici TC.
// Dosya salt okunur iscide uretilir; istemci baglantiyi kapatirsa is iptal edilir.
router.get('/csv', async (req, res, next) => {
  const iptal = new AbortController();
  const baglantiKapandi = () => {
    if (!res.writableEnded) iptal.abort();
  };
  res.once('close', baglantiKapandi);
  try {
    const query = { bas: req.query.bas, bit: req.query.bit, durum: req.query.durum };
    const govde = await agirIs.calistir('utsCsv', { subeId: req.user.sube_id, query }, { signal: iptal.signal });
    if (res.writableEnded || iptal.signal.aborted) return;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="uts-${DURUMLAR.includes(req.query.durum) ? req.query.durum : 'bekliyor'}.csv"`);
    res.send(govde);
  } catch (err) {
    if (iptal.signal.aborted || err.code === 'ABORT_ERR') return;
    next(err);
  } finally {
    res.off('close', baglantiKapandi);
  }
});

// Satiri isaretle: bildirildi (lot/seri/ÜTS no ile) ya da gerekmez; durum 'bekliyor' kaydi siler (geri al)
router.put('/:kalemId', (req, res) => {
  const k = db
    .prepare(`SELECT k.id FROM satis_kalemleri k JOIN satislar s ON s.id = k.satis_id JOIN ilaclar i ON i.id = k.ilac_id
              WHERE k.id = ? AND s.sube_id = ? AND i.urun_tipi = 'medikal'`)
    .get(req.params.kalemId, req.user.sube_id);
  if (!k) return res.status(404).json({ error: 'Medikal ürün satırı bulunamadı' });
  const b = req.body || {};
  if (!DURUMLAR.includes(b.durum)) return res.status(400).json({ error: 'Durum geçersiz' });
  if (b.durum === 'bekliyor') {
    db.prepare('DELETE FROM uts_bildirimleri WHERE satis_kalem_id = ?').run(k.id);
    return res.json({ kalem_id: k.id, durum: 'bekliyor' });
  }
  const lot = metin(b.lot, 40);
  const seri = metin(b.seri, 40);
  if (b.durum === 'bildirildi' && !lot && !seri) return res.status(400).json({ error: 'Bildirilen satır için lot ya da seri no girin' });
  db.prepare(
    `INSERT INTO uts_bildirimleri (satis_kalem_id, sube_id, durum, lot, seri, uts_no, notlar, bildirim_tarihi, kullanici_id, guncelleme)
     VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'bildirildi' THEN datetime('now') END, ?, datetime('now'))
     ON CONFLICT(satis_kalem_id) DO UPDATE SET durum = excluded.durum, lot = excluded.lot, seri = excluded.seri, uts_no = excluded.uts_no,
       notlar = excluded.notlar, bildirim_tarihi = excluded.bildirim_tarihi, kullanici_id = excluded.kullanici_id, guncelleme = excluded.guncelleme`
  ).run(k.id, req.user.sube_id, b.durum, lot, seri, metin(b.uts_no, 60), metin(b.notlar, 200), b.durum, req.user.id);
  res.json(db.prepare('SELECT * FROM uts_bildirimleri WHERE satis_kalem_id = ?').get(k.id));
});

module.exports = router;
