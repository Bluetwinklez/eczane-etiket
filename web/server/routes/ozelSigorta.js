// Anlasmali ozel/tamamlayici sigorta kurumlari: tanim, kurum alacagi, satis dokumu ve tahsilat
const express = require('express');
const { iptalsizSatis } = require('../satisIptali');
const { tutarOku, metinOku } = require('../girdi');
const { db } = require('../db');
const { requireRole } = require('../auth');
const { yerelGun, gecerliGun, sqlYerelGun } = require('../zaman');
const { kilitliyseReddet } = require('../donemKilidi');
const OS = require('../ozelSigorta');

const router = express.Router();
const y2 = (n) => Math.round(n * 100) / 100;
const yonetim = requireRole('admin', 'eczaci');
const DURUM_ADI = { odendi: 'Ödendi', kismen: 'Kısmen', acik: 'Açık', yok: 'Borç yok' };

// Kasa icin: aktif kurumlarin adi (kasiyer dahil)
router.get('/kurumlar', (req, res) => {
  res.json(db.prepare('SELECT id, ad FROM sigorta_kurumlari WHERE sube_id = ? AND aktif = 1 ORDER BY ad').all(req.user.sube_id));
});

// Kurum listesi + alacak ozeti
router.get('/', yonetim, (req, res) => {
  const liste = OS.alacaklar(req.user.sube_id);
  res.json({ kurumlar: liste, toplam_alacak: y2(liste.reduce((t, k) => t + k.alacak, 0)) });
});

function kurumGovdesi(b) {
  const ad = typeof b.ad === 'string' ? b.ad.trim() : '';
  if (!ad || ad.length > 120) return { hata: 'Kurum adı 1-120 karakter olmalı' };
  if (b.vergi_no != null && typeof b.vergi_no !== 'string' && typeof b.vergi_no !== 'number') return { hata: 'Vergi no 10 ya da 11 haneli olmalı' };
  const vergi = b.vergi_no == null || b.vergi_no === '' ? null : String(b.vergi_no).trim();
  if (vergi && !/^\d{10,11}$/.test(vergi)) return { hata: 'Vergi no 10 ya da 11 haneli olmalı' };
  let vade = null;
  if (b.odeme_vadesi_gun != null && b.odeme_vadesi_gun !== '') {
    vade = tutarOku(b.odeme_vadesi_gun);
    if (!Number.isInteger(vade) || vade < 0 || vade > 365) return { hata: 'Ödeme vadesi 0-365 gün olmalı' };
  }
  return { ad, vergi, vade, aktif: b.aktif === false || b.aktif === 0 ? 0 : 1 };
}

router.post('/kurumlar', yonetim, (req, res) => {
  const g = kurumGovdesi(req.body || {});
  if (g.hata) return res.status(400).json({ error: g.hata });
  try {
    const id = db.prepare('INSERT INTO sigorta_kurumlari (sube_id, ad, vergi_no, odeme_vadesi_gun, aktif) VALUES (?, ?, ?, ?, ?)').run(req.user.sube_id, g.ad, g.vergi, g.vade, g.aktif).lastInsertRowid;
    res.status(201).json(OS.kurumGetir(req.user.sube_id, id));
  } catch (err) {
    if (/UNIQUE/.test(err.message)) return res.status(409).json({ error: 'Bu adla bir kurum zaten var' });
    throw err;
  }
});

router.put('/kurumlar/:id', yonetim, (req, res) => {
  const k = OS.kurumGetir(req.user.sube_id, req.params.id);
  if (!k) return res.status(404).json({ error: 'Kurum bulunamadı' });
  const g = kurumGovdesi({ ...k, ...(req.body || {}) });
  if (g.hata) return res.status(400).json({ error: g.hata });
  try {
    db.prepare('UPDATE sigorta_kurumlari SET ad = ?, vergi_no = ?, odeme_vadesi_gun = ?, aktif = ? WHERE id = ?').run(g.ad, g.vergi, g.vade, g.aktif, k.id);
  } catch (err) {
    if (/UNIQUE/.test(err.message)) return res.status(409).json({ error: 'Bu adla bir kurum zaten var' });
    throw err;
  }
  res.json(OS.kurumGetir(req.user.sube_id, k.id));
});

// Kurumun satis dokumu (provizyon no ile); fatura/hakedis icin CSV
router.get('/kurumlar/:id/satislar', yonetim, (req, res) => {
  const k = OS.kurumGetir(req.user.sube_id, req.params.id);
  if (!k) return res.status(404).json({ error: 'Kurum bulunamadı' });
  const bas = gecerliGun(req.query.bas || '') ? req.query.bas : '0000-01-01';
  const bit = gecerliGun(req.query.bit || '') ? req.query.bit : '9999-12-31';
  const gun = sqlYerelGun('s.tarih');
  // Vade ve odeme durumu tum satislar uzerinden hesaplanir; tarih suzgeci yalniz listeyi daraltir
  const durumlar = new Map();
  OS.alacaklar(req.user.sube_id, durumlar);
  const satirlar = db
    .prepare(
      `SELECT s.id, ${gun} AS gun, s.tarih, s.sigorta_provizyon AS provizyon, s.toplam_tutar, s.sigorta_tutari AS kurum_payi,
              COALESCE((SELECT SUM(sigorta_tutari) FROM iadeler WHERE satis_id = s.id), 0) AS iade,
              m.ad_soyad AS hasta
       FROM satislar s LEFT JOIN musteriler m ON m.id = s.musteri_id
       WHERE s.sube_id = ? AND ${iptalsizSatis('s')} AND s.sigorta_kurum_id = ? AND s.sigorta_tutari > 0 AND ${gun} BETWEEN ? AND ?
       ORDER BY s.tarih`
    )
    .all(req.user.sube_id, k.id, bas, bit)
    .map((r) => ({ ...r, net: y2(r.kurum_payi - r.iade), ...durumlar.get(r.id) }));
  const toplam = y2(satirlar.reduce((t, r) => t + r.net, 0));
  if (req.query.format === 'csv') {
    const kac = (v) => {
      const s = v == null ? '' : String(v);
      return /[;"\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s;
    };
    const tl = (n) => n.toFixed(2).replace('.', ',');
    const satir = ['Tarih;Satış No;Provizyon No;Hasta;Satış Tutarı;Kurum Payı;İade;Net;Vade Tarihi;Durum'];
    for (const r of satirlar) satir.push([r.gun, r.id, kac(r.provizyon), kac(r.hasta), tl(r.toplam_tutar), tl(r.kurum_payi), tl(r.iade), tl(r.net), r.vade_tarihi || '', DURUM_ADI[r.durum]].join(';'));
    satir.push(`;;;;;;Toplam;${tl(toplam)}`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    const ad = `ozel-sigorta-${k.id}-${bas}-${bit}.csv`.replace(/0000-01-01|9999-12-31/g, 'tum');
    res.setHeader('Content-Disposition', `attachment; filename="${ad}"`);
    return res.send('﻿' + satir.join('\r\n'));
  }
  res.json({ kurum: k, satislar: satirlar, toplam });
});

router.get('/kurumlar/:id/tahsilatlar', yonetim, (req, res) => {
  const k = OS.kurumGetir(req.user.sube_id, req.params.id);
  if (!k) return res.status(404).json({ error: 'Kurum bulunamadı' });
  res.json(db.prepare('SELECT * FROM sigorta_tahsilatlari WHERE kurum_id = ? ORDER BY tarih DESC, id DESC').all(k.id));
});

// Kurumdan gelen odeme (genelde banka havalesi): kasaya girmez, alacagi kapatir
router.post('/kurumlar/:id/tahsilat', yonetim, (req, res) => {
  const k = OS.kurumGetir(req.user.sube_id, req.params.id);
  if (!k) return res.status(404).json({ error: 'Kurum bulunamadı' });
  const b = req.body || {};
  const tutar = y2(tutarOku(b.tutar));
  if (!(tutar > 0) || tutar > 100000000) return res.status(400).json({ error: 'Tutar geçersiz' });
  const tarih = b.tarih || yerelGun();
  if (!gecerliGun(tarih) || tarih > yerelGun()) return res.status(400).json({ error: 'Tarih geçersiz' });
  if (kilitliyseReddet(res, tarih)) return;
  const aciklamaHam = metinOku(b.aciklama);
  if (aciklamaHam === null) return res.status(400).json({ error: 'Açıklama metin olmalı' });
  const aciklama = aciklamaHam ? aciklamaHam.slice(0, 200) : null;
  // Alacaktan fazlası engellenmez, yalnız sorulur
  if (b.fazla_sor === true && b.fazla_onay !== true) {
    const alacak = Math.max(0, OS.alacaklar(req.user.sube_id).find((x) => x.id === k.id)?.alacak || 0);
    const fazla = y2(tutar - alacak);
    if (fazla > 0) {
      const tl = (n) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL';
      return res.status(409).json({ error: `Ödeme (${tl(tutar)}) kurumun alacağından (${tl(alacak)}) ${tl(fazla)} fazla.`, kod: 'alacak_asimi', tutar, alacak, fazla });
    }
  }
  const id = db.prepare('INSERT INTO sigorta_tahsilatlari (sube_id, kurum_id, tutar, tarih, aciklama, kullanici_id) VALUES (?, ?, ?, ?, ?, ?)').run(req.user.sube_id, k.id, tutar, tarih, aciklama, req.user.id).lastInsertRowid;
  res.status(201).json(db.prepare('SELECT * FROM sigorta_tahsilatlari WHERE id = ?').get(id));
});

router.delete('/tahsilat/:id', requireRole('admin'), (req, res) => {
  const t = db.prepare('SELECT * FROM sigorta_tahsilatlari WHERE id = ? AND sube_id = ?').get(req.params.id, req.user.sube_id);
  if (!t) return res.status(404).json({ error: 'Tahsilat bulunamadı' });
  if (kilitliyseReddet(res, t.tarih)) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM sigorta_tahsilatlari WHERE id = ?').run(t.id);
    require('../bankaMutabakat').kopuklariCoz(t.sube_id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.json({ ok: true });
});

module.exports = router;
