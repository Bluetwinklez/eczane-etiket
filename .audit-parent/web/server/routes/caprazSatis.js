// Capraz satis: recete ya da recetesiz musteri icin katalogdan oneri; kurallar eczacinin duzenlemesine acik.
// Sonuclar karar destegidir; hazir kurallar dogrulanmamistir.
const express = require('express');
const { db } = require('../db');
const { requireRole } = require('../auth');
const CS = require('../caprazSatis');
const { SIKAYETLER, KRONIKLER, YAS_GRUPLARI, TETIK_TURLERI } = require('../caprazSatisVeri');

const router = express.Router();
const yonetici = requireRole('admin', 'eczaci');
const ICD = /^[A-Z][0-9]{2}(\.[0-9]{1,2})?$/;

class Hata extends Error {}
const hata = (m) => {
  throw new Hata(m);
};
const yakala = (fn) => (req, res, next) => {
  try {
    return fn(req, res, next);
  } catch (err) {
    if (err instanceof Hata) return res.status(400).json({ error: err.message });
    return next(err);
  }
};

function metinListesi(v, ad, { sinir = 20, uzunluk = 200, izinli = null } = {}) {
  if (v == null || v === '') return [];
  if (!Array.isArray(v)) hata(`${ad} liste olmalı`);
  if (v.length > sinir) hata(`${ad} en fazla ${sinir} öğe olabilir`);
  const sonuc = [];
  for (const x of v) {
    if (typeof x !== 'string' || !x.trim() || x.length > uzunluk) hata(`${ad} geçersiz`);
    if (izinli && !Object.hasOwn(izinli, x)) hata(`${ad}: "${x.slice(0, 30)}" tanınmıyor`);
    if (!sonuc.includes(x.trim())) sonuc.push(x.trim());
  }
  return sonuc;
}

router.get('/secenekler', (req, res) => res.json({ sikayetler: SIKAYETLER, kronikler: KRONIKLER, yas_gruplari: YAS_GRUPLARI, tetik_turleri: TETIK_TURLERI }));

router.post(
  '/oneri',
  yakala((req, res) => {
    const b = req.body;
    if (!b || typeof b !== 'object' || Array.isArray(b)) hata('Geçersiz istek');
    const tanilar = metinListesi(b.tanilar, 'Tanılar', { uzunluk: 10 }).map((t) => t.toUpperCase());
    for (const t of tanilar) if (!ICD.test(t)) hata(`"${t}" geçerli bir ICD-10 kodu değil`);
    const ilacIdler = b.ilac_idler == null ? [] : b.ilac_idler;
    if (!Array.isArray(ilacIdler) || ilacIdler.length > 30 || !ilacIdler.every((x) => Number.isSafeInteger(x) && x > 0)) hata('İlaç listesi geçersiz');
    // Recetedeki ilaclarin etken maddeleri katalogdan alinir; elle yazilanlar da eklenir
    const etkenler = metinListesi(b.etkenler, 'Etken maddeler');
    for (const id of ilacIdler) {
      const r = db.prepare('SELECT etken_madde FROM ilaclar WHERE id = ?').get(id);
      if (r && r.etken_madde && !etkenler.includes(r.etken_madde)) etkenler.push(r.etken_madde);
    }
    if (b.yas_grubu != null && b.yas_grubu !== '' && (typeof b.yas_grubu !== 'string' || !Object.hasOwn(YAS_GRUPLARI, b.yas_grubu))) hata('Yaş grubu geçersiz');
    if (b.cinsiyet != null && b.cinsiyet !== '' && b.cinsiyet !== 'K' && b.cinsiyet !== 'E') hata('Cinsiyet K ya da E olmalı');
    const g = {
      tanilar,
      etkenler,
      ilac_idler: ilacIdler,
      sikayetler: metinListesi(b.sikayetler, 'Şikâyetler', { izinli: SIKAYETLER }),
      kronikler: metinListesi(b.kronikler, 'Kronik hastalıklar', { izinli: KRONIKLER }),
      yas_grubu: b.yas_grubu || null,
      cinsiyet: b.cinsiyet || null
    };
    res.json(CS.oneriler(req.user.sube_id, g));
  })
);

// ---- Kurallar ----
const kuralGetir = (id) => db.prepare('SELECT k.*, COALESCE(u.ad_soyad, u.kullanici_adi) AS guncelleyen FROM capraz_satis_kurallari k LEFT JOIN kullanicilar u ON u.id = k.guncelleyen_id WHERE k.id = ?').get(id);

function kuralCoz(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) hata('Geçersiz istek');
  if (b.tur !== 'oneri' && b.tur !== 'kacinma') hata('Tür oneri ya da kacinma olmalı');
  if (typeof b.tetik_tur !== 'string' || !Object.hasOwn(TETIK_TURLERI, b.tetik_tur)) hata('Tetik türü geçersiz');
  const yazi = (v, ad, sinir, zorunlu) => {
    if (v == null || v === '') {
      if (zorunlu) hata(`${ad} zorunludur`);
      return null;
    }
    if (typeof v !== 'string') hata(`${ad} yazı olmalı`);
    if (!v.trim() && zorunlu) hata(`${ad} zorunludur`);
    if (v.length > sinir) hata(`${ad} en fazla ${sinir} karakter olabilir`);
    return v.trim() || null;
  };
  const tetik = yazi(b.tetik, 'Tetik', 500, true);
  const tetikler = CS.liste(tetik);
  if (b.tetik_tur === 'sikayet') for (const t of tetikler) if (!Object.hasOwn(SIKAYETLER, t)) hata(`Şikâyet "${t.slice(0, 30)}" tanınmıyor`);
  if (b.tetik_tur === 'kronik') for (const t of tetikler) if (!Object.hasOwn(KRONIKLER, t)) hata(`Kronik hastalık "${t.slice(0, 30)}" tanınmıyor`);
  if (b.tetik_tur === 'tani') for (const t of tetikler) if (!/^[A-Za-z][0-9]{0,2}(\.[0-9]{1,2})?$/.test(t)) hata(`"${t.slice(0, 20)}" geçerli bir ICD-10 başlangıcı değil`);
  const urunAnahtar = yazi(b.urun_anahtar, 'Ürün anahtar kelimeleri', 500, true);
  if (!CS.liste(urunAnahtar).some((x) => x.length >= 3)) hata('En az 3 harfli bir ürün anahtar kelimesi yazın');
  const yaslar = yazi(b.yas_gruplari, 'Yaş grupları', 100, false);
  for (const y of CS.liste(yaslar)) if (!Object.hasOwn(YAS_GRUPLARI, y)) hata(`Yaş grubu "${y.slice(0, 20)}" tanınmıyor`);
  if (b.cinsiyet != null && b.cinsiyet !== '' && b.cinsiyet !== 'K' && b.cinsiyet !== 'E') hata('Cinsiyet K, E ya da boş olmalı');
  for (const a of ['aktif', 'dogrulandi']) if (b[a] != null && typeof b[a] !== 'boolean') hata(`${a === 'aktif' ? 'Açık/kapalı' : 'Doğrulandı'} bilgisi evet/hayır olmalı`);
  return {
    tur: b.tur,
    tetik_tur: b.tetik_tur,
    tetik: b.tetik_tur === 'tani' ? tetikler.map((x) => x.toUpperCase()).join(', ') : tetik,
    urun_anahtar: urunAnahtar,
    gerekce: yazi(b.gerekce, 'Gerekçe', 500, true),
    yas_gruplari: yaslar,
    cinsiyet: b.cinsiyet || null,
    aktif: b.aktif === false ? 0 : 1,
    dogrulandi: b.dogrulandi === true ? 1 : 0
  };
}

router.get('/kurallar', (req, res) => {
  res.json(db.prepare('SELECT k.*, COALESCE(u.ad_soyad, u.kullanici_adi) AS guncelleyen FROM capraz_satis_kurallari k LEFT JOIN kullanicilar u ON u.id = k.guncelleyen_id ORDER BY k.tur, k.tetik_tur, k.id').all());
});

router.post(
  '/kurallar',
  yonetici,
  yakala((req, res) => {
    const k = kuralCoz(req.body);
    const id = db
      .prepare(
        `INSERT INTO capraz_satis_kurallari (tur, tetik_tur, tetik, urun_anahtar, gerekce, yas_gruplari, cinsiyet, aktif, dogrulandi, kaynak, guncelleyen_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'eczaci', ?)`
      )
      .run(k.tur, k.tetik_tur, k.tetik, k.urun_anahtar, k.gerekce, k.yas_gruplari, k.cinsiyet, k.aktif, k.dogrulandi, req.user.id).lastInsertRowid;
    res.status(201).json(kuralGetir(id));
  })
);

router.put(
  '/kurallar/:id',
  yonetici,
  yakala((req, res) => {
    const id = Number(req.params.id);
    const eski = Number.isSafeInteger(id) ? kuralGetir(id) : null;
    if (!eski) return res.status(404).json({ error: 'Kural bulunamadı' });
    const b = req.body || {};
    // Yalnizca ac/kapa istegi: diger alanlara dokunulmaz
    if (b && typeof b === 'object' && Object.keys(b).length === 1 && Object.hasOwn(b, 'aktif')) {
      if (typeof b.aktif !== 'boolean') hata('Açık/kapalı bilgisi evet/hayır olmalı');
      db.prepare("UPDATE capraz_satis_kurallari SET aktif = ?, guncelleyen_id = ?, guncelleme = datetime('now') WHERE id = ?").run(b.aktif ? 1 : 0, req.user.id, id);
    } else {
      const k = kuralCoz(b);
      db.prepare(
        `UPDATE capraz_satis_kurallari SET tur = ?, tetik_tur = ?, tetik = ?, urun_anahtar = ?, gerekce = ?, yas_gruplari = ?, cinsiyet = ?, aktif = ?, dogrulandi = ?,
         guncelleyen_id = ?, guncelleme = datetime('now') WHERE id = ?`
      ).run(k.tur, k.tetik_tur, k.tetik, k.urun_anahtar, k.gerekce, k.yas_gruplari, k.cinsiyet, k.aktif, k.dogrulandi, req.user.id, id);
    }
    res.json(kuralGetir(id));
  })
);

router.delete('/kurallar/:id', yonetici, (req, res) => {
  const id = Number(req.params.id);
  const k = Number.isSafeInteger(id) ? kuralGetir(id) : null;
  if (!k) return res.status(404).json({ error: 'Kural bulunamadı' });
  if (k.kaynak === 'baslangic') return res.status(409).json({ error: 'Hazır gelen kural silinemez; kapatabilir ya da düzeltebilirsiniz' });
  db.prepare('DELETE FROM capraz_satis_kurallari WHERE id = ?').run(id);
  res.status(204).end();
});

module.exports = router;
