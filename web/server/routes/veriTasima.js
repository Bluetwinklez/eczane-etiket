// Veri tasima API (yalnizca yonetici): dosyalari analiz et -> tur/sutun eslesmesini onayla -> aktar.
const express = require('express');
const crypto = require('node:crypto');
const { Worker } = require('node:worker_threads');
const path = require('node:path');
const { db } = require('../db');
const { tablolariAktar } = require('../veriTasimaIsi');
const { dosyadanTablolar } = require('../veriOkuyucu');
const V = require('../veriTasima');

const router = express.Router();
// Analiz edilen dosyalar kisa sure bellekte tutulur (kullaniciya ozel)
const oturumlar = new Map();
const aktarimlar = new Map();
const OMUR = 60 * 60 * 1000;
const veritabaniDosyasi = () => db.prepare('PRAGMA database_list').get().file || null;
function temizle() {
  const simdi = Date.now();
  for (const [k, v] of oturumlar) if (simdi - v.zaman > OMUR) oturumlar.delete(k);
  for (const [k, v] of aktarimlar) if (v.durum !== 'suruyor' && simdi - v.zaman > OMUR) aktarimlar.delete(k);
}
function oturumGetir(req, token) {
  const o = oturumlar.get(String(token || ''));
  if (!o || o.kullanici !== req.user.id || o.veritabani !== veritabaniDosyasi()) return null;
  o.zaman = Date.now();
  return o;
}
function ozet(t, id, kullaniciId) {
  const profil = db.prepare(`SELECT ad, tur, eslestirme FROM veri_tasima_profilleri
    WHERE kullanici_id = ? AND baslik_imzasi = ?`).get(kullaniciId, V.baslikImzasi(t.basliklar));
  const tur = profil?.tur || V.turTahmin(t.kaynak, t.basliklar);
  const oneriler = Object.fromEntries(Object.keys(V.ALANLAR).map((k) => [k, V.eslestir(k, t.basliklar)]));
  if (profil) oneriler[tur] = JSON.parse(profil.eslestirme);
  return {
    id, kaynak: t.kaynak, satir_sayisi: t.satirlar.length, basliklar: t.basliklar,
    ornek: t.satirlar.slice(0, 5), tur, eslestirme: oneriler[tur], oneriler, profil_adi: profil?.ad
  };
}

router.get('/alanlar', (req, res) => res.json({ alanlar: Object.fromEntries(Object.entries(V.ALANLAR).map(([k, v]) => [k, Object.keys(v)])), turler: V.TUR_ADLARI }));

// Dosya yukle (ham govde, ?ad=dosya.xlsx&token=...): ayni token'a birden fazla dosya eklenebilir
router.post('/analiz', express.raw({ type: () => true, limit: '150mb' }), (req, res) => {
  temizle();
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Dosya gönderilmedi' });
  const ad = String(req.query.ad || 'dosya').slice(0, 200);
  let o = req.query.token ? oturumGetir(req, req.query.token) : null;
  if (!o) {
    if (oturumlar.size > 50) return res.status(503).json({ error: 'Sunucu meşgul; biraz sonra deneyin' });
    o = { token: crypto.randomBytes(16).toString('hex'), kullanici: req.user.id, veritabani: veritabaniDosyasi(), zaman: Date.now(), tablolar: [] };
    oturumlar.set(o.token, o);
  }
  const { tablolar, uyarilar } = dosyadanTablolar(req.body, ad);
  const ilk = o.tablolar.length;
  o.tablolar.push(...tablolar);
  if (o.tablolar.length > 100) o.tablolar.length = 100;
  res.json({ token: o.token, uyarilar, tablolar: o.tablolar.slice(ilk).map((t, i) => ozet(t, ilk + i, req.user.id)) });
});

function istekCoz(req, is) {
  const o = oturumGetir(req, req.body && req.body.token);
  if (!o) return { hata: 'Yüklenen dosyaların süresi doldu; yeniden yükleyin' };
  const t = o.tablolar[Number(is.id)];
  if (!t) return { hata: 'Tablo bulunamadı' };
  if (!Object.hasOwn(V.ALANLAR, is.tur)) return { hata: 'Geçersiz veri türü' };
  const eslestirme = {};
  const kullanilan = new Set();
  for (const [i, alan] of Object.entries(is.eslestirme || {})) {
    if (!/^(0|[1-9]\d*)$/.test(i) || Number(i) >= t.basliklar.length || !Object.hasOwn(V.ALANLAR[is.tur], alan)) continue;
    if (kullanilan.has(alan)) return { hata: 'Bir alan birden fazla sütuna eşleştirilemez.' };
    kullanilan.add(alan);
    eslestirme[i] = alan;
  }
  const eksik = V.eksikAlan(is.tur, eslestirme);
  if (eksik) return { hata: `${t.kaynak}: ${eksik}` };
  return { t, eslestirme };
}
const secenek = (req, kuru) => ({ subeId: req.user.sube_id, kullaniciId: req.user.id, stokUzerineYaz: req.body.stok_uzerine_yaz !== false, fiyatGuncelle: req.body.fiyat_guncelle !== false, kuru });

router.post('/profil', (req, res) => {
  const c = istekCoz(req, req.body || {});
  if (c.hata) return res.status(400).json({ error: c.hata });
  const ad = String(req.body.ad || '').trim();
  if (!ad || ad.length > 80) return res.status(400).json({ error: 'Profil adı 1–80 karakter olmalı.' });
  db.prepare(`INSERT INTO veri_tasima_profilleri (kullanici_id, baslik_imzasi, ad, tur, eslestirme)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (kullanici_id, baslik_imzasi) DO UPDATE SET
    ad = excluded.ad, tur = excluded.tur, eslestirme = excluded.eslestirme`)
    .run(req.user.id, V.baslikImzasi(c.t.basliklar), ad, req.body.tur, JSON.stringify(c.eslestirme));
  res.json({ ad });
});

// Kuru calistirma: kac kayit eklenecek / guncellenecek
router.post('/onizle', (req, res) => {
  const c = istekCoz(req, req.body || {});
  if (c.hata) return res.status(400).json({ error: c.hata });
  res.json(V.aktar(req.body.tur, c.t, c.eslestirme, secenek(req, true)));
});

function aktarimHazirla(req) {
  const islemler = Array.isArray(req.body && req.body.islemler) ? req.body.islemler : [];
  if (!islemler.length) return { hata: 'Aktarılacak tablo seçilmedi' };
  const hazir = [];
  const idler = new Set();
  for (const is of islemler) {
    if (!is || idler.has(Number(is.id))) return { hata: 'Bir tablo yalnızca bir kez aktarılabilir.' };
    const c = istekCoz(req, is);
    if (c.hata) return c;
    idler.add(Number(is.id));
    hazir.push({ ...c, tur: is.tur });
  }
  const sira = { tedarikci: 0, musteri: 1, urun: 2 };
  hazir.sort((a, b) => sira[a.tur] - sira[b.tur]);
  return { hazir };
}

function surenAktarim(veritabani) {
  return [...aktarimlar.values()].some((is) => is.durum === 'suruyor' && is.veritabani === veritabani);
}

router.post('/aktar', (req, res) => {
  if (surenAktarim(veritabaniDosyasi())) return res.status(409).json({ error: 'Bu veritabanında aktarım sürüyor.' });
  const { hazir, hata } = aktarimHazirla(req);
  if (hata) return res.status(400).json({ error: hata });
  res.json({ sonuclar: tablolariAktar(hazir, secenek(req, false)) });
});

router.post('/aktarim', (req, res) => {
  temizle();
  const veritabani = veritabaniDosyasi();
  const id = String(req.body?.is_id || '');
  if (!/^[a-f0-9]{36}$/.test(id)) return res.status(400).json({ error: 'Aktarım kimliği geçersiz.' });
  const mevcut = aktarimlar.get(id);
  if (mevcut?.veritabani === veritabani && mevcut.kullanici === req.user.id) return res.status(202).json({ id });
  if (mevcut || surenAktarim(veritabani)) return res.status(409).json({ error: 'Bu veritabanında başka bir aktarım sürüyor.' });
  if (aktarimlar.size >= 100) return res.status(503).json({ error: 'Aktarım hizmeti meşgul. Biraz sonra yeniden deneyin.' });
  const { hazir, hata } = aktarimHazirla(req);
  if (hata) return res.status(400).json({ error: hata });
  const secenekler = secenek(req, false);
  const is = {
    kullanici: req.user.id, veritabani, zaman: Date.now(), durum: 'suruyor',
    islenen: 0, toplam: hazir.reduce((n, h) => n + h.t.satirlar.length, 0), sonuclar: []
  };
  aktarimlar.set(id, is);
  if (!veritabani) {
    is.sonuclar = tablolariAktar(hazir, secenekler, (n) => { is.islenen = n; });
    is.durum = 'tamamlandi';
  } else {
    try {
      // Aktarim yazarken normal API okumalarinin kilitlenmemesi icin.
      const { journal_mode } = db.prepare('PRAGMA journal_mode = WAL').get();
      if (journal_mode !== 'wal') throw new Error('WAL etkinleştirilemedi');
      const worker = new Worker(path.join(__dirname, '..', 'veriTasimaIsci.js'), {
        env: { ECZANEM_DB_PATH: ':memory:' }, workerData: { veritabani, hazir, secenekler }
      });
      worker.on('message', (mesaj) => {
        if (mesaj.islenen !== undefined) is.islenen = mesaj.islenen;
        if (mesaj.sonuc) is.sonuclar.push(mesaj.sonuc);
      });
      worker.on('error', () => {}); // Kesintinin durumu exit olayinda kaydedilir.
      worker.on('exit', (kod) => {
        is.durum = kod === 0 ? 'tamamlandi' : 'kesildi';
        is.zaman = Date.now();
      });
    } catch {
      aktarimlar.delete(id);
      return res.status(503).json({ error: 'Aktarım başlatılamadı.' });
    }
  }
  res.status(202).json({ id });
});

router.get('/aktarim/:id', (req, res) => {
  temizle();
  const is = aktarimlar.get(req.params.id);
  if (!is || is.kullanici !== req.user.id || is.veritabani !== veritabaniDosyasi()) {
    return res.status(404).json({ error: 'Aktarım durumu bulunamadı. Tekrar yüklemeden önce mevcut kayıtları kontrol edin.' });
  }
  res.set('Cache-Control', 'no-store').json({ durum: is.durum, islenen: is.islenen, toplam: is.toplam, sonuclar: is.sonuclar });
});

module.exports = router;
