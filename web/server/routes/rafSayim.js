// Karekodla raf sayımı: telefon raf/bölüm adıyla okur, okumaları (çevrimdışı biriktirdiği dahil) toplu gönderir,
// sonuç sistem stoğuyla karşılaştırılır. Okutma her rolde açıktır; elle düzeltme ve stoğa işleme (onay,
// /api/sayimlar/:id/tamamla) yalnız eczacı ve yöneticidedir. Kasiyer sistem stoğunu görmez (kör sayım).
// Başka şubenin sayımı "bulunamadı" (404) döner.
const { randomUUID } = require('node:crypto');
const express = require('express');
const { db } = require('../db');
const { requireRole } = require('../auth');
const { rafOkumasiCoz, rafEtiketiMi, rafEtiketiKimligiGecerli, RAF_ETIKETI_ONEKI } = require('../../public/mobil/gs1.js');
const { rafKarekodCizimi, rafEtiketiPdfIndir, sendCsv, sendPdf } = require('../export');
const { xlsxYaz } = require('../xlsxYaz');
const { gtinAnahtar } = require('../its');
const {
  farkHesapla, siniflandir, ozetle, sktDurumu,
  sktEsikleriCoz, sktGrubu, sktGrupla, ikinciSayimKarsilastir
} = require('../sayimKarsilastir');
const { gecerliGun, yerelGun, yerelGunUtcAraligi } = require('../zaman');
const { sqlTurkceKucuk } = require('../aramaMetni');
const { URUN_SINIRLARI: SINIRLAR } = require('../sabitler');
const { yardimcilar } = require('./sayimlar');
const { sayimUyarilari } = require('../geriCagirma');
const agirIs = require('../agirIs');

const {
  sayimGetir, kapsamSorgusu, sonHareket, sonrakiNet, sktIncelemesiGerekli,
  sayimSurumArtir, islemGecmisiYaz, tamamlamaEngelleri, IKINCI_BOZUK, taramaArasiHareket, hareketMetni, sayimaEkle, yenidenSayimMesaji
} = yardimcilar;
const router = express.Router();
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const yoneticiMi = (req) => ['admin', 'eczaci'].includes(req.user.rol);
const KIMLIK = /^[A-Za-z0-9._-]{8,64}$/;
const CIHAZ_KIMLIK = /^[A-Za-z0-9._-]{4,64}$/;
const BOLUM_DURUMLARI = new Set(['acik', 'duraklatildi', 'bitti']);
const GONDERIM_DURUMLARI = new Set(['hazir', 'gonderiliyor', 'bekliyor', 'hata', 'cevrimdisi']);
const SONUC_DURUMLARI = ['tumu', 'esit', 'eksik', 'fazla', 'sistemde_yok', 'sayilmayan', 'yeniden_sayim'];
const sktFarkAnaliziAcik = () => process.env.ECZANEM_SKT_FARK_ANALIZI !== '0';
const KONTROL_KARARLARI = new Set(['cozuldu', 'yeniden_sayildi', 'yoksayildi']);
const EN_COK_OKUMA = 500;
const PAKET_BOYUTU = 200;
const CANLI_EN_FAZLA_DINLEYICI = 10;
const CIHAZ_YAVAS_SANIYE = 25;
const CIHAZ_KOPUK_SANIYE = 45;
const rafAnahtar = (ad) => String(ad || '').trim().normalize('NFC').toLocaleLowerCase('tr-TR');
const geriAl = () => { try { db.exec('ROLLBACK'); } catch { /* İşlem zaten kapanmış olabilir. */ } };
const tarihUyarisi = (skt, bugun) => (skt && !gecerliGun(skt) ? 'belirsiz' : sktDurumu(skt, bugun));
const RAF_ETIKETI_SINIRI = 100;
const rafEtiketiAcik = () => process.env.ECZANEM_RAF_ETIKETI !== '0';
const rafEtiketiBul = (subeId, id) => db.prepare('SELECT id, ad FROM raf_etiketleri WHERE sube_id = ? AND id = ?').get(subeId, id);
const rafEtiketiVerisi = ({ id, ad }) => ({ id, ad, kod: RAF_ETIKETI_ONEKI + id });
const rafEtiketiYok = (res) => res.status(404).json({ error: 'Raf etiketi bulunamadı.', kod: 'RAF_ETIKETI_YOK' });
const rafAdiGecerli = (ad) => typeof ad === 'string' && ad.trim().length >= 1 && ad.trim().length <= 80 &&
  !ad.includes('://') && !rafEtiketiMi(ad) && [...ad.trim()].every((h) => h.charCodeAt(0) >= 32 && h.charCodeAt(0) !== 127);

router.use('/etiketler', (req, res, next) => {
  if (!rafEtiketiAcik()) return res.status(404).json({ error: 'Akıllı raf etiketleri kapalı.', kod: 'RAF_ETIKETI_KAPALI' });
  res.set('Cache-Control', 'private, no-store');
  next();
});

router.get('/etiketler/durum', (req, res) => res.json({ acik: true }));

router.get('/etiketler', (req, res) => {
  const raflar = db.prepare('SELECT id, ad FROM raf_etiketleri WHERE sube_id = ? ORDER BY ad_anahtari').all(req.user.sube_id);
  res.json(raflar.map(rafEtiketiVerisi));
});

router.post('/etiketler', requireRole('admin', 'eczaci'), (req, res) => {
  const adlar = req.body?.adlar;
  if (!Array.isArray(adlar) || !adlar.length || adlar.length > RAF_ETIKETI_SINIRI || !adlar.every(rafAdiGecerli)) {
    return res.status(400).json({ error: '1–100 raf adı girin. Her ad 1–80 karakter olmalı.' });
  }
  const ekle = db.prepare(`INSERT INTO raf_etiketleri (id, sube_id, ad, ad_anahtari)
    VALUES (?, ?, ?, ?) ON CONFLICT(sube_id, ad_anahtari) DO NOTHING`);
  db.exec('BEGIN IMMEDIATE');
  try {
    const etiketler = [];
    for (const giris of adlar) {
      const ad = giris.trim().normalize('NFC');
      const id = randomUUID();
      if (!ekle.run(id, req.user.sube_id, ad, rafAnahtar(ad)).changes) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: `“${ad}” raf etiketi zaten var.` });
      }
      etiketler.push(rafEtiketiVerisi({ id, ad }));
    }
    db.exec('COMMIT');
    res.status(201).json(etiketler);
  } catch (err) {
    geriAl();
    throw err;
  }
});

router.put('/etiketler/:etiketId', requireRole('admin', 'eczaci'), (req, res) => {
  const sube = req.user.sube_id;
  const id = req.params.etiketId;
  if (!rafEtiketiBul(sube, id)) return rafEtiketiYok(res);
  if (!rafAdiGecerli(req.body?.ad)) return res.status(400).json({ error: 'Raf adı 1–80 karakter olmalı.' });
  const ad = req.body.ad.trim().normalize('NFC');
  const anahtar = rafAnahtar(ad);
  const sonuc = db.prepare(`UPDATE raf_etiketleri SET ad = ?, ad_anahtari = ?
    WHERE sube_id = ? AND id = ? AND NOT EXISTS (
      SELECT 1 FROM raf_etiketleri WHERE sube_id = ? AND ad_anahtari = ? AND id <> ?
    )`).run(ad, anahtar, sube, id, sube, anahtar, id);
  if (!sonuc.changes) return res.status(409).json({ error: `“${ad}” raf etiketi zaten var.` });
  res.json(rafEtiketiVerisi({ id, ad }));
});

router.get('/etiketler/pdf', (req, res) => {
  const idler = [...new Set([req.query.id ?? []].flat())];
  const sutun = Number(req.query.sutun ?? 4);
  if (!idler.length || idler.length > RAF_ETIKETI_SINIRI || !idler.every(rafEtiketiKimligiGecerli) || ![3, 4, 5].includes(sutun)) {
    return res.status(400).json({ error: 'PDF için 1–100 etiket ve geçerli bir boyut seçin.' });
  }
  const etiketler = idler.map((id) => rafEtiketiBul(req.user.sube_id, id));
  if (etiketler.some((r) => !r)) return rafEtiketiYok(res);
  return rafEtiketiPdfIndir(res, etiketler.map(rafEtiketiVerisi), sutun);
});

router.get(['/etiketler/:etiketId', '/etiketler/:etiketId/gorsel'], (req, res) => {
  const raf = rafEtiketiBul(req.user.sube_id, req.params.etiketId);
  if (!raf) return rafEtiketiYok(res);
  const etiket = rafEtiketiVerisi(raf);
  if (!req.path.endsWith('/gorsel')) return res.json(etiket);
  const { boyut, yol } = rafKarekodCizimi(etiket.kod);
  res.type('image/svg+xml').send(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${boyut} ${boyut}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${boyut}v${boyut}H0z"/><path fill="#000" d="${yol}"/></svg>`);
});

function utcSqlZamani(deger) {
  if (deger == null || deger === '') return null;
  if (typeof deger === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(deger.trim())) return deger.trim();
  const d = new Date(deger);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function kapsamOku(sayim) {
  try { return sayim.kapsam ? JSON.parse(sayim.kapsam) : {}; } catch { return {}; }
}

// Barkod sütunu tekil dizinli: GTIN-14 / EAN-13 / EAN-8 biçimlerinin hepsi dizinle aranır (ltrim taraması yok).
function urunBulucu() {
  const sorgu = db.prepare('SELECT id, ad, barkod, kategori, urun_tipi, raf_konumu FROM ilaclar WHERE barkod IN (?, ?, ?, ?, ?) ORDER BY id LIMIT 1');
  const onbellek = new Map();
  return (kod) => {
    const anahtar = gtinAnahtar(kod);
    if (!anahtar) return null;
    if (!onbellek.has(anahtar)) {
      onbellek.set(anahtar, sorgu.get(anahtar, anahtar.padStart(8, '0'), anahtar.padStart(12, '0'), anahtar.padStart(13, '0'), anahtar.padStart(14, '0')) || null);
    }
    return onbellek.get(anahtar);
  };
}
const kapsamdaMi = (kapsam, ilac) => Boolean(ilac) && (!kapsam.kategori || ilac.kategori === kapsam.kategori) && (!kapsam.urun_tipi || ilac.urun_tipi === kapsam.urun_tipi);

function bolumler(sayimId, kullanici = null, { goruntuleyen = null, yetkili = true } = {}) {
  const satirlar = db.prepare(`
    SELECT b.id, b.sayim_id, s.durum AS sayim_durumu, b.istemci_id, b.ad, b.raf_etiketi_id, b.durum, b.baslangic, b.guncelleme,
           b.atanmis, b.cevrimdisi_taslak, b.cihaz_id, b.cihaz_adi, b.kullanici_id, b.atanan_kullanici_id,
           b.beklenen_kayit, b.bekleyen_sayisi, b.son_senkron_zamani, b.iptal_gerekce, b.iptal_zamani, b.yeniden_atama_kaynak_id,
           u.ad_soyad AS kullanici_adi, a.ad_soyad AS atanan_adi, ip.ad_soyad AS iptal_eden_adi,
           (SELECT COUNT(*) FROM sayim_karekodlari c WHERE c.bolum_id = b.id) AS seri_okunan,
           (SELECT COUNT(*) FROM sayim_barkod_okumalari o WHERE o.bolum_id = b.id) AS seri_yok_okunan,
           (SELECT COUNT(*) FROM sayim_karekodlari c WHERE c.bolum_id = b.id AND c.ilac_id IS NOT NULL) +
           (SELECT COUNT(*) FROM sayim_barkod_okumalari o WHERE o.bolum_id = b.id AND o.ilac_id IS NOT NULL) AS onayli,
           (SELECT COUNT(*) FROM sayim_kontrol_kayitlari k WHERE k.bolum_id = b.id AND k.durum = 'acik') AS kontrol_sayisi,
           (SELECT MAX(z) FROM (SELECT MAX(c.zaman) AS z FROM sayim_karekodlari c WHERE c.bolum_id = b.id
              UNION ALL SELECT MAX(o.zaman) FROM sayim_barkod_okumalari o WHERE o.bolum_id = b.id)) AS son_okuma
    FROM sayim_bolumleri b
    JOIN sayimlar s ON s.id = b.sayim_id
    LEFT JOIN kullanicilar u ON u.id = b.kullanici_id
    LEFT JOIN kullanicilar a ON a.id = b.atanan_kullanici_id
    LEFT JOIN kullanicilar ip ON ip.id = b.iptal_eden_id
    ${kullanici ? `WHERE s.sube_id = ? AND (b.kullanici_id = ? OR b.atanan_kullanici_id = ?) AND b.durum != 'iptal'
      ORDER BY b.guncelleme DESC, b.id DESC` : 'WHERE b.sayim_id = ? ORDER BY b.id'}`)
    .all(...(kullanici ? [kullanici.sube_id, kullanici.id, kullanici.id] : [sayimId])).map((b) => ({
      ...b,
      atanmis: Boolean(b.atanmis),
      cevrimdisi_taslak: Boolean(b.cevrimdisi_taslak),
      bekleyen_sayisi: Number(b.bekleyen_sayisi) || 0,
      kontrol_sayisi: Number(b.kontrol_sayisi) || 0,
      okunan: b.seri_okunan + b.seri_yok_okunan
    }));
  if (kullanici || yetkili || !goruntuleyen) return satirlar;
  // Bir kullanıcının çevrimdışı taslağı başka sıradan kullanıcıya gösterilmez.
  return satirlar.filter((b) => !(b.cevrimdisi_taslak || b.durum === 'cevrimdisi_bekleyen') ||
    b.kullanici_id === goruntuleyen.id || b.atanan_kullanici_id === goruntuleyen.id);
}

function cihazlar(sayimId) {
  return db.prepare(`
    SELECT c.id, c.cihaz_id, c.cihaz_adi, c.durum, c.gerekce, c.katilim_zamani, c.son_gorulme,
           c.bekleyen_sayisi, c.gonderim_durumu, c.son_senkron_zamani, c.aktif_bolum_id, c.son_hata,
           c.kullanici_id, u.ad_soyad AS kullanici_adi, b.ad AS aktif_raf_adi
    FROM sayim_cihazlari c
    LEFT JOIN kullanicilar u ON u.id = c.kullanici_id
    LEFT JOIN sayim_bolumleri b ON b.id = c.aktif_bolum_id
    WHERE c.sayim_id = ?
    ORDER BY c.id
  `).all(sayimId);
}

function sqlZamanMs(zaman) {
  if (!zaman) return null;
  const iso = typeof zaman === 'string' && zaman.includes(' ') && !zaman.includes('T')
    ? zaman.replace(' ', 'T') + 'Z' : zaman;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function rafCakismalari(sayimId, mevcutRaflar = null) {
  const raflar = (mevcutRaflar || bolumler(sayimId, null, { yetkili: true }))
    .filter((b) => ['atanmis', 'acik', 'duraklatildi', 'cevrimdisi_bekleyen'].includes(b.durum));
  const gruplar = new Map();
  for (const b of raflar) {
    const k = rafAnahtar(b.ad);
    if (!k) continue;
    const liste = gruplar.get(k) || [];
    liste.push(b);
    gruplar.set(k, liste);
  }
  const sonuc = [];
  for (const liste of gruplar.values()) {
    if (liste.length < 2) continue;
    const calisanlar = new Set(liste.map((b) => b.kullanici_id ?? b.atanan_kullanici_id).filter((v) => v != null));
    const cihazSet = new Set(liste.map((b) => b.cihaz_id).filter(Boolean));
    if (calisanlar.size > 1 || cihazSet.size > 1) {
      sonuc.push({
        raf: liste[0].ad,
        bolumler: liste.map((b) => ({
          id: b.id,
          ad: b.ad,
          durum: b.durum,
          kullanici_id: b.kullanici_id ?? b.atanan_kullanici_id ?? null,
          kullanici_adi: b.kullanici_adi || b.atanan_adi || null,
          cihaz_id: b.cihaz_id || null,
          cihaz_adi: b.cihaz_adi || null
        }))
      });
    }
  }
  return sonuc;
}

function canliDurumHesapla(sayim) {
  const simdiMs = Date.now();
  const basMs = sqlZamanMs(sayim.baslangic);
  const bitMs = sayim.bitis ? sqlZamanMs(sayim.bitis) : simdiMs;
  const sureSaniye = basMs != null && bitMs != null ? Math.max(0, Math.floor((bitMs - basMs) / 1000)) : 0;
  const raflar = bolumler(sayim.id, null, { yetkili: true });
  const hamCihazlar = cihazlar(sayim.id);
  const { onayli: onayliKutu } = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM sayim_karekodlari WHERE sayim_id = @sayim AND ilac_id IS NOT NULL) +
      (SELECT COUNT(*) FROM sayim_barkod_okumalari WHERE sayim_id = @sayim AND ilac_id IS NOT NULL) AS onayli
  `).get({ sayim: sayim.id });
  const { benzersiz: benzersizUrun } = db.prepare(
    'SELECT COUNT(*) AS benzersiz FROM sayim_kalemleri WHERE sayim_id = ? AND sayilan > 0'
  ).get(sayim.id);
  const { acikKontrol: kontrolSayisi } = db.prepare(
    "SELECT COUNT(*) AS acikKontrol FROM sayim_kontrol_kayitlari WHERE sayim_id = ? AND durum = 'acik'"
  ).get(sayim.id);

  const cihazListesi = hamCihazlar.map((c) => {
    const cihazRaflari = raflar.filter((r) => r.durum !== 'iptal' && r.cihaz_id === c.cihaz_id);
    const acikCihazRafi = cihazRaflari.find((r) => r.id === c.aktif_bolum_id)
      || cihazRaflari.find((r) => ['acik', 'duraklatildi', 'cevrimdisi_bekleyen'].includes(r.durum))
      || cihazRaflari[cihazRaflari.length - 1] || null;
    const onayli = cihazRaflari.reduce((t, r) => t + (r.onayli || 0), 0);
    const kontrol = cihazRaflari.reduce((t, r) => t + (r.kontrol_sayisi || 0), 0);
    const rafBekleyen = cihazRaflari.reduce((t, r) => t + (r.bekleyen_sayisi || 0), 0);
    const bekleyen = Math.max(Number(c.bekleyen_sayisi) || 0, rafBekleyen);
    const sonGorulmeMs = sqlZamanMs(c.son_gorulme);
    const farkSn = sonGorulmeMs != null ? (simdiMs - sonGorulmeMs) / 1000 : Infinity;
    let baglantiDurumu = c.durum;
    if (c.durum === 'aktif') {
      baglantiDurumu = farkSn > CIHAZ_KOPUK_SANIYE ? 'kopuk' : farkSn > CIHAZ_YAVAS_SANIYE ? 'yavas' : 'aktif';
    }
    const gonderimDurumu = baglantiDurumu === 'kopuk' && bekleyen > 0
      ? 'cevrimdisi'
      : (GONDERIM_DURUMLARI.has(c.gonderim_durumu) ? c.gonderim_durumu : (bekleyen > 0 ? 'bekliyor' : 'hazir'));
    const sonSenkron = c.son_senkron_zamani
      || cihazRaflari.map((r) => r.son_senkron_zamani || r.son_okuma).filter(Boolean).sort().pop()
      || null;
    return {
      id: c.id,
      cihaz_id: c.cihaz_id,
      cihaz_adi: c.cihaz_adi || c.cihaz_id,
      kullanici_id: c.kullanici_id,
      kullanici_adi: c.kullanici_adi || null,
      durum: c.durum,
      baglanti_durumu: baglantiDurumu,
      aktif_raf_id: acikCihazRafi?.id ?? c.aktif_bolum_id ?? null,
      aktif_raf_adi: acikCihazRafi?.ad ?? c.aktif_raf_adi ?? null,
      onayli,
      bekleyen,
      kontrol,
      gonderim_durumu: gonderimDurumu,
      son_baglanti: c.son_gorulme || null,
      son_senkron: sonSenkron,
      son_hata: c.son_hata || null
    };
  });

  const cihazIds = new Set(cihazListesi.map((c) => c.cihaz_id));
  const cihazaBagliOlmayanBekleyen = raflar
    .filter((r) => r.durum !== 'iptal' && (!r.cihaz_id || !cihazIds.has(r.cihaz_id)))
    .reduce((t, r) => t + (r.bekleyen_sayisi || 0), 0);
  const bekleyenKutu = cihazListesi.reduce((t, c) => t + c.bekleyen, 0) + cihazaBagliOlmayanBekleyen;
  const etkinRaflar = raflar.filter((r) => r.durum !== 'iptal');
  const tamamlananRaf = etkinRaflar.filter((r) => r.durum === 'bitti').length;
  const acikRaf = etkinRaflar.length - tamamlananRaf;
  const aktifCihaz = cihazListesi.filter((c) => c.baglanti_durumu === 'aktif' || c.baglanti_durumu === 'yavas').length;
  const kopukCihaz = cihazListesi.filter((c) => ['kopuk', 'kayip', 'arizali'].includes(c.baglanti_durumu)).length;

  return {
    sayim: {
      id: sayim.id,
      durum: sayim.durum,
      baslangic: sayim.baslangic,
      bitis: sayim.bitis || null,
      surum: sayim.surum ?? 1,
      sure_saniye: sureSaniye
    },
    ozet: {
      toplam_kutu: onayliKutu + bekleyenKutu,
      onayli_kutu: onayliKutu,
      bekleyen_kutu: bekleyenKutu,
      benzersiz_urun: benzersizUrun,
      kontrol_sayisi: kontrolSayisi,
      acik_raf: acikRaf,
      tamamlanan_raf: tamamlananRaf,
      toplam_raf: etkinRaflar.length,
      aktif_cihaz: aktifCihaz,
      kopuk_cihaz: kopukCihaz
    },
    cihazlar: cihazListesi,
    raflar,
    cakismalar: rafCakismalari(sayim.id, raflar),
    sunucu_zamani: new Date(simdiMs).toISOString()
  };
}

const canliDinleyiciler = new Map(); // sayimId -> Set(res)
const canliZamanlayicilar = new Map(); // sayimId -> timeout

function canliYayinla(sayimId) {
  const kume = canliDinleyiciler.get(sayimId);
  if (!kume || !kume.size) return;
  if (canliZamanlayicilar.has(sayimId)) return;
  const t = setTimeout(() => {
    canliZamanlayicilar.delete(sayimId);
    const aktifKume = canliDinleyiciler.get(sayimId);
    if (!aktifKume || !aktifKume.size) return;
    let sayim;
    try {
      sayim = db.prepare('SELECT id, sube_id, durum, baslangic, bitis, COALESCE(surum, 1) AS surum FROM sayimlar WHERE id = ?').get(sayimId);
    } catch { return; }
    if (!sayim) return;
    const paket = `event: durum\ndata: ${JSON.stringify(canliDurumHesapla(sayim))}\n\n`;
    for (const res of [...aktifKume]) {
      try {
        res.write(paket);
      } catch {
        aktifKume.delete(res);
      }
    }
    if (!aktifKume.size) canliDinleyiciler.delete(sayimId);
  }, 150);
  if (typeof t.unref === 'function') t.unref();
  canliZamanlayicilar.set(sayimId, t);
}

function acikKontroller(sayimId, kullaniciId = null) {
  return db.prepare(`
    SELECT k.id, k.bolum_id, k.ilac_id, k.okuma_id, k.kod, k.tur, k.durum, k.aciklama, k.olusturma,
           b.ad AS bolum_adi, i.ad AS ilac_adi
    FROM sayim_kontrol_kayitlari k
    LEFT JOIN sayim_bolumleri b ON b.id = k.bolum_id
    LEFT JOIN ilaclar i ON i.id = k.ilac_id
    WHERE k.sayim_id = ? AND k.durum = 'acik' AND (? IS NULL OR b.kullanici_id = ? OR b.atanan_kullanici_id = ?)
    ORDER BY k.id
  `).all(sayimId, kullaniciId, kullaniciId, kullaniciId);
}

const sayimOzeti = (s) => ({
  id: s.id, durum: s.durum, tur: s.tur, aciklama: s.aciklama, baslangic: s.baslangic, bitis: s.bitis,
  surum: s.surum ?? 1,
  kullanici_adi: s.kullanici_adi ?? null, onaylayan_adi: s.onaylayan_adi ?? null, onay_zamani: s.onay_zamani ?? null,
  kapsam: s.kapsam ? kapsamOku(s) : null
});

// Telefonun açılış bilgisi: şubedeki açık sayım, bölümleri, katılan cihazları ve kullanıcının yetkisi
router.get('/acik', (req, res) => {
  const sayim = db.prepare(`SELECT s.*, u.ad_soyad AS kullanici_adi FROM sayimlar s LEFT JOIN kullanicilar u ON u.id = s.kullanici_id
    WHERE s.sube_id = ? AND s.durum = 'acik' ORDER BY s.id DESC LIMIT 1`).get(req.user.sube_id);
  const yetkili = yoneticiMi(req);
  res.json({
    sayim: sayim ? sayimOzeti(sayim) : null,
    raf_etiketi_acik: rafEtiketiAcik(),
    bolumler: sayim ? bolumler(sayim.id, null, { goruntuleyen: req.user, yetkili }) : [],
    cihazlar: sayim ? cihazlar(sayim.id) : [],
    yetki: { baslatabilir: yetkili, onaylayabilir: yetkili, kor: !yetkili }
  });
});

router.get('/raflarim', (req, res) => {
  res.json(bolumler(null, req.user).map(({ id, sayim_id, sayim_durumu, istemci_id, ad, raf_etiketi_id, durum, guncelleme, cihaz_id, onayli, okunan }) =>
    ({ id, sayim_id, sayim_durumu, istemci_id, ad, raf_etiketi_id, durum, guncelleme, cihaz_id, onayli, okunan })));
});

router.get('/gecmis', (req, res) => {
  res.json(db.prepare(`SELECT id, durum, aciklama, baslangic, bitis FROM sayimlar
    WHERE sube_id = ? AND tur = 'karekod' AND durum != 'acik' ORDER BY id DESC LIMIT 100`).all(req.user.sube_id));
});

router.get('/gunluk-rapor', requireRole('admin', 'eczaci'), (req, res) => {
  const gun = req.query.gun ?? yerelGun();
  const format = req.query.format ?? 'json';
  if (!gecerliGun(gun) || !['json', 'xlsx', 'pdf'].includes(format)) {
    return res.status(400).json({ error: 'Rapor günü veya biçimi geçersiz.' });
  }
  const { bas, bit } = yerelGunUtcAraligi(gun);
  const satirlar = db.prepare(`
    WITH etkinlik AS (
      SELECT c.sayim_id, c.bolum_id, c.kullanici_id, COUNT(*) AS onayli, 0 AS tamamlanan
        FROM sayimlar s JOIN sayim_karekodlari c ON c.sayim_id = s.id
        WHERE s.sube_id = @sube AND s.tur = 'karekod' AND s.durum != 'iptal'
          AND c.ilac_id IS NOT NULL AND c.zaman >= @bas AND c.zaman < @bit
        GROUP BY c.sayim_id, c.bolum_id, c.kullanici_id
      UNION ALL
      SELECT c.sayim_id, c.bolum_id, c.kullanici_id, COUNT(*), 0
        FROM sayimlar s JOIN sayim_barkod_okumalari c ON c.sayim_id = s.id
        WHERE s.sube_id = @sube AND s.tur = 'karekod' AND s.durum != 'iptal'
          AND c.ilac_id IS NOT NULL AND c.zaman >= @bas AND c.zaman < @bit
        GROUP BY c.sayim_id, c.bolum_id, c.kullanici_id
      UNION ALL
      SELECT g.sayim_id, g.bolum_id, g.kullanici_id, 0, 1
        FROM sayim_islem_gecmisi g JOIN sayimlar s ON s.id = g.sayim_id
        JOIN sayim_bolumleri b ON b.id = g.bolum_id
        WHERE s.sube_id = @sube AND s.tur = 'karekod' AND s.durum != 'iptal' AND b.durum = 'bitti'
          AND g.islem = 'raf_kapat' AND g.zaman >= @bas AND g.zaman < @bit
    )
    SELECT e.sayim_id, COALESCE(b.ad, '—') AS raf, COALESCE(u.ad_soyad, '—') AS calisan,
           SUM(e.onayli) AS onayli, SUM(e.tamamlanan) AS tamamlanan
    FROM etkinlik e LEFT JOIN sayim_bolumleri b ON b.id = e.bolum_id
      LEFT JOIN kullanicilar u ON u.id = e.kullanici_id
    GROUP BY e.sayim_id, e.bolum_id, e.kullanici_id
    ORDER BY e.sayim_id DESC, raf, calisan
  `).all({ sube: req.user.sube_id, bas, bit });
  if (format === 'json') return res.json({ gun, satirlar });
  const kolonlar = [
    { alan: 'sayim_id', baslik: 'Sayım' }, { alan: 'raf', baslik: 'Raf' }, { alan: 'calisan', baslik: 'Çalışan' },
    { alan: 'onayli', baslik: 'Onaylı kutu' }, { alan: 'tamamlanan', baslik: 'Tamamlanan raf' }
  ];
  const ad = `gunluk-raf-sayimi-${gun}`;
  if (format === 'pdf') return sendPdf(res, ad + '.pdf', `Günlük Raf Sayımı · ${gun}`, satirlar, kolonlar);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${ad}.xlsx"`);
  return res.send(xlsxYaz([{ ad: gun, genislikler: [12, 26, 28, 16, 20],
    satirlar: [kolonlar.map((k) => k.baslik), ...satirlar.map((s) => kolonlar.map((k) => s[k.alan]))]
  }]));
});

const sayimCalisanlari = (sayimId) => db.prepare(`
    WITH etkinlik AS (
      SELECT kullanici_id, COUNT(*) AS onayli, 0 AS tamamlanan
      FROM sayim_karekodlari WHERE sayim_id = @sayim AND ilac_id IS NOT NULL GROUP BY kullanici_id
      UNION ALL
      SELECT kullanici_id, COUNT(*), 0
      FROM sayim_barkod_okumalari WHERE sayim_id = @sayim AND ilac_id IS NOT NULL GROUP BY kullanici_id
      UNION ALL
      SELECT g.kullanici_id, 0, COUNT(DISTINCT b.id)
      FROM sayim_islem_gecmisi g JOIN sayim_bolumleri b ON b.id = g.bolum_id AND b.durum = 'bitti'
      WHERE g.sayim_id = @sayim AND g.islem = 'raf_kapat' GROUP BY g.kullanici_id
    )
    SELECT COALESCE(u.ad_soyad, '—') AS ad, SUM(e.onayli) AS onayli, SUM(e.tamamlanan) AS tamamlanan
    FROM etkinlik e LEFT JOIN kullanicilar u ON u.id = e.kullanici_id
    GROUP BY e.kullanici_id ORDER BY ad
  `).all({ sayim: sayimId });

router.get('/:id/ilerleme', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const yetkili = yoneticiMi(req);
  const raflar = bolumler(sayim.id, null, { goruntuleyen: req.user, yetkili }).filter((r) => r.durum !== 'iptal');
  const biten = raflar.filter((r) => r.durum === 'bitti').length;
  const kalan = raflar.length - biten;
  const baslangic = sqlZamanMs(sayim.baslangic);
  const gecenSaniye = baslangic == null ? 0 : Math.max(0, (Date.now() - baslangic) / 1000);
  const calisanlar = yetkili ? sayimCalisanlari(sayim.id) : [];
  res.json({
    kalan_raf: kalan, toplam_raf: raflar.length,
    tamamlanan_yuzde: raflar.length ? Math.round(100 * biten / raflar.length) : null,
    kalan_saniye: sayim.durum === 'acik' && biten ? Math.ceil(gecenSaniye * kalan / biten) : null,
    calisanlar
  });
});

router.get('/:id/menu-listeleri', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const bugun = yerelGun();
  const skt = db.prepare(`SELECT i.ad, b.ad AS raf, c.parti_no, c.skt, COUNT(*) AS adet
    FROM sayim_karekodlari c JOIN ilaclar i ON i.id = c.ilac_id
    LEFT JOIN sayim_bolumleri b ON b.id = c.bolum_id
    WHERE c.sayim_id = ? AND c.skt >= ?
    GROUP BY c.ilac_id, c.bolum_id, c.parti_no, c.skt
    ORDER BY c.skt, i.ad, b.ad`).all(sayim.id, bugun).filter((s) => tarihUyarisi(s.skt, bugun) === 'yakin');
  const yonetici = yoneticiMi(req);
  const kontroller = acikKontroller(sayim.id, yonetici ? null : req.user.id)
    .map(({ id, bolum_adi, ilac_adi, tur, aciklama }) => ({
      id, bolum_adi, ilac_adi,
      aciklama: !yonetici && tur === 'hareket_belirsiz' ? 'Rafın yeniden sayılması gerekiyor' : aciklama
    }));
  res.json({ skt, kontroller });
});

// Cihaz katılım kaydı: sayım başında veya sırasında katılan her cihaz sunucuda kaydedilir
router.post('/:id/cihaz-katil', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
  const cihazId = typeof req.body.cihaz_id === 'string' ? req.body.cihaz_id.trim() : '';
  const cihazAdi = typeof req.body.cihaz_adi === 'string' ? req.body.cihaz_adi.trim().slice(0, 80) : null;
  if (!CIHAZ_KIMLIK.test(cihazId)) return res.status(400).json({ error: 'Cihaz kimliği geçersiz' });

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
    }
    const kayit = db.prepare(`
      INSERT INTO sayim_cihazlari (sayim_id, sube_id, cihaz_id, cihaz_adi, kullanici_id)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(sayim_id, cihaz_id) DO UPDATE SET
        cihaz_adi = COALESCE(excluded.cihaz_adi, sayim_cihazlari.cihaz_adi),
        kullanici_id = excluded.kullanici_id,
        durum = CASE WHEN sayim_cihazlari.durum = 'ayrildi' THEN 'aktif' ELSE sayim_cihazlari.durum END,
        son_gorulme = datetime('now')
      RETURNING id, cihaz_id, cihaz_adi, kullanici_id, durum, katilim_zamani, son_gorulme
    `).get(sayim.id, sayim.sube_id, cihazId, cihazAdi, req.user.id);
    islemGecmisiYaz({
      sayimId: sayim.id, subeId: sayim.sube_id, islem: 'cihaz_katil', kullaniciId: req.user.id,
      detay: { cihaz_id: cihazId, cihaz_adi: cihazAdi }
    });
    db.exec('COMMIT');
    canliYayinla(sayim.id);
    res.json({ cihaz: kayit });
  } catch (err) {
    geriAl();
    throw err;
  }
});

// Cihaz durum / nabız bildirimi: aktif raf, bekleyen kutu sayısı ve gönderim durumunu günceller.
// Bir cihaz koptuğunda diğer cihazlar etkilenmez; sunucu son_gorulme eşiğine göre kopukluğu tespit eder.
router.post('/:id/cihaz-durum', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
  const cihazId = typeof req.body.cihaz_id === 'string' ? req.body.cihaz_id.trim() : '';
  if (!CIHAZ_KIMLIK.test(cihazId)) return res.status(400).json({ error: 'Cihaz kimliği geçersiz' });
  const cihazAdi = typeof req.body.cihaz_adi === 'string' && req.body.cihaz_adi.trim()
    ? req.body.cihaz_adi.trim().slice(0, 80) : null;
  const bekleyen = req.body.bekleyen_sayisi == null ? null : Number(req.body.bekleyen_sayisi);
  if (bekleyen !== null && (!Number.isSafeInteger(bekleyen) || bekleyen < 0 || bekleyen > SINIRLAR.EN_BUYUK_ADET)) {
    return res.status(400).json({ error: 'Bekleyen kutu sayısı geçersiz' });
  }
  const gonderimDurumu = req.body.gonderim_durumu == null ? null : String(req.body.gonderim_durumu);
  if (gonderimDurumu !== null && !GONDERIM_DURUMLARI.has(gonderimDurumu)) {
    return res.status(400).json({ error: 'Gönderim durumu geçersiz' });
  }
  const bolumIstemciId = typeof req.body.bolum_istemci_id === 'string' && KIMLIK.test(req.body.bolum_istemci_id)
    ? req.body.bolum_istemci_id : null;
  const sonHata = typeof req.body.son_hata === 'string' && req.body.son_hata.trim()
    ? req.body.son_hata.trim().slice(0, 160) : null;

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
    }
    const bolum = bolumIstemciId ? bolumBul(sayim.id, bolumIstemciId) : null;
    const kendiBolumu = bolum && (bolum.kullanici_id === req.user.id || bolum.atanan_kullanici_id === req.user.id || yoneticiMi(req))
      ? bolum : null;
    const hedefDurum = gonderimDurumu ?? (bekleyen != null ? (bekleyen > 0 ? 'bekliyor' : 'hazir') : 'hazir');
    const kayit = db.prepare(`
      INSERT INTO sayim_cihazlari
        (sayim_id, sube_id, cihaz_id, cihaz_adi, kullanici_id, bekleyen_sayisi, gonderim_durumu, aktif_bolum_id, son_hata)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(sayim_id, cihaz_id) DO UPDATE SET
        cihaz_adi = COALESCE(excluded.cihaz_adi, sayim_cihazlari.cihaz_adi),
        kullanici_id = excluded.kullanici_id,
        durum = CASE WHEN sayim_cihazlari.durum = 'ayrildi' THEN 'aktif' ELSE sayim_cihazlari.durum END,
        bekleyen_sayisi = COALESCE(?, sayim_cihazlari.bekleyen_sayisi),
        gonderim_durumu = COALESCE(?, sayim_cihazlari.gonderim_durumu),
        aktif_bolum_id = COALESCE(excluded.aktif_bolum_id, sayim_cihazlari.aktif_bolum_id),
        son_hata = ?,
        son_gorulme = datetime('now')
      RETURNING id, cihaz_id, cihaz_adi, kullanici_id, durum, bekleyen_sayisi, gonderim_durumu, aktif_bolum_id, son_gorulme, son_senkron_zamani, son_hata
    `).get(
      sayim.id, sayim.sube_id, cihazId, cihazAdi, req.user.id, bekleyen ?? 0, hedefDurum, kendiBolumu?.id ?? null, sonHata,
      bekleyen, gonderimDurumu, sonHata
    );
    if (kendiBolumu && bekleyen !== null) {
      db.prepare('UPDATE sayim_bolumleri SET bekleyen_sayisi = ? WHERE id = ?').run(bekleyen, kendiBolumu.id);
    }
    db.exec('COMMIT');
    canliYayinla(sayim.id);
    res.json({ cihaz: kayit });
  } catch (err) {
    geriAl();
    throw err;
  }
});

// Bilgisayar canlı takip ekranı anlık verisi (yalnız yönetici ve eczacı)
router.get('/:id/canli', requireRole('admin', 'eczaci'), (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  res.json(canliDurumHesapla(sayim));
});

// Bilgisayar canlı takip SSE akışı: tek yönlü canlı olay akışı, ek npm paketi gerektirmez,
// oturum ve şube yetkisini korur; bağlantı koparsa istemci kontrollü sorgulamaya (/canli) düşer.
router.get('/:id/canli-akis', requireRole('admin', 'eczaci'), (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const mevcut = canliDinleyiciler.get(sayim.id) || new Set();
  if (mevcut.size >= CANLI_EN_FAZLA_DINLEYICI) {
    return res.status(429).json({ error: 'Bu sayım için çok fazla canlı takip ekranı açık. Kullanılmayan sekmeleri kapatın.' });
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(`event: durum\ndata: ${JSON.stringify(canliDurumHesapla(sayim))}\n\n`);
  if (!canliDinleyiciler.has(sayim.id)) canliDinleyiciler.set(sayim.id, new Set());
  canliDinleyiciler.get(sayim.id).add(res);
  const nabiz = setInterval(() => {
    try { res.write(': nabiz\n\n'); } catch { /* Bağlantı kapanınca close olayı temizler. */ }
  }, 25000);
  if (typeof nabiz.unref === 'function') nabiz.unref();
  req.on('close', () => {
    clearInterval(nabiz);
    const kume = canliDinleyiciler.get(sayim.id);
    if (kume) {
      kume.delete(res);
      if (!kume.size) canliDinleyiciler.delete(sayim.id);
    }
  });
});

// Yetkili kullanıcı açık sayıma atanmış raf(lar) ekler; teslim edilmeden sayım tamamlanamaz
router.post('/:id/raflar', requireRole('admin', 'eczaci'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
  const hamListe = Array.isArray(req.body.raflar) ? req.body.raflar : [req.body];
  if (!hamListe.length || hamListe.length > 200) return res.status(400).json({ error: 'Raf listesi geçersiz' });
  const hazir = [];
  for (const r of hamListe) {
    const nesne = typeof r === 'string' ? { ad: r } : r;
    if (!duzNesneMi(nesne) || typeof nesne.ad !== 'string' || !nesne.ad.trim() || nesne.ad.trim().length > 80) {
      return res.status(400).json({ error: 'Raf/bölüm adı 1-80 karakter olmalı' });
    }
    if (nesne.istemci_id !== undefined && (typeof nesne.istemci_id !== 'string' || !KIMLIK.test(nesne.istemci_id))) {
      return res.status(400).json({ error: 'Raf kimliği geçersiz' });
    }
    if (nesne.cihaz_id != null && (typeof nesne.cihaz_id !== 'string' || !CIHAZ_KIMLIK.test(nesne.cihaz_id))) {
      return res.status(400).json({ error: 'Cihaz kimliği geçersiz' });
    }
    hazir.push({
      ad: nesne.ad.trim(),
      istemci_id: nesne.istemci_id || `raf-${randomUUID()}`,
      atanan_kullanici_id: Number.isSafeInteger(nesne.atanan_kullanici_id) ? nesne.atanan_kullanici_id : null,
      cihaz_id: nesne.cihaz_id || null,
      cihaz_adi: typeof nesne.cihaz_adi === 'string' ? nesne.cihaz_adi.trim().slice(0, 80) : null
    });
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
    }
    const ekle = db.prepare(`
      INSERT INTO sayim_bolumleri (sayim_id, istemci_id, ad, durum, kullanici_id, atanan_kullanici_id, cihaz_id, cihaz_adi, atanmis)
      VALUES (?, ?, ?, 'atanmis', ?, ?, ?, ?, 1)
      RETURNING id, istemci_id, ad, durum, atanmis, cihaz_id, cihaz_adi, atanan_kullanici_id
    `);
    const cihazEkle = db.prepare(`
      INSERT INTO sayim_cihazlari (sayim_id, sube_id, cihaz_id, cihaz_adi, kullanici_id)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(sayim_id, cihaz_id) DO UPDATE SET son_gorulme = datetime('now')
    `);
    const eklenen = [];
    for (const r of hazir) {
      if (r.cihaz_id) cihazEkle.run(sayim.id, sayim.sube_id, r.cihaz_id, r.cihaz_adi, r.atanan_kullanici_id || req.user.id);
      const kayit = ekle.get(sayim.id, r.istemci_id, r.ad, r.atanan_kullanici_id, r.atanan_kullanici_id, r.cihaz_id, r.cihaz_adi);
      islemGecmisiYaz({
        sayimId: sayim.id, subeId: sayim.sube_id, bolumId: kayit.id, islem: 'raf_ata', kullaniciId: req.user.id,
        detay: { raf: r.ad, cihaz_id: r.cihaz_id, atanan_kullanici_id: r.atanan_kullanici_id }
      });
      eklenen.push(kayit);
    }
    sayimSurumArtir(sayim.id);
    db.exec('COMMIT');
    canliYayinla(sayim.id);
    res.status(201).json({ raflar: eklenen });
  } catch (err) {
    geriAl();
    throw err;
  }
});

// Kayıp veya arızalı cihaz için yalnız yetkili, gerekçe yazarak rafı iptal edip yeniden sayım atayabilir
router.post('/:id/raflar/:bolumId/iptal-et', requireRole('admin', 'eczaci'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
  const bolumId = Number(req.params.bolumId);
  if (!Number.isSafeInteger(bolumId) || bolumId <= 0) return res.status(400).json({ error: 'Raf geçersiz' });
  const gerekce = typeof req.body.gerekce === 'string' ? req.body.gerekce.trim() : '';
  if (gerekce.length < 3 || gerekce.length > 300) return res.status(400).json({ error: 'İptal gerekçesi 3-300 karakter olmalı' });
  const cihazDurumu = ['kayip', 'arizali'].includes(req.body.cihaz_durumu) ? req.body.cihaz_durumu : 'kayip';
  const yenidenAta = req.body.yeniden_ata !== false;
  const yeniAtanan = Number.isSafeInteger(req.body.yeni_atanan_kullanici_id) ? req.body.yeni_atanan_kullanici_id : null;
  const yeniCihazId = typeof req.body.yeni_cihaz_id === 'string' && CIHAZ_KIMLIK.test(req.body.yeni_cihaz_id) ? req.body.yeni_cihaz_id : null;
  const yeniCihazAdi = typeof req.body.yeni_cihaz_adi === 'string' ? req.body.yeni_cihaz_adi.trim().slice(0, 80) : null;

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
    }
    const bolum = db.prepare('SELECT * FROM sayim_bolumleri WHERE id = ? AND sayim_id = ?').get(bolumId, sayim.id);
    if (!bolum) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Raf bulunamadı', kod: 'RAF_BULUNAMADI' });
    }
    if (bolum.durum === 'iptal') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Bu raf zaten iptal edilmiş', kod: 'RAF_IPTAL' });
    }

    // İptal edilen rafın kısmi okumalarını geri çek ki yeniden sayılacak raf çakışmadan sıfırdan sayılabilsin
    const dusulecek = db.prepare(`
      SELECT ilac_id, COUNT(*) AS adet FROM (
        SELECT ilac_id FROM sayim_karekodlari WHERE sayim_id = ? AND bolum_id = ? AND ilac_id IS NOT NULL
        UNION ALL
        SELECT ilac_id FROM sayim_barkod_okumalari WHERE sayim_id = ? AND bolum_id = ? AND ilac_id IS NOT NULL
      ) GROUP BY ilac_id
    `).all(sayim.id, bolum.id, sayim.id, bolum.id);
    db.prepare('DELETE FROM sayim_karekodlari WHERE sayim_id = ? AND bolum_id = ?').run(sayim.id, bolum.id);
    db.prepare('DELETE FROM sayim_barkod_okumalari WHERE sayim_id = ? AND bolum_id = ?').run(sayim.id, bolum.id);
    for (const d of dusulecek) {
      const mevcut = db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, d.ilac_id);
      if (!mevcut) continue;
      const yeniAdet = Math.max(0, mevcut.sayilan - d.adet);
      if (yeniAdet === 0 && !db.prepare('SELECT 1 FROM sayim_duzeltmeleri WHERE sayim_id = ? AND ilac_id = ? LIMIT 1').get(sayim.id, d.ilac_id)) {
        db.prepare('DELETE FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').run(sayim.id, d.ilac_id);
      } else {
        db.prepare('UPDATE sayim_kalemleri SET sayilan = ? WHERE sayim_id = ? AND ilac_id = ?').run(yeniAdet, sayim.id, d.ilac_id);
      }
    }
    db.prepare(`UPDATE sayim_kontrol_kayitlari SET durum = 'yoksayildi', cozum_gerekce = ?, cozen_id = ?, cozum_zamani = datetime('now')
      WHERE sayim_id = ? AND bolum_id = ? AND durum = 'acik'`).run(gerekce, req.user.id, sayim.id, bolum.id);

    db.prepare(`UPDATE sayim_bolumleri SET durum = 'iptal', cevrimdisi_taslak = 0, iptal_gerekce = ?, iptal_eden_id = ?, iptal_zamani = datetime('now'), guncelleme = datetime('now')
      WHERE id = ?`).run(gerekce, req.user.id, bolum.id);
    if (bolum.cihaz_id) {
      db.prepare("UPDATE sayim_cihazlari SET durum = ?, gerekce = ?, son_gorulme = datetime('now') WHERE sayim_id = ? AND cihaz_id = ?")
        .run(cihazDurumu, gerekce, sayim.id, bolum.cihaz_id);
    }
    islemGecmisiYaz({
      sayimId: sayim.id, subeId: sayim.sube_id, bolumId: bolum.id, islem: 'raf_iptal',
      kullaniciId: req.user.id, neden: gerekce, detay: { cihaz_id: bolum.cihaz_id, cihaz_durumu: cihazDurumu }
    });

    let yeniRaf = null;
    if (yenidenAta) {
      const yeniIstemciId = `raf-${randomUUID()}`;
      yeniRaf = db.prepare(`
        INSERT INTO sayim_bolumleri (sayim_id, istemci_id, ad, durum, kullanici_id, atanan_kullanici_id, cihaz_id, cihaz_adi, atanmis, yeniden_atama_kaynak_id)
        VALUES (?, ?, ?, 'atanmis', ?, ?, ?, ?, 1, ?)
        RETURNING id, istemci_id, ad, durum, atanmis, cihaz_id, cihaz_adi, atanan_kullanici_id, yeniden_atama_kaynak_id
      `).get(sayim.id, yeniIstemciId, bolum.ad, yeniAtanan, yeniAtanan, yeniCihazId, yeniCihazAdi, bolum.id);
      islemGecmisiYaz({
        sayimId: sayim.id, subeId: sayim.sube_id, bolumId: yeniRaf.id, islem: 'raf_yeniden_ata',
        kullaniciId: req.user.id, neden: gerekce, detay: { kaynak_bolum_id: bolum.id, raf: bolum.ad, cihaz_id: yeniCihazId }
      });
    }
    sayimSurumArtir(sayim.id);
    db.exec('COMMIT');
    canliYayinla(sayim.id);
    res.json({ iptal_edilen_id: bolum.id, yeni_raf: yeniRaf });
  } catch (err) {
    geriAl();
    throw err;
  }
});

// Çevrimdışı oluşturulan ve ayrı bekleyen taslak rafı yetkili onayıyla eşleştirir
router.post('/:id/raflar/:bolumId/esle', requireRole('admin', 'eczaci'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
  const bolumId = Number(req.params.bolumId);
  if (!Number.isSafeInteger(bolumId) || bolumId <= 0) return res.status(400).json({ error: 'Raf geçersiz' });
  const gerekce = typeof req.body.gerekce === 'string' ? req.body.gerekce.trim() : '';
  if (gerekce.length < 3 || gerekce.length > 300) return res.status(400).json({ error: 'Eşleştirme gerekçesi 3-300 karakter olmalı' });
  const hedefBolumId = req.body.hedef_bolum_id != null ? Number(req.body.hedef_bolum_id) : null;
  if (hedefBolumId != null && (!Number.isSafeInteger(hedefBolumId) || hedefBolumId <= 0)) {
    return res.status(400).json({ error: 'Hedef raf geçersiz' });
  }
  const hedefDurum = BOLUM_DURUMLARI.has(req.body.durum) ? req.body.durum : 'bitti';

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
    }
    const taslak = db.prepare('SELECT * FROM sayim_bolumleri WHERE id = ? AND sayim_id = ?').get(bolumId, sayim.id);
    if (!taslak) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Taslak raf bulunamadı', kod: 'RAF_BULUNAMADI' });
    }
    if (!taslak.cevrimdisi_taslak && taslak.durum !== 'cevrimdisi_bekleyen') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Bu raf çevrimdışı taslak olarak beklemiyor' });
    }
    let sonucBolumId = taslak.id;
    if (hedefBolumId && hedefBolumId !== taslak.id) {
      const hedef = db.prepare('SELECT * FROM sayim_bolumleri WHERE id = ? AND sayim_id = ? AND durum != ?').get(hedefBolumId, sayim.id, 'iptal');
      if (!hedef) {
        db.exec('ROLLBACK');
        return res.status(404).json({ error: 'Hedef raf bulunamadı', kod: 'RAF_BULUNAMADI' });
      }
      db.prepare('UPDATE sayim_karekodlari SET bolum_id = ? WHERE sayim_id = ? AND bolum_id = ?').run(hedef.id, sayim.id, taslak.id);
      db.prepare('UPDATE sayim_barkod_okumalari SET bolum_id = ? WHERE sayim_id = ? AND bolum_id = ?').run(hedef.id, sayim.id, taslak.id);
      db.prepare("UPDATE sayim_bolumleri SET durum = ?, kullanici_id = COALESCE(kullanici_id, ?), guncelleme = datetime('now') WHERE id = ?")
        .run(hedefDurum, taslak.kullanici_id, hedef.id);
      db.prepare("UPDATE sayim_bolumleri SET durum = 'iptal', cevrimdisi_taslak = 0, iptal_gerekce = ?, iptal_eden_id = ?, iptal_zamani = datetime('now'), guncelleme = datetime('now') WHERE id = ?")
        .run(`Hedef rafa (#${hedef.id}) eşlendi: ${gerekce}`, req.user.id, taslak.id);
      sonucBolumId = hedef.id;
    } else {
      db.prepare("UPDATE sayim_bolumleri SET cevrimdisi_taslak = 0, durum = ?, guncelleme = datetime('now') WHERE id = ?")
        .run(hedefDurum, taslak.id);
    }
    db.prepare(`UPDATE sayim_kontrol_kayitlari SET durum = 'cozuldu', cozum_gerekce = ?, cozen_id = ?, cozum_zamani = datetime('now')
      WHERE sayim_id = ? AND bolum_id = ? AND tur = 'cevrimdisi_taslak' AND durum = 'acik'`).run(gerekce, req.user.id, sayim.id, taslak.id);
    islemGecmisiYaz({
      sayimId: sayim.id, subeId: sayim.sube_id, bolumId: sonucBolumId, islem: 'raf_esle',
      kullaniciId: req.user.id, neden: gerekce, detay: { taslak_bolum_id: taslak.id, hedef_bolum_id: hedefBolumId }
    });
    sayimSurumArtir(sayim.id);
    db.exec('COMMIT');
    canliYayinla(sayim.id);
    res.json({ bolum_id: sonucBolumId, durum: hedefDurum });
  } catch (err) {
    geriAl();
    throw err;
  }
});

function okumalariDogrula(b) {
  if (!duzNesneMi(b)) return 'Geçersiz istek gövdesi';
  if (b.bolum !== undefined && b.bolum !== null) {
    const { istemci_id: id, ad, durum, cihaz_id: cihazId, beklenen_kayit: beklenenKayit,
      bekleyen_sayisi: bekleyenSayisi, gonderim_durumu: gonderimDurumu } = b.bolum;
    if (!duzNesneMi(b.bolum) || typeof id !== 'string' || !KIMLIK.test(id)) return 'Bölüm kimliği geçersiz';
    if (typeof ad !== 'string' || !ad.trim() || ad.trim().length > 80) return 'Raf/bölüm adı 1-80 karakter olmalı';
    if (durum !== undefined && !BOLUM_DURUMLARI.has(durum)) return 'Bölüm durumu geçersiz';
    if (cihazId != null && (typeof cihazId !== 'string' || !CIHAZ_KIMLIK.test(cihazId))) return 'Cihaz kimliği geçersiz';
    if (b.bolum.raf_ac === true && (!cihazId || b.paketli !== true)) return 'Raf açmak için cihaz kimliği gerekli';
    if (b.bolum.raf_etiketi_id != null && !rafEtiketiKimligiGecerli(b.bolum.raf_etiketi_id)) return 'Raf etiketi kimliği geçersiz';
    if (beklenenKayit != null && (!Number.isSafeInteger(beklenenKayit) || beklenenKayit < 0)) return 'Beklenen kayıt sayısı geçersiz';
    if (bekleyenSayisi != null && (!Number.isSafeInteger(bekleyenSayisi) || bekleyenSayisi < 0 || bekleyenSayisi > SINIRLAR.EN_BUYUK_ADET)) return 'Bekleyen kutu sayısı geçersiz';
    if (gonderimDurumu != null && !GONDERIM_DURUMLARI.has(gonderimDurumu)) return 'Gönderim durumu geçersiz';
  }
  const liste = b.okumalar ?? [];
  const sinir = b.paketli === true ? PAKET_BOYUTU : EN_COK_OKUMA;
  if (!Array.isArray(liste) || liste.length > sinir) return `Bir seferde en fazla ${sinir} okuma gönderilebilir`;
  if (b.paketli === true && (!b.bolum || b.bolum.durum === 'bitti')) return 'Paket için açık bir raf gerekli';
  if (!liste.length && !b.bolum) return 'Okuma listesi boş';
  const kimlikler = new Set();
  const siralar = new Set();
  for (const o of liste) {
    if (!duzNesneMi(o) || typeof o.id !== 'string' || !KIMLIK.test(o.id)) return 'Okuma kimliği geçersiz';
    if (typeof o.ham !== 'string' || !o.ham.trim() || o.ham.length > 240) return 'Okunan kod 1-240 karakter olmalı';
    if (rafEtiketiMi(o.ham)) return 'Raf etiketi ürün okuması olarak gönderilemez';
    if (o.yeniden_okuma_id != null && (typeof o.yeniden_okuma_id !== 'string' || !KIMLIK.test(o.yeniden_okuma_id))) return 'İlk okuma kimliği geçersiz';
    if (kimlikler.has(o.id)) return 'Aynı okuma kimliği iki kez gönderildi';
    kimlikler.add(o.id);
    if (b.paketli === true) {
      if (!Number.isSafeInteger(o.sira) || o.sira < 1 || siralar.has(o.sira)) return 'Okuma sıra numarası geçersiz';
      siralar.add(o.sira);
    }
  }
  return null;
}

function bolumBul(sayimId, istemciId) {
  return db.prepare(`SELECT id, istemci_id, ad, durum, kullanici_id, atanan_kullanici_id, paket_surumu,
    atanmis, cevrimdisi_taslak, beklenen_kayit, baslangic, cihaz_id, raf_etiketi_id
    FROM sayim_bolumleri WHERE sayim_id = ? AND istemci_id = ?`)
    .get(sayimId, istemciId);
}

router.get('/:id/raflar/:istemciId/eksikler', requireRole('admin', 'eczaci'), (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  const bolum = sayim && bolumBul(sayim.id, req.params.istemciId);
  if (!bolum || bolum.durum === 'iptal') return res.status(404).json({ error: 'Raf bulunamadı' });
  const ad = rafAnahtar(rafEtiketiBul(sayim.sube_id, bolum.raf_etiketi_id)?.ad || bolum.ad);
  const kapsam = kapsamOku(sayim);
  const adaylar = db.prepare(`
    SELECT i.id, i.ad, i.barkod, i.kategori, i.urun_tipi, i.raf_konumu
    FROM ilaclar i
    LEFT JOIN ilac_stok st ON st.ilac_id = i.id AND st.sube_id = @sube
    LEFT JOIN sayim_baslangic_stoklari bs ON bs.sayim_id = @sayim AND bs.ilac_id = i.id
    WHERE COALESCE(bs.stok, st.stok, 0) > 0 AND i.raf_konumu IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM sayim_karekodlari c WHERE c.bolum_id = @raf AND c.ilac_id = i.id)
      AND NOT EXISTS (SELECT 1 FROM sayim_barkod_okumalari o WHERE o.bolum_id = @raf AND o.ilac_id = i.id)
    ORDER BY i.ad, i.id
  `).all({ sube: sayim.sube_id, sayim: sayim.id, raf: bolum.id });
  const satirlar = adaylar.filter((i) => kapsamdaMi(kapsam, i) && rafAnahtar(i.raf_konumu) === ad)
    .map(({ id, ad, barkod }) => ({ id, ad, barkod }));
  res.json({ satirlar });
});

router.get('/:id/stok-karsilastirma', requireRole('admin', 'eczaci'), (req, res) => {
  if (process.env.ECZANEM_RAF_STOK_KARSILASTIRMA === '0') return res.status(404).json({ error: 'Stok karşılaştırması kapalı.' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim || sayim.tur !== 'karekod') return res.status(404).json({ error: 'Sayım bulunamadı' });
  const tamam = sayim.durum === 'tamamlandi';
  const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 100));
  const offset = Math.min(1e9, Math.max(0, Number.parseInt(req.query.offset, 10) || 0));
  const satirlar = db.prepare(`
    SELECT i.id, i.ad, bs.stok AS once, k.sayilan,
           ${tamam ? 'k.sistem_stok + k.fark' : 'NULL'} AS sonra
    FROM sayim_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id
    LEFT JOIN sayim_baslangic_stoklari bs ON bs.sayim_id = k.sayim_id AND bs.ilac_id = k.ilac_id
    WHERE k.sayim_id = ? ORDER BY i.ad, i.id LIMIT ? OFFSET ?
  `).all(sayim.id, limit + 1, offset);
  res.json({ satirlar: satirlar.slice(0, limit), daha: satirlar.length > limit });
});

router.get('/:id/raflar/:istemciId/ozet', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  const bolum = sayim && bolumBul(sayim.id, req.params.istemciId);
  const yetkili = yoneticiMi(req);
  if (!bolum || (!yetkili && ![bolum.kullanici_id, bolum.atanan_kullanici_id].includes(req.user.id))) {
    return res.status(404).json({ error: 'Raf bulunamadı' });
  }
  const etkin = db.prepare(`
    SELECT COALESCE(c.okuma_id, 'seri:' || c.id) AS id, c.gtin, c.seri_no, c.parti_no, c.skt, 0 AS seri_yok,
      i.id AS ilac_id, i.ad AS ilac_adi, i.barkod, c.kullanici_id, c.zaman AS sunucu_zamani
    FROM sayim_karekodlari c LEFT JOIN ilaclar i ON i.id = c.ilac_id WHERE c.bolum_id = ?
    UNION ALL
    SELECT o.okuma_id, o.barkod, NULL, NULL, NULL, 1, i.id, i.ad, o.barkod, o.kullanici_id, o.zaman
    FROM sayim_barkod_okumalari o LEFT JOIN ilaclar i ON i.id = o.ilac_id WHERE o.bolum_id = ?
  `).all(bolum.id, bolum.id);
  const kutular = new Map(etkin.map((o) => [o.id, { ...o, gtin: gtinAnahtar(o.gtin), durum: o.ilac_id ? 'onayli' : 'kontrol' }]));
  const gecmis = db.prepare(`
    SELECT islem, neden, detay, zaman, kullanici_id, onceki_miktar, yeni_miktar FROM sayim_islem_gecmisi
    WHERE sayim_id = ? AND bolum_id = ? AND islem IN ('geri_al', 'kontrol_coz', 'duzeltme')
    ORDER BY id
  `).all(sayim.id, bolum.id).map((g) => ({ ...g, detay: g.detay ? JSON.parse(g.detay) : null }));
  const geriAlinanlar = new Set(gecmis.filter((g) => g.islem === 'geri_al').map((g) => g.detay?.okuma_id));
  const incelemeler = new Map(gecmis.filter((g) => g.detay?.karar === 'incele').map((g) => [g.detay.kontrol_id, g.neden]));
  const kontroller = acikKontroller(sayim.id).filter((k) => k.bolum_id === bolum.id).map((k) => ({
    ...k, inceleme: incelemeler.get(k.id) ?? null,
    aciklama: !yetkili && k.tur === 'hareket_belirsiz' ? 'Rafın yeniden sayılması gerekiyor' : k.aciklama
  }));
  const paket = db.prepare('SELECT sonuc FROM sayim_okuma_yanitlari WHERE bolum_id = ? ORDER BY sira').all(bolum.id);
  for (const { sonuc } of paket) {
    const o = JSON.parse(sonuc);
    if (geriAlinanlar.has(o.id) || (o.sayima_alindi && !kutular.has(o.id))) continue;
    const eski = kutular.get(o.id);
    kutular.set(o.id, {
      id: o.id, gtin: o.gtin ?? eski?.gtin, barkod: o.barkod ?? eski?.barkod,
      seri_no: o.seri_no, parti_no: o.parti_no, skt: o.skt, seri_yok: o.seri_yok,
      ilac_id: o.ilac_id, ilac_adi: o.ilac_adi, cihaz_id: o.cihaz_id,
      kullanici_id: o.kullanici_id ?? eski?.kullanici_id ?? bolum.kullanici_id,
      okuma_zamani: o.okuma_zamani, sunucu_zamani: o.sunucu_zamani ?? eski?.sunucu_zamani,
      ...(o.raf_uyarisi ? { raf_uyarisi: o.raf_uyarisi } : {}),
      neden: o.durum, durum: o.sayima_alindi ? 'onayli' : o.durum === 'zaten' ? 'tekrar' : 'kontrol'
    });
  }
  for (const k of kontroller) {
    const o = kutular.get(k.okuma_id);
    if (o?.durum === 'kontrol') o.neden ??= k.tur;
  }
  const okumalar = [...kutular.values()].map((o) => {
    if (yetkili) return { ...o, sayim_id: sayim.id, sube_id: sayim.sube_id, bolum_id: bolum.id };
    const { id, gtin, barkod, parti_no, skt, seri_yok, ilac_adi, neden, durum, seri_no } = o;
    return { id, gtin, barkod, parti_no, skt, seri_yok, ilac_adi, neden, durum,
      okuma_zamani: o.okuma_zamani, sunucu_zamani: o.sunucu_zamani,
      ...(o.raf_uyarisi ? { raf_uyarisi: o.raf_uyarisi } : {}),
      seri_no: o.kullanici_id === req.user.id ? seri_no : null };
  });
  res.json({ durum: bolum.durum, sayim_durumu: sayim.durum, okumalar, kontroller, ...(yetkili ? { gecmis } : {}) });
});

function paketDurumu(bolum) {
  const { son_sira, kayit_sayisi } = db.prepare(`
    SELECT COALESCE(MAX(sira), 0) AS son_sira, COUNT(*) AS kayit_sayisi FROM sayim_okuma_yanitlari WHERE bolum_id = ?
  `).get(bolum.id);
  return { id: bolum.id, istemci_id: bolum.istemci_id, ad: bolum.ad, durum: bolum.durum, surum: bolum.paket_surumu, son_sira, kayit_sayisi,
    ...(bolum.raf_etiketi_id ? { raf_etiketi_id: bolum.raf_etiketi_id } : {}) };
}

// Okumalar: her biri telefonda üretilmiş kimlikle gelir. Seri numaralı kutu sayımda bir kez sayılır
// (sayım, GTIN, seri tekil); seri numarasız barkod her okumada +1'dir ama aynı okuma kimliği ikinci kez
// yazılmaz. Yanıt kaybolup telefon aynı paketi yeniden gönderirse sayaç artmaz (ayni_okuma: true).
router.post('/:id/okumalar', (req, res) => {
  const hata = okumalariDogrula(req.body);
  if (hata) return res.status(400).json({ error: hata });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
  const kapsam = kapsamOku(sayim);
  const paketli = req.body.paketli === true;
  const urunBul = urunBulucu();
  const bugun = yerelGun();

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
    }
    let bolum = null;
    let oncekiBolum;
    let rafEtiketi;
    const uyarilar = [];
    if (req.body.bolum) {
      const {
        istemci_id: istemciId, ad: girilenAd, durum = 'acik', raf_etiketi_id: etiketId,
        cihaz_id: cihazId = null, cihaz_adi: cihazAdi = null,
        cevrimdisi_taslak: cevrimdisiTaslak = false, beklenen_kayit: beklenenKayit = null,
        bekleyen_sayisi: bekleyenSayisi = null, gonderim_durumu: gonderimDurumu = null
      } = req.body.bolum;
      oncekiBolum = bolumBul(sayim.id, istemciId);
      if (oncekiBolum?.durum === 'iptal') {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'Bu raf iptal edildi; yeni atanan rafla devam edin', kod: 'RAF_IPTAL' });
      }
      if ((paketli || oncekiBolum?.paket_surumu != null) && oncekiBolum && oncekiBolum.kullanici_id != null && oncekiBolum.kullanici_id !== req.user.id) {
        db.exec('ROLLBACK');
        return res.status(403).json({ error: 'Bu raf başka bir kullanıcıya ait' });
      }
      if (oncekiBolum?.atanan_kullanici_id != null && oncekiBolum.atanan_kullanici_id !== req.user.id && !yoneticiMi(req)) {
        db.exec('ROLLBACK');
        return res.status(403).json({ error: 'Bu raf başka bir kullanıcıya atanmış' });
      }
      if (oncekiBolum?.paket_surumu != null && (!paketli || oncekiBolum.durum === 'bitti')) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'Bu raf açık paket gönderimine uygun değil', kod: 'RAF_PAKET_DURUMU' });
      }
      if (oncekiBolum?.raf_etiketi_id && etiketId && oncekiBolum.raf_etiketi_id !== etiketId) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'Bu bölüm başka bir raf etiketiyle eşleşmiş.' });
      }
      const bagliEtiketId = oncekiBolum?.raf_etiketi_id || etiketId;
      if (bagliEtiketId) {
        rafEtiketi = rafEtiketiBul(sayim.sube_id, bagliEtiketId);
        if (!rafEtiketi) {
          db.exec('ROLLBACK');
          return rafEtiketiYok(res);
        }
        if (oncekiBolum && !oncekiBolum.raf_etiketi_id && rafAnahtar(oncekiBolum.ad) !== rafAnahtar(rafEtiketi.ad)) {
          db.exec('ROLLBACK');
          return res.status(409).json({ error: 'Raf etiketi bu bölümle eşleşmiyor.' });
        }
      } else if (rafEtiketiAcik()) {
        rafEtiketi = db.prepare('SELECT id, ad FROM raf_etiketleri WHERE sube_id = ? AND ad_anahtari = ?')
          .get(sayim.sube_id, rafAnahtar(oncekiBolum?.ad ?? girilenAd));
      }
      const ad = rafEtiketi?.ad ?? girilenAd;
      const rafAdi = rafAnahtar(ad);
      const ayniAdliBolumler = db.prepare(`
        SELECT b.id, b.istemci_id, b.ad, b.raf_etiketi_id, b.durum, b.cihaz_id, b.cihaz_adi, b.kullanici_id, b.atanan_kullanici_id,
               u.ad_soyad AS kullanici_adi, a.ad_soyad AS atanan_adi
        FROM sayim_bolumleri b
        LEFT JOIN kullanicilar u ON u.id = b.kullanici_id
        LEFT JOIN kullanicilar a ON a.id = b.atanan_kullanici_id
        WHERE b.sayim_id = ? AND b.durum != 'iptal'
      `).all(sayim.id).filter((r) => r.raf_etiketi_id && rafEtiketi ? r.raf_etiketi_id === rafEtiketi.id : rafAnahtar(r.ad) === rafAdi);
      const ayniRaf = !oncekiBolum ? ayniAdliBolumler[0] : null;
      if (req.body.bolum.raf_ac === true) {
        const rafCihazi = oncekiBolum?.cihaz_id ?? ayniRaf?.cihaz_id;
        const baskaKullanici = ayniRaf && ((ayniRaf.kullanici_id != null && ayniRaf.kullanici_id !== req.user.id)
          || (ayniRaf.atanan_kullanici_id != null && ayniRaf.atanan_kullanici_id !== req.user.id));
        if ((rafCihazi && rafCihazi !== cihazId) || baskaKullanici) {
          const kaynak = ayniRaf || oncekiBolum;
          const kisi = kaynak?.kullanici_adi || kaynak?.atanan_adi || null;
          const cihazEtiket = kaynak?.cihaz_adi || kaynak?.cihaz_id || null;
          const detay = [kisi, cihazEtiket].filter(Boolean).join(' · ');
          db.exec('ROLLBACK');
          return res.status(409).json({
            error: detay
              ? `"${ad.trim()}" rafı şu anda ${detay} tarafından sayılıyor.`
              : 'Bu raf başka bir telefonda açık veya o telefona atanmış.',
            kod: 'RAF_BASKA_CIHAZ',
            cakisan: {
              bolum_id: kaynak?.id ?? null,
              ad: kaynak?.ad ?? ad.trim(),
              durum: kaynak?.durum ?? null,
              kullanici_adi: kisi,
              cihaz_id: kaynak?.cihaz_id ?? null,
              cihaz_adi: kaynak?.cihaz_adi ?? null
            }
          });
        }
        if (ayniRaf) {
          db.exec('ROLLBACK');
          return res.status(409).json({ error: 'Bu raf sayımda zaten var. Raflarım ekranından açın.', kod: 'RAF_ZATEN_VAR' });
        }
      } else {
        // Eski istemci veya çevrimdışı açılıp sonradan senkronize olan ikinci çalışan aynı rafa girdiyse uyar.
        const baskaAciklar = ayniAdliBolumler.filter((r) => r.istemci_id !== istemciId
          && ['atanmis', 'acik', 'duraklatildi', 'cevrimdisi_bekleyen'].includes(r.durum)
          && ((r.kullanici_id != null && r.kullanici_id !== req.user.id) || (cihazId && r.cihaz_id && r.cihaz_id !== cihazId)));
        for (const r of baskaAciklar) {
          const kisi = r.kullanici_adi || r.atanan_adi || 'Başka bir çalışan';
          uyarilar.push({
            kod: 'AYNI_RAF_CAKISMA',
            bolum_id: r.id,
            raf: r.ad,
            kullanici_adi: r.kullanici_adi || r.atanan_adi || null,
            cihaz_id: r.cihaz_id || null,
            cihaz_adi: r.cihaz_adi || null,
            mesaj: `"${r.ad}" rafında ${kisi} de sayım yapıyor.`
          });
        }
      }
      const yeniCevrimdisi = !oncekiBolum && cevrimdisiTaslak === true;
      const cevrimdisiBekliyor = yeniCevrimdisi || Boolean(oncekiBolum?.cevrimdisi_taslak);
      const hedefDurum = cevrimdisiBekliyor ? 'cevrimdisi_bekleyen' : durum;
      const temizCihazAdi = typeof cihazAdi === 'string' && cihazAdi.trim() ? cihazAdi.trim().slice(0, 80) : null;
      const guncelBekleyen = bekleyenSayisi != null ? bekleyenSayisi : 0;
      const guncelGonderim = gonderimDurumu || (guncelBekleyen > 0 ? 'gonderiliyor' : 'hazir');
      bolum = db.prepare(`INSERT INTO sayim_bolumleri (sayim_id, istemci_id, ad, durum, kullanici_id, cihaz_id, cihaz_adi,
          cevrimdisi_taslak, beklenen_kayit, bekleyen_sayisi, raf_etiketi_id, son_senkron_zamani)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(sayim_id, istemci_id) DO UPDATE SET
          ad = excluded.ad,
          raf_etiketi_id = COALESCE(sayim_bolumleri.raf_etiketi_id, excluded.raf_etiketi_id),
          durum = CASE WHEN sayim_bolumleri.cevrimdisi_taslak = 1 THEN 'cevrimdisi_bekleyen' ELSE excluded.durum END,
          kullanici_id = COALESCE(sayim_bolumleri.kullanici_id, excluded.kullanici_id),
          cihaz_id = COALESCE(excluded.cihaz_id, sayim_bolumleri.cihaz_id),
          cihaz_adi = COALESCE(excluded.cihaz_adi, sayim_bolumleri.cihaz_adi),
          beklenen_kayit = COALESCE(excluded.beklenen_kayit, sayim_bolumleri.beklenen_kayit),
          bekleyen_sayisi = excluded.bekleyen_sayisi,
          son_senkron_zamani = datetime('now'),
          guncelleme = datetime('now')
        RETURNING id, istemci_id, ad, durum, baslangic, cevrimdisi_taslak, beklenen_kayit, raf_etiketi_id`)
        .get(sayim.id, istemciId, ad.trim(), hedefDurum, req.user.id, cihazId,
          temizCihazAdi, yeniCevrimdisi ? 1 : 0, beklenenKayit, guncelBekleyen, rafEtiketi?.id ?? null);
      if (cihazId) {
        db.prepare(`
          INSERT INTO sayim_cihazlari (sayim_id, sube_id, cihaz_id, cihaz_adi, kullanici_id, bekleyen_sayisi, gonderim_durumu, son_senkron_zamani, aktif_bolum_id, son_hata)
          VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, NULL)
          ON CONFLICT(sayim_id, cihaz_id) DO UPDATE SET
            cihaz_adi = COALESCE(excluded.cihaz_adi, sayim_cihazlari.cihaz_adi),
            kullanici_id = excluded.kullanici_id,
            durum = CASE WHEN sayim_cihazlari.durum = 'ayrildi' THEN 'aktif' ELSE sayim_cihazlari.durum END,
            bekleyen_sayisi = excluded.bekleyen_sayisi,
            gonderim_durumu = excluded.gonderim_durumu,
            son_senkron_zamani = datetime('now'),
            aktif_bolum_id = excluded.aktif_bolum_id,
            son_hata = NULL,
            son_gorulme = datetime('now')
        `).run(sayim.id, sayim.sube_id, cihazId, temizCihazAdi, req.user.id, guncelBekleyen, guncelGonderim, bolum.id);
      }
      if (yeniCevrimdisi) {
        db.prepare(`INSERT OR IGNORE INTO sayim_kontrol_kayitlari (sayim_id, bolum_id, okuma_id, tur, aciklama)
          VALUES (?, ?, ?, 'cevrimdisi_taslak', ?)`).run(sayim.id, bolum.id, `taslak:${bolum.id}`, `Çevrimdışı oluşturulan "${bolum.ad}" taslağı eşleşme bekliyor`);
      }
    }
    const liste = req.body.okumalar || [];
    const kayitliYanitlar = new Map();
    const sayimYanitlari = new Map();
    if (paketli) {
      const oku = db.prepare('SELECT sira, okuma_id, sonuc FROM sayim_okuma_yanitlari WHERE bolum_id = ? AND (sira = ? OR okuma_id = ?)');
      const sayimdaOku = db.prepare(`
        SELECT y.sonuc FROM sayim_okuma_yanitlari y
        JOIN sayim_bolumleri b ON b.id = y.bolum_id
        WHERE b.sayim_id = ? AND y.okuma_id = ? LIMIT 1
      `);
      for (const o of liste) {
        const kayitlar = oku.all(bolum.id, o.sira, o.id);
        if (kayitlar.some((k) => k.sira !== o.sira || k.okuma_id !== o.id)) {
          db.exec('ROLLBACK');
          return res.status(409).json({ error: 'Okuma kimliği ve sıra numarası uyuşmuyor', kod: 'RAF_SIRA_UYUSMAZLIGI' });
        }
        if (kayitlar.length) {
          kayitliYanitlar.set(o.id, JSON.parse(kayitlar[0].sonuc));
        } else {
          const oncekiYanit = sayimdaOku.get(sayim.id, o.id);
          if (oncekiYanit) sayimYanitlari.set(o.id, JSON.parse(oncekiYanit.sonuc));
        }
      }
    }
    const seriEkle = db.prepare(`INSERT INTO sayim_karekodlari (sayim_id, gtin, seri_no, parti_no, skt, ilac_id, kullanici_id, bolum_id, okuma_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`);
    const seriOku = db.prepare("SELECT okuma_id, ilac_id FROM sayim_karekodlari WHERE sayim_id = ? AND ltrim(trim(gtin), '0') = ? AND seri_no = ?");
    const seriOkumaIdOku = db.prepare('SELECT okuma_id, ilac_id FROM sayim_karekodlari WHERE sayim_id = ? AND okuma_id = ?');
    const eslesenSeriyiSay = db.prepare(`
      UPDATE sayim_karekodlari SET ilac_id = ?, parti_no = ?, skt = ?, kullanici_id = ?, okuma_id = ?, zaman = datetime('now')
      WHERE sayim_id = ? AND bolum_id = ? AND gtin = ? AND seri_no = ? AND ilac_id IS NULL AND okuma_id = ?
        AND EXISTS (SELECT 1 FROM sayim_kontrol_kayitlari k WHERE k.sayim_id = sayim_karekodlari.sayim_id
          AND k.bolum_id = sayim_karekodlari.bolum_id AND k.okuma_id = sayim_karekodlari.okuma_id
          AND k.tur IN ('katalogda_yok', 'kapsam_disi') AND k.durum = 'acik')
    `);
    const barkodEkle = db.prepare(`INSERT INTO sayim_barkod_okumalari (sayim_id, okuma_id, bolum_id, barkod, parti_no, skt, ilac_id, kullanici_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(sayim_id, okuma_id) DO NOTHING`);
    const barkodOku = db.prepare('SELECT okuma_id, ilac_id FROM sayim_barkod_okumalari WHERE sayim_id = ? AND okuma_id = ?');
    const sinir = sonHareket();
    const kalemOku = db.prepare('SELECT sayilan, yeniden_sayim, yeniden_sayim_nedeni FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?');
    const kontrolEkle = db.prepare(`INSERT OR IGNORE INTO sayim_kontrol_kayitlari (sayim_id, bolum_id, ilac_id, okuma_id, kod, tur, aciklama)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    const eskiKontrolOku = db.prepare(`
      SELECT k.id, k.tur, y.sonuc FROM sayim_kontrol_kayitlari k
      JOIN sayim_okuma_yanitlari y ON y.bolum_id = k.bolum_id AND y.okuma_id = k.okuma_id
      WHERE k.sayim_id = ? AND k.bolum_id = ? AND k.okuma_id = ? AND k.durum = 'acik'
        AND k.tur IN ('katalogda_yok', 'kapsam_disi', 'skt_belirsiz')
    `);
    const araHareketBul = db.prepare(`SELECT id, tip, adet, aciklama, tarih FROM stok_hareketleri
      WHERE ilac_id = ? AND sube_id = ? AND tarih >= ? ORDER BY id DESC`);
    let seriVar = false;
    let degisiklikVar = Boolean(req.body.bolum && (!oncekiBolum || bolum.durum !== oncekiBolum.durum || bolum.ad !== oncekiBolum.ad));

    const okuVeSay = (o) => {
      const { karekod: k, barkod: duzBarkod, hata, gtin: hataGtin, seri_no: hataSeri, parti_no: hataParti } = rafOkumasiCoz(o.ham);
      if (hata) {
        const tur = hata === 'skt_belirsiz' ? 'skt_belirsiz' : 'bozuk';
        kontrolEkle.run(sayim.id, bolum?.id ?? null, null, o.id, hataGtin || null, tur,
          tur === 'skt_belirsiz' ? 'Karekoddaki tarih eksik veya geçersiz' : 'Karekod okunamadı');
        degisiklikVar = true;
        return { id: o.id, durum: tur, gtin: gtinAnahtar(hataGtin) || null, seri_no: hataSeri, parti_no: hataParti };
      }
      const kod = k ? k.gtin : duzBarkod;
      const ilac = urunBul(kod);
      const kapsamda = kapsamdaMi(kapsam, ilac);
      const ilacId = kapsamda ? ilac.id : null;
      const temel = {
        id: o.id, gtin: gtinAnahtar(kod), seri_no: k?.seri_no || null, parti_no: k?.parti_no || null, skt: k?.skt || null,
        skt_durumu: sktDurumu(k?.skt, bugun), seri_yok: !k?.seri_no, ilac_id: ilac?.id ?? null, ilac_adi: ilac?.ad ?? null
      };
      let yeni;
      let onceki;
      if (k?.seri_no) {
        seriVar = true;
        yeni = seriEkle.run(sayim.id, temel.gtin, k.seri_no, k.parti_no, k.skt, ilacId, req.user.id, bolum?.id ?? null, o.id).changes > 0;
        if (!yeni && paketli && ilacId && o.yeniden_okuma_id && o.yeniden_okuma_id !== o.id) {
          yeni = eslesenSeriyiSay.run(ilacId, k.parti_no, k.skt, req.user.id, o.id, sayim.id, bolum.id,
            temel.gtin, k.seri_no, o.yeniden_okuma_id).changes > 0;
        }
        if (!yeni) onceki = seriOku.get(sayim.id, temel.gtin, k.seri_no) || seriOkumaIdOku.get(sayim.id, o.id);
      } else {
        yeni = barkodEkle.run(sayim.id, o.id, bolum?.id ?? null, k ? k.barkod : duzBarkod, temel.parti_no, temel.skt, ilacId, req.user.id).changes > 0;
        if (!yeni) onceki = barkodOku.get(sayim.id, o.id);
      }
      if (yeni && ilacId) sayimaEkle(sayim, ilacId, 1, sinir, req.user.id);
      const durum = !yeni ? 'zaten' : !ilac ? 'katalogda_yok' : !kapsamda ? 'kapsam_disi' : 'eklendi';
      const beklenenRaf = ilac?.raf_konumu?.trim();
      const okunanRaf = rafEtiketi?.ad || bolum?.ad;
      const rafUyarisi = durum === 'eklendi' && process.env.ECZANEM_RAF_YANLIS_RAF_UYARISI !== '0' && okunanRaf && beklenenRaf &&
        rafAnahtar(beklenenRaf) !== rafAnahtar(okunanRaf) ?
        { kod: 'YANLIS_RAFTAKI_URUN', okunan_raf: okunanRaf, beklenen_raf: beklenenRaf } : null;
      if (yeni) degisiklikVar = true;
      if (durum === 'katalogda_yok' || durum === 'kapsam_disi') {
        kontrolEkle.run(sayim.id, bolum?.id ?? null, ilac?.id ?? null, o.id, temel.gtin, durum,
          durum === 'katalogda_yok' ? 'Ürün katalogda bulunamadı' : 'Ürün sayım kapsamı dışında');
      }
      // Tarama ile sunucuya aktarım arasında satış, iade veya mal kabul olduysa (zaman belirsizse)
      // satırı yeniden sayıma gönder; mevcut sonraki net hareket hesabı korunur.
      if (yeni && ilacId && (o.zaman != null || o.zaman_belirsiz === true)) {
        const taramaBas = o.zaman_belirsiz === true
          ? (bolum?.baslangic || sayim.baslangic)
          : utcSqlZamani(o.zaman);
        if (taramaBas) {
          const araHareketler = araHareketBul.all(ilacId, sayim.sube_id, taramaBas);
          const araHareket = araHareketler[0];
          if (araHareket) {
            const neden = `Tarama ile aktarım arasında ${hareketMetni(araHareketler)} (${araHareket.aciklama || araHareket.tip})`;
            db.prepare('UPDATE sayim_kalemleri SET yeniden_sayim = 1, yeniden_sayim_nedeni = ? WHERE sayim_id = ? AND ilac_id = ?')
              .run(neden, sayim.id, ilacId);
            const mevcutAcik = db.prepare("SELECT 1 FROM sayim_kontrol_kayitlari WHERE sayim_id = ? AND ilac_id = ? AND tur = 'hareket_belirsiz' AND durum = 'acik' LIMIT 1")
              .get(sayim.id, ilacId);
            if (!mevcutAcik) {
              kontrolEkle.run(sayim.id, bolum?.id ?? null, ilacId, `hareket:${ilacId}:${araHareket.id}`, temel.gtin, 'hareket_belirsiz', neden);
            }
            islemGecmisiYaz({
              sayimId: sayim.id, subeId: sayim.sube_id, bolumId: bolum?.id ?? null, ilacId,
              islem: 'hareket_uyarisi', kullaniciId: req.user.id, neden,
              detay: { hareket_id: araHareket.id, tarama_zamani: taramaBas, hareket_zamani: araHareket.tarih }
            });
          }
        }
      }
      const kalem = ilacId ? kalemOku.get(sayim.id, ilacId) : null;
      const sayilan = ilacId ? kalem?.sayilan ?? 0 : null;
      const ayniOkuma = onceki?.okuma_id === o.id;
      const sayimaAlindi = durum === 'eklendi' || (ayniOkuma && onceki.ilac_id != null);
      if (paketli && yeni && ilacId && k?.seri_no && o.yeniden_okuma_id) {
        const kontrol = eskiKontrolOku.get(sayim.id, bolum.id, o.yeniden_okuma_id);
        const ilk = kontrol && JSON.parse(kontrol.sonuc);
        if (ilk?.gtin === temel.gtin && ilk.seri_no === k.seri_no) {
          const neden = 'Yeniden okunan karekod sunucuda onaylandı';
          db.prepare(`UPDATE sayim_kontrol_kayitlari
            SET durum = 'yeniden_sayildi', cozum_gerekce = ?, cozen_id = ?, cozum_zamani = datetime('now') WHERE id = ?`)
            .run(neden, req.user.id, kontrol.id);
          islemGecmisiYaz({
            sayimId: sayim.id, subeId: sayim.sube_id, bolumId: bolum.id, ilacId, islem: 'kontrol_coz',
            kullaniciId: req.user.id, neden, detay: { kontrol_id: kontrol.id, tur: kontrol.tur, karar: 'yeniden_sayildi', okuma_id: o.id }
          });
        }
      }
      return { ...temel, barkod: ilac?.barkod || kod, durum, ayni_okuma: ayniOkuma, sayima_alindi: sayimaAlindi, sayilan,
        ...(kalem?.yeniden_sayim ? { yeniden_sayim: true, yeniden_sayim_mesaji: yenidenSayimMesaji(req, ilac.ad, kalem.yeniden_sayim_nedeni) } : {}), ...(rafUyarisi ? { raf_uyarisi: rafUyarisi } : {}) };
    };
    const yanitEkle = paketli ? db.prepare('INSERT INTO sayim_okuma_yanitlari (bolum_id, sira, okuma_id, sonuc) VALUES (?, ?, ?, ?)') : null;
    const sonuclar = liste.map((o) => {
      if (kayitliYanitlar.has(o.id)) return kayitliYanitlar.get(o.id);
      if (sayimYanitlari.has(o.id)) {
        const ilkSonuc = sayimYanitlari.get(o.id);
        if (paketli) yanitEkle.run(bolum.id, o.sira, o.id, JSON.stringify(ilkSonuc));
        return ilkSonuc;
      }
      const sonuc = okuVeSay(o);
      if (paketli) {
        Object.assign(sonuc, {
          kullanici_id: req.user.id, cihaz_id: req.body.bolum.cihaz_id ?? oncekiBolum?.cihaz_id ?? null,
          okuma_zamani: utcSqlZamani(o.zaman) ? o.zaman : null, sunucu_zamani: new Date().toISOString()
        });
        yanitEkle.run(bolum.id, o.sira, o.id, JSON.stringify(sonuc));
      }
      return sonuc;
    });
    if (paketli) {
      const degisti = liste.length > kayitliYanitlar.size || bolum.durum !== oncekiBolum?.durum || bolum.ad !== oncekiBolum?.ad ||
        bolum.raf_etiketi_id !== oncekiBolum?.raf_etiketi_id;
      bolum.paket_surumu = (oncekiBolum?.paket_surumu ?? 0) + Number(degisti || oncekiBolum?.paket_surumu == null);
      db.prepare('UPDATE sayim_bolumleri SET paket_surumu = ? WHERE id = ?').run(bolum.paket_surumu, bolum.id);
      bolum = paketDurumu(bolum);
      if (degisti) degisiklikVar = true;
    }
    if (seriVar && sayim.tur !== 'karekod') db.prepare("UPDATE sayimlar SET tur = 'karekod' WHERE id = ?").run(sayim.id);
    if (degisiklikVar) sayimSurumArtir(sayim.id);
    db.exec('COMMIT');
    canliYayinla(sayim.id);
    const say = (d) => sonuclar.filter((s) => s.durum === d).length;
    res.json({
      bolum, sonuclar,
      ...(uyarilar.length ? { uyarilar } : {}),
      ozet: { eklenen: say('eklendi'), zaten: say('zaten'), katalogda_yok: say('katalogda_yok'), kapsam_disi: say('kapsam_disi'), bozuk: say('bozuk') + say('skt_belirsiz') }
    });
  } catch (err) {
    geriAl();
    throw err;
  }
});

router.post('/:id/bolum-kapat', (req, res) => {
  const { istemci_id: istemciId, son_sira: sonSira, kayit_sayisi: kayitSayisi, surum } = req.body || {};
  if (typeof istemciId !== 'string' || !KIMLIK.test(istemciId) ||
      ![sonSira, kayitSayisi, surum].every((n) => Number.isSafeInteger(n) && n >= 0) || surum === 0) {
    return res.status(400).json({ error: 'Raf kapanış bilgisi geçersiz' });
  }
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  db.exec('BEGIN IMMEDIATE');
  try {
    const bolum = bolumBul(sayim.id, istemciId);
    if (!bolum || bolum.kullanici_id !== req.user.id) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Raf bulunamadı', kod: 'RAF_BULUNAMADI' });
    }
    if (bolum.durum === 'iptal') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'İptal edilen raf kapatılamaz', kod: 'RAF_IPTAL' });
    }
    if (bolum.cevrimdisi_taslak || bolum.durum === 'cevrimdisi_bekleyen') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Çevrimdışı taslak eşleştirilmeden kapatılamaz', kod: 'CEVRIMDISI_TASLAK_BEKLIYOR' });
    }
    const durum = paketDurumu(bolum);
    if (surum !== durum.surum || sonSira !== durum.son_sira || kayitSayisi !== durum.kayit_sayisi || sonSira !== kayitSayisi) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Raf kayıtları ve sunucu sürümü uyuşmuyor', kod: 'RAF_KAPANIS_UYUSMAZLIGI' });
    }
    if (bolum.beklenen_kayit != null && durum.kayit_sayisi < bolum.beklenen_kayit) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Raf kayıtları eksik aktarılmış', kod: 'RAF_EKSIK_AKTARIM' });
    }
    if (bolum.durum !== 'bitti') {
      if (req.body.kontrol_dogrula === true && db.prepare(
        "SELECT 1 FROM sayim_kontrol_kayitlari WHERE sayim_id = ? AND bolum_id = ? AND durum = 'acik' LIMIT 1"
      ).get(sayim.id, bolum.id)) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'Raf kapanmadan önce kontrol kayıtlarını inceleyin', kod: 'RAF_KONTROL_BEKLIYOR' });
      }
      if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
      }
      // Rafı kapatmak stok yazmaz; stok yalnız yetkili onayında (/api/sayimlar/:id/tamamla) güncellenir.
      db.prepare("UPDATE sayim_bolumleri SET durum = 'bitti', bekleyen_sayisi = 0, son_senkron_zamani = datetime('now'), guncelleme = datetime('now') WHERE id = ?").run(bolum.id);
      if (bolum.cihaz_id) {
        db.prepare("UPDATE sayim_cihazlari SET bekleyen_sayisi = 0, gonderim_durumu = 'hazir', son_senkron_zamani = datetime('now'), son_gorulme = datetime('now'), son_hata = NULL WHERE sayim_id = ? AND cihaz_id = ?")
          .run(sayim.id, bolum.cihaz_id);
      }
      islemGecmisiYaz({
        sayimId: sayim.id, subeId: sayim.sube_id, bolumId: bolum.id, islem: 'raf_kapat',
        kullaniciId: req.user.id, detay: { son_sira: sonSira, kayit_sayisi: kayitSayisi, surum }
      });
      sayimSurumArtir(sayim.id);
      durum.durum = 'bitti';
    }
    db.exec('COMMIT');
    canliYayinla(sayim.id);
    res.json({ bolum: durum });
  } catch (err) {
    geriAl();
    throw err;
  }
});

function sayilanSatirlar(sayim) {
  const kapali = sayim.durum === 'tamamlandi';
  return db.prepare(`
    SELECT i.id, i.ad, i.barkod, i.alis_fiyati, k.sayilan, k.fark AS kayitli_fark,
           CASE WHEN k.yeniden_sayim = 1 OR (${IKINCI_BOZUK}) THEN 1 ELSE 0 END AS yeniden_sayim, k.yeniden_sayim_nedeni,
           CASE WHEN ${IKINCI_BOZUK} THEN 1 ELSE 0 END AS ikinci_yeniden_sayim,
           ${kapali ? 'k.sistem_stok' : 'COALESCE(st.stok, 0)'} AS sistem_stok,
           ${kapali ? 'COALESCE(k.sonraki_hareket, 0)' : `CASE WHEN k.hareket_sinir IS NULL THEN 0 ELSE COALESCE((SELECT SUM(CASE WHEN h.tip = 'giris' THEN h.adet ELSE -h.adet END)
             FROM stok_hareketleri h WHERE h.ilac_id = i.id AND h.sube_id = @sube AND h.id > k.hareket_sinir), 0) END`} AS sonraki,
           (SELECT COUNT(*) FROM sayim_karekodlari c WHERE c.sayim_id = k.sayim_id AND c.ilac_id = i.id) AS seri_adet,
           (SELECT COUNT(*) FROM sayim_barkod_okumalari o WHERE o.sayim_id = k.sayim_id AND o.ilac_id = i.id) AS seri_yok_adet,
           (SELECT MIN(skt) FROM (
             SELECT c.skt FROM sayim_karekodlari c WHERE c.sayim_id = k.sayim_id AND c.ilac_id = i.id
             UNION ALL
             SELECT o.skt FROM sayim_barkod_okumalari o WHERE o.sayim_id = k.sayim_id AND o.ilac_id = i.id
           )) AS en_yakin_skt,
           (SELECT COUNT(*) FROM sayim_duzeltmeleri d WHERE d.sayim_id = k.sayim_id AND d.ilac_id = i.id) AS duzeltme,
           (SELECT GROUP_CONCAT(DISTINCT raf_ad) FROM (
             SELECT b.ad AS raf_ad FROM sayim_karekodlari c JOIN sayim_bolumleri b ON b.id = c.bolum_id
               WHERE c.sayim_id = k.sayim_id AND c.ilac_id = i.id AND b.ad IS NOT NULL
             UNION
             SELECT b.ad AS raf_ad FROM sayim_barkod_okumalari o JOIN sayim_bolumleri b ON b.id = o.bolum_id
               WHERE o.sayim_id = k.sayim_id AND o.ilac_id = i.id AND b.ad IS NOT NULL
           )) AS raflar_metin,
           (SELECT GROUP_CONCAT(parti_no) FROM (
             SELECT c.parti_no FROM sayim_karekodlari c WHERE c.sayim_id = k.sayim_id AND c.ilac_id = i.id AND c.parti_no != ''
             UNION
             SELECT o.parti_no FROM sayim_barkod_okumalari o WHERE o.sayim_id = k.sayim_id AND o.ilac_id = i.id AND o.parti_no != ''
           )) AS partiler_metin,
           (SELECT COUNT(*) FROM sayim_kontrol_kayitlari kt
             WHERE kt.sayim_id = k.sayim_id AND kt.ilac_id = i.id AND kt.durum = 'acik') AS acik_kontrol,
           s2.durum AS ikinci_sayim_durum,
           s2.ikinci_sayilan AS ikinci_sayilan,
           s2.karar AS ikinci_karar
    FROM sayim_kalemleri k
    JOIN ilaclar i ON i.id = k.ilac_id
    LEFT JOIN ilac_stok st ON st.ilac_id = i.id AND st.sube_id = @sube
    LEFT JOIN sayim_ikinci_sayimlar s2 ON s2.sayim_id = k.sayim_id AND s2.ilac_id = i.id AND s2.durum != 'iptal'
    WHERE k.sayim_id = @sayim
    ORDER BY i.ad COLLATE NOCASE, i.id`).all({ sube: sayim.sube_id, sayim: sayim.id });
}

function sistemdeYokGruplari(sayim, urunBul) {
  const satirlar = db.prepare(`
    SELECT gtin AS kod, COUNT(*) AS adet, MIN(skt) AS en_yakin_skt, 1 AS seri FROM sayim_karekodlari
      WHERE sayim_id = @sayim AND ilac_id IS NULL GROUP BY gtin
    UNION ALL
    SELECT ltrim(barkod, '0') AS kod, COUNT(*) AS adet, NULL AS en_yakin_skt, 0 AS seri FROM sayim_barkod_okumalari
      WHERE sayim_id = @sayim AND ilac_id IS NULL GROUP BY ltrim(barkod, '0')`).all({ sayim: sayim.id });
  const gruplar = new Map();
  for (const s of satirlar) {
    const g = gruplar.get(s.kod) || { kod: s.kod, adet: 0, seri_adet: 0, seri_yok_adet: 0, en_yakin_skt: null };
    g.adet += s.adet;
    if (s.seri) g.seri_adet += s.adet; else g.seri_yok_adet += s.adet;
    if (s.en_yakin_skt && (!g.en_yakin_skt || s.en_yakin_skt < g.en_yakin_skt)) g.en_yakin_skt = s.en_yakin_skt;
    gruplar.set(s.kod, g);
  }
  return [...gruplar.values()].map((g) => {
    const ilac = urunBul(g.kod);
    // Katalogda olup sayımın kapsamı (kategori/ürün tipi) dışında kalan ürün de stokla karşılaştırılmaz
    return { ...g, katalog_adi: ilac?.ad ?? null, neden: ilac ? 'kapsam_disi' : 'katalogda_yok' };
  }).sort((a, b) => b.adet - a.adet || a.kod.localeCompare(b.kod));
}

const SKT_ALANLARI = [
  'id', 'ad', 'barkod', 'sayilan', 'seri_adet', 'seri_yok_adet', 'en_yakin_skt',
  'skt_durumu', 'duzeltme', 'yeniden_sayim', 'yeniden_sayim_nedeni', 'raflar', 'partiler'
];

// Sonuç ekranı ile sonuç raporu aynı hesabı kullanır.
function sonucHesapla(sayim, { bugun, kor = false }) {
  const kapali = sayim.durum === 'tamamlandi';
  const sayilanlar = sayilanSatirlar(sayim).map((s) => {
    const fark = farkHesapla(s, { kapali });
    const maliyetFarki = Math.round(fark * s.alis_fiyati * 100) / 100;
    const raflar = s.raflar_metin ? s.raflar_metin.split(',').filter(Boolean) : [];
    const partiler = s.partiler_metin ? s.partiler_metin.split(',').filter(Boolean) : [];
    const yenidenSayimGerekli = Boolean(
      s.yeniden_sayim || s.acik_kontrol > 0 || s.ikinci_sayim_durum === 'acik' || s.ikinci_sayim_durum === 'tamamlandi'
    );
    let kontrolDurumu = 'normal';
    if (s.yeniden_sayim) kontrolDurumu = 'yeniden_sayim';
    else if (s.acik_kontrol > 0) kontrolDurumu = 'kontrol_bekliyor';
    else if (s.ikinci_sayim_durum === 'acik') kontrolDurumu = 'ikinci_sayim_acik';
    else if (s.ikinci_sayim_durum === 'tamamlandi') kontrolDurumu = 'ikinci_sayim_tamam';
    else if (s.ikinci_sayim_durum === 'onaylandi') kontrolDurumu = 'ikinci_sayim_onayli';
    return {
      ...s,
      raflar_metin: undefined,
      partiler_metin: undefined,
      raflar,
      partiler,
      raf_ozeti: raflar.join(', ') || null,
      parti_ozeti: partiler.join(', ') || null,
      fark,
      eksik: fark < 0 ? -fark : 0,
      fazla: fark > 0 ? fark : 0,
      sinif: siniflandir(fark),
      skt_durumu: tarihUyarisi(s.en_yakin_skt, bugun),
      skt_grubu: sktGrubu(s.en_yakin_skt, bugun),
      fark_degeri: maliyetFarki,
      maliyet_farki: maliyetFarki,
      kontrol_durumu: kontrolDurumu,
      yeniden_sayim_gerekli: yenidenSayimGerekli
    };
  });
  const yoklar = sistemdeYokGruplari(sayim, urunBulucu());
  const { sql: kapsamSql, params: kapsamParams } = kapsamSorgusu(sayim);
  const sayilmayanSql = `${kapsamSql} AND k.sayilan IS NULL AND COALESCE(st.stok, 0) > 0`;
  const sayilmayanSayisi = sayim.durum === 'acik' && !kor ? db.prepare(`SELECT COUNT(*) AS n FROM (${sayilmayanSql})`).get(...kapsamParams).n : 0;
  const ozet = ozetle(sayilanlar, { sistemdeYok: yoklar.length, sistemdeYokKutu: yoklar.reduce((t, g) => t + g.adet, 0), sayilmayan: sayilmayanSayisi, kapali });
  ozet.yeniden_sayim = sayilanlar.filter((s) => s.yeniden_sayim_gerekli).length;
  const { onayli } = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM sayim_karekodlari WHERE sayim_id = @sayim AND ilac_id IS NOT NULL) +
      (SELECT COUNT(*) FROM sayim_barkod_okumalari WHERE sayim_id = @sayim AND ilac_id IS NOT NULL) AS onayli
  `).get({ sayim: sayim.id });
  const okumaSayaclari = { onayli, kontrol: ozet.sistemde_yok_kutu };
  return { sayilanlar, yoklar, ozet, okumaSayaclari, sayilmayanSql, kapsamParams };
}

// Sonuç listesi: sayılan, eşit, eksik, fazla, sistemde olmayan, (açık sayımda) hiç sayılmayan ve yeniden sayılması gerekenler
router.get('/:id/sonuc', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const kor = !yoneticiMi(req);
  const durum = SONUC_DURUMLARI.includes(req.query.durum) ? req.query.durum : 'tumu';
  if (kor && !['tumu', 'sistemde_yok'].includes(durum)) return res.status(403).json({ error: 'Stok karşılaştırmasını eczacı görür' });
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120).toLocaleLowerCase('tr-TR') : '';
  const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 100));
  const offset = Math.min(1e9, Math.max(0, Number.parseInt(req.query.offset, 10) || 0));
  const bugun = yerelGun();
  const { sayilanlar, yoklar, ozet, okumaSayaclari, sayilmayanSql, kapsamParams } = sonucHesapla(sayim, { bugun, kor });

  const araUygun = (...alanlar) => !q || alanlar.some((a) => String(a || '').toLocaleLowerCase('tr-TR').includes(q));
  let satirlar;
  let toplam;
  if (durum === 'sistemde_yok') {
    const liste = yoklar.filter((g) => araUygun(g.kod, g.katalog_adi));
    toplam = liste.length;
    satirlar = liste.slice(offset, offset + limit).map((g) => ({ ...g, skt_durumu: tarihUyarisi(g.en_yakin_skt, bugun) }));
  } else if (durum === 'sayilmayan') {
    const filtre = q ? ` AND (instr(${sqlTurkceKucuk('i.ad')}, ?) > 0 OR instr(i.barkod, ?) > 0)` : '';
    const params = [...kapsamParams, ...(q ? [q, q] : [])];
    toplam = sayim.durum === 'acik' ? db.prepare(`SELECT COUNT(*) AS n FROM (${sayilmayanSql}${filtre})`).get(...params).n : 0;
    satirlar = sayim.durum === 'acik'
      ? db.prepare(`${sayilmayanSql}${filtre} ORDER BY i.ad COLLATE NOCASE, i.id LIMIT ? OFFSET ?`).all(...params, limit, offset)
        .map((u) => ({
          id: u.id, ad: u.ad, barkod: u.barkod, sayilan: null, sistem_stok: u.sistem_stok, sonraki: 0,
          fark: null, eksik: 0, fazla: 0, maliyet_farki: null, fark_degeri: null,
          raflar: [], partiler: [], raf_ozeti: null, parti_ozeti: null, kontrol_durumu: 'sayilmadi', sinif: 'sayilmayan'
        }))
      : [];
  } else if (durum === 'yeniden_sayim') {
    const liste = sayilanlar.filter((s) => s.yeniden_sayim_gerekli && araUygun(s.ad, s.barkod, s.raf_ozeti, s.parti_ozeti));
    toplam = liste.length;
    satirlar = liste.slice(offset, offset + limit);
  } else {
    const liste = sayilanlar.filter((s) => (durum === 'tumu' || s.sinif === durum) && araUygun(s.ad, s.barkod, s.raf_ozeti, s.parti_ozeti));
    toplam = liste.length;
    satirlar = liste.slice(offset, offset + limit);
    if (kor) satirlar = satirlar.map((s) => Object.fromEntries(SKT_ALANLARI.map((a) => [a, s[a]])));
  }
  const korOzet = { sayilan_urun: ozet.sayilan_urun, sayilan_kutu: ozet.sayilan_kutu, seri_yok_kutu: ozet.seri_yok_kutu, sistemde_yok: ozet.sistemde_yok, sistemde_yok_kutu: ozet.sistemde_yok_kutu };
  const tam = db.prepare(`SELECT s.*, u.ad_soyad AS kullanici_adi, o.ad_soyad AS onaylayan_adi FROM sayimlar s
    LEFT JOIN kullanicilar u ON u.id = s.kullanici_id LEFT JOIN kullanicilar o ON o.id = s.onaylayan_id WHERE s.id = ?`).get(sayim.id);
  const sktInceleme = !kor && sayim.durum === 'acik' && sktIncelemesiGerekli(sayim.id, bugun);
  const engeller = !kor && sayim.durum === 'acik' ? tamamlamaEngelleri(sayim.id) : [];
  const kontroller = !kor ? acikKontroller(sayim.id) : [];
  res.json({
    sayim: sayimOzeti(tam), kor, durum, ozet: kor ? korOzet : ozet, okuma_sayaclari: okumaSayaclari,
    bolumler: bolumler(sayim.id, null, { goruntuleyen: req.user, yetkili: !kor }), cihazlar: cihazlar(sayim.id), satirlar, toplam,
    skt_inceleme: sktInceleme, geri_cagirma: !kor && sayim.durum === 'acik' ? sayimUyarilari(sayim.id, sayim.sube_id) : [], engeller, kontroller, skt_fark_analizi_acik: sktFarkAnaliziAcik(),
    stok_karsilastirma_acik: !kor && process.env.ECZANEM_RAF_STOK_KARSILASTIRMA !== '0'
  });
});

// Ürün satırına dokununca: okunan seri/SKT/parti, seri numarasız okumalar ve gerekçeli düzeltmeler
router.get('/:id/urun/:ilacId', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const ilacId = Number(req.params.ilacId);
  if (!Number.isSafeInteger(ilacId) || ilacId <= 0) return res.status(400).json({ error: 'Ürün geçersiz' });
  const urun = db.prepare(`SELECT i.id, i.ad, i.barkod, COALESCE(st.stok, 0) AS sistem_stok, k.sayilan
    FROM ilaclar i LEFT JOIN ilac_stok st ON st.ilac_id = i.id AND st.sube_id = ? LEFT JOIN sayim_kalemleri k ON k.ilac_id = i.id AND k.sayim_id = ?
    WHERE i.id = ?`).get(sayim.sube_id, sayim.id, ilacId);
  if (!urun) return res.status(404).json({ error: 'Ürün bulunamadı' });
  const bugun = yerelGun();
  const seriler = db.prepare(`SELECT c.seri_no, c.skt, c.parti_no, c.zaman, b.ad AS bolum_adi, u.ad_soyad AS kullanici_adi
    FROM sayim_karekodlari c LEFT JOIN sayim_bolumleri b ON b.id = c.bolum_id LEFT JOIN kullanicilar u ON u.id = c.kullanici_id
    WHERE c.sayim_id = ? AND c.ilac_id = ? ORDER BY c.skt IS NULL, c.skt, c.id LIMIT 2000`).all(sayim.id, ilacId)
    .map((s) => ({ ...s, skt_durumu: s.skt ? tarihUyarisi(s.skt, bugun) : 'belirsiz' }));
  const seriYok = db.prepare(`SELECT o.barkod, o.zaman, b.ad AS bolum_adi, u.ad_soyad AS kullanici_adi
    FROM sayim_barkod_okumalari o LEFT JOIN sayim_bolumleri b ON b.id = o.bolum_id LEFT JOIN kullanicilar u ON u.id = o.kullanici_id
    WHERE o.sayim_id = ? AND o.ilac_id = ? ORDER BY o.id LIMIT 2000`).all(sayim.id, ilacId);
  const duzeltmeler = db.prepare(`SELECT d.onceki, d.yeni, d.gerekce, d.tur, d.zaman, b.ad AS bolum_adi, u.ad_soyad AS kullanici_adi
    FROM sayim_duzeltmeleri d LEFT JOIN kullanicilar u ON u.id = d.kullanici_id LEFT JOIN sayim_bolumleri b ON b.id = d.bolum_id
    WHERE d.sayim_id = ? AND d.ilac_id = ? ORDER BY d.id`).all(sayim.id, ilacId);
  if (!yoneticiMi(req)) delete urun.sistem_stok;
  res.json({ urun, seriler, seri_yok: seriYok, duzeltmeler, duzeltilebilir: yoneticiMi(req) && sayim.durum === 'acik' });
});

// Sistemde olmayan bir kodun okumaları (katalogda yok ya da sayım kapsamı dışında)
router.get('/:id/bilinmeyen/:kod', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const kod = gtinAnahtar(req.params.kod);
  if (!kod || kod.length > 14) return res.status(400).json({ error: 'Kod geçersiz' });
  const bugun = yerelGun();
  const seriler = db.prepare(`SELECT c.seri_no, c.skt, c.parti_no, c.zaman, b.ad AS bolum_adi FROM sayim_karekodlari c
    LEFT JOIN sayim_bolumleri b ON b.id = c.bolum_id WHERE c.sayim_id = ? AND c.ilac_id IS NULL AND c.gtin = ? ORDER BY c.id LIMIT 2000`)
    .all(sayim.id, kod).map((s) => ({ ...s, skt_durumu: s.skt ? tarihUyarisi(s.skt, bugun) : 'belirsiz' }));
  const seriYok = db.prepare(`SELECT o.barkod, o.zaman, b.ad AS bolum_adi FROM sayim_barkod_okumalari o
    LEFT JOIN sayim_bolumleri b ON b.id = o.bolum_id WHERE o.sayim_id = ? AND o.ilac_id IS NULL AND ltrim(o.barkod, '0') = ? ORDER BY o.id LIMIT 2000`)
    .all(sayim.id, kod);
  res.json({ kod, seriler, seri_yok: seriYok });
});

// Elle adet düzeltmesi: gerekçe zorunlu, eski ve yeni adet kayda geçer. Stok burada değişmez; onayda değişir.
router.post('/:id/duzeltme', requireRole('admin', 'eczaci'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
  const ilacId = Number(req.body.ilac_id);
  const sayilan = req.body.sayilan;
  const beklenenSayilan = req.body.beklenen_sayilan;
  const gerekce = typeof req.body.gerekce === 'string' ? req.body.gerekce.trim() : '';
  const bolumId = req.body.bolum_id != null ? Number(req.body.bolum_id) : null;
  if (!Number.isSafeInteger(ilacId) || ilacId <= 0) return res.status(400).json({ error: 'Ürün seçimi geçersiz' });
  if (bolumId != null && (!Number.isSafeInteger(bolumId) || bolumId <= 0)) return res.status(400).json({ error: 'Raf seçimi geçersiz' });
  if (!Number.isInteger(sayilan) || sayilan < 0 || sayilan > SINIRLAR.EN_BUYUK_ADET) {
    return res.status(400).json({ error: 'Sayılan adet 0 veya pozitif tam sayı olmalı' });
  }
  if (beklenenSayilan !== undefined && beklenenSayilan !== null && (!Number.isSafeInteger(beklenenSayilan) || beklenenSayilan < 0)) {
    return res.status(400).json({ error: 'Önceki adet geçersiz' });
  }
  if (gerekce.length < 3 || gerekce.length > 300) return res.status(400).json({ error: 'Düzeltme gerekçesi 3-300 karakter olmalı' });
  const { sql, params } = kapsamSorgusu(sayim);
  if (!db.prepare(sql + ' AND i.id = ?').get(...params, ilacId)) return res.status(400).json({ error: 'Ürün bu sayımın kapsamında değil' });

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
    }
    if (bolumId != null && !db.prepare('SELECT 1 FROM sayim_bolumleri WHERE id = ? AND sayim_id = ?').get(bolumId, sayim.id)) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: 'Raf seçimi geçersiz' });
    }
    const kalem = db.prepare('SELECT sayilan, yeniden_sayim FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, ilacId);
    const onceki = kalem?.sayilan ?? null;
    const yenidenBekliyor = Boolean(kalem?.yeniden_sayim);
    if (beklenenSayilan !== undefined && beklenenSayilan !== onceki) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayılan adet değişti. Ürünü yeniden açıp güncel adedi kontrol edin.' });
    }
    if (onceki === sayilan && !yenidenBekliyor) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: 'Adet değişmedi' });
    }
    db.prepare(`INSERT INTO sayim_kalemleri (sayim_id, ilac_id, sayilan, hareket_sinir, yeniden_sayim, yeniden_sayim_nedeni) VALUES (?, ?, ?, ?, 0, NULL)
      ON CONFLICT(sayim_id, ilac_id) DO UPDATE SET sayilan = excluded.sayilan, hareket_sinir = excluded.hareket_sinir, yeniden_sayim = 0, yeniden_sayim_nedeni = NULL`)
      .run(sayim.id, ilacId, sayilan, sonHareket());
    db.prepare(`UPDATE sayim_kontrol_kayitlari SET durum = 'yeniden_sayildi', cozum_gerekce = ?, cozen_id = ?, cozum_zamani = datetime('now')
      WHERE sayim_id = ? AND ilac_id = ? AND tur = 'hareket_belirsiz' AND durum = 'acik'`).run(gerekce, req.user.id, sayim.id, ilacId);
    db.prepare("INSERT INTO sayim_duzeltmeleri (sayim_id, ilac_id, bolum_id, onceki, yeni, gerekce, tur, kullanici_id) VALUES (?, ?, ?, ?, ?, ?, 'duzeltme', ?)")
      .run(sayim.id, ilacId, bolumId, onceki, sayilan, gerekce, req.user.id);
    islemGecmisiYaz({
      sayimId: sayim.id, subeId: sayim.sube_id, bolumId, ilacId, islem: 'duzeltme',
      kullaniciId: req.user.id, oncekiMiktar: onceki, yeniMiktar: sayilan, neden: gerekce
    });
    sayimSurumArtir(sayim.id);
    db.exec('COMMIT');
    canliYayinla(sayim.id);
  } catch (err) {
    geriAl();
    throw err;
  }
  res.json({ ilac_id: ilacId, sayilan });
});

// Gerekçeli geri alma: bir okuma veya son düzeltme gerekçeyle geri alınır ve işlem geçmişine yazılır
router.post('/:id/geri-al', requireRole('admin', 'eczaci'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
  const ilacId = Number(req.body.ilac_id);
  const gerekce = typeof req.body.gerekce === 'string' ? req.body.gerekce.trim() : '';
  const okumaId = typeof req.body.okuma_id === 'string' ? req.body.okuma_id.trim() : null;
  const bolumId = req.body.bolum_id != null ? Number(req.body.bolum_id) : null;
  if (!Number.isSafeInteger(ilacId) || ilacId <= 0) return res.status(400).json({ error: 'Ürün seçimi geçersiz' });
  if (gerekce.length < 3 || gerekce.length > 300) return res.status(400).json({ error: 'Geri alma gerekçesi 3-300 karakter olmalı' });

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
    }
    const mevcut = db.prepare('SELECT sayilan, hareket_sinir FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, ilacId);
    if (!mevcut) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Bu üründe geri alınacak sayım kaydı yok' });
    }
    const onceki = mevcut.sayilan;
    let yeni;
    let kayitBolumId = bolumId;
    let okumaGecmisi = null;
    if (okumaId) {
      const seri = db.prepare('SELECT * FROM sayim_karekodlari WHERE sayim_id = ? AND ilac_id = ? AND okuma_id = ?').get(sayim.id, ilacId, okumaId);
      const barkod = !seri ? db.prepare('SELECT * FROM sayim_barkod_okumalari WHERE sayim_id = ? AND ilac_id = ? AND okuma_id = ?').get(sayim.id, ilacId, okumaId) : null;
      if (!seri && !barkod) {
        const eski = db.prepare(`SELECT bolum_id, onceki_miktar, yeni_miktar FROM sayim_islem_gecmisi
          WHERE sayim_id = ? AND ilac_id = ? AND islem = 'geri_al' AND json_extract(detay, '$.okuma_id') = ? ORDER BY id DESC LIMIT 1`)
          .get(sayim.id, ilacId, okumaId);
        db.exec('ROLLBACK');
        if (eski && (bolumId == null || bolumId === eski.bolum_id)) return res.json({ ilac_id: ilacId, onceki: eski.onceki_miktar, sayilan: eski.yeni_miktar });
        return res.status(404).json({ error: 'Geri alınacak okuma bulunamadı' });
      }
      const kayit = seri || barkod;
      if (bolumId != null && bolumId !== kayit.bolum_id) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'Okuma bu rafa ait değil' });
      }
      kayitBolumId = kayit.bolum_id;
      const ilkYanit = db.prepare('SELECT sonuc FROM sayim_okuma_yanitlari WHERE bolum_id = ? AND okuma_id = ?').get(kayitBolumId, okumaId);
      const meta = ilkYanit && JSON.parse(ilkYanit.sonuc);
      okumaGecmisi = {
        okuma_id: okumaId, durum: 'geri_alindi', gtin: gtinAnahtar(seri?.gtin ?? barkod?.barkod),
        seri_no: seri?.seri_no ?? null, parti_no: seri?.parti_no ?? null, skt: seri?.skt ?? null,
        kullanici_id: kayit.kullanici_id, cihaz_id: meta?.cihaz_id ?? null,
        okuma_zamani: meta?.okuma_zamani ?? null, sunucu_zamani: meta?.sunucu_zamani ?? kayit.zaman
      };
      if (seri) {
        db.prepare('DELETE FROM sayim_karekodlari WHERE id = ?').run(seri.id);
      } else {
        db.prepare('DELETE FROM sayim_barkod_okumalari WHERE id = ?').run(barkod.id);
      }
      yeni = Math.max(0, onceki - 1);
    } else if (req.body.yeni_sayilan !== undefined) {
      const hedef = req.body.yeni_sayilan;
      if (!Number.isInteger(hedef) || hedef < 0 || hedef > SINIRLAR.EN_BUYUK_ADET) {
        db.exec('ROLLBACK');
        return res.status(400).json({ error: 'Hedef adet geçersiz' });
      }
      yeni = hedef;
    } else {
      const sonDuz = db.prepare('SELECT onceki, bolum_id FROM sayim_duzeltmeleri WHERE sayim_id = ? AND ilac_id = ? ORDER BY id DESC LIMIT 1').get(sayim.id, ilacId);
      if (!sonDuz || sonDuz.onceki == null) {
        db.exec('ROLLBACK');
        return res.status(400).json({ error: 'Geri alınacak önceki değer bulunamadı' });
      }
      kayitBolumId = kayitBolumId ?? sonDuz.bolum_id;
      yeni = sonDuz.onceki;
    }
    // Yeni toplam elle verilmediyse hareket sınırı ilerlemez: önceki okumadan sonraki satış hesaptan düşmesin.
    const sinir = !okumaId && req.body.yeni_sayilan !== undefined ? null : mevcut.hareket_sinir;
    db.prepare('UPDATE sayim_kalemleri SET sayilan = ?, hareket_sinir = ? WHERE sayim_id = ? AND ilac_id = ?')
      .run(yeni, sinir ?? sonHareket(), sayim.id, ilacId);
    const araHareket = sinir != null ? taramaArasiHareket(sayim.id, sayim.sube_id, ilacId, sinir) : '';
    if (araHareket) {
      db.prepare('UPDATE sayim_kalemleri SET yeniden_sayim = 1, yeniden_sayim_nedeni = ? WHERE sayim_id = ? AND ilac_id = ?')
        .run(`Okuma ile geri alma arasında ${araHareket}`, sayim.id, ilacId);
    }
    db.prepare("INSERT INTO sayim_duzeltmeleri (sayim_id, ilac_id, bolum_id, onceki, yeni, gerekce, tur, kullanici_id) VALUES (?, ?, ?, ?, ?, ?, 'geri_al', ?)")
      .run(sayim.id, ilacId, kayitBolumId, onceki, yeni, gerekce, req.user.id);
    islemGecmisiYaz({
      sayimId: sayim.id, subeId: sayim.sube_id, bolumId: kayitBolumId, ilacId, islem: 'geri_al',
      kullaniciId: req.user.id, oncekiMiktar: onceki, yeniMiktar: yeni, neden: gerekce,
      detay: okumaGecmisi
    });
    sayimSurumArtir(sayim.id);
    db.exec('COMMIT');
    canliYayinla(sayim.id);
    res.json({ ilac_id: ilacId, onceki, sayilan: yeni });
  } catch (err) {
    geriAl();
    throw err;
  }
});

router.post('/:id/kontroller/:kontrolId/incele', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const gerekce = typeof req.body?.gerekce === 'string' ? req.body.gerekce.trim() : '';
  if (gerekce.length < 3 || gerekce.length > 300) return res.status(400).json({ error: 'İnceleme gerekçesi 3-300 karakter olmalı' });
  const kontrolId = Number(req.params.kontrolId);
  if (!Number.isSafeInteger(kontrolId) || kontrolId <= 0) return res.status(400).json({ error: 'Kontrol kaydı geçersiz' });
  db.exec('BEGIN IMMEDIATE');
  try {
    const kayit = db.prepare(`SELECT k.*, b.kullanici_id, b.atanan_kullanici_id
      FROM sayim_kontrol_kayitlari k LEFT JOIN sayim_bolumleri b ON b.id = k.bolum_id
      WHERE k.id = ? AND k.sayim_id = ?`).get(kontrolId, sayim.id);
    if (!kayit || (!yoneticiMi(req) && ![kayit.kullanici_id, kayit.atanan_kullanici_id].includes(req.user.id))) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Kontrol kaydı bulunamadı' });
    }
    if (sayim.durum !== 'acik' || kayit.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Bu kontrol kaydı artık açık değil' });
    }
    islemGecmisiYaz({ sayimId: sayim.id, subeId: sayim.sube_id, bolumId: kayit.bolum_id, ilacId: kayit.ilac_id,
      islem: 'kontrol_coz', kullaniciId: req.user.id, neden: gerekce, detay: { kontrol_id: kayit.id, karar: 'incele' } });
    sayimSurumArtir(sayim.id);
    db.exec('COMMIT');
    canliYayinla(sayim.id);
    res.json({ id: kayit.id, durum: kayit.durum });
  } catch (err) {
    geriAl();
    throw err;
  }
});

// Kontrol kaydı çözümü: katalogda yok, kapsam dışı, bozuk, belirsiz SKT veya hareket belirsizliği gerekçeyle çözülür
router.post('/:id/kontroller/:kontrolId/coz', requireRole('admin', 'eczaci'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
  const kontrolId = Number(req.params.kontrolId);
  if (!Number.isSafeInteger(kontrolId) || kontrolId <= 0) return res.status(400).json({ error: 'Kontrol kaydı geçersiz' });
  const gerekce = typeof req.body.gerekce === 'string' ? req.body.gerekce.trim() : '';
  if (gerekce.length < 3 || gerekce.length > 300) return res.status(400).json({ error: 'Çözüm gerekçesi 3-300 karakter olmalı' });
  const karar = KONTROL_KARARLARI.has(req.body.karar) ? req.body.karar : 'cozuldu';

  db.exec('BEGIN IMMEDIATE');
  try {
    const kayit = db.prepare('SELECT * FROM sayim_kontrol_kayitlari WHERE id = ? AND sayim_id = ?').get(kontrolId, sayim.id);
    if (!kayit) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Kontrol kaydı bulunamadı' });
    }
    if (kayit.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Bu kontrol kaydı zaten çözülmüş' });
    }
    db.prepare("UPDATE sayim_kontrol_kayitlari SET durum = ?, cozum_gerekce = ?, cozen_id = ?, cozum_zamani = datetime('now') WHERE id = ?")
      .run(karar, gerekce, req.user.id, kayit.id);
    if (kayit.tur === 'hareket_belirsiz' && kayit.ilac_id) {
      db.prepare('UPDATE sayim_kalemleri SET yeniden_sayim = 0, yeniden_sayim_nedeni = NULL WHERE sayim_id = ? AND ilac_id = ?')
        .run(sayim.id, kayit.ilac_id);
    }
    islemGecmisiYaz({
      sayimId: sayim.id, subeId: sayim.sube_id, bolumId: kayit.bolum_id, ilacId: kayit.ilac_id,
      islem: 'kontrol_coz', kullaniciId: req.user.id, neden: gerekce,
      detay: { kontrol_id: kayit.id, tur: kayit.tur, karar }
    });
    sayimSurumArtir(sayim.id);
    db.exec('COMMIT');
    canliYayinla(sayim.id);
    res.json({ id: kayit.id, durum: karar });
  } catch (err) {
    geriAl();
    throw err;
  }
});

// İşlem geçmişi: kim, ne zaman, hangi raf, önceki/yeni miktar, neden, onaylayan
router.get('/:id/gecmis', requireRole('admin', 'eczaci'), (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const satirlar = db.prepare(`
    SELECT g.id, g.islem, g.zaman, g.bolum_id, b.ad AS bolum_adi,
           g.ilac_id, i.ad AS ilac_adi,
           g.onceki_miktar, g.yeni_miktar, g.neden, g.detay,
           u.ad_soyad AS kullanici_adi, o.ad_soyad AS onaylayan_adi
    FROM sayim_islem_gecmisi g
    LEFT JOIN sayim_bolumleri b ON b.id = g.bolum_id
    LEFT JOIN ilaclar i ON i.id = g.ilac_id
    LEFT JOIN kullanicilar u ON u.id = g.kullanici_id
    LEFT JOIN kullanicilar o ON o.id = g.onaylayan_id
    WHERE g.sayim_id = ?
    ORDER BY g.id DESC
    LIMIT 500
  `).all(sayim.id).map((r) => ({ ...r, detay: r.detay ? JSON.parse(r.detay) : null }));
  res.json({ sayim_id: sayim.id, gecmis: satirlar });
});

// SKT raporu ekranı ile sonuç raporu aynı kutuları ve aralıkları kullanır.
function sktRaporu(sayim, { bugun, esikler, bolum = null }) {
  const subeAdi = sayim.sube_adi || db.prepare('SELECT ad FROM subeler WHERE id = ?').get(sayim.sube_id)?.ad || 'Merkez';

  const seriKutular = db.prepare(`
    SELECT c.ilac_id, COALESCE(i.ad, c.gtin) AS urun_adi, COALESCE(i.barkod, c.gtin) AS barkod,
           c.gtin, c.seri_no, c.parti_no, c.skt, c.okuma_id,
           COALESCE(b.ad, '-') AS raf, ? AS sube_adi
    FROM sayim_karekodlari c
    LEFT JOIN ilaclar i ON i.id = c.ilac_id
    LEFT JOIN sayim_bolumleri b ON b.id = c.bolum_id
    WHERE c.sayim_id = ? ${bolum ? 'AND c.bolum_id = ?' : ''}
    ORDER BY c.id
  `).all(subeAdi, sayim.id, ...(bolum ? [bolum.id] : []));

  const serisizKutular = db.prepare(`
    SELECT o.ilac_id, COALESCE(i.ad, o.barkod) AS urun_adi, COALESCE(i.barkod, o.barkod) AS barkod,
           NULL AS gtin, NULL AS seri_no, o.parti_no, o.skt, o.okuma_id,
           COALESCE(b.ad, '-') AS raf, ? AS sube_adi
    FROM sayim_barkod_okumalari o
    LEFT JOIN ilaclar i ON i.id = o.ilac_id
    LEFT JOIN sayim_bolumleri b ON b.id = o.bolum_id
    WHERE o.sayim_id = ? ${bolum ? 'AND o.bolum_id = ?' : ''}
    ORDER BY o.id
  `).all(subeAdi, sayim.id, ...(bolum ? [bolum.id] : []));

  return { subeAdi, rapor: sktGrupla([...seriKutular, ...serisizKutular], { bugun, esikler }) };
}

// Ayrı SKT raporu: geçmiş, ayarlanabilir gün eşikleri (varsayılan 30/60/90/180), üstü ve belirlenemeyen.
// Ürün, raf, parti, şube, SKT ve adede göre gruplar; aynı kutuyu (GTIN+seri) asla iki kez saymaz.
// PDF ve Excel (.xlsx) dışa aktarma yalnız yönetici/eczacı yetkisindedir.
router.get('/:id/skt-raporu', (req, res) => {
  if (!sktFarkAnaliziAcik()) return res.status(404).json({ error: 'SKT ve fark analizi kapalı.', kod: 'SKT_ANALIZI_KAPALI' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const yetkili = yoneticiMi(req);
  if (req.query.raf_id !== undefined && (typeof req.query.raf_id !== 'string' || !KIMLIK.test(req.query.raf_id))) {
    return res.status(400).json({ error: 'Raf kimliği geçersiz.' });
  }
  const bolum = req.query.raf_id === undefined ? null : bolumBul(sayim.id, req.query.raf_id);
  if (req.query.raf_id !== undefined && (!bolum || bolum.durum === 'iptal' ||
      (!yetkili && ![bolum.kullanici_id, bolum.atanan_kullanici_id].includes(req.user.id)))) {
    return res.status(404).json({ error: 'Raf bulunamadı' });
  }
  const format = typeof req.query.format === 'string' ? req.query.format.trim().toLocaleLowerCase('tr-TR') : 'json';
  if (!['json', 'pdf', 'xlsx', 'excel', 'csv'].includes(format)) {
    return res.status(400).json({ error: 'Geçersiz rapor biçimi' });
  }
  if (format !== 'json' && !yetkili) {
    return res.status(403).json({ error: 'SKT raporu dışa aktarma yetkiniz yok', kod: 'YETKISIZ' });
  }
  const esikler = sktEsikleriCoz(req.query.esikler);
  if (!esikler) {
    return res.status(400).json({ error: 'SKT gün eşikleri geçersiz (örn. 30,60,90,180; 1–3650 arası en fazla 6 değer).' });
  }
  const bugun = gecerliGun(req.query.bugun) ? req.query.bugun : yerelGun();
  const { subeAdi, rapor } = sktRaporu(sayim, { bugun, esikler, bolum });
  const sinifFiltre = typeof req.query.sinif === 'string' && req.query.sinif !== 'tumu' ? req.query.sinif.trim() : '';
  const rafFiltre = typeof req.query.raf === 'string' ? req.query.raf.trim().toLocaleLowerCase('tr-TR') : '';
  const partiFiltre = typeof req.query.parti === 'string' ? req.query.parti.trim().toLocaleLowerCase('tr-TR') : '';
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120).toLocaleLowerCase('tr-TR') : '';

  const satirlar = rapor.satirlar.filter((s) => {
    if (sinifFiltre && s.sinif !== sinifFiltre) return false;
    if (rafFiltre && !String(s.raf || '').toLocaleLowerCase('tr-TR').includes(rafFiltre)) return false;
    if (partiFiltre && !String(s.parti || '').toLocaleLowerCase('tr-TR').includes(partiFiltre)) return false;
    if (q && ![s.urun_adi, s.barkod, s.raf, s.parti, s.sube, s.skt].some((v) => String(v || '').toLocaleLowerCase('tr-TR').includes(q))) {
      return false;
    }
    return true;
  });

  if (format === 'json') {
    return res.json({
      sayim_id: sayim.id,
      sube_adi: subeAdi,
      bugun,
      kor: !yetkili,
      disa_aktarabilir: yetkili,
      esikler: rapor.esikler,
      ozet: rapor.ozet,
      toplam: satirlar.length,
      satirlar
    });
  }

  const kolonlar = [
    { alan: 'urun_adi', baslik: 'Ürün' },
    { alan: 'raf', baslik: 'Raf' },
    { alan: 'parti', baslik: 'Parti' },
    { alan: 'sube', baslik: 'Şube' },
    { alan: 'skt_metin', baslik: 'SKT' },
    { alan: 'sinif_etiket', baslik: 'SKT Durumu' },
    { alan: 'kalan_gun_metin', baslik: 'Kalan Gün' },
    { alan: 'adet', baslik: 'Adet' }
  ];
  const ciktiSatirlari = satirlar.map((s) => ({
    ...s,
    skt_metin: s.skt || (s.ham_skt ? `${s.ham_skt} (geçersiz)` : 'Belirlenemeyen'),
    kalan_gun_metin: s.kalan_gun == null ? '-' : String(s.kalan_gun)
  }));

  if (format === 'csv') {
    return sendCsv(res, `skt-raporu-sayim-${sayim.id}.csv`, ciktiSatirlari, kolonlar);
  }
  if (format === 'pdf') {
    return sendPdf(
      res,
      `skt-raporu-sayim-${sayim.id}.pdf`,
      `Sayım #${sayim.id} SKT Raporu · ${subeAdi} (${bugun})`,
      ciktiSatirlari,
      kolonlar
    );
  }
  const xlsxTampon = xlsxYaz([
    {
      ad: 'SKT Raporu',
      genislikler: [32, 16, 16, 16, 14, 18, 12, 10],
      satirlar: [
        kolonlar.map((k) => k.baslik),
        ...ciktiSatirlari.map((s) => [
          s.urun_adi, s.raf, s.parti, s.sube, s.skt_metin, s.sinif_etiket,
          s.kalan_gun == null ? '-' : s.kalan_gun, s.adet
        ])
      ]
    },
    {
      ad: 'Özet',
      genislikler: [24, 14, 14],
      satirlar: [
        ['SKT Aralığı', 'Kutu Adedi', 'Grup Sayısı'],
        ...rapor.ozet.araliklar.map((a) => [a.etiket, a.kutu, a.grup]),
        ['Toplam', rapor.ozet.toplam_kutu, rapor.ozet.toplam_grup]
      ]
    }
  ]);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="skt-raporu-sayim-${sayim.id}.xlsx"`);
  return res.send(xlsxTampon);
});

// Tek sonuç raporu (PDF/Excel). Rakamlar bu ekranların hesaplarından gelir; dosya işçide üretilir, kasa beklemez.
router.get('/:id/sonuc-raporu', requireRole('admin', 'eczaci'), async (req, res) => {
  const { format } = req.query;
  if (!['pdf', 'xlsx'].includes(format)) return res.status(400).json({ error: 'Rapor biçimi pdf ya da xlsx olmalı' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum === 'iptal') return res.status(400).json({ error: 'İptal edilen sayımın sonuç raporu alınamaz' });
  const iptal = new AbortController();
  const kapandi = () => { if (!res.writableEnded) iptal.abort(); };
  res.once('close', kapandi);
  try {
    const govde = await agirIs.calistir('sayimSonucRaporu',
      { sayimId: sayim.id, user: { id: req.user.id, rol: req.user.rol, sube_id: req.user.sube_id }, format, bugun: yerelGun() }, { signal: iptal.signal });
    if (iptal.signal.aborted) return;
    res.set('Cache-Control', 'no-store').attachment(`sayim-${sayim.id}-sonuc-raporu.${format}`).type(format).send(Buffer.from(govde));
  } catch (err) {
    if (iptal.signal.aborted && err.code === 'ABORT_ERR') return;
    throw err;
  } finally {
    res.off('close', kapandi);
  }
});

// İki okutma arasında stok değişince ikinci sayımın hareket sınırı boşaltılır (sayimlar.js IKINCI_BOZUK ile aynı koşul).
// Elle toplam yazmak ya da ikinci sayımı yeniden başlatmak yeni sınır koyar.
const ikinciBozukMu = (g) => ['acik', 'tamamlandi'].includes(g.durum) && g.ikinci_hareket_sinir == null;
const ikinciYenidenMesaji = (ad, neden) => `${ad}: ${neden || 'İkinci sayımda iki okutma arasında stok değişti'}. ` +
  'Bu ürünün bütün kutularını yeniden sayıp ikinci sayım adedini yazın ya da ikinci sayımı yeniden başlatın.';

// İkinci sayım: yalnızca fark çıkan ürünlere başlatılır; birinci sayıma eklenmez, ikisi karşılaştırılır.
router.post('/:id/ikinci-sayim/baslat', requireRole('admin', 'eczaci'), (req, res) => {
  if (!sktFarkAnaliziAcik()) return res.status(404).json({ error: 'SKT ve fark analizi kapalı.', kod: 'SKT_ANALIZI_KAPALI' });
  if (req.body !== undefined && !duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });

  const istenenler = req.body?.ilac_idler;
  if (istenenler !== undefined) {
    if (!Array.isArray(istenenler) || !istenenler.length || istenenler.length > 500 ||
        !istenenler.every((x) => Number.isSafeInteger(Number(x)) && Number(x) > 0)) {
      return res.status(400).json({ error: 'Geçersiz ürün listesi' });
    }
  }
  const gerekce = typeof req.body?.gerekce === 'string' && req.body.gerekce.trim()
    ? req.body.gerekce.trim().slice(0, 300)
    : 'Fark çıkan ürünler için ikinci sayım';

  const satirlar = sayilanSatirlar(sayim).map((s) => ({ ...s, fark: farkHesapla(s, { kapali: false }) }));
  const satirHarita = new Map(satirlar.map((s) => [s.id, s]));
  let hedefler;
  if (istenenler) {
    const tekilIdler = [...new Set(istenenler.map(Number))];
    hedefler = [];
    for (const id of tekilIdler) {
      const s = satirHarita.get(id);
      if (!s || (s.fark === 0 && !s.ikinci_yeniden_sayim)) {
        return res.status(400).json({
          error: 'Yalnızca fark çıkan ürünler ikinci sayıma alınabilir.',
          kod: 'FARK_YOK',
          ilac_id: id
        });
      }
      hedefler.push(s);
    }
  } else {
    hedefler = satirlar.filter((s) => s.fark !== 0 || s.ikinci_yeniden_sayim);
    if (!hedefler.length) {
      return res.status(400).json({ error: 'Fark çıkan ürün bulunamadı.', kod: 'FARK_YOK' });
    }
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
    }
    const sinir = sonHareket();
    const ekle = db.prepare(`
      INSERT INTO sayim_ikinci_sayimlar
        (sayim_id, ilac_id, durum, birinci_sayilan, birinci_sistem_stok, birinci_sonraki, birinci_fark,
         ikinci_sayilan, ikinci_hareket_sinir, baslatan_id, gerekce)
      VALUES (?, ?, 'acik', ?, ?, ?, ?, 0, ?, ?, ?)
      ON CONFLICT(sayim_id, ilac_id) DO UPDATE SET
        durum = CASE WHEN sayim_ikinci_sayimlar.durum IN ('iptal', 'onaylandi') THEN 'acik' ELSE sayim_ikinci_sayimlar.durum END,
        birinci_sayilan = CASE WHEN sayim_ikinci_sayimlar.durum IN ('iptal', 'onaylandi') THEN excluded.birinci_sayilan ELSE sayim_ikinci_sayimlar.birinci_sayilan END,
        birinci_sistem_stok = CASE WHEN sayim_ikinci_sayimlar.durum IN ('iptal', 'onaylandi') THEN excluded.birinci_sistem_stok ELSE sayim_ikinci_sayimlar.birinci_sistem_stok END,
        birinci_sonraki = CASE WHEN sayim_ikinci_sayimlar.durum IN ('iptal', 'onaylandi') THEN excluded.birinci_sonraki ELSE sayim_ikinci_sayimlar.birinci_sonraki END,
        birinci_fark = CASE WHEN sayim_ikinci_sayimlar.durum IN ('iptal', 'onaylandi') THEN excluded.birinci_fark ELSE sayim_ikinci_sayimlar.birinci_fark END,
        ikinci_sayilan = CASE WHEN sayim_ikinci_sayimlar.durum IN ('iptal', 'onaylandi') THEN 0 ELSE sayim_ikinci_sayimlar.ikinci_sayilan END,
        ikinci_hareket_sinir = CASE WHEN sayim_ikinci_sayimlar.durum IN ('iptal', 'onaylandi') THEN excluded.ikinci_hareket_sinir ELSE sayim_ikinci_sayimlar.ikinci_hareket_sinir END,
        karar = CASE WHEN sayim_ikinci_sayimlar.durum IN ('iptal', 'onaylandi') THEN NULL ELSE sayim_ikinci_sayimlar.karar END,
        bitis = CASE WHEN sayim_ikinci_sayimlar.durum IN ('iptal', 'onaylandi') THEN NULL ELSE sayim_ikinci_sayimlar.bitis END
    `);
    const temizle = db.prepare('DELETE FROM sayim_ikinci_sayim_okumalari WHERE sayim_id = ? AND ilac_id = ?');
    // İki okutması arasında stok değişen ikinci sayım kullanılamaz: iptal edilip sıfırdan açılır
    const bozuguKapat = db.prepare(`UPDATE sayim_ikinci_sayimlar AS s2 SET durum = 'iptal' WHERE s2.sayim_id = ? AND s2.ilac_id = ? AND ${IKINCI_BOZUK}`);
    for (const s of hedefler) {
      bozuguKapat.run(sayim.id, s.id);
      const mevcut = db.prepare('SELECT durum FROM sayim_ikinci_sayimlar WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, s.id);
      if (mevcut && (mevcut.durum === 'iptal' || mevcut.durum === 'onaylandi')) {
        temizle.run(sayim.id, s.id);
      }
      ekle.run(sayim.id, s.id, s.sayilan, s.sistem_stok, s.sonraki || 0, s.fark, sinir, req.user.id, gerekce);
      islemGecmisiYaz({
        sayimId: sayim.id, subeId: sayim.sube_id, ilacId: s.id, islem: 'kontrol_coz',
        kullaniciId: req.user.id, oncekiMiktar: s.sayilan, yeniMiktar: s.sayilan, neden: gerekce,
        detay: { tur: 'ikinci_sayim_baslat', birinci_fark: s.fark }
      });
    }
    sayimSurumArtir(sayim.id);
    db.exec('COMMIT');
    canliYayinla(sayim.id);
    res.status(201).json({ sayim_id: sayim.id, eklenen: hedefler.length, ilac_idler: hedefler.map((h) => h.id) });
  } catch (err) {
    geriAl();
    throw err;
  }
});

router.get('/:id/ikinci-sayim', (req, res) => {
  if (!sktFarkAnaliziAcik()) return res.status(404).json({ error: 'SKT ve fark analizi kapalı.', kod: 'SKT_ANALIZI_KAPALI' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const kor = !yoneticiMi(req);
  const kapali = sayim.durum === 'tamamlandi';

  const kayitlar = db.prepare(`
    SELECT s2.*, i.ad, i.barkod, i.alis_fiyati,
           ${kapali ? 'COALESCE(k.sistem_stok, s2.birinci_sistem_stok)' : 'COALESCE(st.stok, 0)'} AS guncel_sistem_stok,
           COALESCE(k.sayilan, s2.birinci_sayilan) AS guncel_birinci_sayilan,
           (SELECT GROUP_CONCAT(DISTINCT b.ad) FROM sayim_karekodlari c
              JOIN sayim_bolumleri b ON b.id = c.bolum_id
              WHERE c.sayim_id = s2.sayim_id AND c.ilac_id = s2.ilac_id) AS raflar_metin,
           (SELECT COUNT(*) FROM sayim_ikinci_sayim_okumalari o WHERE o.ikinci_sayim_id = s2.id) AS okuma_sayisi
    FROM sayim_ikinci_sayimlar s2
    JOIN ilaclar i ON i.id = s2.ilac_id
    LEFT JOIN sayim_kalemleri k ON k.sayim_id = s2.sayim_id AND k.ilac_id = s2.ilac_id
    LEFT JOIN ilac_stok st ON st.ilac_id = s2.ilac_id AND st.sube_id = ?
    WHERE s2.sayim_id = ?
    ORDER BY s2.durum = 'acik' DESC, s2.durum = 'tamamlandi' DESC, i.ad COLLATE NOCASE, s2.id
  `).all(sayim.sube_id, sayim.id);

  const satirlar = kayitlar.map((r) => {
    const raflar = r.raflar_metin ? r.raflar_metin.split(',').filter(Boolean) : [];
    const yenidenSayim = ikinciBozukMu(r);
    const girildi = ikinciGirildiMi(r);
    if (kor) {
      // Kör sayımda beklenen miktar, sistem stoğu, birinci sayım ve maliyet farkı kesinlikle sızmaz.
      return {
        id: r.id,
        ilac_id: r.ilac_id,
        ad: r.ad,
        barkod: r.barkod,
        durum: r.durum,
        ikinci_sayilan: r.ikinci_sayilan,
        girildi,
        okuma_sayisi: r.okuma_sayisi,
        yeniden_sayim: yenidenSayim,
        raflar
      };
    }
    const ikinciSonraki = kapali ? 0 : sonrakiNet(r.ilac_id, sayim.sube_id, r.ikinci_hareket_sinir);
    const karsilastirma = ikinciSayimKarsilastir({
      birinci_sayilan: r.birinci_sayilan,
      ikinci_sayilan: r.ikinci_sayilan,
      sistem_stok: r.guncel_sistem_stok,
      birinci_sonraki: r.birinci_sonraki,
      ikinci_sonraki: ikinciSonraki,
      alis_fiyati: r.alis_fiyati,
      durum: girildi ? 'tamamlandi' : r.durum // açıkça yazılan 0 "bekliyor" sayılmaz
    });
    return {
      id: r.id,
      ilac_id: r.ilac_id,
      ad: r.ad,
      barkod: r.barkod,
      durum: r.durum,
      karar: r.karar,
      raflar,
      sistem_stok: r.guncel_sistem_stok,
      birinci_sayim: r.birinci_sayilan,
      ikinci_sayim: r.ikinci_sayilan,
      girildi,
      birinci_sonraki: r.birinci_sonraki,
      ikinci_sonraki: ikinciSonraki,
      okuma_sayisi: r.okuma_sayisi,
      yeniden_sayim: yenidenSayim,
      gerekce: r.gerekce,
      ...karsilastirma
    };
  });

  res.json({ sayim_id: sayim.id, kor, toplam: satirlar.length, satirlar });
});

// İkinci sayım okumaları: birinci sayım adedine EKLENMEZ; ayrı tabloda sayılır ve birinciyle karşılaştırılır.
router.post('/:id/ikinci-sayim/okumalar', (req, res) => {
  if (!sktFarkAnaliziAcik()) return res.status(404).json({ error: 'SKT ve fark analizi kapalı.', kod: 'SKT_ANALIZI_KAPALI' });
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });

  // Elle adet girişi modu (ilac_id + sayilan)
  if (req.body.ilac_id !== undefined && req.body.sayilan !== undefined) {
    const ilacId = Number(req.body.ilac_id);
    const sayilan = req.body.sayilan;
    if (!Number.isSafeInteger(ilacId) || ilacId <= 0) return res.status(400).json({ error: 'Ürün seçimi geçersiz' });
    if (!Number.isInteger(sayilan) || sayilan < 0 || sayilan > SINIRLAR.EN_BUYUK_ADET) {
      return res.status(400).json({ error: 'İkinci sayım adedi 0 veya pozitif tam sayı olmalı' });
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
      }
      const gorev = db.prepare('SELECT * FROM sayim_ikinci_sayimlar WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, ilacId);
      if (!gorev || gorev.durum !== 'acik') {
        db.exec('ROLLBACK');
        return res.status(400).json({ error: 'Bu ürün için açık ikinci sayım görevi yok', kod: 'IKINCI_SAYIM_DISI' });
      }
      const hedefDurum = req.body.tamamla === true ? 'tamamlandi' : 'acik';
      db.prepare(`
        UPDATE sayim_ikinci_sayimlar
        SET ikinci_sayilan = ?, ikinci_hareket_sinir = ?, durum = ?,
            tamamlayan_id = CASE WHEN ? = 'tamamlandi' THEN ? ELSE tamamlayan_id END,
            bitis = datetime('now')
        WHERE id = ?
      `).run(sayilan, sonHareket(), hedefDurum, hedefDurum, req.user.id, gorev.id);
      sayimSurumArtir(sayim.id);
      db.exec('COMMIT');
      canliYayinla(sayim.id);
      return res.json({ ilac_id: ilacId, ikinci_sayilan: sayilan, durum: hedefDurum });
    } catch (err) {
      geriAl();
      throw err;
    }
  }

  // Karekod / barkod okumaları modu
  const okumalar = req.body.okumalar;
  if (!Array.isArray(okumalar) || !okumalar.length || okumalar.length > PAKET_BOYUTU) {
    return res.status(400).json({ error: `1–${PAKET_BOYUTU} arası okuma gönderin` });
  }
  const kimlikler = new Set();
  for (const o of okumalar) {
    if (!duzNesneMi(o) || typeof o.id !== 'string' || !KIMLIK.test(o.id)) return res.status(400).json({ error: 'Okuma kimliği geçersiz' });
    if (typeof o.ham !== 'string' || !o.ham.trim() || o.ham.length > 240) return res.status(400).json({ error: 'Okunan kod geçersiz' });
    if (kimlikler.has(o.id)) return res.status(400).json({ error: 'Aynı okuma kimliği iki kez gönderildi' });
    kimlikler.add(o.id);
  }
  const urunBul = urunBulucu();
  const bugun = yerelGun();

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
    }
    const gorevBul = db.prepare("SELECT * FROM sayim_ikinci_sayimlar WHERE sayim_id = ? AND ilac_id = ? AND durum = 'acik'");
    const okumaIdBul = db.prepare('SELECT id, ilac_id FROM sayim_ikinci_sayim_okumalari WHERE sayim_id = ? AND okuma_id = ?');
    const seriBul = db.prepare('SELECT okuma_id, ilac_id FROM sayim_ikinci_sayim_okumalari WHERE sayim_id = ? AND gtin = ? AND seri_no = ?');
    const okumaEkle = db.prepare(`
      INSERT INTO sayim_ikinci_sayim_okumalari
        (sayim_id, ikinci_sayim_id, ilac_id, okuma_id, gtin, seri_no, parti_no, skt, barkod, bolum_id, kullanici_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT DO NOTHING
    `);
    const sayacArtir = db.prepare(`
      UPDATE sayim_ikinci_sayimlar SET ikinci_sayilan = ikinci_sayilan + 1,
        ikinci_hareket_sinir = CASE WHEN ikinci_sayilan > 0 THEN ikinci_hareket_sinir ELSE ?1 END
      WHERE id = ?2 RETURNING ikinci_sayilan, ikinci_hareket_sinir, durum
    `);
    const siniriBosalt = db.prepare('UPDATE sayim_ikinci_sayimlar SET ikinci_hareket_sinir = NULL WHERE id = ?');
    const sinir = sonHareket();
    let degisti = false;

    const sonuclar = okumalar.map((o) => {
      const { karekod: k, barkod: duzBarkod, hata, gtin: hataGtin } = rafOkumasiCoz(o.ham);
      if (hata) {
        return { id: o.id, durum: hata === 'skt_belirsiz' ? 'skt_belirsiz' : 'bozuk', gtin: gtinAnahtar(hataGtin) || null };
      }
      const kod = k ? k.gtin : duzBarkod;
      const gtin = gtinAnahtar(kod);
      const ilac = urunBul(kod);
      if (!ilac) return { id: o.id, gtin, durum: 'katalogda_yok' };
      const gorev = gorevBul.get(sayim.id, ilac.id);
      if (!gorev) {
        return { id: o.id, gtin, ilac_id: ilac.id, ilac_adi: ilac.ad, durum: 'ikinci_sayim_disi' };
      }
      const mevcutOkuma = okumaIdBul.get(sayim.id, o.id);
      if (mevcutOkuma) {
        return {
          id: o.id, gtin, seri_no: k?.seri_no || null, ilac_id: ilac.id, ilac_adi: ilac.ad,
          durum: 'zaten', ayni_okuma: true, ikinci_sayilan: gorev.ikinci_sayilan
        };
      }
      if (k?.seri_no && seriBul.get(sayim.id, gtin, k.seri_no)) {
        return {
          id: o.id, gtin, seri_no: k.seri_no, ilac_id: ilac.id, ilac_adi: ilac.ad,
          durum: 'zaten', ayni_okuma: false, ikinci_sayilan: gorev.ikinci_sayilan
        };
      }
      const bolumId = Number.isSafeInteger(Number(o.bolum_id)) && Number(o.bolum_id) > 0 ? Number(o.bolum_id) : null;
      const eklendi = okumaEkle.run(
        sayim.id, gorev.id, ilac.id, o.id, gtin, k?.seri_no || null, k?.parti_no || null,
        k?.skt || null, ilac.barkod || kod, bolumId, req.user.id
      ).changes > 0;
      let yeniAdet = gorev.ikinci_sayilan;
      let uyari = null;
      if (eklendi) {
        const hareket = gorev.ikinci_sayilan > 0 && gorev.ikinci_hareket_sinir != null
          ? taramaArasiHareket(sayim.id, sayim.sube_id, ilac.id, gorev.ikinci_hareket_sinir, { ikinci: true }) : '';
        const neden = hareket ? `İkinci sayımda iki okutma arasında ${hareket}` : null;
        if (neden) {
          siniriBosalt.run(gorev.id);
          islemGecmisiYaz({
            sayimId: sayim.id, subeId: sayim.sube_id, ilacId: ilac.id, islem: 'hareket_uyarisi',
            kullaniciId: req.user.id, neden, detay: { tur: 'ikinci_sayim' }
          });
        }
        const guncel = sayacArtir.get(sinir, gorev.id);
        yeniAdet = guncel.ikinci_sayilan;
        if (ikinciBozukMu(guncel)) uyari = ikinciYenidenMesaji(ilac.ad, yoneticiMi(req) ? neden : null);
        degisti = true;
      }
      return {
        id: o.id, gtin, seri_no: k?.seri_no || null, parti_no: k?.parti_no || null, skt: k?.skt || null,
        skt_durumu: sktDurumu(k?.skt, bugun), ilac_id: ilac.id, ilac_adi: ilac.ad,
        durum: eklendi ? 'eklendi' : 'zaten', ayni_okuma: false, ikinci_sayilan: yeniAdet,
        ...(uyari ? { yeniden_sayim: true, yeniden_sayim_mesaji: uyari } : {})
      };
    });

    if (degisti) sayimSurumArtir(sayim.id);
    db.exec('COMMIT');
    if (degisti) canliYayinla(sayim.id);
    res.json({ sonuclar });
  } catch (err) {
    geriAl();
    throw err;
  }
});

router.post('/:id/ikinci-sayim/:ilacId/tamamla', (req, res) => {
  if (!sktFarkAnaliziAcik()) return res.status(404).json({ error: 'SKT ve fark analizi kapalı.', kod: 'SKT_ANALIZI_KAPALI' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
  const ilacId = Number(req.params.ilacId);
  if (!Number.isSafeInteger(ilacId) || ilacId <= 0) return res.status(400).json({ error: 'Ürün geçersiz' });
  const gorev = db.prepare('SELECT * FROM sayim_ikinci_sayimlar WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, ilacId);
  if (!gorev) return res.status(404).json({ error: 'İkinci sayım kaydı bulunamadı' });
  if (gorev.durum !== 'acik') return res.status(409).json({ error: 'Bu ikinci sayım kaydı açık değil' });
  db.prepare("UPDATE sayim_ikinci_sayimlar SET durum = 'tamamlandi', tamamlayan_id = ?, bitis = datetime('now') WHERE id = ?")
    .run(req.user.id, gorev.id);
  sayimSurumArtir(sayim.id);
  canliYayinla(sayim.id);
  res.json({ ilac_id: ilacId, durum: 'tamamlandi', ikinci_sayilan: gorev.ikinci_sayilan });
});

// Okutulan, elle yazılan (0 dahil) ya da tamamlanan ikinci sayım girilmiş sayılır; yeni başlatılanda hiçbiri yoktur.
const ikinciGirildiMi = (g) => g.durum === 'tamamlandi' || g.ikinci_sayilan > 0 || g.bitis != null;

// Yetkili kararı: 'ikinci' (2. sayımı esas al — birinciye eklenmez, değiştirir), 'birinci' (1. sayımı koru) veya 'iptal'
router.post('/:id/ikinci-sayim/:ilacId/karar', requireRole('admin', 'eczaci'), (req, res) => {
  if (!sktFarkAnaliziAcik()) return res.status(404).json({ error: 'SKT ve fark analizi kapalı.', kod: 'SKT_ANALIZI_KAPALI' });
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
  const ilacId = Number(req.params.ilacId);
  if (!Number.isSafeInteger(ilacId) || ilacId <= 0) return res.status(400).json({ error: 'Ürün geçersiz' });
  const karar = req.body.karar;
  if (!['ikinci', 'birinci', 'iptal'].includes(karar)) {
    return res.status(400).json({ error: 'Karar "ikinci", "birinci" veya "iptal" olmalı' });
  }
  const gerekce = typeof req.body.gerekce === 'string' ? req.body.gerekce.trim() : '';
  if (gerekce.length < 3 || gerekce.length > 300) {
    return res.status(400).json({ error: 'Karar gerekçesi 3-300 karakter olmalı' });
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım kapanmış', kod: 'SAYIM_KAPALI' });
    }
    const gorev = db.prepare('SELECT * FROM sayim_ikinci_sayimlar WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, ilacId);
    if (!gorev) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'İkinci sayım kaydı bulunamadı' });
    }
    if (gorev.durum === 'onaylandi' || gorev.durum === 'iptal') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Bu ikinci sayım kaydı zaten sonuçlandırılmış' });
    }
    if (karar === 'ikinci' && ikinciBozukMu(gorev)) {
      const { ad } = db.prepare('SELECT ad FROM ilaclar WHERE id = ?').get(ilacId);
      db.exec('ROLLBACK');
      return res.status(409).json({ error: ikinciYenidenMesaji(ad), kod: 'YENIDEN_SAYIM_GEREKLI', ilac_id: ilacId });
    }
    const kalem = db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, ilacId);
    const onceki = kalem?.sayilan ?? gorev.birinci_sayilan;
    let yeniSayilan = onceki;

    if (karar === 'ikinci' && !ikinciGirildiMi(gorev)) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'İkinci sayım girilmedi. Önce ikinci sayım adedini girin.', kod: 'IKINCI_SAYIM_GIRILMEDI', ilac_id: ilacId });
    }
    if (karar === 'ikinci') {
      yeniSayilan = gorev.ikinci_sayilan;
      db.prepare(`
        INSERT INTO sayim_kalemleri (sayim_id, ilac_id, sayilan, hareket_sinir, yeniden_sayim, yeniden_sayim_nedeni)
        VALUES (?, ?, ?, ?, 0, NULL)
        ON CONFLICT(sayim_id, ilac_id) DO UPDATE SET
          sayilan = excluded.sayilan, hareket_sinir = excluded.hareket_sinir, yeniden_sayim = 0, yeniden_sayim_nedeni = NULL
      `).run(sayim.id, ilacId, yeniSayilan, gorev.ikinci_hareket_sinir);
      db.prepare("INSERT INTO sayim_duzeltmeleri (sayim_id, ilac_id, onceki, yeni, gerekce, tur, kullanici_id) VALUES (?, ?, ?, ?, ?, 'duzeltme', ?)")
        .run(sayim.id, ilacId, onceki, yeniSayilan, `İkinci sayım esas alındı: ${gerekce}`, req.user.id);
      db.prepare("UPDATE sayim_ikinci_sayimlar SET durum = 'onaylandi', karar = 'ikinci', onaylayan_id = ?, gerekce = ?, bitis = COALESCE(bitis, datetime('now')) WHERE id = ?")
        .run(req.user.id, gerekce, gorev.id);
      islemGecmisiYaz({
        sayimId: sayim.id, subeId: sayim.sube_id, ilacId, islem: 'duzeltme',
        kullaniciId: req.user.id, onaylayanId: req.user.id, oncekiMiktar: onceki, yeniMiktar: yeniSayilan,
        neden: gerekce, detay: { tur: 'ikinci_sayim_karar', karar: 'ikinci', birinci: gorev.birinci_sayilan, ikinci: gorev.ikinci_sayilan }
      });
    } else if (karar === 'birinci') {
      db.prepare('UPDATE sayim_kalemleri SET yeniden_sayim = 0, yeniden_sayim_nedeni = NULL WHERE sayim_id = ? AND ilac_id = ?')
        .run(sayim.id, ilacId);
      db.prepare("UPDATE sayim_ikinci_sayimlar SET durum = 'onaylandi', karar = 'birinci', onaylayan_id = ?, gerekce = ?, bitis = COALESCE(bitis, datetime('now')) WHERE id = ?")
        .run(req.user.id, gerekce, gorev.id);
      islemGecmisiYaz({
        sayimId: sayim.id, subeId: sayim.sube_id, ilacId, islem: 'kontrol_coz',
        kullaniciId: req.user.id, onaylayanId: req.user.id, oncekiMiktar: onceki, yeniMiktar: onceki,
        neden: gerekce, detay: { tur: 'ikinci_sayim_karar', karar: 'birinci', birinci: gorev.birinci_sayilan, ikinci: gorev.ikinci_sayilan }
      });
    } else {
      db.prepare("UPDATE sayim_ikinci_sayimlar SET durum = 'iptal', onaylayan_id = ?, gerekce = ?, bitis = datetime('now') WHERE id = ?")
        .run(req.user.id, gerekce, gorev.id);
      islemGecmisiYaz({
        sayimId: sayim.id, subeId: sayim.sube_id, ilacId, islem: 'kontrol_coz',
        kullaniciId: req.user.id, onaylayanId: req.user.id, oncekiMiktar: onceki, yeniMiktar: onceki,
        neden: gerekce, detay: { tur: 'ikinci_sayim_karar', karar: 'iptal' }
      });
    }
    sayimSurumArtir(sayim.id);
    db.exec('COMMIT');
    canliYayinla(sayim.id);
    res.json({ ilac_id: ilacId, karar, sayilan: yeniSayilan });
  } catch (err) {
    geriAl();
    throw err;
  }
});

module.exports = router;
// Sonuç raporu (sayimRaporu.js) ekranların hesaplarını kullanır.
module.exports.raporKaynaklari = { sonucHesapla, sktRaporu, bolumler, acikKontroller, sayimCalisanlari, kapsamOku, sktFarkAnaliziAcik };
