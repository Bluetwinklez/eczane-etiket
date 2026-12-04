const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const { asistanEtkinMi, asistanaSor, mesajlariHazirla } = require('../asistan');

const router = express.Router();

// Kullanici basina basit hiz siniri (maliyet ve kotuye kullanim icin): 10 dakikada 20 soru
const PENCERE_MS = 10 * 60 * 1000;
const SINIR = 20;
const kayitlar = new Map();
function sinirAsildiMi(kullaniciId, simdi = Date.now()) {
  const liste = (kayitlar.get(kullaniciId) || []).filter((t) => simdi - t < PENCERE_MS);
  if (liste.length >= SINIR) {
    kayitlar.set(kullaniciId, liste);
    return Math.ceil((PENCERE_MS - (simdi - liste[0])) / 1000);
  }
  liste.push(simdi);
  kayitlar.set(kullaniciId, liste);
  return 0;
}

router.get('/durum', (req, res) => {
  res.json({ etkin: asistanEtkinMi() });
});

router.post('/', async (req, res) => {
  if (!asistanEtkinMi()) {
    return res.status(503).json({ error: 'Yapay zeka asistanı bu sunucuda kapalı. Yönetici ANTHROPIC_API_KEY ayarını yapmalı.', kapali: true });
  }
  const mesajlar = mesajlariHazirla(req.body && req.body.mesajlar);
  if (!mesajlar) return res.status(400).json({ error: 'Geçerli bir soru gönderin' });
  const bekle = sinirAsildiMi(req.user.id);
  if (bekle) {
    res.setHeader('Retry-After', String(bekle));
    return res.status(429).json({ error: `Çok fazla soru gönderildi. ${Math.ceil(bekle / 60)} dakika sonra tekrar deneyin.` });
  }
  try {
    res.json(await asistanaSor({ subeId: req.user.sube_id, rol: req.user.rol, mesajlar, client: req.app.locals.asistanIstemcisi }));
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      return res.status(503).json({ error: 'Yapay zeka anahtarı geçersiz. Yöneticiye bildirin.' });
    }
    if (err instanceof Anthropic.RateLimitError) return res.status(429).json({ error: 'Yapay zeka şu an yoğun, biraz sonra tekrar deneyin.' });
    if (err instanceof Anthropic.APIConnectionError) return res.status(502).json({ error: 'Yapay zeka servisine bağlanılamadı. İnternet bağlantısını kontrol edin.' });
    if (err instanceof Anthropic.APIError) {
      console.error('Asistan API hatasi', err.status, err.requestID || '', err.message);
      return res.status(502).json({ error: 'Yapay zeka şu an yanıt veremiyor.' });
    }
    console.error('Asistan hatasi', err);
    return res.status(500).json({ error: 'Asistan hatası' });
  }
});

router._sifirla = () => kayitlar.clear();
module.exports = router;
