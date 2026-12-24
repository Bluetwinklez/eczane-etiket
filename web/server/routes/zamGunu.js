const express = require('express');
const { requireRole } = require('../auth');
const { calistir } = require('../agirIs');
const { secenekler } = require('../zamGunu');
const router = express.Router();
router.use(requireRole('admin', 'eczaci'));

function rota(tur) {
  return async (req, res) => {
    const q = {};
    for (const alan of ['tarih', 'oran', 'kapsam', 'kategori', 'hafta', 'nakit', 'sayfa']) {
      if (req.query[alan] !== undefined) q[alan] = req.query[alan];
    }
    if (tur !== 'kategoriler') {
      try { secenekler(q, !['degisenler', 'dusenler', 'dusenlerXlsx'].includes(tur)); }
      catch (err) { return res.status(400).json({ error: err.message }); }
    }
    const sonuc = await calistir('zamGunu', { subeId: req.user.sube_id, tur, q });
    res.set('Cache-Control', 'private, no-store');
    if (tur === 'dusenlerXlsx') return res.attachment('fiyati-dusenler.xlsx')
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(Buffer.from(sonuc));
    if (tur === 'csv' || tur === 'xlsx') return res.attachment('zam-gunu.' + tur)
      .type(tur === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(Buffer.from(sonuc));
    return res.json(sonuc);
  };
}
router.get('/kategoriler', rota('kategoriler'));
router.get('/degisenler', rota('degisenler'));
router.get('/dusenler', rota('dusenler'));
router.get('/dusenler/xlsx', rota('dusenlerXlsx'));
router.get('/taslak', rota('taslak'));
router.get('/csv', rota('csv'));
router.get('/xlsx', rota('xlsx'));
router.get('/', rota('hesap'));
module.exports = router;
