const express = require('express');
const R = require('../aylikRapor');
const { smtpYapilandirilmisMi } = require('../bildirim');
const agirIs = require('../agirIs');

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

// Paket 12 pilotu: rapor verisi ve PDF salt okunur işçide tek anlık görüntüden üretilir; kasa beklemez.
async function pdf(_baglanti, { subeId, ay }) {
  const parcalar = [];
  for await (const parca of R.pdfRapor(R.raporVerisi(subeId, ay))) parcalar.push(parca);
  return Buffer.concat(parcalar);
}

router.get('/pdf', async (req, res) => {
  const ay = req.query.ay || R.oncekiAy();
  if (typeof ay !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(ay) || ay < '2000-01' || ay >= R.oAy()) {
    return res.status(400).json({ error: 'Tamamlanmış bir ay seçin (YYYY-AA).' });
  }
  // İstemci vazgeçerse sıradaki iş düşer, çalışan işçi sonlandırılır.
  const iptal = new AbortController();
  const kapandi = () => { if (!res.writableEnded) iptal.abort(); };
  res.once('close', kapandi);
  let govde;
  try {
    govde = await agirIs.calistir('aylikRaporPdf', { subeId: req.user.sube_id, ay }, { signal: iptal.signal });
  } catch (err) {
    if (iptal.signal.aborted && err.code === 'ABORT_ERR') return;
    throw err;
  } finally {
    res.off('close', kapandi);
  }
  if (iptal.signal.aborted) return;
  res.set('Cache-Control', 'no-store').attachment(`eczam-yonetici-raporu-${ay}.pdf`).type('application/pdf').send(govde);
});

module.exports = router;
module.exports.agirIsler = { pdf };
