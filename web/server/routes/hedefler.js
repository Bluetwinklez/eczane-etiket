const express = require('express');
const { db } = require('../db');
const { requireRole } = require('../auth');
const { sqlSaatFarki, yerelSimdi } = require('../zaman');
const { iptalsizSatis, iptalsizIade } = require('../satisIptali');

const { servisYaniti, yanitla } = require('../servis');
const router = express.Router();
const AY = /^\d{4}-(0[1-9]|1[0-2])$/;
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Ayin net cirosu: satislar - iadeler (yerel saate gore ay siniri). Iptal edilen satis, satis raporunda oldugu gibi sayilmaz.
function aylikCirolar(subeId, ilkAy, sonAy) {
  const satirlar = db.prepare(
    `WITH satis AS (
       SELECT strftime('%Y-%m', tarih, ?2) AS ay, SUM(toplam_tutar) AS tutar
       FROM satislar WHERE ${iptalsizSatis()} AND sube_id = ?1 AND strftime('%Y-%m', tarih, ?2) BETWEEN ?3 AND ?4
       GROUP BY ay
     ), iade AS (
       SELECT strftime('%Y-%m', tarih, ?2) AS ay, SUM(toplam_tutar) AS tutar
       FROM iadeler WHERE ${iptalsizIade()} AND sube_id = ?1 AND strftime('%Y-%m', tarih, ?2) BETWEEN ?3 AND ?4
       GROUP BY ay
     ), aylar AS (
       SELECT ay FROM satis UNION SELECT ay FROM iade
     )
     SELECT aylar.ay, COALESCE(satis.tutar, 0) - COALESCE(iade.tutar, 0) AS net
     FROM aylar LEFT JOIN satis USING (ay) LEFT JOIN iade USING (ay)`
  ).all(subeId, sqlSaatFarki(), ilkAy, sonAy);
  return new Map(satirlar.map(({ ay, net }) => [ay, Math.round(net * 100) / 100]));
}

function hedefDurumu(ay, hedef, g, simdi) {
  const buAy = simdi.toISOString().slice(0, 7);
  const [yil, a] = ay.split('-').map(Number);
  const aydakiGun = new Date(Date.UTC(yil, a, 0)).getUTCDate();
  const kalanGun = ay === buAy ? aydakiGun - simdi.getUTCDate() + 1 : ay > buAy ? aydakiGun : 0;
  const durum = { ay, hedef, gerceklesen: g, kalan_gun: kalanGun };
  if (hedef !== null) {
    durum.yuzde = Math.round((g / hedef) * 1000) / 10;
    durum.kalan_tutar = Math.max(0, Math.round((hedef - g) * 100) / 100);
    durum.gunluk_gereken = kalanGun > 0 ? Math.round((durum.kalan_tutar / kalanGun) * 100) / 100 : null;
    // Bu ay icin: gecen gunlerin ortalamasiyla ay sonu tahmini
    if (ay === buAy) {
      const gecenGun = simdi.getUTCDate();
      durum.ay_sonu_tahmini = Math.round(((g / gecenGun) * aydakiGun) * 100) / 100;
    }
  }
  return durum;
}

function tekHedefDurumu(subeId, ay, simdi = yerelSimdi()) {
  const hedef = db.prepare('SELECT hedef_tutar FROM satis_hedefleri WHERE sube_id = ? AND ay = ?').get(subeId, ay);
  const cirolar = aylikCirolar(subeId, ay, ay);
  return hedefDurumu(ay, hedef?.hedef_tutar ?? null, cirolar.get(ay) ?? 0, simdi);
}

router.get('/aktif', (req, res) => {
  const simdi = yerelSimdi();
  res.json(tekHedefDurumu(req.user.sube_id, simdi.toISOString().slice(0, 7), simdi));
});

// Son 12 ay
router.get('/', (req, res) => {
  const simdi = yerelSimdi();
  const aylar = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.UTC(simdi.getUTCFullYear(), simdi.getUTCMonth() - i, 1));
    aylar.push(d.toISOString().slice(0, 7));
  }
  const subeId = req.user.sube_id;
  const ilkAy = aylar.at(-1);
  const sonAy = aylar[0];
  const cirolar = aylikCirolar(subeId, ilkAy, sonAy);
  const hedefler = new Map(db.prepare('SELECT ay, hedef_tutar FROM satis_hedefleri WHERE sube_id = ? AND ay BETWEEN ? AND ?')
    .all(subeId, ilkAy, sonAy).map((r) => [r.ay, r.hedef_tutar]));
  res.json(aylar.map((ay) => hedefDurumu(ay, hedefler.get(ay) ?? null, cirolar.get(ay) ?? 0, simdi)));
});

function hedefYaz(user, govde) {
  if (!duzNesneMi(govde)) return servisYaniti(400, { error: 'Geçersiz istek gövdesi' });
  const { ay } = govde;
  if (typeof ay !== 'string' || !AY.test(ay)) return servisYaniti(400, { error: 'Ay YYYY-AA formatında olmalı' });
  if (govde.hedef_tutar === null || govde.hedef_tutar === '') {
    db.prepare('DELETE FROM satis_hedefleri WHERE sube_id = ? AND ay = ?').run(user.sube_id, ay);
    return servisYaniti(200, tekHedefDurumu(user.sube_id, ay));
  }
  const hamHedef = govde.hedef_tutar;
  const hedef =
    typeof hamHedef === 'number' || (typeof hamHedef === 'string' && hamHedef.trim() !== '')
      ? Number(hamHedef)
      : NaN;
  // Sonsuz ya da dev tutar (Infinity, 1e300) yuzdeyi ve gunluk gerekeni anlamsiz yapar; 1 milyar TL ust sinir
  if (!(Number.isFinite(hedef) && hedef > 0 && hedef <= 1e9)) return servisYaniti(400, { error: 'Hedef tutarı 0 ile 1 milyar TL arasında olmalı' });
  db.prepare(
    `INSERT INTO satis_hedefleri (sube_id, ay, hedef_tutar) VALUES (?, ?, ?)
     ON CONFLICT(sube_id, ay) DO UPDATE SET hedef_tutar = excluded.hedef_tutar`
  ).run(user.sube_id, ay, hedef);
  return servisYaniti(200, tekHedefDurumu(user.sube_id, ay));
}
router.put('/', requireRole('admin', 'eczaci'), (req, res) => yanitla(res, hedefYaz(req.user, req.body)));

module.exports = router;
module.exports.servis = { hedefYaz };
