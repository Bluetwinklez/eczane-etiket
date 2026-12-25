const express = require('express');
const { ayarOku, ayarYaz } = require('../db');
const { requireRole } = require('../auth');
const { isletmeAyariniCoz } = require('../ayarDenetimi');
const { kapaliBilgisi } = require('../kasaKapanisSonrasi');
const { saatBilgisi } = require('../saatDenetimi');

const router = express.Router();

// Isletme ayarlari: kasiyerin uygulayabilecegi en yuksek sepet indirimi ve kor kasa kapanisi
// (kor kapanis: kasiyer parayi saymadan once sistemin bekledigi tutari ve farki gormez)
function isletmeAyarlari() {
  return isletmeAyariniCoz(ayarOku('isletme_ayarlari'));
}

// Satış ekranı açılırken bu yanıtı zaten alır: kasa kapalıysa uyarı için ayrı istek atılmaz
router.get('/', (req, res) => res.json({ ...isletmeAyarlari(), ...kapaliBilgisi(req.user.sube_id), ...saatBilgisi(req.user.sube_id) }));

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
  const govde = req.body || {};
  if (!Object.hasOwn(govde, 'tarih') || govde.tarih === '') {
    return res.status(400).json({ error: 'Kilit tarihi belirtilmeli.' });
  }
  try {
    res.json({ tarih: donemKilidi.kilitAyarla(govde.tarih) });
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
  } catch {
    res.status(502).json({ error: 'TCMB kurları alınamadı. Biraz sonra tekrar deneyin.' });
  }
});

module.exports = router;
module.exports.isletmeAyarlari = isletmeAyarlari;
