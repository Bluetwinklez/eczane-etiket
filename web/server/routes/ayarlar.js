const express = require('express');
const { ayarOku, ayarYaz } = require('../db');
const { requireRole } = require('../auth');

const router = express.Router();

// Isletme ayarlari: kasiyerin uygulayabilecegi en yuksek sepet indirimi
const VARSAYILAN = { kasiyer_indirim_limiti: 10 };

function isletmeAyarlari() {
  const ham = ayarOku('isletme_ayarlari');
  let kayitli;
  try {
    kayitli = ham ? JSON.parse(ham) : {};
  } catch {
    kayitli = {};
  }
  // Kayitli deger bozuksa (elle degistirilmis veri, eski yedek) varsayilana donulur: kasiyere sinirsiz indirim acilmasin
  const limit = kayitli && typeof kayitli === 'object' ? kayitli.kasiyer_indirim_limiti : undefined;
  const gecerli = typeof limit === 'number' && Number.isFinite(limit) && limit >= 0 && limit <= 100;
  return { ...VARSAYILAN, ...(gecerli ? { kasiyer_indirim_limiti: limit } : {}) };
}

router.get('/', (req, res) => res.json(isletmeAyarlari()));

router.put('/', requireRole('admin'), (req, res) => {
  // Bos birakilan alan (null, '') 0 sayilmaz: kasiyerin indirim hakki yanlislikla sifirlanmasin
  const ham = req.body.kasiyer_indirim_limiti;
  const limit = typeof ham === 'number' || (typeof ham === 'string' && ham.trim() !== '') ? Number(ham) : NaN;
  if (!(Number.isFinite(limit) && limit >= 0 && limit <= 100)) {
    return res.status(400).json({ error: 'Kasiyer indirim limiti 0-100 arasında olmalı' });
  }
  const yeni = { ...isletmeAyarlari(), kasiyer_indirim_limiti: limit };
  ayarYaz('isletme_ayarlari', JSON.stringify(yeni));
  res.json(yeni);
});

module.exports = router;
module.exports.isletmeAyarlari = isletmeAyarlari;
