const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const OpenAI = require('openai');
const { asistanEtkinMi, mesajlariHazirla } = require('../asistan');
const { SAGLAYICILAR, MODEL_BICIMI, anahtarBilgisi, anahtarKaydet, anahtarSil, bicimUygunMu, anahtarIzi, openaiModelSec } = require('../asistanAnahtar');
const { requireRole } = require('../auth');
const { demoAcikMi } = require('../demo');
const { baseDb, dbContext } = require('../db');
const { aracAkisiOlustur } = require('../asistan/aracAkisi');
const { etiketKuyrugu, etiketKuyruguTemizle } = require('../asistan/aracKaydi');
const { pencereEtkinMi, pencereyeSor } = require('../asistan/pencere');
const { sinirYaniti } = require('../apiSinirlayici');
const { kapaliKategoriler, izinleriOku, izinleriYaz } = require('../asistan/izinler');

const router = express.Router();
const aracAkislari = new WeakMap();

function istekAkisi(req) {
  const alan = req.session.demoSpace || '';
  const veritabani = alan ? baseDb : dbContext.getStore() || baseDb;
  if (!aracAkislari.has(veritabani)) aracAkislari.set(veritabani, aracAkisiOlustur());
  return { akis: aracAkislari.get(veritabani), baglam: { user: req.user, alan, oturum: req.sessionID, ip: req.ip } };
}

function aracRotasi(islev, json = false) {
  return (req, res, next) => {
    // SameSite oturumuna ek olarak yazan uçlar yalnızca yerel JSON kabul eder.
    if (json && !req.is('application/json')) {
      return res.status(415).json({ error: 'JSON istek gerekli' });
    }
    const origin = req.get('Origin');
    const kaynak = req.get('Sec-Fetch-Site');
    if ((origin && origin !== `${req.protocol}://${req.get('Host')}`) ||
        (kaynak && !['same-origin', 'none'].includes(kaynak))) {
      return res.status(403).json({ error: 'Yalnızca aynı kaynaktan erişilebilir' });
    }
    const { akis, baglam } = istekAkisi(req);
    const bekle = akis.sinirla(baglam);
    if (bekle) return res.set('Retry-After', String(bekle)).status(429).json({ error: 'Çok fazla araç isteği. Biraz sonra tekrar deneyin.' });
    res.set('Cache-Control', 'no-store');
    try {
      return islev(req, res, akis, baglam);
    } catch (err) {
      if ([400, 403, 404, 409].includes(err.status)) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  };
}

function govdeMi(govde, alanlar) {
  return govde && typeof govde === 'object' && !Array.isArray(govde) &&
    Object.keys(govde).length === alanlar.length && alanlar.every((alan) => Object.hasOwn(govde, alan));
}

function izinRotasi(islev, json) {
  return aracRotasi((req, res) => {
    const subeId = req.user.sube_id;
    if (!Number.isSafeInteger(subeId) || subeId <= 0) return res.status(403).json({ error: 'Etkin şube gerekli' });
    if (Object.keys(req.query).length) return res.status(400).json({ error: 'Yalnız etkin şubenin izinleri seçilebilir' });
    return islev(req, res, subeId);
  }, json);
}

router.get('/izinler', requireRole('admin'), izinRotasi((_req, res, subeId) => {
  res.json({ subeId, ...izinleriOku(subeId) });
}));

router.put('/izinler', requireRole('admin'), izinRotasi((req, res, subeId) => {
  if (!govdeMi(req.body, ['surum', 'kapali']) ||
      typeof req.body.surum !== 'string' || !req.body.surum.length || req.body.surum.length > 36) {
    return res.status(400).json({ error: 'Geçersiz asistan izin ayarı' });
  }
  const kapali = kapaliKategoriler(req.body.kapali);
  if (!kapali) return res.status(400).json({ error: 'Geçersiz rol veya araç kategorisi' });
  res.json({ subeId, ...izinleriYaz(subeId, req.body.surum, kapali) });
}, true));

router.get('/araclar', aracRotasi((req, res, akis) => {
  const { q = '' } = req.query;
  if (typeof q !== 'string' || q.length > 120) return res.status(400).json({ error: 'Geçersiz arama' });
  res.json({ araclar: akis.listele(req.user, q, { palet: true }) });
}));

router.post('/calistir', aracRotasi((req, res, akis, baglam) => {
  if (!govdeMi(req.body, ['ad', 'girdi']) || typeof req.body.ad !== 'string' || req.body.ad.length > 80) {
    return res.status(400).json({ error: 'Araç adı ve girdi gerekli' });
  }
  res.json(akis.calistir(baglam, req.body.ad, req.body.girdi));
}, true));

function onayRotasi(islev) {
  return aracRotasi((req, res, akis, baglam) => {
    if (req.get('Origin') !== `${req.protocol}://${req.get('Host')}`) {
      return res.status(403).json({ error: 'Onay aynı kaynaktaki tarayıcı oturumundan verilmelidir' });
    }
    const onayKimligi = req.body?.onayKimligi;
    if (!govdeMi(req.body, ['onayKimligi']) || typeof onayKimligi !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(onayKimligi)) {
      return res.status(400).json({ error: 'Geçersiz onay kimliği' });
    }
    return islev(res, akis, baglam, onayKimligi);
  }, true);
}

router.post('/onayla', onayRotasi((res, akis, baglam, kimlik) => {
  const onay = akis.onayla(baglam, kimlik);
  if (Array.isArray(onay)) {
    return res.json({ durum: 'onaylandı', islemler: onay.map(({ onayKimligi, sayfa }) => ({ onayKimligi, sayfa })) });
  }
  res.json({ sonuc: onay.sonuc, sayfa: onay.sayfa, durum: 'onaylandı' });
}));

router.post('/vazgec', onayRotasi((res, akis, baglam, kimlik) => {
  akis.vazgec(baglam, kimlik);
  res.json({ durum: 'reddedildi' });
}));

router.get('/etiket-kuyrugu', aracRotasi((req, res) => res.json(etiketKuyrugu(req.user))));
router.delete('/etiket-kuyrugu', aracRotasi((req, res) => {
  etiketKuyruguTemizle(req.user);
  res.status(204).end();
}));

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
  if (req.query.pencere === '1') {
    return res.set('Cache-Control', 'no-store').json({ etkin: pencereEtkinMi(), yerel: true, saglayici: 'anthropic' });
  }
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
    console.error('Anahtar dogrulama hatasi');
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
  const pencere = req.body?.pencere === true;
  res.set('Cache-Control', 'no-store');
  if (!pencere && !asistanEtkinMi()) {
    return res.status(503).json({ error: 'Yapay zeka asistanı bu sunucuda kapalı. Yönetici web panelinde Sistem → Yapay Zeka Bağlantısı bölümünden bağlamalı.', kapali: true });
  }
  const mesajlar = mesajlariHazirla(req.body && req.body.mesajlar);
  if (!mesajlar) return res.status(400).json({ error: 'Geçerli bir soru gönderin' });
  const bekle = pencere ? 0 : sinirAsildiMi(req.user.id);
  if (bekle) {
    res.setHeader('Retry-After', String(bekle));
    return res.status(429).json({ error: `Çok fazla soru gönderildi. ${Math.ceil(bekle / 60)} dakika sonra tekrar deneyin.` });
  }
  try {
    const client = req.app.locals.asistanIstemcisi;
    // Eksik, false veya başka pencere değeri de aynı güvenlik sınırından geçer.
    // Eski mobil yanıt sözleşmesi korunur; yazma/onay yolu yalnız pencereye açık.
    const yerel = pencere && (req.body.yerel === true || !pencereEtkinMi());
    const cevap = await pencereyeSor({ ...istekAkisi(req), mesajlar, client, yerel, disKotaAl: res.locals.asistanDisKotasiAl,
      eski: !pencere, onayBaglami: pencere ? req.body.onayBaglami : undefined });
    if (cevap.saglayiciBekleme) {
      return sinirYaniti(res, cevap.saglayiciBekleme, pencere ? { disKotaDoldu: true } : undefined);
    }
    res.json(pencere ? cevap : { yanit: cevap.yanit, urunler: cevap.urunler ?? [] });
  } catch (err) {
    if (err.status === 403 && !turu(err, 'APIError')) return res.status(403).json({ error: 'Asistan oturumunun yetkisi değişti.' });
    if (pencere && (turu(err, 'AuthenticationError') || turu(err, 'PermissionDeniedError') || turu(err, 'APIConnectionError'))) {
      return res.status(503).json({ kapali: true });
    }
    const saglayici = pencere ? 'anthropic' : anahtarBilgisi().saglayici || 'anthropic';
    if (turu(err, 'AuthenticationError') || turu(err, 'PermissionDeniedError')) {
      return res.status(503).json({ error: 'Yapay zeka anahtarı geçersiz. Yöneticiye bildirin.' });
    }
    if (krediBittiMi(err)) return res.status(402).json({ error: `Yapay zeka hesabında kredi kalmadı. Yönetici ${PANEL[saglayici]} bölümünden kredi yüklemeli.` });
    if (turu(err, 'RateLimitError')) return res.status(429).json({ error: 'Yapay zeka şu an yoğun, biraz sonra tekrar deneyin.' });
    if (turu(err, 'APIConnectionError')) return res.status(502).json({ error: 'Yapay zeka servisine bağlanılamadı. İnternet bağlantısını kontrol edin.' });
    if (turu(err, 'APIError')) {
      console.error('Asistan API hatasi');
      return res.status(502).json({ error: 'Yapay zeka şu an yanıt veremiyor.' });
    }
    console.error('Asistan hatasi');
    return res.status(500).json({ error: 'Asistan hatası' });
  }
});

router._sifirla = () => kayitlar.clear();
module.exports = router;
