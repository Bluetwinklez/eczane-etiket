const express = require('express');
const { randomBytes, createHash } = require('node:crypto');
const { db } = require('../db');

const router = express.Router();
const AYDINLATMA_SURUMU = '1';
const OTURUM_MS = 10 * 60_000;
const TAKIP_GUN = 90;
const baslangiclar = new Map();
const kotalar = new Map();

const token = () => randomBytes(24).toString('base64url');
const ozet = (deger) => createHash('sha256').update(deger).digest('hex');
const gecerliKod = (deger) => typeof deger === 'string' && /^[\w-]{32}$/.test(deger);
const subeBul = (kod) => gecerliKod(kod) && db.prepare(`SELECT s.id, s.ad, s.telefon
  FROM hasta_istek_baglantilari b JOIN subeler s ON s.id = b.sube_id WHERE b.baglanti = ?`).get(kod);

function kota(ad, limit) {
  return (req, res, next) => {
    const simdi = Date.now();
    for (const [k, v] of kotalar) if (v.bitis <= simdi) kotalar.delete(k);
    const anahtar = ad + ':' + req.ip;
    let sayac = kotalar.get(anahtar);
    if (!sayac) {
      if (kotalar.size >= 10000) {
        res.set('Retry-After', '60');
        return res.status(429).json({ error: 'Çok fazla istek var. Biraz sonra tekrar deneyin.' });
      }
      sayac = { adet: 0, bitis: simdi + 60_000 };
      kotalar.set(anahtar, sayac);
    }
    sayac.adet++;
    if (sayac.adet > limit) {
      res.set('Retry-After', String(Math.ceil((sayac.bitis - simdi) / 1000)));
      return res.status(429).json({ error: 'Çok fazla istek var. Biraz sonra tekrar deneyin.' });
    }
    next();
  };
}

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
const json = express.json({ limit: '8kb' });

router.post('/form', kota('form', 12), json, (req, res) => {
  const sube = subeBul(req.body?.baglanti);
  if (!sube) return res.status(404).json({ error: 'Bu eczane bağlantısı artık açık değil.' });
  const simdi = Date.now();
  for (const [k, v] of baslangiclar) if (simdi - v.zaman > OTURUM_MS) baslangiclar.delete(k);
  if (baslangiclar.size >= 5000) return res.status(503).json({ error: 'Form şu anda meşgul. Biraz sonra tekrar açın.' });
  const form = token();
  baslangiclar.set(form, { ip: req.ip, baglanti: req.body.baglanti, zaman: simdi });
  res.json({ eczane: sube.ad, telefon: sube.telefon, form, aydinlatma: AYDINLATMA_SURUMU });
});

router.post('/gonder', kota('gonder', 8), json, (req, res) => {
  const { form, baglanti, ad, telefon, urun, adres2, aydinlatma } = req.body || {};
  const baslangic = baslangiclar.get(form);
  const sure = Date.now() - baslangic?.zaman;
  if (adres2 || !baslangic || baslangic.baglanti !== baglanti || baslangic.ip !== req.ip || sure < 1200 || sure > OTURUM_MS) {
    return res.status(400).json({ error: 'Form doğrulanamadı. Sayfayı yenileyip tekrar deneyin.' });
  }
  const sube = subeBul(baglanti);
  if (!sube) return res.status(404).json({ error: 'Bu eczane bağlantısı artık açık değil.' });
  if (typeof ad !== 'string' || ad.trim().length < 2 || ad.trim().length > 100 || typeof urun !== 'string' ||
      urun.trim().length < 2 || urun.trim().length > 150 || typeof telefon !== 'string' ||
      !/^\+?[\d ()-]{10,24}$/.test(telefon.trim()) || !/^\d{10,15}$/.test(telefon.replace(/\D/g, '')) ||
      aydinlatma !== AYDINLATMA_SURUMU) {
    return res.status(400).json({ error: 'Adı, telefon numarasını ve ürünü kontrol edin. Aydınlatma metnini onaylayın.' });
  }
  const takip = token();
  db.exec('BEGIN IMMEDIATE');
  try {
    const sonuc = db.prepare(`INSERT INTO istekler (sube_id, musteri_adi, telefon, urun_adi, kaynak)
      VALUES (?, ?, ?, ?, 'hasta')`).run(sube.id, ad.trim(), telefon.trim(), urun.trim());
    db.prepare(`INSERT INTO hasta_istek_takip (istek_id, kod_ozeti, aydinlatma_surumu)
      VALUES (?, ?, ?)`).run(sonuc.lastInsertRowid, ozet(takip), AYDINLATMA_SURUMU);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  baslangiclar.delete(form);
  res.status(201).json({ takip });
});

router.post('/durum', kota('takip', 30), json, (req, res) => {
  const kod = req.body?.takip;
  const bilgi = gecerliKod(kod) && db.prepare(`SELECT i.durum, i.hasta_onay_zamani
    FROM hasta_istek_takip t JOIN istekler i ON i.id = t.istek_id
    WHERE t.kod_ozeti = ? AND i.tarih >= datetime('now', ?)`).get(ozet(kod), `-${TAKIP_GUN} days`);
  if (!bilgi) return res.status(404).json({ error: 'Takip numarası bulunamadı veya süresi doldu.' });
  const durum = bilgi.durum === 'bekliyor' && bilgi.hasta_onay_zamani ? 'hazir' : bilgi.durum;
  res.json({ durum });
});

module.exports = router;
