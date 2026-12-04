const express = require('express');
const { db } = require('../db');
const { partileriEsitle } = require('../partiler');
const { TABLO_SIRASI, yedekVerisi, otomatikYedekAl, otomatikYedekleriListele, yedekDosyaYolu } = require('../yedek');
const B = require('../bulutYedek');
const path = require('path');
const fs = require('fs');

const router = express.Router();



router.get('/export', (req, res) => {
  const dosyaAdi = `eczanem-yedek-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="${dosyaAdi}"`);
  res.json(yedekVerisi());
});

// Otomatik (zamanlanmis) yedekler: listeleme, hemen alma, indirme
router.get('/otomatik', (req, res) => {
  res.json(otomatikYedekleriListele());
});

router.post('/otomatik/simdi', (req, res) => {
  res.status(201).json(otomatikYedekAl({ zorla: true }));
});

router.get('/otomatik/:dosya', (req, res) => {
  const yol = yedekDosyaYolu(req.params.dosya);
  if (!yol) return res.status(404).json({ error: 'Yedek bulunamadı' });
  res.download(yol, req.params.dosya);
});

// Her kurulumda dolu olan cekirdek tablolar: bunlar yoksa dosya bu programin yedegi degildir.
const ZORUNLU_TABLOLAR = ['subeler', 'kullanicilar', 'ilaclar'];
class YedekHatasi extends Error {}

// Yedegi mevcut veriye DOKUNMADAN dogrular. Hata varsa YedekHatasi firlatir.
function yedekDogrula(tablolar) {
  if (!tablolar || typeof tablolar !== 'object' || Array.isArray(tablolar)) throw new YedekHatasi('Geçersiz yedek dosyası');
  for (const t of ZORUNLU_TABLOLAR) {
    if (!Array.isArray(tablolar[t]) || tablolar[t].length === 0) throw new YedekHatasi(`Yedekte "${t}" tablosu eksik veya boş; bu dosya geri yüklenemez.`);
  }
  const yonetici = tablolar.kullanicilar.some((k) => k && k.rol === 'admin' && Number(k.aktif ?? 1) === 1);
  if (!yonetici) throw new YedekHatasi('Yedekte aktif yönetici hesabı yok; geri yüklenirse kimse giriş yapamaz.');
  const bilinmeyen = Object.keys(tablolar).filter((t) => !TABLO_SIRASI.includes(t));
  const eksik = TABLO_SIRASI.filter((t) => !(t in tablolar));
  const kolonlar = {};
  for (const tablo of TABLO_SIRASI) {
    if (!(tablo in tablolar)) continue;
    const satirlar = tablolar[tablo];
    if (!Array.isArray(satirlar)) throw new YedekHatasi(`"${tablo}" tablosu bozuk (liste değil).`);
    const gecerli = new Set(db.prepare(`PRAGMA table_info(${tablo})`).all().map((k) => k.name));
    const kullanilan = new Set();
    for (const satir of satirlar) {
      if (!satir || typeof satir !== 'object' || Array.isArray(satir)) throw new YedekHatasi(`"${tablo}" tablosunda bozuk satır var.`);
      for (const k of Object.keys(satir)) {
        // Kolon adlari SQL'e yazildigi icin yalnizca gercek kolonlar kabul edilir
        if (!gecerli.has(k)) throw new YedekHatasi(`"${tablo}" tablosunda bilinmeyen kolon: ${k}`);
        kullanilan.add(k);
      }
    }
    kolonlar[tablo] = [...kullanilan];
  }
  return { eksik, bilinmeyen, kolonlar };
}

function geriYukle(tablolar) {
  const { eksik, bilinmeyen, kolonlar } = yedekDogrula(tablolar);
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN');
  try {
    for (const tablo of [...TABLO_SIRASI].reverse()) {
      db.exec(`DELETE FROM ${tablo}`);
    }

    let satirSayisi = 0;
    for (const tablo of TABLO_SIRASI) {
      const satirlar = tablolar[tablo];
      if (!Array.isArray(satirlar) || satirlar.length === 0) continue;
      const k = kolonlar[tablo];
      const insert = db.prepare(`INSERT INTO ${tablo} (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`);
      for (const satir of satirlar) {
        insert.run(...k.map((ad) => (satir[ad] === undefined ? null : satir[ad])));
        satirSayisi++;
      }
    }

    // Parti icermeyen eski yedeklerde stoklar acilis partisine donusturulur
    partileriEsitle();
    // Iliski butunlugu: kirik baglanti varsa hicbir sey degismeden geri alinir
    const kirik = db.prepare('PRAGMA foreign_key_check').all();
    if (kirik.length) {
      const ornek = [...new Set(kirik.map((r) => `${r.table} → ${r.parent}`))].slice(0, 3).join(', ');
      throw new YedekHatasi(`Yedekte ${kirik.length} kırık kayıt bağlantısı var (${ornek}). Mevcut veri değiştirilmedi.`);
    }
    db.exec('COMMIT');
    db.exec('PRAGMA foreign_keys = ON');
    return { satir_sayisi: satirSayisi, eksik_tablolar: eksik, yok_sayilan_tablolar: bilinmeyen };
  } catch (err) {
    db.exec('ROLLBACK');
    db.exec('PRAGMA foreign_keys = ON');
    throw err;
  }
}

// Dogrulama -> guvenlik yedegi -> geri yukleme. Dogrulama hatasinda hicbir sey degismez.
function geriYukleVeYanitla(res, tablolar, ek = {}) {
  try {
    yedekDogrula(tablolar);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  let guvenlik = null;
  try {
    guvenlik = otomatikYedekAl({ zorla: true }).dosya;
  } catch (err) {
    return res.status(500).json({ error: 'Geri yüklemeden önce mevcut verinin güvenlik yedeği alınamadı: ' + err.message });
  }
  try {
    const sonuc = geriYukle(tablolar);
    res.json({ ok: true, mesaj: 'Yedek basariyla geri yuklendi', guvenlik_yedegi: guvenlik, ...sonuc, ...ek });
  } catch (err) {
    if (err instanceof YedekHatasi) return res.status(400).json({ error: err.message, guvenlik_yedegi: guvenlik });
    res.status(500).json({ error: 'Yedek geri yüklenemedi: ' + err.message, guvenlik_yedegi: guvenlik });
  }
}

router.post('/import', (req, res) => {
  const { tablolar } = req.body || {};
  geriYukleVeYanitla(res, tablolar);
});

// Dosyayla geri yukleme: duz JSON, .json.gz ya da sifreli .eczam (sifre X-Yedek-Sifre basliginda)
router.post('/import-dosya', express.raw({ type: 'application/octet-stream', limit: '300mb' }), (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Dosya gönderilmedi' });
  let veri;
  try {
    veri = JSON.parse(B.yedegiAc(req.body, req.get('x-yedek-sifre') ? decodeURIComponent(req.get('x-yedek-sifre')) : ''));
  } catch (err) {
    return res.status(400).json({ error: err.kullanici ? err.message : 'Geçersiz yedek dosyası' });
  }
  if (!veri || typeof veri.tablolar !== 'object') return res.status(400).json({ error: 'Geçersiz yedek dosyası' });
  geriYukleVeYanitla(res, veri.tablolar, { olusturma_tarihi: veri.olusturma_tarihi || null });
});

// Bulut yedegi (esitleme klasoru) ayarlari
router.get('/bulut', (req, res) => {
  const a = B.ayarlar();
  res.json({ ...B.disaAcik(a), adaylar: B.klasorAdaylari(), dosyalar: B.bulutYedekleri(a.klasor).slice(0, 10) });
});

router.put('/bulut', (req, res) => {
  const b = req.body || {};
  const yeni = {};
  if ('klasor' in b) {
    const k = String(b.klasor || '').trim();
    if (k && !path.isAbsolute(k)) return res.status(400).json({ error: 'Klasör tam yol olmalı (örn. C:\\Users\\Ad\\OneDrive\\Eczam Yedekleri)' });
    if (k) {
      try {
        fs.mkdirSync(k, { recursive: true });
        const deneme = path.join(k, '.eczam-yazma-denemesi');
        fs.writeFileSync(deneme, 'ok');
        fs.unlinkSync(deneme);
      } catch (err) {
        return res.status(400).json({ error: 'Klasöre yazılamıyor: ' + err.message });
      }
    }
    yeni.klasor = k;
  }
  if (b.sifre_kaldir) yeni.sifre = '';
  else if (b.sifre) {
    if (String(b.sifre).length < 8) return res.status(400).json({ error: 'Yedek şifresi en az 8 karakter olmalı' });
    yeni.sifre = String(b.sifre);
  }
  if ('sakla' in b) {
    const n = Number(b.sakla);
    if (!Number.isInteger(n) || n < 1 || n > 365) return res.status(400).json({ error: 'Saklanacak yedek sayısı 1-365 olmalı' });
    yeni.sakla = n;
  }
  if ('aktif' in b) yeni.aktif = Boolean(b.aktif);
  const a = B.ayarlariYaz(yeni);
  if (a.aktif && !a.klasor) {
    B.ayarlariYaz({ aktif: false });
    return res.status(400).json({ error: 'Önce bulut klasörünü seçin' });
  }
  res.json(B.disaAcik(a));
});

module.exports = router;
