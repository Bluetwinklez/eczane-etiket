const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const OpenAI = require('openai');
const { asistanEtkinMi, asistanaSor, mesajlariHazirla } = require('../asistan');
const { SAGLAYICILAR, MODEL_BICIMI, anahtarBilgisi, anahtarKaydet, anahtarSil, bicimUygunMu, anahtarIzi, openaiModelSec } = require('../asistanAnahtar');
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
  res.json({ etkin: asistanEtkinMi(), saglayici: anahtarBilgisi().saglayici });
});

// ---- Yapay zeka baglantisi (yalnizca yonetici) ----
const AD = { anthropic: 'Anthropic', openai: 'OpenAI' };
const PANEL = { anthropic: 'Anthropic Console → Billing', openai: 'platform.openai.com → Billing' };
// Iki SDK'nin hata siniflari ayri; ikisini birlikte kontrol et
const turu = (err, sinif) => err instanceof Anthropic[sinif] || err instanceof OpenAI[sinif];
const krediBittiMi = (err) =>
  (err instanceof Anthropic.APIError && /credit balance/i.test(String(err.message))) ||
  (err instanceof OpenAI.APIError && (err.code === 'insufficient_quota' || /insufficient_quota|exceeded your current quota/i.test(String(err.message))));

function baglantiDurumu() {
  const { saglayici, anahtar, kaynak, model } = anahtarBilgisi();
  return { bagli: Boolean(anahtar), saglayici, kaynak, iz: anahtarIzi(anahtar), model, degistirilebilir: kaynak !== 'ortam' && !demoAcikMi() };
}

router.get('/baglanti', requireRole('admin'), (req, res) => {
  res.json(baglantiDurumu());
});

// Varsayilan dogrulayici: saglayicinin ucretsiz model listesi istegi; erisilebilen model kimliklerini doner
async function modelListesi(saglayici, anahtar) {
  if (saglayici === 'openai') {
    const ids = [];
    for await (const m of new OpenAI({ apiKey: anahtar, maxRetries: 1, timeout: 15000 }).models.list()) ids.push(m.id);
    return ids;
  }
  await new Anthropic({ apiKey: anahtar, maxRetries: 1, timeout: 15000 }).models.list({ limit: 1 });
  return [];
}

// Anahtar kaydedilmeden once saglayiciya dogrulatilir; OpenAI'da hesapta erisilebilen model secilir
router.put('/baglanti', requireRole('admin'), async (req, res) => {
  if (demoAcikMi()) return res.status(403).json({ error: 'Demo sunucusunda yapay zeka bağlantısı değiştirilemez.' });
  if (anahtarBilgisi().kaynak === 'ortam') return res.status(409).json({ error: 'Anahtar sunucu ortam değişkeniyle (ANTHROPIC_API_KEY / OPENAI_API_KEY) ayarlı; panelden değiştirilemez.' });
  const saglayici = String((req.body && req.body.saglayici) || 'anthropic');
  if (!SAGLAYICILAR.includes(saglayici)) return res.status(400).json({ error: 'Sağlayıcı Anthropic veya OpenAI olmalı.' });
  const anahtar = String((req.body && req.body.anahtar) || '').trim();
  if (!bicimUygunMu(saglayici, anahtar)) {
    return res.status(400).json({ error: saglayici === 'openai' ? 'Bu bir OpenAI API anahtarına benzemiyor (sk- veya sk-proj- ile başlamalı).' : 'Bu bir Anthropic API anahtarına benzemiyor (sk-ant- ile başlamalı).' });
  }
  const istenenModel = String((req.body && req.body.model) || '').trim();
  if (istenenModel && !MODEL_BICIMI.test(istenenModel)) return res.status(400).json({ error: 'Model adı geçersiz.' });
  const dogrula = req.app.locals.anahtarDogrulayici || modelListesi;
  let modeller;
  try {
    modeller = (await dogrula(saglayici, anahtar)) || [];
  } catch (err) {
    if (turu(err, 'AuthenticationError') || turu(err, 'PermissionDeniedError')) {
      return res.status(400).json({ error: `${AD[saglayici]} bu anahtarı kabul etmedi. Anahtarı yeniden kopyalayın veya yenisini oluşturun.` });
    }
    if (turu(err, 'APIConnectionError')) return res.status(502).json({ error: `${AD[saglayici]} sunucusuna ulaşılamadı; internet bağlantısını kontrol edin. Anahtar kaydedilmedi.` });
    console.error('Anahtar dogrulama hatasi', err.status || '', err.message);
    return res.status(502).json({ error: 'Anahtar doğrulanamadı; biraz sonra tekrar deneyin. Anahtar kaydedilmedi.' });
  }
  let model = null;
  if (saglayici === 'openai') {
    if (istenenModel) {
      if (modeller.length && !modeller.includes(istenenModel)) return res.status(400).json({ error: `Hesabınızda "${istenenModel}" modeli yok.` });
      model = istenenModel;
    } else {
      model = openaiModelSec(modeller);
      if (!model) return res.status(400).json({ error: 'Hesabınızda uygun bir GPT modeli bulunamadı; "Model" alanına kullanmak istediğiniz modelin adını yazın.' });
    }
  }
  anahtarKaydet({ saglayici, anahtar, model });
  res.json(baglantiDurumu());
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
    const saglayici = anahtarBilgisi().saglayici || 'anthropic';
    if (turu(err, 'AuthenticationError') || turu(err, 'PermissionDeniedError')) {
      return res.status(503).json({ error: 'Yapay zeka anahtarı geçersiz. Yöneticiye bildirin.' });
    }
    if (krediBittiMi(err)) return res.status(402).json({ error: `Yapay zeka hesabında kredi kalmadı. Yönetici ${PANEL[saglayici]} bölümünden kredi yüklemeli.` });
    if (turu(err, 'RateLimitError')) return res.status(429).json({ error: 'Yapay zeka şu an yoğun, biraz sonra tekrar deneyin.' });
    if (turu(err, 'APIConnectionError')) return res.status(502).json({ error: 'Yapay zeka servisine bağlanılamadı. İnternet bağlantısını kontrol edin.' });
    if (turu(err, 'APIError')) {
      console.error('Asistan API hatasi', saglayici, err.status, err.requestID || err.request_id || '', err.message);
      return res.status(502).json({ error: 'Yapay zeka şu an yanıt veremiyor.' });
    }
    console.error('Asistan hatasi', err);
    return res.status(500).json({ error: 'Asistan hatası' });
  }
});

router._sifirla = () => kayitlar.clear();
module.exports = router;
