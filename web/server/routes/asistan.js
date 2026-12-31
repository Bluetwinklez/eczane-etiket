const express = require('express');
const { asistanEtkinMi, pencereEtkinMi, mesajlariHazirla, EN_UZUN_METIN } = require('../asistan');
const { anahtarBilgisi, anahtarIzi, eskiDosyaVarMi } = require('../asistanAnahtar');
const { requireRole } = require('../auth');
const { demoAcikMi } = require('../demo');
const { baseDb, dbContext } = require('../db');
const { aracAkisiOlustur } = require('../asistan/aracAkisi');
const { etiketKuyrugu, etiketKuyruguTemizle } = require('../asistan/aracKaydi');
const { sinirYaniti } = require('../apiSinirlayici');
const { kapaliKategoriler, izinleriOku, izinleriYaz, serbestSohbetOku, serbestSohbetYaz, YETKILER, yetkiOku, yetkiYaz } = require('../asistan/izinler');
const { MODULLER } = require('../asistan/moduller');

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
  res.json({ subeId, ...izinleriOku(subeId), moduller: MODULLER.map(([ad, etiket]) => ({ ad, etiket })) });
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

// Serbest sohbet izni: yalnız yönetici, yalnız kendi şubesi. Kapatma bir sonraki adımda geçerlidir (pencere.js denetler).
router.get('/serbest-sohbet', requireRole('admin'), izinRotasi((_req, res, subeId) => {
  res.json({ ...serbestSohbetOku(subeId), anahtarVar: asistanEtkinMi() });
}));
router.put('/serbest-sohbet', requireRole('admin'), izinRotasi((req, res, subeId) => {
  if (!govdeMi(req.body, ['acik']) || typeof req.body.acik !== 'boolean') return res.status(400).json({ error: 'Geçersiz serbest sohbet ayarı' });
  if (req.body.acik && demoAcikMi()) return res.status(403).json({ error: 'Demo sunucusunda serbest sohbet açılamaz.' });
  res.json({ ...serbestSohbetYaz(subeId, req.body.acik, req.user), anahtarVar: asistanEtkinMi() });
}, true));

// Asistanın yetkisi (tam / kucuk / sor): yalnız yönetici, yalnız kendi şubesi.
router.get('/yetki', requireRole('admin'), izinRotasi((_req, res, subeId) => res.json(yetkiOku(subeId))));
router.put('/yetki', requireRole('admin'), izinRotasi((req, res, subeId) => {
  if (!govdeMi(req.body, ['mod']) || !YETKILER.includes(req.body.mod)) return res.status(400).json({ error: 'Geçersiz ayar' });
  if (req.body.mod === 'tam' && demoAcikMi()) return res.status(403).json({ error: 'Demo sunucusunda asistana tam yetki verilemez.' });
  res.json(yetkiYaz(subeId, req.body.mod, req.user));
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
    return res.json({ durum: 'onaylandı', islemler: onay.map(({ onayKimligi, sayfa, islemNo }) => ({ onayKimligi, sayfa, ...(islemNo && { islemNo }) })) });
  }
  res.json({ sonuc: onay.sonuc, sayfa: onay.sayfa, durum: 'onaylandı', ...(onay.islemNo && { islemNo: onay.islemNo }) });
}));

router.post('/vazgec', onayRotasi((res, akis, baglam, kimlik) => {
  akis.vazgec(baglam, kimlik);
  res.json({ durum: 'reddedildi' });
}));

// Geri alma da bir değişikliktir: ters işlemin kartı döner, kullanıcı onaylayınca uygulanır.
router.post('/geri-al', aracRotasi((req, res, akis, baglam) => {
  if (req.get('Origin') !== `${req.protocol}://${req.get('Host')}`) return res.status(403).json({ error: 'İstek aynı kaynaktaki tarayıcı oturumundan gelmelidir' });
  if (!govdeMi(req.body, ['islemNo']) || !Number.isSafeInteger(req.body.islemNo) || req.body.islemNo < 1) return res.status(400).json({ error: 'Geçersiz işlem numarası' });
  res.json({ ...akis.geriAl(baglam, req.body.islemNo, require('../asistan/pencere').kayit), sunucuZamani: Date.now() });
}, true));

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

const serbestAcikMi = (user) => asistanEtkinMi() && serbestSohbetOku(user.sube_id).acik;

router.get('/durum', (req, res) => {
  const serbest = serbestAcikMi(req.user) && { serbest: true };
  if (req.query.pencere === '1') {
    return res.set('Cache-Control', 'no-store').json({ etkin: pencereEtkinMi(), yerel: true, saglayici: 'anthropic', ...serbest });
  }
  res.json({ etkin: asistanEtkinMi(), saglayici: anahtarBilgisi().saglayici, ...serbest });
});

// ---- Yapay zeka baglantisi (yalnizca yonetici) ----
const ANAHTAR_GECERSIZ = 'Yapay zekâ anahtarı kabul edilmedi. Yönetici, Sistem → Yapay zekâ bağlantısı bölümündeki adımlarla anahtarı yenilemeli.';
const PANEL = { anthropic: 'Anthropic Console → Billing', openai: 'platform.openai.com → Billing' };
// Iki SDK'nin hata siniflari ayri; ikisini birlikte kontrol et
const turu = (err, sinif) => err instanceof require('@anthropic-ai/sdk')[sinif] || err instanceof require('openai')[sinif];
const krediBittiMi = (err) =>
  (err instanceof require('@anthropic-ai/sdk').APIError && /credit balance/i.test(String(err.message))) ||
  (err instanceof require('openai').APIError && (err.code === 'insufficient_quota' || /insufficient_quota|exceeded your current quota/i.test(String(err.message))));

function baglantiDurumu() {
  const { saglayici, anahtar, kaynak, model } = anahtarBilgisi();
  return {
    bagli: Boolean(anahtar),
    saglayici,
    kaynak,
    iz: anahtarIzi(anahtar),
    model,
    degistirilebilir: false,
    eskiDosyaVar: eskiDosyaVarMi()
  };
}

router.get('/baglanti', requireRole('admin'), (req, res) => {
  res.set('Cache-Control', 'no-store').json(baglantiDurumu());
});

// Yeni panel anahtar kaydi kapatildi; kalici kaynak yalnizca sunucu ortam degiskenidir.
// Mevcut eski anahtar dosyalari kendiliginden silinmez, gecici olarak salt okunur desteklenir.
router.put('/baglanti', requireRole('admin'), (req, res) => {
  if (demoAcikMi()) return res.status(403).json({ error: 'Demo sunucusunda yapay zeka bağlantısı değiştirilemez.' });
  return res.status(409).json({
    error: 'API anahtarı artık web panelinden kaydedilmez. Sunucu ortam değişkeniyle (ANTHROPIC_API_KEY veya OPENAI_API_KEY) ayarlayın.'
  });
});

router.delete('/baglanti', requireRole('admin'), (req, res) => {
  if (demoAcikMi()) return res.status(403).json({ error: 'Demo sunucusunda yapay zeka bağlantısı değiştirilemez.' });
  return res.status(409).json({
    error: 'API anahtarı panelden kaldırılmaz; mevcut eski dosya kendiliğinden silinmez. Sunucu ortam değişkeniyle yönetin.'
  });
});

router.post('/', async (req, res) => {
  const pencere = req.body?.pencere === true;
  res.set('Cache-Control', 'no-store');
  // Mobil raporlar, eski salt okunur sözleşmeyi ve kullanıcı kotasını korur.
  const mobilYerel = !pencere && req.body?.mobilYerel === true;
  if (!pencere && !mobilYerel && !asistanEtkinMi()) {
    return res.status(503).json({ error: 'Yapay zeka asistanı bu sunucuda kapalı. Sunucu ortam değişkeniyle (ANTHROPIC_API_KEY veya OPENAI_API_KEY) ayarlanmalıdır.', kapali: true });
  }
  const mesajlar = mesajlariHazirla(req.body && req.body.mesajlar);
  if (!mesajlar) return res.status(400).json({ error: 'Geçerli bir soru gönderin' });
  const sonMesaj = req.body.mesajlar.at(-1)?.metin;
  const kesildi = typeof sonMesaj === 'string' && sonMesaj.trim().length > EN_UZUN_METIN;
  const bekle = pencere ? 0 : sinirAsildiMi(req.user.id);
  if (bekle) {
    res.setHeader('Retry-After', String(bekle));
    return res.status(429).json({ error: `Çok fazla soru gönderildi. ${Math.ceil(bekle / 60)} dakika sonra tekrar deneyin.` });
  }
  // Açık yerel istek ve serbest sohbeti bilmeyen eski telefon sürümü izin açıkken de dışarı çıkmaz.
  const serbest = (pencere ? req.body.yerel !== true : mobilYerel && req.body.serbest === true) && serbestAcikMi(req.user);
  try {
    const { pencereyeSor } = require('../asistan/pencere');
    const client = req.app.locals.asistanIstemcisi;
    // Eksik, false veya başka pencere değeri de aynı güvenlik sınırından geçer.
    // Eski mobil yanıt sözleşmesi korunur; yazma/onay yolu yalnız pencereye açık.
    const yerel = mobilYerel || (pencere && (req.body.yerel === true || !pencereEtkinMi()));
    // Kartı gösterebilen yeni telefon sürümü bunu söyler; eskisi salt okunur kalır.
    const onayDestekli = mobilYerel && req.body.onayDestekli === true;
    const sor = (ek) => pencereyeSor({ ...istekAkisi(req), mesajlar, client, disKotaAl: res.locals.asistanDisKotasiAl,
      eski: !pencere, onayDestekli, onayBaglami: pencere || onayDestekli ? req.body.onayBaglami : undefined, ...ek });
    const cevap = await sor({ yerel, serbest }).catch(async (err) => {
      // Anahtar kabul edilmedi: sohbet tümden susmaz, bu bilgisayarın yanıtı nedeniyle birlikte verilir
      if (!serbest || !turu(err, 'AuthenticationError')) throw err;
      const yedek = await sor({ yerel: true, serbest: false });
      delete yedek.ipucu;
      yedek.yanit = `${ANAHTAR_GECERSIZ} Şimdilik bu bilgisayar yanıtlıyor.\n${yedek.yanit}`;
      return yedek;
    });
    if (cevap.saglayiciBekleme) {
      return sinirYaniti(res, cevap.saglayiciBekleme, pencere ? { disKotaDoldu: true } : undefined);
    }
    if (kesildi) cevap.yanit += `\nMesajınız uzun olduğu için yalnız ilk ${EN_UZUN_METIN} karakteri okundu.`;
    res.json(pencere ? cevap : {
      yanit: cevap.yanit, urunler: cevap.urunler ?? [],
      ...(mobilYerel && cevap.rapor && { rapor: cevap.rapor }),
      ...(mobilYerel && cevap.netlestir && { netlestir: true }),
      ...(mobilYerel && { kaynak: cevap.kaynak }),
      ...(mobilYerel && Object.fromEntries(['secenekler', 'sayfa', 'uyari', ...(onayDestekli ? ['onaylar', 'grupKimligi', 'sunucuZamani', 'redler', 'tamamlananlar', 'kartlarKapandi'] : [])].filter((k) => cevap[k]).map((k) => [k, cevap[k]])))
    });
  } catch (err) {
    if (err.status === 403 && !turu(err, 'APIError')) return res.status(403).json({ error: 'Asistan oturumunun yetkisi değişti.' });
    if (pencere && !serbest && (turu(err, 'AuthenticationError') || turu(err, 'PermissionDeniedError') || turu(err, 'APIConnectionError'))) {
      return res.status(503).json({ kapali: true });
    }
    const saglayici = pencere && !serbest ? 'anthropic' : anahtarBilgisi().saglayici || 'anthropic';
    if (turu(err, 'AuthenticationError')) return res.status(503).json({ error: ANAHTAR_GECERSIZ });
    if (turu(err, 'PermissionDeniedError')) return res.status(503).json({ error: 'Yapay zekâ anahtarının bu işe yetkisi yok. Yönetici anahtarın yetkilerini kontrol etmeli.' });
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
