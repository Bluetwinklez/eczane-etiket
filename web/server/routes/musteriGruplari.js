const express = require('express');
const { db } = require('../db');
const { sqlTurkceSira } = require('../aramaMetni');
const { subeErisimi } = require('../subeErisim');
const { TAHSILAT_ODEMELERI, cariHareketEkle } = require('../cari');
const { grupBakiyeKalemleri } = require('../musteriGrubu');

const router = express.Router();
const bul = (id) => db.prepare('SELECT * FROM musteri_gruplari WHERE id = ?').get(id);
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const { tutarOku: sayiOku } = require('../girdi');

router.param('id', (req, res, next, id) => {
  const grup = bul(id);
  if (!subeErisimi(req, grup)) return res.status(404).json({ error: 'Müşteri grubu bulunamadı' });
  req.grup = grup;
  next();
});

router.get('/', (req, res) => {
  const sube = req.user.rol === 'admin' && req.query.sube_id ? Number(req.query.sube_id) : req.user.sube_id;
  res.json(db.prepare('SELECT * FROM musteri_gruplari WHERE sube_id = ? ORDER BY ad, id').all(sube));
});

router.post('/', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  // Nesne gelirse "[object Object]" adli grup acilmasin; limit 1 milyar TL'yi gecmez
  const ad = typeof req.body.ad === 'string' ? req.body.ad.trim().slice(0, 120) : '';
  const tur = req.body.tur;
  const deger = req.body.limit;
  const limit = deger === undefined || deger === null || deger === '' ? null : Math.round(sayiOku(deger) * 100) / 100;
  if (!ad || !['aile', 'kurum'].includes(tur) || (limit !== null && (!Number.isFinite(limit) || limit < 0 || limit > 1e9))) {
    return res.status(400).json({ error: 'Grup adını, türünü ve geçerli bir limit girin' });
  }
  const r = db.prepare('INSERT INTO musteri_gruplari (sube_id, ad, tur, "limit") VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .run(req.user.sube_id, ad, tur, limit);
  if (!r.changes) return res.status(409).json({ error: 'Bu isimle bir grup zaten var' });
  res.status(201).json(bul(r.lastInsertRowid));
});

router.get('/:id', (req, res) => {
  const g = req.grup;
  const uyeler = db.prepare('SELECT id, ad_soyad FROM musteriler WHERE grup_id = ? AND anonimlestirme_tarihi IS NULL ORDER BY ' + sqlTurkceSira('ad_soyad') + ', id').all(g.id);
  const bakiyeler = new Map();
  for (const k of grupBakiyeKalemleri(g.id, g.sube_id)) bakiyeler.set(k.musteri_id, (bakiyeler.get(k.musteri_id) || 0) + k.kurus);
  res.json({ ...g, uyeler: uyeler.map((u) => ({ ...u, bakiye: (bakiyeler.get(u.id) || 0) / 100 })),
    bakiye: [...bakiyeler.values()].reduce((t, k) => t + k, 0) / 100 });
});

router.put('/:id/uyeler/:musteriId', (req, res) => {
  const m = db.prepare('SELECT id, grup_id FROM musteriler WHERE id = ? AND anonimlestirme_tarihi IS NULL').get(req.params.musteriId);
  if (!m) return res.status(404).json({ error: 'Müşteri bulunamadı' });
  if (m.grup_id && m.grup_id !== req.grup.id) return res.status(409).json({ error: 'Müşteri başka bir ortak hesapta kayıtlı' });
  db.prepare('UPDATE musteriler SET grup_id = ? WHERE id = ?').run(req.grup.id, m.id);
  res.json({ id: m.id, grup_id: req.grup.id });
});

router.delete('/:id/uyeler/:musteriId', (req, res) => {
  const r = db.prepare('UPDATE musteriler SET grup_id = NULL WHERE id = ? AND grup_id = ?').run(req.params.musteriId, req.grup.id);
  if (!r.changes) return res.status(404).json({ error: 'Grup üyesi bulunamadı' });
  res.json({ ok: true });
});

router.post('/:id/tahsilat', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const g = req.grup;
  const tutar = Math.round(sayiOku(req.body.tutar) * 100);
  const odeme = req.body.odeme_tipi || 'nakit';
  if (!Number.isSafeInteger(tutar) || tutar <= 0 || !TAHSILAT_ODEMELERI.includes(odeme)) {
    return res.status(400).json({ error: 'Geçerli bir tahsilat tutarı ve ödeme tipi girin' });
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const kalemler = grupBakiyeKalemleri(g.id, g.sube_id);
    const toplam = kalemler.reduce((t, k) => t + k.kurus, 0);
    if (tutar > toplam) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: 'Tahsilat ortak bakiyeden fazla olamaz' });
    }
    const paylar = new Map();
    let kalan = tutar;
    for (const k of kalemler) {
      const pay = Math.min(kalan, k.kurus);
      paylar.set(k.musteri_id, (paylar.get(k.musteri_id) || 0) + pay);
      kalan -= pay;
      if (!kalan) break;
    }
    const dagitim = [];
    for (const [id, pay] of paylar) {
      const hareketId = cariHareketEkle({ musteri_id: id, sube_id: g.sube_id, tip: 'tahsilat', tutar: pay / 100,
        odeme_tipi: odeme, aciklama: `Ortak hesap #${g.id} tahsilatı`, kullanici_id: req.user.id });
      dagitim.push({ id: hareketId, musteri_id: id, tutar: pay / 100 });
    }
    // Üyelere bölünen satırlar tek ödemedir: birlikte geri alınır ve bankada tek havale olarak eşleşir
    const topluNo = db.prepare('UPDATE cari_hareketler SET toplu_tahsilat_no = ? WHERE id = ?');
    for (const d of dagitim) topluNo.run(dagitim[0].id, d.id);
    db.exec('COMMIT');
    res.status(201).json({ bakiye: (toplam - tutar) / 100, dagitim, ...require('../kasaKapanisSonrasi').kapaliBilgisi(g.sube_id) });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

module.exports = router;
