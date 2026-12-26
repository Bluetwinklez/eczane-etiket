const { yerelGun } = require('../zaman');
const express = require('express');
const { db } = require('../db');
const { subeErisimi } = require('../subeErisim');
const { requireRole } = require('../auth');
const { sendCsv } = require('../export');

const { servisYaniti, yanitla } = require('../servis');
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
    WHERE n.tarih BETWEEN ? AND ?
  `;
  // Asistan aya sığmayan dönemi de sorar (yılbaşındaki nöbet aralık ayında da görünür).
  const gun = (v, yok) => (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(tekMetin(v)) ? tekMetin(v) : yok);
  const params = [gun(req.query.baslangic, ay + '-01'), gun(req.query.bitis, ay + '-31')];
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

function nobetEkle(user, govde) {
  if (!duzNesneMi(govde)) return servisYaniti(400, { error: 'Geçersiz istek gövdesi' });
  const { tarih, notlar } = govde;
  if (!require('../zaman').gecerliGun(tarih)) {
    return servisYaniti(400, { error: 'Geçerli bir tarih girin (YYYY-MM-DD)' });
  }
  if (notlar != null && (typeof notlar !== 'string' || notlar.length > 300)) {
    return servisYaniti(400, { error: 'Not en fazla 300 karakterlik metin olmalı' });
  }

  try {
    const info = db
      .prepare('INSERT INTO nobetler (sube_id, tarih, notlar) VALUES (?, ?, ?)')
      .run(user.sube_id, tarih, notlar || null);
    return servisYaniti(201, db.prepare('SELECT * FROM nobetler WHERE id = ?').get(info.lastInsertRowid));
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return servisYaniti(409, { error: 'Bu tarih için zaten nöbet kaydı var' });
    }
    return servisYaniti(500, { error: 'Nöbet eklenemedi' });
  }
}
router.post('/', requireRole('admin', 'eczaci'), (req, res) => yanitla(res, nobetEkle(req.user, req.body)));

function nobetSil(user, id) {
  const mevcut = db.prepare('SELECT * FROM nobetler WHERE id = ?').get(id);
  if (!subeErisimi({ user }, mevcut)) return servisYaniti(404, { error: 'Nöbet kaydı bulunamadı' });
  db.prepare('DELETE FROM nobetler WHERE id = ?').run(id);
  return servisYaniti(204, null);
}
router.delete('/:id', requireRole('admin', 'eczaci'), (req, res) => yanitla(res, nobetSil(req.user, req.params.id)));

module.exports = router;
module.exports.servis = { nobetEkle, nobetSil };
