const express = require('express');
const { ayarOku, ayarYaz } = require('../db');
const { requireRole } = require('../auth');
const { isletmeAyariniCoz, kasaCikisLimitiMi, EN_YUKSEK_KASA_TUTARI } = require('../ayarDenetimi');
const { kapaliBilgisi } = require('../kasaKapanisSonrasi');
const { saatBilgisi } = require('../saatDenetimi');

const router = express.Router();

// Isletme ayarlari: kasiyerin uygulayabilecegi en yuksek sepet indirimi, gunluk kasa cikisi siniri ve kor kasa kapanisi
// (kor kapanis: kasiyer parayi saymadan once sistemin bekledigi tutari ve farki gormez)
function isletmeAyarlari() {
  return isletmeAyariniCoz(ayarOku('isletme_ayarlari'));
}

// Satış ekranı açılırken bu yanıtı zaten alır: kasa kapalıysa uyarı için ayrı istek atılmaz
router.get('/', (req, res) => res.json({ ...isletmeAyarlari(), ...kapaliBilgisi(req.user.sube_id), ...saatBilgisi(req.user.sube_id) }));

router.put('/', requireRole('admin'), (req, res) => {
  const govde = req.body || {};
  if (govde.kor_kapanis !== undefined && typeof govde.kor_kapanis !== 'boolean') return res.status(400).json({ error: 'Kör kapanış ayarı geçersiz' });
  // Yalnizca gonderilen alanlar degisir. Bos birakilan alan (null, '') 0 sayilmaz: kasiyerin hakki yanlislikla sifirlanmasin
  const sayi = (ham) => (typeof ham === 'number' || (typeof ham === 'string' && ham.trim() !== '') ? Number(ham) : NaN);
  const degisen = {};
  // Hicbir alan gonderilmediyse de indirim limiti hatasi doner
  if (govde.kasiyer_indirim_limiti !== undefined || (govde.kor_kapanis === undefined && govde.kasiyer_kasa_cikis_limiti === undefined)) {
    const limit = sayi(govde.kasiyer_indirim_limiti);
    if (!(Number.isFinite(limit) && limit >= 0 && limit <= 100)) {
      return res.status(400).json({ error: 'Kasiyer indirim limiti 0-100 arasında olmalı' });
    }
    degisen.kasiyer_indirim_limiti = limit;
  }
  if (govde.kasiyer_kasa_cikis_limiti !== undefined) {
    const sinir = Math.round(sayi(govde.kasiyer_kasa_cikis_limiti) * 100) / 100;
    if (!kasaCikisLimitiMi(sinir)) {
      return res.status(400).json({ error: `Kasiyerin kasa çıkış sınırı 0 ile ${EN_YUKSEK_KASA_TUTARI.toLocaleString('tr-TR')} TL arasında olmalı` });
    }
    degisen.kasiyer_kasa_cikis_limiti = sinir;
  }
  if (govde.kor_kapanis !== undefined) degisen.kor_kapanis = govde.kor_kapanis;
  const yeni = { ...isletmeAyarlari(), ...degisen };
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
