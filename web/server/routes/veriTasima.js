// Veri tasima API (yalnizca yonetici): dosyalari analiz et -> tur/sutun eslesmesini onayla -> aktar.
const express = require('express');
const crypto = require('crypto');
const { dosyadanTablolar } = require('../veriOkuyucu');
const V = require('../veriTasima');

const router = express.Router();
// Analiz edilen dosyalar kisa sure bellekte tutulur (kullaniciya ozel)
const oturumlar = new Map();
const OMUR = 60 * 60 * 1000;
function temizle() {
  const simdi = Date.now();
  for (const [k, v] of oturumlar) if (simdi - v.zaman > OMUR) oturumlar.delete(k);
}
function oturumGetir(req, token) {
  const o = oturumlar.get(String(token || ''));
  if (!o || o.kullanici !== req.user.id) return null;
  o.zaman = Date.now();
  return o;
}
const ozet = (t, id) => {
  const tur = V.turTahmin(t.kaynak, t.basliklar);
  return { id, kaynak: t.kaynak, satir_sayisi: t.satirlar.length, basliklar: t.basliklar, ornek: t.satirlar.slice(0, 5), tur, eslestirme: V.eslestir(tur, t.basliklar), oneriler: Object.fromEntries(Object.keys(V.ALANLAR).map((k) => [k, V.eslestir(k, t.basliklar)])) };
};

router.get('/alanlar', (req, res) => res.json({ alanlar: Object.fromEntries(Object.entries(V.ALANLAR).map(([k, v]) => [k, Object.keys(v)])), turler: V.TUR_ADLARI }));

// Dosya yukle (ham govde, ?ad=dosya.xlsx&token=...): ayni token'a birden fazla dosya eklenebilir
router.post('/analiz', express.raw({ type: () => true, limit: '150mb' }), (req, res) => {
  temizle();
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Dosya gönderilmedi' });
  const ad = String(req.query.ad || 'dosya').slice(0, 200);
  let o = req.query.token ? oturumGetir(req, req.query.token) : null;
  if (!o) {
    if (oturumlar.size > 50) return res.status(503).json({ error: 'Sunucu meşgul; biraz sonra deneyin' });
    o = { token: crypto.randomBytes(16).toString('hex'), kullanici: req.user.id, zaman: Date.now(), tablolar: [] };
    oturumlar.set(o.token, o);
  }
  const { tablolar, uyarilar } = dosyadanTablolar(req.body, ad);
  const ilk = o.tablolar.length;
  o.tablolar.push(...tablolar);
  if (o.tablolar.length > 100) o.tablolar.length = 100;
  res.json({ token: o.token, uyarilar, tablolar: o.tablolar.slice(ilk).map((t, i) => ozet(t, ilk + i)) });
});

function istekCoz(req, is) {
  const o = oturumGetir(req, req.body && req.body.token);
  if (!o) return { hata: 'Yüklenen dosyaların süresi doldu; yeniden yükleyin' };
  const t = o.tablolar[Number(is.id)];
  if (!t) return { hata: 'Tablo bulunamadı' };
  if (!V.ALANLAR[is.tur]) return { hata: 'Geçersiz veri türü' };
  const eslestirme = {};
  for (const [i, alan] of Object.entries(is.eslestirme || {})) {
    if (alan && Number(i) < t.basliklar.length && V.ALANLAR[is.tur][alan]) eslestirme[i] = alan;
  }
  const eksik = V.eksikAlan(is.tur, eslestirme);
  if (eksik) return { hata: `${t.kaynak}: ${eksik}` };
  return { t, eslestirme };
}
const secenek = (req, kuru) => ({ subeId: req.user.sube_id, kullaniciId: req.user.id, stokUzerineYaz: req.body.stok_uzerine_yaz !== false, fiyatGuncelle: req.body.fiyat_guncelle !== false, kuru });

// Kuru calistirma: kac kayit eklenecek / guncellenecek
router.post('/onizle', (req, res) => {
  const c = istekCoz(req, req.body || {});
  if (c.hata) return res.status(400).json({ error: c.hata });
  res.json(V.aktar(req.body.tur, c.t, c.eslestirme, secenek(req, true)));
});

router.post('/aktar', (req, res) => {
  const islemler = Array.isArray(req.body && req.body.islemler) ? req.body.islemler : [];
  if (!islemler.length) return res.status(400).json({ error: 'Aktarılacak tablo seçilmedi' });
  const hazir = [];
  for (const is of islemler) {
    const c = istekCoz(req, is);
    if (c.hata) return res.status(400).json({ error: c.hata });
    hazir.push({ ...c, tur: is.tur });
  }
  // Once tedarikci ve musteriler, sonra urunler (bagimsiz; sira yalnizca okunabilirlik icin)
  const sira = { tedarikci: 0, musteri: 1, urun: 2 };
  hazir.sort((a, b) => sira[a.tur] - sira[b.tur]);
  const sonuclar = [];
  for (const h of hazir) {
    try {
      sonuclar.push({ kaynak: h.t.kaynak, tur: h.tur, ...V.aktar(h.tur, h.t, h.eslestirme, secenek(req, false)) });
    } catch (err) {
      console.error('Veri tasima hatasi', h.t.kaynak, err.message);
      sonuclar.push({ kaynak: h.t.kaynak, tur: h.tur, hata: 'Bu tablo aktarılamadı; hiçbir kaydı değiştirilmedi.' });
    }
  }
  res.json({ sonuclar });
});

module.exports = router;
