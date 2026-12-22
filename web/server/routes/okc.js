const express = require('express');
const { randomUUID } = require('node:crypto');
const { db, ayarOku, ayarYaz } = require('../db');
const { requireRole } = require('../auth');
const { subeErisimi } = require('../subeErisim');
const { ayarlar, satirlariHesapla } = require('../eArsiv');
const { testAdaptoru } = require('../okc/testAdaptoru');

const router = express.Router();
const ORTAM = Object.freeze({});
const KIMLIK = /^[A-Za-z0-9._:-]{1,80}$/;
const para = (t) => Math.round(t * 100);

const servisler = (req) => process.env.ECZAM_DEMO === '1' ? {} : { ...ORTAM, ...(process.env.NODE_ENV === 'test' ? req.app.locals.okcTestAdaptorlari : {}) };
const ayarAnahtari = (sube) => 'okc:' + sube;
// Bozuk kayitta OKC kapali sayilir (program cokmez, yanlis cihaza fis gitmez)
const ayar = (sube) => {
  const a = require('../ayarJson').nesneOku(ayarOku(ayarAnahtari(sube)));
  return ['kapali', 'deneme', 'canli'].includes(a.mod) ? a : { mod: 'kapali' };
};
const islemOku = (id) => db.prepare('SELECT * FROM okc_islemleri WHERE satis_id = ?').get(id);
const izinli = (req, a) => process.env.ECZAM_DEMO !== '1' && Object.hasOwn(servisler(req), a.servis);

router.get('/ayar', (req, res) => {
  const kayit = ayar(req.user.sube_id);
  const liste = Object.keys(servisler(req));
  const etkin = kayit.mod === 'canli' && !izinli(req, kayit) ? { mod: 'kapali' } : kayit;
  res.json({ ...etkin, servisler: liste, canli_destekleniyor: liste.length > 0,
    canli_mesaj: liste.length ? '' : 'Canlı ÖKC bağlantısı henüz desteklenmiyor' });
});
router.put('/ayar', requireRole('admin'), (req, res) => {
  const { mod, terminal, servis } = req.body;
  if (!['kapali', 'deneme', 'canli'].includes(mod)) return res.status(400).json({ error: 'Geçersiz ÖKC modu' });
  if (mod === 'canli' && !Object.keys(servisler(req)).length) return res.status(400).json({ error: 'Canlı ÖKC bağlantısı henüz desteklenmiyor' });
  if (mod === 'canli' && (!KIMLIK.test(String(terminal || '')) || !izinli(req, { servis }))) {
    return res.status(400).json({ error: 'Doğrulanmış ÖKC cihaz adaptörü ve terminal kimliği gerekli' });
  }
  const a = { mod, terminal: mod === 'canli' ? String(terminal) : 'DEMO', servis: mod === 'canli' ? servis : null };
  ayarYaz(ayarAnahtari(req.user.sube_id), JSON.stringify(a));
  res.json(a);
});

router.param('satisId', (req, res, next, id) => {
  const satis = db.prepare('SELECT id, sube_id, toplam_tutar, odeme_tipi, sgk_recete, okc_fis_no, iptal_tarihi, COALESCE(hediye_ceki_tutari, 0) AS hediye_ceki_tutari, COALESCE(sigorta_tutari, 0) AS sigorta_tutari FROM satislar WHERE id = ?').get(id);
  if (!subeErisimi(req, satis)) return res.status(404).json({ error: 'Satış bulunamadı' });
  req.okcSatis = satis;
  next();
});

function istekHazirla(s, terminal, anahtar) {
  const kalemler = db.prepare(`SELECT k.*, i.urun_tipi FROM satis_kalemleri k LEFT JOIN ilaclar i ON i.id = k.ilac_id
    WHERE k.satis_id = ? ORDER BY k.id`).all(s.id);
  const cek = s.hediye_ceki_tutari || 0;
  const sig = s.sigorta_tutari || 0;
  const odemeListesi = [
    ...(s.odeme_tipi === 'karma' ? db.prepare('SELECT odeme_tipi, tutar FROM satis_odemeleri WHERE satis_id = ? ORDER BY id')
      .all(s.id) : [{ odeme_tipi: s.odeme_tipi, tutar: Math.round((s.toplam_tutar - cek - sig) * 100) / 100 }]),
    ...(cek > 0 ? [{ odeme_tipi: 'hediye_ceki', tutar: cek }] : []),
    ...(sig > 0 ? [{ odeme_tipi: 'ozel_sigorta', tutar: sig }] : [])
  ].filter((o) => o.tutar > 0);
  const mali = satirlariHesapla(kalemler, s.toplam_tutar, ayarlar().kdv);
  return {
    terminal, islemId: anahtar, toplamKurus: para(s.toplam_tutar),
    kalemler: mali.map((k, i) => ({ urunKodu: String(kalemler[i].ilac_id || kalemler[i].id), adet: k.adet,
      tutarKurus: para(k.toplam), kdvBazPuan: para(k.kdv_orani) })),
    odemeler: odemeListesi.map((o) => ({ tur: ['nakit', 'hediye_ceki', 'ozel_sigorta'].includes(o.odeme_tipi) ? o.odeme_tipi : 'kart', tutarKurus: para(o.tutar) }))
  };
}

async function adaptoreSor(islem, fn) {
  try { return await fn(AbortSignal.timeout(15000), islem); }
  catch { return { durum: 'belirsiz' }; }
}

function yanitiYaz(islem, yanit) {
  const fisNo = typeof yanit?.fisNo === 'string' && yanit.fisNo.trim() && yanit.fisNo.length <= 80 ? yanit.fisNo.trim() : null;
  const eslesiyor = yanit?.terminal === islem.terminal && yanit?.islemId === islem.anahtar && yanit?.test !== true;
  const onay = eslesiyor && yanit.durum === 'onaylandi' && fisNo && yanit.toplamKurus === islem.toplam_kurus;
  const durum = onay ? 'onaylandi' : eslesiyor && yanit.durum === 'reddedildi' ? 'reddedildi' : 'belirsiz';
  db.exec('BEGIN IMMEDIATE');
  try {
    const guncel = islemOku(islem.satis_id);
    if (['gonderiliyor', 'belirsiz'].includes(guncel.durum)) {
      db.prepare('UPDATE okc_islemleri SET durum = ?, fis_no = ? WHERE id = ?').run(durum, onay ? fisNo : null, islem.id);
      if (onay) db.prepare('UPDATE satislar SET okc_fis_no = ? WHERE id = ? AND sube_id = ?').run(fisNo, islem.satis_id, islem.sube_id);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return islemOku(islem.satis_id);
}

router.get('/satis/:satisId', (req, res) => res.json(islemOku(req.okcSatis.id) || { durum: 'hazir' }));

router.post('/satis/:satisId/gonder', async (req, res) => {
  const s = req.okcSatis;
  const eski = islemOku(s.id);
  if (eski) return res.json(eski);
  if (s.iptal_tarihi) return res.status(409).json({ error: 'İptal edilmiş satış yazarkasaya gönderilemez' });
  const a = ayar(s.sube_id);
  if (a.mod === 'kapali') return res.status(409).json({ error: 'ÖKC bağlantısı kapalı' });
  if (s.sgk_recete || !['nakit', 'kredi_karti', 'karma'].includes(s.odeme_tipi) || para(s.toplam_tutar) <= 0) {
    return res.status(400).json({ error: 'Bu satış türü ÖKC işlemi için uygun değil' });
  }
  const anahtar = String(req.get('Idempotency-Key') || randomUUID());
  if (!KIMLIK.test(anahtar)) return res.status(400).json({ error: 'Geçersiz ÖKC işlem anahtarı' });
  const istek = istekHazirla(s, a.terminal, anahtar);
  if (a.mod === 'deneme') return res.json({ ...(await testAdaptoru().satisGonder(istek)), onizleme: true });
  if (!izinli(req, a)) return res.status(409).json({ error: 'Onaylı ÖKC bağlantısı hazır değil' });
  // Cihaza istekten once kalici rezervasyon; sonuc bilinmiyorsa bu satis ikinci kez gonderilmez.
  const r = db.prepare(`INSERT INTO okc_islemleri (sube_id, satis_id, anahtar, terminal, servis, toplam_kurus, durum)
    VALUES (?, ?, ?, ?, ?, ?, 'gonderiliyor') ON CONFLICT DO NOTHING`).run(s.sube_id, s.id, anahtar, a.terminal, a.servis, istek.toplamKurus);
  if (!r.changes) {
    const islem = islemOku(s.id);
    return islem ? res.json(islem) : res.status(409).json({ error: 'ÖKC işlem anahtarı başka bir satışa ait' });
  }
  const islem = islemOku(s.id);
  const adaptor = servisler(req)[a.servis];
  const yanit = await adaptoreSor(islem, (signal) => adaptor.satisGonder(istek, { signal }));
  res.status(201).json(yanitiYaz(islem, yanit));
});

router.post('/satis/:satisId/sorgula', async (req, res) => {
  const islem = islemOku(req.okcSatis.id);
  if (!islem) return res.status(404).json({ error: 'ÖKC işlemi bulunamadı' });
  if (['onaylandi', 'reddedildi'].includes(islem.durum)) return res.json(islem);
  const a = ayar(islem.sube_id);
  if (a.mod !== 'canli' || a.servis !== islem.servis || a.terminal !== islem.terminal || !izinli(req, a)) {
    return res.status(409).json({ error: 'Sonucu sorgulamak için işlemin gönderildiği terminali bağlayın' });
  }
  const adaptor = servisler(req)[islem.servis];
  const yanit = await adaptoreSor(islem, (signal) => adaptor.durumSorgula(islem.terminal, islem.anahtar, { signal }));
  res.json(yanitiYaz(islem, yanit));
});

module.exports = router;
