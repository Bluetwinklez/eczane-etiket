const express = require('express');
const crypto = require('node:crypto');
const { db, ayarOku, ayarYaz } = require('../db');
const { requireRole } = require('../auth');
const { subeErisimi } = require('../subeErisim');
const { yerelGun, sqlYerelGun } = require('../zaman');
const { sendPdf, sendCsv } = require('../export');
const { ayarlar, ayarHatasi, faturaXml } = require('../eArsiv');

const router = express.Router();
const para = (tutar) => Math.round(Number(tutar) * 100);
const TUTARLAR = ['toplam', 'odenecek', 'katilim_payi', 'eczane_indirimi'];

function aliciOku(subeId) {
  const veri = ayarOku('sgk-fatura-alici:' + subeId);
  if (!veri) return null;
  const a = require('../ayarJson').nesneOku(veri);
  return Object.keys(a).length ? a : null;
}

router.param('donem', (req, res, next, donem) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(donem) || donem.startsWith('0000') || donem > yerelGun().slice(0, 7)) {
    return res.status(400).json({ error: 'Geçerli bir SGK dönemi seçin' });
  }
  const id = req.query.sube_id !== undefined ? Number(req.query.sube_id) : req.user.sube_id;
  if (!Number.isSafeInteger(id) || id < 1 || !subeErisimi(req, { sube_id: id }) || !db.prepare('SELECT 1 FROM subeler WHERE id = ?').get(id)) {
    return res.status(404).json({ error: 'Şube bulunamadı' });
  }
  req.sgkSubeId = id;
  next();
});

function donemOku(sube, donem) {
  return db.prepare('SELECT * FROM sgk_donemleri WHERE sube_id = ? AND donem = ?').get(sube, donem);
}

const sade = (s) => String(s || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Satılan ilaçla adı ya da etken maddesi eşleşen hasta raporları alım gününde geçerli mi?
// Eşleşen rapor yoksa uyarı verilmez: ilacın rapor gerektirip gerektirmediğini program bilmez.
function raporGecersizMi(sube, satisId, gun) {
  const raporlar = db.prepare(`SELECT r.ilac, r.baslangic, r.bitis FROM hasta_raporlari r JOIN satislar s ON s.musteri_id = r.musteri_id
    WHERE s.id = ? AND (r.sube_id = ? OR r.sube_id IS NULL) AND r.ilac IS NOT NULL AND r.ilac <> ''`).all(satisId, sube)
    .map((r) => ({ ...r, ad: sade(r.ilac) })).filter((r) => r.ad.length >= 3);
  if (!raporlar.length) return false;
  return db.prepare('SELECT DISTINCT u.ad, u.etken_madde FROM satis_kalemleri k JOIN ilaclar u ON u.id = k.ilac_id WHERE k.satis_id = ?')
    .all(satisId).some((u) => {
      const metin = ` ${sade(u.ad)} ${sade(u.etken_madde)} `;
      const ilgili = raporlar.filter((r) => metin.includes(` ${r.ad} `));
      return ilgili.length > 0 && !ilgili.some((r) => (!r.baslangic || r.baslangic <= gun) && r.bitis >= gun);
    });
}

function donemHesapla(sube, donem) {
  const satisGun = sqlYerelGun('s.tarih');
  const receteler = db.prepare(`SELECT r.id, r.recete_no, r.alim_tarihi, r.toplam, r.odenecek,
    r.katilim_payi, r.eczane_indirimi, r.silindi, s.id AS satis_id, s.toplam_tutar AS satis_toplami,
    (SELECT COUNT(*) FROM satislar diger WHERE diger.sube_id = r.sube_id AND diger.recete_no = r.recete_no AND diger.iptal_tarihi IS NULL) AS satis_sayisi,
    (SELECT COALESCE(SUM(i.toplam_tutar), 0) FROM iadeler i WHERE i.satis_id = s.id AND i.sube_id = r.sube_id) AS iade_tutari,
    EXISTS (SELECT 1 FROM satis_kalemleri sk JOIN ilaclar u ON u.id = sk.ilac_id
      WHERE sk.satis_id = s.id AND u.urun_tipi = 'ilac' AND u.barkod IS NOT NULL AND u.barkod <> ''
      AND (SELECT COUNT(DISTINCT h.seri_no) FROM karekod_hareketleri h
        WHERE h.sube_id = r.sube_id AND h.satis_id = s.id AND h.ilac_id = sk.ilac_id AND h.tip = 'satis') < sk.adet) AS karekod_eksik
    FROM medula_receteler r LEFT JOIN satislar s ON s.id = r.satis_id AND s.sube_id = r.sube_id
    WHERE r.sube_id = ? AND (substr(r.alim_tarihi, 1, 7) = ? OR substr(${satisGun}, 1, 7) = ?
      OR (r.alim_tarihi IS NULL AND substr(r.recete_tarihi, 1, 7) = ?))
    ORDER BY r.alim_tarihi, r.id`).all(sube, donem, donem, donem);
  const kuruslar = Object.fromEntries(TUTARLAR.map((alan) => [alan, 0]));
  let receteSayisi = 0;
  const uyarilar = [];
  for (const r of receteler) {
    const nedenler = [];
    const uyari = (kod, metin) => uyarilar.push({ recete_id: r.id, recete_no: r.recete_no, satis_id: r.satis_id, kod, metin });
    if (r.silindi) {
      nedenler.push('Medula kaydı silindi');
      if (!r.satis_id || para(r.iade_tutari) < para(r.satis_toplami)) uyari('silindi', 'Medula kaydı silinmiş, satışın tam iadesi bulunamadı.');
    }
    if (r.alim_tarihi?.slice(0, 7) !== donem) {
      nedenler.push('Alım tarihi dönem dışında veya eksik');
      uyari('donem_disi', 'Alım tarihi seçili dönem dışında veya eksik.');
    }
    if (!r.satis_id) {
      nedenler.push('Bağlı satış yok');
      uyari('satis_yok', 'Bu reçeteye bağlı satış bulunamadı.');
    }
    if (r.satis_sayisi > 1) uyari('mukerrer', 'Reçete numarası birden fazla satışta kayıtlı.');
    if (r.satis_id && Math.abs(para(r.satis_toplami) - para(r.toplam)) > 1) uyari('tutar', 'Satış ile Medula toplamı arasında 0,01 TL üzerinde fark var.');
    if (r.karekod_eksik) uyari('karekod', 'Satışta karekodu eksik ilaç var.');
    if (r.satis_id && r.alim_tarihi && !r.silindi && raporGecersizMi(sube, r.satis_id, r.alim_tarihi.slice(0, 10))) {
      uyari('rapor', 'Raporlu ilacın kayıtlı raporu alım tarihinde geçerli değil.');
    }
    r.nedenler = nedenler;
    r.dahil = !nedenler.length;
    if (r.dahil) {
      receteSayisi++;
      for (const alan of TUTARLAR) kuruslar[alan] += para(r[alan]);
    }
  }
  return { receteler, uyarilar, ozet: { recete_sayisi: receteSayisi, ...Object.fromEntries(TUTARLAR.map((alan) => [alan, kuruslar[alan] / 100])) } };
}

function gorunum(sube, donem) {
  const kayit = donemOku(sube, donem);
  const veri = kayit?.durum === 'kapandi' ? JSON.parse(kayit.anlik_kayit) : donemHesapla(sube, donem);
  return { ...veri, donem, durum: kayit?.durum === 'kapandi' ? 'kapandi' : veri.uyarilar.length ? 'kontrol' : 'acik',
    kapanis: kayit?.kapanis ?? null, gerekce: kayit?.karar_gerekcesi ?? null, alici: aliciOku(sube) };
}

router.get('/:donem', (req, res) => res.json(gorunum(req.sgkSubeId, req.params.donem)));

router.put('/:donem/alici', requireRole('admin'), (req, res) => {
  const unvan = String(req.body.unvan || '').trim().slice(0, 160);
  const kimlik = String(req.body.kimlik || '').trim();
  const adres = String(req.body.adres || '').trim().slice(0, 240);
  const ilce = String(req.body.ilce || '').trim().slice(0, 80);
  const il = String(req.body.il || '').trim().slice(0, 80);
  const kdv = Number(req.body.kdv);
  if (!unvan || !/^\d{10}$/.test(kimlik) || !adres || !ilce || !il || req.body.kdv === '' || req.body.kdv == null || !Number.isFinite(kdv) || kdv < 0 || kdv > 100) {
    return res.status(400).json({ error: 'SGK alıcı unvanını, VKN ve adresini, ayrıca uygulanacak KDV oranını girin' });
  }
  const alici = { unvan, kimlik, adres, ilce, il, kdv };
  ayarYaz('sgk-fatura-alici:' + req.sgkSubeId, JSON.stringify(alici));
  res.json(alici);
});

router.post('/:donem/kapat', (req, res) => {
  const sube = req.sgkSubeId;
  const donem = req.params.donem;
  const gerekce = String(req.body.gerekce || '').trim().slice(0, 500);
  db.exec('BEGIN IMMEDIATE');
  try {
    if (donemOku(sube, donem)?.durum === 'kapandi') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'SGK dönemi zaten kapalı' });
    }
    const veri = donemHesapla(sube, donem);
    if (!veri.ozet.recete_sayisi || (veri.uyarilar.length && (req.body.zorla !== true || !gerekce))) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: veri.ozet.recete_sayisi ? 'Uyarıları inceleyin ve kapatma gerekçesi girin' : 'Kapatılabilecek reçete yok', uyarilar: veri.uyarilar });
    }
    const bilgi = db.prepare(`INSERT INTO sgk_donemleri
      (sube_id, donem, durum, recete_sayisi, toplam, odenecek, katilim_payi, eczane_indirimi, kapatan_id, kapanis, karar_gerekcesi, anlik_kayit)
      VALUES (?, ?, 'kapandi', ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?)
      ON CONFLICT(sube_id, donem) DO UPDATE SET durum = excluded.durum, recete_sayisi = excluded.recete_sayisi,
        toplam = excluded.toplam, odenecek = excluded.odenecek, katilim_payi = excluded.katilim_payi,
        eczane_indirimi = excluded.eczane_indirimi, kapatan_id = excluded.kapatan_id, kapanis = excluded.kapanis,
        karar_gerekcesi = excluded.karar_gerekcesi, anlik_kayit = excluded.anlik_kayit RETURNING id`)
      .get(sube, donem, veri.ozet.recete_sayisi, ...TUTARLAR.map((a) => veri.ozet[a]), req.user.id, gerekce || null, JSON.stringify(veri));
    const bagla = db.prepare('UPDATE medula_receteler SET donem_id = ? WHERE id = ? AND sube_id = ?');
    for (const r of veri.receteler) if (r.dahil) bagla.run(bilgi.id, r.id, sube);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.json(gorunum(sube, donem));
});

router.post('/:donem/ac', requireRole('admin'), (req, res) => {
  const gerekce = String(req.body.gerekce || '').trim().slice(0, 500);
  if (!gerekce) return res.status(400).json({ error: 'Yeniden açma gerekçesi girin' });
  const sube = req.sgkSubeId;
  const donem = req.params.donem;
  db.exec('BEGIN IMMEDIATE');
  try {
    const kayit = donemOku(sube, donem);
    if (kayit?.durum !== 'kapandi') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Açılabilecek kapalı bir dönem yok' });
    }
    db.prepare("UPDATE sgk_donemleri SET durum = 'acik', karar_gerekcesi = ? WHERE id = ? AND sube_id = ?").run(gerekce, kayit.id, sube);
    db.prepare('UPDATE medula_receteler SET donem_id = NULL WHERE donem_id = ? AND sube_id = ?').run(kayit.id, sube);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.json(gorunum(sube, donem));
});

const SUTUNLAR = [
  { alan: 'recete_no', baslik: 'Reçete no' }, { alan: 'alim_tarihi', baslik: 'Alım tarihi' },
  { alan: 'toplam', baslik: 'Toplam (TL)' }, { alan: 'odenecek', baslik: 'Ödenecek (TL)' },
  { alan: 'katilim_payi', baslik: 'Katılım payı (TL)' }, { alan: 'eczane_indirimi', baslik: 'Eczane indirimi (TL)' }
];

router.get('/:donem/icmal', (req, res) => {
  const v = gorunum(req.sgkSubeId, req.params.donem);
  const format = req.query.format || 'pdf';
  if (!['csv', 'pdf'].includes(format)) return res.status(400).json({ error: 'İcmal biçimi PDF veya CSV olmalı' });
  const rows = v.receteler.filter((r) => r.dahil).map((r) => ({
    ...r,
    recete_no: format === 'csv' && /^[\s]*[=+@-]/.test(r.recete_no) ? "'" + r.recete_no : r.recete_no
  }));
  rows.push({ recete_no: 'Toplam', ...v.ozet });
  const ad = 'sgk-icmal-' + v.donem;
  if (format === 'csv') return sendCsv(res, ad + '.csv', rows, SUTUNLAR);
  sendPdf(res, ad + '.pdf', 'SGK İcmali · ' + v.donem + (v.durum === 'kapandi' ? '' : ' · Önizleme'), rows, SUTUNLAR);
});

router.get('/:donem/fatura-taslak', (req, res) => {
  const v = gorunum(req.sgkSubeId, req.params.donem);
  if (v.durum !== 'kapandi' || v.ozet.odenecek <= 0) return res.status(409).json({ error: 'Taslak için dönemi kapatın ve ödenecek tutarı kontrol edin' });
  const ayar = ayarlar();
  const hata = ayarHatasi(ayar);
  if (hata || !v.alici) return res.status(400).json({ error: hata || 'Bu şubenin SGK fatura alıcısını tanımlayın' });
  const kisi = ayar.eczaci_adi.trim().split(/\s+/);
  const satici = { ...ayar, kimlik: ayar.vkn, vergiDairesi: ayar.vergi_dairesi, kisi: { soyad: kisi.pop(), ad: kisi.join(' ') } };
  const alici = { ...v.alici, kisi: { ad: '', soyad: '' } };
  const toplam = para(v.ozet.odenecek);
  const matrah = Math.round(toplam / (1 + alici.kdv / 100));
  const xml = faturaXml({
    no: 'TASLAK-' + v.donem, ettn: crypto.randomUUID(), tarih: v.kapanis.slice(0, 10), saat: v.kapanis.slice(11, 19),
    satici, alici, notlar: ['Gönderim yapılmadı. İcmal dönemi: ' + v.donem],
    satirlar: [{ sira: 1, ad: 'SGK dönem reçete bedeli', adet: 1, birim_fiyat: matrah / 100, barkod: null,
      iskonto: 0, tutar: matrah / 100, kdv_orani: alici.kdv, kdv: (toplam - matrah) / 100 }]
  });
  res.set('Cache-Control', 'no-store');
  res.attachment('sgk-fatura-taslak-' + v.donem + '.xml').type('application/xml').send(xml);
});

module.exports = router;
module.exports.gorunum = gorunum;
