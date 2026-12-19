const { yerelGun } = require('../zaman');
const express = require('express');
const { db } = require('../db');
const { subeErisimi } = require('../subeErisim');
const { requireRole } = require('../auth');
const { sendCsv } = require('../export');

const router = express.Router();
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const tekMetin = (v) => (typeof v === 'string' ? v.trim() : '');

function resolveSubeId(req, queryValue) {
  if (req.user.rol === 'admin' && queryValue) {
    return queryValue === 'all' ? null : Number(queryValue);
  }
  return req.user.sube_id;
}

router.get('/', (req, res) => {
  const subeId = resolveSubeId(req, tekMetin(req.query.sube_id));
  const ayGirdi = tekMetin(req.query.ay);
  const ay = /^[0-9]{4}-[0-9]{2}$/.test(ayGirdi) ? ayGirdi : yerelGun().slice(0, 7);

  let sql = `
    SELECT n.*, s.ad AS sube_adi
    FROM nobetler n
    LEFT JOIN subeler s ON s.id = n.sube_id
    WHERE n.tarih LIKE ?
  `;
  const params = [ay + '%'];
  if (subeId) {
    sql += ' AND n.sube_id = ?';
    params.push(subeId);
  }
  sql += ' ORDER BY n.tarih';
  res.json(db.prepare(sql).all(...params));
});

router.get('/export', (req, res) => {
  const subeId = resolveSubeId(req, tekMetin(req.query.sube_id));
  const ayGirdi = tekMetin(req.query.ay);
  const ay = /^[0-9]{4}-[0-9]{2}$/.test(ayGirdi) ? ayGirdi : yerelGun().slice(0, 7);

  let sql = `
    SELECT n.tarih, s.ad AS sube_adi, n.notlar
    FROM nobetler n
    LEFT JOIN subeler s ON s.id = n.sube_id
    WHERE n.tarih LIKE ?
  `;
  const params = [ay + '%'];
  if (subeId) {
    sql += ' AND n.sube_id = ?';
    params.push(subeId);
  }
  sql += ' ORDER BY n.tarih';
  const rows = db.prepare(sql).all(...params);

  sendCsv(res, `nobetci-listesi-${ay}.csv`, rows, [
    { alan: 'tarih', baslik: 'Tarih' },
    { alan: 'sube_adi', baslik: 'Şube' },
    { alan: 'notlar', baslik: 'Not' }
  ]);
});

router.post('/', requireRole('admin', 'eczaci'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const { tarih, notlar } = req.body;
  if (!require('../zaman').gecerliGun(tarih)) {
    return res.status(400).json({ error: 'Geçerli bir tarih girin (YYYY-MM-DD)' });
  }
  if (notlar != null && (typeof notlar !== 'string' || notlar.length > 300)) {
    return res.status(400).json({ error: 'Not en fazla 300 karakterlik metin olmalı' });
  }

  try {
    const info = db
      .prepare('INSERT INTO nobetler (sube_id, tarih, notlar) VALUES (?, ?, ?)')
      .run(req.user.sube_id, tarih, notlar || null);
    res.status(201).json(db.prepare('SELECT * FROM nobetler WHERE id = ?').get(info.lastInsertRowid));
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Bu tarih için zaten nöbet kaydı var' });
    }
    res.status(500).json({ error: 'Nöbet eklenemedi' });
  }
});

router.delete('/:id', requireRole('admin', 'eczaci'), (req, res) => {
  const mevcut = db.prepare('SELECT * FROM nobetler WHERE id = ?').get(req.params.id);
  if (!subeErisimi(req, mevcut)) return res.status(404).json({ error: 'Nöbet kaydı bulunamadı' });
  db.prepare('DELETE FROM nobetler WHERE id = ?').run(req.params.id);
  res.status(204).end();
});

module.exports = router;
