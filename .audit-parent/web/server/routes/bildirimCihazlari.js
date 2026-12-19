const express = require('express');
const { db } = require('../db');
const { apnsAyar, TERCIHLER, tercihOku } = require('../push');

const router = express.Router();
const belirtecAl = (v) => typeof v === 'string' && /^[\da-f]{64,200}$/i.test(v) ? v.toLowerCase() : null;

router.get('/', (req, res) => {
  res.json({ aktif: Boolean(apnsAyar()), tercihler: tercihOku(req.user.push_tercihleri, req.user.rol) });
});

router.put('/tercihler', (req, res) => {
  const girdi = req.body;
  if (!girdi || !Object.keys(girdi).length || Object.entries(girdi).some(([k, v]) => !TERCIHLER.includes(k) || typeof v !== 'boolean')) {
    return res.status(400).json({ error: 'Geçersiz bildirim tercihi' });
  }
  const onceki = tercihOku(req.user.push_tercihleri, req.user.rol);
  const tercihler = tercihOku(JSON.stringify({ ...onceki, ...girdi }), req.user.rol);
  db.prepare('UPDATE kullanicilar SET push_tercihleri = ? WHERE id = ?').run(JSON.stringify(tercihler), req.user.id);
  res.json({ tercihler });
});

router.post('/', (req, res) => {
  const { platform } = req.body;
  const belirtec = belirtecAl(req.body.belirtec);
  if (platform !== 'ios' || !belirtec) return res.status(400).json({ error: 'Geçersiz bildirim cihazı' });
  if (!apnsAyar()) return res.status(204).end();
  const kayit = db.prepare("SELECT kullanici_id FROM bildirim_cihazlari WHERE platform = 'ios' AND belirtec = ?").get(belirtec);
  if (kayit?.kullanici_id !== req.user.id) {
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM bildirim_cihazlari WHERE kullanici_id = ?').get(req.user.id);
    if (n >= 20) return res.status(409).json({ error: 'Bu hesapta en fazla 20 bildirim cihazı kayıtlı olabilir.' });
  }

  db.prepare(
    `INSERT INTO bildirim_cihazlari (kullanici_id, platform, belirtec, guncelleme) VALUES (?, ?, ?, ?)
     ON CONFLICT (platform, belirtec) DO UPDATE SET
       son_gun_sonu = CASE WHEN kullanici_id = excluded.kullanici_id THEN son_gun_sonu ELSE NULL END,
       son_kritik_stok = CASE WHEN kullanici_id = excluded.kullanici_id THEN son_kritik_stok ELSE NULL END,
       son_ilac_hatirlatma = CASE WHEN kullanici_id = excluded.kullanici_id THEN son_ilac_hatirlatma ELSE NULL END,
       kullanici_id = excluded.kullanici_id, guncelleme = excluded.guncelleme`
  ).run(req.user.id, platform, belirtec, new Date().toISOString());
  res.status(204).end();
});

router.post('/kapat', (req, res) => {
  const belirtec = belirtecAl(req.body.belirtec);
  if (!belirtec) return res.status(400).json({ error: 'Geçersiz bildirim cihazı' });
  db.prepare("DELETE FROM bildirim_cihazlari WHERE kullanici_id = ? AND platform = 'ios' AND belirtec = ?").run(req.user.id, belirtec);
  res.status(204).end();
});

module.exports = router;
