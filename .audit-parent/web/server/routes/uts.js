// UTS (Urun Takip Sistemi) bildirim defteri: medikal urun satislari "tuketiciye verme" bildirimi icin listelenir.
// ÜTS'ye canli baglanti yoktur: liste CSV olarak alinir, ÜTS'de bildirim yapildiktan sonra satir "bildirildi" isaretlenir.
const express = require('express');
const { db } = require('../db');
const { sqlYerelGun } = require('../zaman');

const router = express.Router();
const GUN = /^\d{4}-\d{2}-\d{2}$/;
const DURUMLAR = ['bekliyor', 'bildirildi', 'gerekmez'];
const metin = (v, n) => (v == null || v === '' ? null : String(v).trim().slice(0, n) || null);

function satirlar(subeId, q) {
  const gun = sqlYerelGun('s.tarih');
  const kosul = ["s.sube_id = ?", "i.urun_tipi = 'medikal'"];
  const p = [subeId];
  if (GUN.test(q.bas || '')) {
    kosul.push(`${gun} >= ?`);
    p.push(q.bas);
  }
  if (GUN.test(q.bit || '')) {
    kosul.push(`${gun} <= ?`);
    p.push(q.bit);
  }
  const durum = DURUMLAR.includes(q.durum) ? q.durum : 'bekliyor';
  kosul.push(durum === 'bekliyor' ? 'u.satis_kalem_id IS NULL' : 'u.durum = ?');
  if (durum !== 'bekliyor') p.push(durum);
  return db
    .prepare(
      `SELECT k.id AS kalem_id, s.id AS satis_id, ${gun} AS gun, k.ilac_adi, i.barkod, k.adet,
              k.adet - COALESCE((SELECT SUM(adet) FROM iade_kalemleri WHERE satis_kalem_id = k.id), 0) AS net_adet,
              COALESCE(s.hasta_tc, m.tc_no) AS tc, m.ad_soyad AS musteri,
              COALESCE(u.durum, 'bekliyor') AS durum, u.lot, u.seri, u.uts_no, u.notlar, u.bildirim_tarihi
       FROM satis_kalemleri k
       JOIN satislar s ON s.id = k.satis_id
       JOIN ilaclar i ON i.id = k.ilac_id
       LEFT JOIN musteriler m ON m.id = s.musteri_id
       LEFT JOIN uts_bildirimleri u ON u.satis_kalem_id = k.id
       WHERE ${kosul.join(' AND ')}
       ORDER BY s.tarih DESC, k.id DESC LIMIT 2000`
    )
    .all(...p)
    .filter((r) => r.net_adet > 0 || durum !== 'bekliyor');
}

const maske = (tc) => (tc && /^\d{11}$/.test(tc) ? `${tc.slice(0, 3)}*****${tc.slice(-3)}` : tc || null);

router.get('/', (req, res) => {
  const liste = satirlar(req.user.sube_id, req.query).map((r) => ({ ...r, tc: maske(r.tc) }));
  const bekleyen = db
    .prepare(
      `SELECT COUNT(*) AS n FROM satis_kalemleri k JOIN satislar s ON s.id = k.satis_id JOIN ilaclar i ON i.id = k.ilac_id
       LEFT JOIN uts_bildirimleri u ON u.satis_kalem_id = k.id
       WHERE s.sube_id = ? AND i.urun_tipi = 'medikal' AND u.satis_kalem_id IS NULL
         AND k.adet > COALESCE((SELECT SUM(adet) FROM iade_kalemleri WHERE satis_kalem_id = k.id), 0)`
    )
    .get(req.user.sube_id).n;
  res.json({ satirlar: liste, bekleyen });
});

// ÜTS'de elle bildirim icin: urun no (barkod), lot/seri, adet, tarih, alici TC
router.get('/csv', (req, res) => {
  const kac = (v) => {
    const s = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(s)) return `"'${s.replace(/"/g, '""')}"`;
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const satir = ['Tarih;Satış No;Ürün No (Barkod);Ürün;Lot;Seri;Adet;Alıcı TC;Durum'];
  for (const r of satirlar(req.user.sube_id, req.query)) {
    satir.push([r.gun, r.satis_id, kac(r.barkod), kac(r.ilac_adi), kac(r.lot), kac(r.seri), r.net_adet, kac(r.tc), r.durum].join(';'));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="uts-${DURUMLAR.includes(req.query.durum) ? req.query.durum : 'bekliyor'}.csv"`);
  res.send('﻿' + satir.join('\r\n'));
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
