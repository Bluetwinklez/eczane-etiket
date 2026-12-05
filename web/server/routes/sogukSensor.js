const express = require('express');
const { createHash } = require('node:crypto');
const { db } = require('../db');
const { pushGonder } = require('../push');

const router = express.Router();
const belirtecOzeti = (belirtec) => createHash('sha256').update(belirtec).digest('hex');

router.post('/', express.json({ limit: '4kb' }), (req, res) => {
  res.set('Cache-Control', 'no-store');
  const belirtec = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('Authorization') || '')?.[1];
  const sensor = belirtec && db.prepare(`SELECT id, sube_id, ad, alt_esik, ust_esik FROM sicaklik_sensorleri
    WHERE belirtec_ozeti = ?`).get(belirtecOzeti(belirtec));
  if (!sensor || String(req.body?.cihaz) !== String(sensor.id)) {
    return res.status(401).json({ error: 'Cihaz belirteci geçersiz.' });
  }
  const { sicaklik, nem = null, zaman } = req.body;
  const iso = typeof zaman === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(zaman);
  const ms = iso ? Date.parse(zaman) : NaN;
  if (!Number.isFinite(sicaklik) || sicaklik < -30 || sicaklik > 50 ||
      (nem !== null && (!Number.isFinite(nem) || nem < 0 || nem > 100)) ||
      !Number.isFinite(ms) || ms > Date.now() + 5 * 60_000) {
    return res.status(400).json({ error: 'Sıcaklık, nem veya zaman geçersiz. Zaman ISO 8601 ve saat dilimi içermeli.' });
  }
  const tarih = new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
  const aralikDisi = Number(sicaklik < sensor.alt_esik || sicaklik > sensor.ust_esik);
  let kayit;
  let bildirim;
  db.exec('BEGIN IMMEDIATE');
  try {
    const sonOlcum = db.prepare(`SELECT tarih, aralik_disi FROM sicaklik_kayitlari WHERE sensor_id = ?
      ORDER BY tarih DESC LIMIT 1`).get(sensor.id);
    kayit = db.prepare(`INSERT INTO sicaklik_kayitlari (sube_id, dolap, sicaklik, nem, aralik_disi, tarih, sensor_id)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id`)
      .get(sensor.sube_id, sensor.ad, sicaklik, nem, aralikDisi, tarih, sensor.id);
    bildirim = kayit && aralikDisi && (!sonOlcum || (sonOlcum.tarih < tarih && !sonOlcum.aralik_disi)) &&
      ms >= Date.now() - 24 * 60 * 60_000;
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  if (!kayit) {
    const mevcut = db.prepare('SELECT id, sicaklik, nem, aralik_disi FROM sicaklik_kayitlari WHERE sensor_id = ? AND tarih = ?')
      .get(sensor.id, tarih);
    if (!mevcut || mevcut.sicaklik !== sicaklik || mevcut.nem !== nem) {
      return res.status(409).json({ error: 'Bu cihaz ve saniye için farklı bir ölçüm kayıtlı.' });
    }
    return res.json({ id: mevcut.id, aralik_disi: mevcut.aralik_disi, tekrar: true });
  }
  if (bildirim) {
    Promise.resolve().then(() => {
      const gonder = req.app.locals.sogukZincirPush || pushGonder;
      return gonder('sicaklik', { sube: sensor.sube_id });
    }).catch(() => {});
  }
  res.status(201).json({ id: kayit.id, aralik_disi: aralikDisi });
});

module.exports = router;
module.exports.belirtecOzeti = belirtecOzeti;
