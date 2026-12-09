const express = require('express');
const { ayarOku, ayarYaz } = require('../db');
const { requireRole } = require('../auth');

const router = express.Router();

// Isletme ayarlari: kasiyerin uygulayabilecegi en yuksek sepet indirimi ve kor kasa kapanisi
// (kor kapanis: kasiyer parayi saymadan once sistemin bekledigi tutari ve farki gormez)
const VARSAYILAN = { kasiyer_indirim_limiti: 10, kor_kapanis: false };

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
  const kor = kayitli && typeof kayitli === 'object' && kayitli.kor_kapanis === true;
  return { ...VARSAYILAN, ...(gecerli ? { kasiyer_indirim_limiti: limit } : {}), kor_kapanis: kor };
}

router.get('/', (req, res) => res.json(isletmeAyarlari()));

router.put('/', requireRole('admin'), (req, res) => {
  const govde = req.body || {};
  if (govde.kor_kapanis !== undefined && typeof govde.kor_kapanis !== 'boolean') return res.status(400).json({ error: 'Kör kapanış ayarı geçersiz' });
  // Yalnizca kor kapanis degistiriliyorsa indirim limiti oldugu gibi kalir
  if (govde.kasiyer_indirim_limiti === undefined && govde.kor_kapanis !== undefined) {
    const yeni = { ...isletmeAyarlari(), kor_kapanis: govde.kor_kapanis };
    ayarYaz('isletme_ayarlari', JSON.stringify(yeni));
    return res.json(yeni);
  }
  // Bos birakilan alan (null, '') 0 sayilmaz: kasiyerin indirim hakki yanlislikla sifirlanmasin
  const ham = govde.kasiyer_indirim_limiti;
  const limit = typeof ham === 'number' || (typeof ham === 'string' && ham.trim() !== '') ? Number(ham) : NaN;
  if (!(Number.isFinite(limit) && limit >= 0 && limit <= 100)) {
    return res.status(400).json({ error: 'Kasiyer indirim limiti 0-100 arasında olmalı' });
  }
  const yeni = { ...isletmeAyarlari(), kasiyer_indirim_limiti: limit, ...(govde.kor_kapanis !== undefined ? { kor_kapanis: govde.kor_kapanis } : {}) };
  ayarYaz('isletme_ayarlari', JSON.stringify(yeni));
  res.json(yeni);
});


// Donem kilidi: kilit tarihine kadarki giderler, tedarikci hareketleri, cek/senet ve alis faturalari degistirilemez
const donemKilidi = require('../donemKilidi');
router.get('/donem-kilidi', (req, res) => res.json({ tarih: donemKilidi.kilitTarihi() }));
router.put('/donem-kilidi', requireRole('admin'), (req, res) => {
  try {
    res.json({ tarih: donemKilidi.kilitAyarla((req.body || {}).tarih ?? null) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

// Dovizli tahsilat kurlari: herkes okur (kasa), yonetici elle girer ya da TCMB'den alir
const doviz = require('../doviz');
router.get('/doviz-kurlari', (req, res) => res.json({ cinsler: doviz.CINSLER, kurlar: doviz.kurlarOku() }));
router.put('/doviz-kurlari', requireRole('admin'), (req, res) => {
  const r = doviz.kurlarYaz((req.body || {}).kurlar);
  if (r.hata) return res.status(400).json({ error: r.hata });
  res.json({ cinsler: doviz.CINSLER, kurlar: r.kurlar });
});
router.post('/doviz-kurlari/tcmb', requireRole('admin'), async (req, res) => {
  try {
    const r = await doviz.tcmbdenAl();
    res.json({ cinsler: doviz.CINSLER, kurlar: r.kurlar });
  } catch (err) {
    res.status(502).json({ error: 'TCMB kurları alınamadı: ' + err.message });
  }
});

module.exports = router;
module.exports.isletmeAyarlari = isletmeAyarlari;
