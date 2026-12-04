const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const { asistanEtkinMi, asistanaSor, mesajlariHazirla } = require('../asistan');
const { anahtarBilgisi, anahtarKaydet, anahtarSil, bicimUygunMu, anahtarIzi } = require('../asistanAnahtar');
const { requireRole } = require('../auth');
const { demoAcikMi } = require('../demo');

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

// ---- Yapay zeka baglantisi (yalnizca yonetici) ----
const krediBittiMi = (err) => err instanceof Anthropic.APIError && /credit balance/i.test(String(err.message));

router.get('/baglanti', requireRole('admin'), (req, res) => {
  const { anahtar, kaynak } = anahtarBilgisi();
  res.json({ bagli: Boolean(anahtar), kaynak, iz: anahtarIzi(anahtar), degistirilebilir: kaynak !== 'ortam' && !demoAcikMi() });
});

// Anahtar kaydedilmeden once Anthropic'e ucretsiz bir istekle (model listesi) dogrulanir
router.put('/baglanti', requireRole('admin'), async (req, res) => {
  if (demoAcikMi()) return res.status(403).json({ error: 'Demo sunucusunda yapay zeka bağlantısı değiştirilemez.' });
  if (anahtarBilgisi().kaynak === 'ortam') return res.status(409).json({ error: 'Anahtar sunucu ortam değişkeniyle (ANTHROPIC_API_KEY) ayarlı; panelden değiştirilemez.' });
  const anahtar = String((req.body && req.body.anahtar) || '').trim();
  if (!bicimUygunMu(anahtar)) return res.status(400).json({ error: 'Bu bir Anthropic API anahtarına benzemiyor (sk-ant- ile başlamalı).' });
  const dogrula = req.app.locals.anahtarDogrulayici || ((a) => new Anthropic({ apiKey: a, maxRetries: 1, timeout: 15000 }).models.list({ limit: 1 }));
  try {
    await dogrula(anahtar);
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      return res.status(400).json({ error: 'Anthropic bu anahtarı kabul etmedi. Anahtarı yeniden kopyalayın veya yenisini oluşturun.' });
    }
    if (err instanceof Anthropic.APIConnectionError) return res.status(502).json({ error: "Anthropic'e ulaşılamadı; internet bağlantısını kontrol edin. Anahtar kaydedilmedi." });
    console.error('Anahtar dogrulama hatasi', err.status || '', err.message);
    return res.status(502).json({ error: 'Anahtar doğrulanamadı; biraz sonra tekrar deneyin. Anahtar kaydedilmedi.' });
  }
  anahtarKaydet(anahtar);
  res.json({ bagli: true, kaynak: 'panel', iz: anahtarIzi(anahtar), degistirilebilir: true });
});

router.delete('/baglanti', requireRole('admin'), (req, res) => {
  if (demoAcikMi()) return res.status(403).json({ error: 'Demo sunucusunda yapay zeka bağlantısı değiştirilemez.' });
  if (anahtarBilgisi().kaynak === 'ortam') return res.status(409).json({ error: 'Anahtar sunucu ortam değişkeniyle ayarlı; panelden kaldırılamaz.' });
  anahtarSil();
  res.status(204).end();
});

router.post('/', async (req, res) => {
  if (!asistanEtkinMi()) {
    return res.status(503).json({ error: 'Yapay zeka asistanı bu sunucuda kapalı. Yönetici web panelinde Sistem → Yapay Zeka Bağlantısı bölümünden bağlamalı.', kapali: true });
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
    if (krediBittiMi(err)) return res.status(402).json({ error: 'Yapay zeka hesabında kredi kalmadı. Yönetici Anthropic Console → Billing bölümünden kredi yüklemeli.' });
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
