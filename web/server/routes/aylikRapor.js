const express = require('express');
const R = require('../aylikRapor');
const { smtpYapilandirilmisMi } = require('../bildirim');

const router = express.Router();
const durum = (sube) => ({
  ...R.ayarGetir(sube), son_gonderim: R.sonGonderim(sube), onceki_ay: R.oncekiAy(), smtp: smtpYapilandirilmisMi()
});

router.get('/ayar', (req, res) => res.json(durum(req.user.sube_id)));

router.put('/ayar', (req, res) => {
  const { saat, aktif } = req.body;
  const adres = typeof req.body.adres === 'string' ? req.body.adres.trim() : '';
  if (typeof aktif !== 'boolean' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(saat || '') ||
      ((adres || aktif) && (adres.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(adres)))) {
    return res.status(400).json({ error: 'E-posta adresini, gönderim saatini ve otomatik gönderim ayarını kontrol edin.' });
  }
  R.ayarKaydet(req.user.sube_id, { adres, saat, aktif });
  res.json(durum(req.user.sube_id));
});

router.get('/pdf', (req, res) => {
  const ay = req.query.ay || R.oncekiAy();
  if (typeof ay !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(ay) || ay < '2000-01' || ay >= R.oAy()) {
    return res.status(400).json({ error: 'Tamamlanmış bir ay seçin (YYYY-AA).' });
  }
  const belge = R.pdfRapor(R.raporVerisi(req.user.sube_id, ay));
  res.set('Cache-Control', 'no-store').attachment(`eczam-yonetici-raporu-${ay}.pdf`).type('application/pdf');
  belge.on('error', (err) => res.destroy(err));
  belge.pipe(res);
});

module.exports = router;
