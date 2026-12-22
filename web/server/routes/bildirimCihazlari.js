const express = require('express');
const { db } = require('../db');
const { apnsAyar, TERCIHLER, tercihOku } = require('../push');
const { fcmAyar } = require('../fcm');

const router = express.Router();
// iOS: onaltılık APNs belirteci. Android: FCM belirteci (büyük/küçük harf anlamlıdır, değiştirilmez).
const PLATFORMLAR = {
  ios: { ayar: apnsAyar, belirtec: (v) => typeof v === 'string' && /^[\da-f]{64,200}$/i.test(v) ? v.toLowerCase() : null },
  android: { ayar: fcmAyar, belirtec: (v) => typeof v === 'string' && /^[\w:-]{64,512}$/.test(v) ? v : null }
};
const platformAl = (v) => Object.hasOwn(PLATFORMLAR, v) ? PLATFORMLAR[v] : null;

router.get('/', (req, res) => {
  const platform = req.query.platform === 'android' ? PLATFORMLAR.android : PLATFORMLAR.ios;
  res.json({ aktif: Boolean(platform.ayar()), tercihler: tercihOku(req.user.push_tercihleri, req.user.rol) });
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
  const tanim = platformAl(platform);
  const belirtec = tanim?.belirtec(req.body.belirtec);
  if (!belirtec) return res.status(400).json({ error: 'Geçersiz bildirim cihazı' });
  if (!tanim.ayar()) return res.status(204).end();
  const kayit = db.prepare('SELECT kullanici_id FROM bildirim_cihazlari WHERE platform = ? AND belirtec = ?').get(platform, belirtec);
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
  const platform = req.body.platform === undefined ? 'ios' : req.body.platform;
  const belirtec = platformAl(platform)?.belirtec(req.body.belirtec);
  if (!belirtec) return res.status(400).json({ error: 'Geçersiz bildirim cihazı' });
  db.prepare('DELETE FROM bildirim_cihazlari WHERE kullanici_id = ? AND platform = ? AND belirtec = ?').run(req.user.id, platform, belirtec);
  res.status(204).end();
});

module.exports = router;
