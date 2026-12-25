const express = require('express');
const { db } = require('../db');
const { subeErisimi } = require('../subeErisim');
const { sendPdf } = require('../export');
const { requireRole } = require('../auth');
const depo = require('../depolar');
const { stokYeterlilik } = require('../stokAnaliz');
const { rotaYanitla } = require('../alisStokAnalizi');

const { mevsimselTahmin } = require('../mevsimsel');
const { URUN_SINIRLARI } = require('../sabitler');
const { sqlYerelGun, yerelDamga } = require('../zaman');
const router = express.Router();
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Siparis kalemleri: adet 1..1 milyon tam sayi (kesirli kutu siparis edilmez), tahmini fiyat bos ya da 0..10 milyon.
// Ayni urun iki satirda gelirse adetler toplanir (teslimde tek satir olarak islenir, satir siniri toplamda gecerli).
function kalemleriHazirla(kalemler) {
  if (!Array.isArray(kalemler) || !kalemler.length || kalemler.some((k) => !k || typeof k !== 'object')) {
    return { hata: 'En az bir ilaç eklemelisiniz', kod: 400 };
  }
  const ilacBul = db.prepare('SELECT id, ad, alis_fiyati FROM ilaclar WHERE id = ?');
  const urunler = new Map();
  for (const k of kalemler) {
    const adet = Number(k.istenen_adet);
    const fiyatHam = k.tahmini_birim_fiyat;
    const fiyatBos = fiyatHam === undefined || fiyatHam === null || fiyatHam === '';
    const fiyat = fiyatBos ? null : typeof fiyatHam === 'number' || typeof fiyatHam === 'string' ? Number(fiyatHam) : NaN;
    if (!Number.isInteger(adet) || adet <= 0 || adet > URUN_SINIRLARI.EN_BUYUK_ADET ||
        (!fiyatBos && !(Number.isFinite(fiyat) && fiyat >= 0 && fiyat <= URUN_SINIRLARI.EN_YUKSEK_FIYAT))) {
      return { hata: 'Geçersiz sipariş kalemi: adet tam sayı, fiyat 0 ile 10 milyon arasında olmalı', kod: 400 };
    }
    const ilac = Number.isSafeInteger(Number(k.ilac_id)) ? ilacBul.get(Number(k.ilac_id)) : null;
    if (!ilac) return { hata: `İlaç bulunamadı: ${String(k.ilac_id).slice(0, 20)}`, kod: 404 };
    const birimFiyat = fiyatBos ? ilac.alis_fiyati : fiyat;
    if (birimFiyat != null && !(Number.isFinite(birimFiyat) && birimFiyat >= 0 && birimFiyat <= URUN_SINIRLARI.EN_YUKSEK_FIYAT)) {
      return { hata: 'Geçersiz tahmini birim fiyat', kod: 400 };
    }
    const onceki = urunler.get(ilac.id);
    if (onceki) {
      onceki.adet += adet;
      if (onceki.adet > URUN_SINIRLARI.EN_BUYUK_ADET) return { hata: 'Geçersiz sipariş kalemi: adet tam sayı, fiyat 0 ile 10 milyon arasında olmalı', kod: 400 };
    } else {
      urunler.set(ilac.id, { ilac, adet, fiyat: birimFiyat });
    }
  }
  return { liste: [...urunler.values()] };
}
const notOku = (v) => (v == null || v === '' ? { not: null } : typeof v === 'string' && v.length <= 500 ? { not: v.trim() || null } : { hata: 'Not en fazla 500 karakterlik metin olmalı' });

// Akilli siparis onerisi: son 30 gunun net satis hizina (iadeler dusulur) gore
// stogun kac gun yetecegi hesaplanir (bkz. ../stokAnaliz.js). Kritik stok altinda
// olan ya da temin suresinden (varsayilan 7 gun) once bitecek urunler onerilir;
// onerilen adet stogu hedef gun sayisina (varsayilan 30) tamamlar.
// Mevsimsel tahmin: gecen yilin ayni donemi ya da sezon takvimine gore onumuzdeki gunlerin talebi
router.get('/mevsimsel', (req, res) => {
  const gun = Math.min(90, Math.max(7, Number(req.query.gun) || 30));
  res.json(mevsimselTahmin(req.user.sube_id, { gun }));
});

router.get('/oneriler', (req, res) => {
  const hedefGun = Math.min(120, Math.max(7, Number(req.query.hedef_gun) || 30));
  const teminGun = Math.min(60, Math.max(1, Number(req.query.temin_gun) || 7));
  const oneriler = stokYeterlilik(req.user.sube_id)
    .filter((r) => r.stok <= r.kritik_stok || (r.yetecek_gun !== null && r.yetecek_gun < teminGun))
    .map((r) => {
      const hizaGore = Math.ceil(r.gunluk_ortalama * hedefGun) - r.stok;
      const kritikeGore = r.kritik_stok * 2 - r.stok;
      const neden = r.stok <= r.kritik_stok ? 'kritik_stok' : 'hizli_tukeniyor';
      return { ...r, neden, onerilen_adet: Math.max(1, hizaGore, kritikeGore) };
    })
    .sort((a, b) => (a.yetecek_gun ?? 9999) - (b.yetecek_gun ?? 9999));
  res.json(oneriler);
});

// Tum urunler icin stok yeterlilik tablosu (rapor/inceleme icin)
router.get('/stok-yeterlilik', (req, res) => {
  res.json(stokYeterlilik(req.user.sube_id));
});

function siparisleriListele(subeId, { durum, tedarikci_id, acik = false, limit } = {}) {
  let sql = `
    SELECT sp.*, t.firma_adi AS tedarikci_adi, u.ad_soyad AS olusturan,
           (SELECT COUNT(*) FROM siparis_kalemleri WHERE siparis_id = sp.id) AS kalem_sayisi
    FROM siparisler sp
    LEFT JOIN tedarikciler t ON t.id = sp.tedarikci_id
    LEFT JOIN kullanicilar u ON u.id = sp.kullanici_id
    WHERE sp.sube_id = ?
  `;
  const params = [subeId];
  if (acik) sql += " AND sp.durum IN ('beklemede', 'gonderildi', 'kismi_teslim')";
  if (durum) {
    sql += ' AND sp.durum = ?';
    params.push(durum);
  }
  if (tedarikci_id) {
    sql += ' AND sp.tedarikci_id = ?';
    params.push(Number(tedarikci_id));
  }
  sql += ' ORDER BY sp.olusturma_tarihi DESC';
  if (limit) {
    sql += ' LIMIT ?';
    params.push(limit);
  }
  return db.prepare(sql).all(...params);
}

router.get('/', (req, res) => {
  const { durum, tedarikci_id, sube_id } = req.query;
  const subeId = req.user.rol === 'admin' && sube_id ? Number(sube_id) : req.user.sube_id;
  res.json(siparisleriListele(subeId, { durum, tedarikci_id }));
});

// Tedarikciye gonderilecek siparisin baslik ve kalemleri (PDF, CSV ve e-posta ortak)
function siparisFormu(id, sube) {
  const siparis = db
    .prepare(
      `SELECT s.*, t.firma_adi, t.telefon AS tedarikci_tel, t.email AS tedarikci_email, sb.ad AS sube_adi, sb.telefon AS sube_tel
       FROM siparisler s JOIN tedarikciler t ON t.id = s.tedarikci_id JOIN subeler sb ON sb.id = s.sube_id
       WHERE s.id = ? AND (? IS NULL OR s.sube_id = ?)`
    )
    .get(id, sube ?? null, sube ?? null);
  if (!siparis) return null;
  const kalemler = db
    .prepare(
      `SELECT k.ilac_adi, i.barkod, k.istenen_adet, k.tahmini_birim_fiyat,
              ROUND(k.istenen_adet * k.tahmini_birim_fiyat, 2) AS tutar
       FROM siparis_kalemleri k LEFT JOIN ilaclar i ON i.id = k.ilac_id WHERE k.siparis_id = ? ORDER BY k.id`
    )
    .all(siparis.id);
  return { siparis, kalemler, toplam: Math.round(kalemler.reduce((t, k) => t + k.tutar, 0) * 100) / 100 };
}

// ---- Otomatik siparis onerisi: bitmek uzere olan urunler, en ucuza aldiginiz depoya gore gruplanir ----
// urunler verilirse (Stok Analizi'nden secilenler) onlar kullanilir; yoksa bitmek uzere olanlar
function siparisOnerisi(subeId, gun, urunler = null) {
  const { bitmekUzere } = require('../oneriler');
  // Bekleyen (gonderilmis / beklemede) siparislerde zaten olan miktar dusulur
  const yolda = new Map(
    db
      .prepare(
        `SELECT k.ilac_id, SUM(k.istenen_adet - k.teslim_alinan) AS adet FROM siparis_kalemleri k JOIN siparisler s ON s.id = k.siparis_id
         WHERE s.sube_id = ? AND s.durum IN ('beklemede', 'gonderildi', 'kismi_teslim') GROUP BY k.ilac_id`
      )
      .all(subeId)
      .map((r) => [r.ilac_id, r.adet])
  );
  const adaylar = (urunler || bitmekUzere(subeId, gun))
    .map((u) => ({ ...u, yolda: yolda.get(u.ilac_id) || 0 }))
    .filter((u) => u.onerilen_adet > u.yolda);
  if (!adaylar.length) return [];

  // Son 180 gundeki alimlardan urun-depo bazinda ortalama birim maliyet (MF dahil)
  const gecmis = new Map();
  for (const depo of db.prepare(
    `SELECT mkk.ilac_id, mk.tedarikci_id, t.firma_adi, ROUND(SUM(mkk.birim_maliyet * (mkk.adet + mkk.mf)) / SUM(mkk.adet + mkk.mf), 2) AS maliyet,
            ROUND(SUM(mkk.alis_fiyati * mkk.adet) / SUM(mkk.adet), 2) AS alis, MAX(mk.tarih) AS son
     FROM mal_kabul_kalemleri mkk JOIN mal_kabulleri mk ON mk.id = mkk.mal_kabul_id JOIN tedarikciler t ON t.id = mk.tedarikci_id
     WHERE mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL AND mk.tarih >= datetime('now', '-180 days')
     GROUP BY mkk.ilac_id, mk.tedarikci_id ORDER BY mkk.ilac_id, maliyet, son DESC, mk.tedarikci_id`
  ).all(subeId)) {
    if (!gecmis.has(depo.ilac_id)) gecmis.set(depo.ilac_id, []);
    gecmis.get(depo.ilac_id).push(depo);
  }
  const fiyatlar = new Map(db.prepare('SELECT id, alis_fiyati FROM ilaclar').all().map((r) => [r.id, r.alis_fiyati]));
  const gruplar = new Map();
  for (const u of adaylar) {
    const adet = u.onerilen_adet - u.yolda;
    const depolar = gecmis.get(u.ilac_id) || [];
    const en = depolar[0];
    const anahtar = en ? en.tedarikci_id : 0;
    if (!gruplar.has(anahtar)) gruplar.set(anahtar, { tedarikci_id: en ? en.tedarikci_id : null, tedarikci: en ? en.firma_adi : 'Depo seçilmeli (alım geçmişi yok)', kalemler: [], tutar: 0 });
    const g = gruplar.get(anahtar);
    const fiyat = en ? en.alis : fiyatlar.get(u.ilac_id);
    g.kalemler.push({
      ilac_id: u.ilac_id, ad: u.ad, stok: u.stok, yetecek_gun: u.yetecek_gun, gunluk_ortalama: u.gunluk_ortalama, yolda: u.yolda,
      istenen_adet: adet, tahmini_birim_fiyat: fiyat,
      alternatifler: depolar.slice(1, 3).map((d) => ({ tedarikci: d.firma_adi, maliyet: d.maliyet, fark_yuzde: en.maliyet ? Math.round(((d.maliyet - en.maliyet) / en.maliyet) * 1000) / 10 : null }))
    });
    g.tutar = Math.round((g.tutar + fiyat * adet) * 100) / 100;
  }
  return [...gruplar.values()].sort((a, b) => (a.tedarikci_id ? 0 : 1) - (b.tedarikci_id ? 0 : 1) || b.tutar - a.tutar);
}

// Paket 13: satış hızı, sezon, açık sipariş, geçmiş maliyet, vade ve SKT sinyalleriyle satın alma önerisi.
// Hiçbir kayıt yazmaz; gruplar POST /oneri biçimindedir ve sipariş ancak kullanıcı onaylayınca oluşur.
router.get('/alis-onerileri', (req, res) => rotaYanitla(req, res, { tur: 'oneri', subeId: req.user.sube_id }));

router.get('/oneri', (req, res) => {
  const gun = Math.min(30, Math.max(1, Number(req.query.gun) || 7));
  res.json({ gun, gruplar: siparisOnerisi(req.user.sube_id, gun) });
});

// Secilen gruplardan tek tikla taslak siparisler
router.post('/oneri', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const gruplar = Array.isArray(req.body.gruplar) ? req.body.gruplar : [];
  const gecerli = gruplar.filter((g) => g && g.tedarikci_id && Array.isArray(g.kalemler) && g.kalemler.length);
  if (!gecerli.length) return res.status(400).json({ error: 'Depo seçili ve ürünü olan grup yok' });
  const tedarikci = db.prepare('SELECT id FROM tedarikciler WHERE id = ?');
  const hazir = new Map();
  for (const g of gecerli) {
    if (!tedarikci.get(Number(g.tedarikci_id))) return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
    const k = kalemleriHazirla(g.kalemler);
    if (k.hata) return res.status(400).json({ error: k.kod === 404 ? 'Geçersiz sipariş kalemi' : k.hata });
    hazir.set(g, k.liste);
  }
  const olusan = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    const sip = db.prepare('INSERT INTO siparisler (tedarikci_id, sube_id, kullanici_id, notlar) VALUES (?, ?, ?, ?)');
    const kalem = db.prepare('INSERT INTO siparis_kalemleri (siparis_id, ilac_id, ilac_adi, istenen_adet, tahmini_birim_fiyat) VALUES (?, ?, ?, ?, ?)');
    for (const g of gecerli) {
      const id = Number(sip.run(Number(g.tedarikci_id), req.user.sube_id, req.user.id, 'Otomatik sipariş önerisinden').lastInsertRowid);
      for (const { ilac, adet, fiyat } of hazir.get(g)) kalem.run(id, ilac.id, ilac.ad, adet, fiyat);
      olusan.push(id);
    }
    db.exec('COMMIT');
  } catch {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: 'Siparişler oluşturulamadı' });
  }
  res.status(201).json({ siparisler: olusan });
});

router.get('/:id/form', (req, res) => {
  const f = siparisFormu(req.params.id, req.user.rol === 'admin' ? null : req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  const { siparis, kalemler, toplam } = f;
  const baslik = `Sipariş Formu #${siparis.id} — ${siparis.sube_adi} → ${siparis.firma_adi} — ${yerelDamga(siparis.olusturma_tarihi).slice(0, 10)}`;
  sendPdf(
    res,
    `siparis-${siparis.id}.pdf`,
    baslik,
    [...kalemler, { ilac_adi: 'TOPLAM', istenen_adet: kalemler.reduce((t, k) => t + k.istenen_adet, 0), tutar: toplam }],
    [
      { alan: 'ilac_adi', baslik: 'Ürün' },
      { alan: 'barkod', baslik: 'Barkod' },
      { alan: 'istenen_adet', baslik: 'Adet' },
      { alan: 'tahmini_birim_fiyat', baslik: 'Birim Fiyat (TL)' },
      { alan: 'tutar', baslik: 'Tutar (TL)' }
    ]
  );
});

router.get('/:id/csv', (req, res) => {
  const f = siparisFormu(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  const dosya = depo.csv.siparisGonder(f);
  res.attachment(dosya.ad).type('text/csv').send(dosya.icerik);
});

router.post('/:id/eposta', async (req, res) => {
  if (req.body !== undefined && !duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const f = siparisFormu(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  if (!f.kalemler.length) return res.status(400).json({ error: 'Siparişte ürün yok' });
  let sonuc;
  try {
    sonuc = await depo.eposta.siparisGonder(f, { adres: req.body?.adres });
  } catch (err) {
    return res.status(502).json({ error: `E-posta gönderilemedi: ${String(err.message).slice(0, 200)}` });
  }
  if (sonuc.durum === 'gecersiz') return res.status(400).json({ error: sonuc.hata });
  if (sonuc.durum === 'gonderildi' && f.siparis.durum === 'beklemede') {
    db.prepare("UPDATE siparisler SET durum = 'gonderildi' WHERE id = ? AND durum = 'beklemede'").run(f.siparis.id);
  }
  res.json(sonuc);
});

const fabrikalar = (req) => req.app.locals.depoAdaptorlari || {};

router.get('/depolar', (req, res) => {
  const tedarikciler = db.prepare('SELECT id, firma_adi FROM tedarikciler ORDER BY firma_adi').all();
  res.json(tedarikciler.map((t) => ({ ...t, ...depo.yetenekler(t.id, fabrikalar(req)) })));
});

router.put('/depolar/:id/ayar', requireRole('admin'), (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const t = db.prepare('SELECT id FROM tedarikciler WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
  try {
    depo.ayarla(t.id, req.body, fabrikalar(req));
    res.json(depo.yetenekler(t.id, fabrikalar(req)));
  } catch (err) {
    res.status(400).json({ error: err instanceof depo.DepoHatasi ? err.message : 'Depo ayarı kaydedilemedi' });
  }
});

router.post('/depolar/:id/fiyat-stok', async (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const { ilac_idler } = req.body;
  if (!Array.isArray(ilac_idler) || !ilac_idler.length || ilac_idler.length > 100 || ilac_idler.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    return res.status(400).json({ error: '1–100 arası geçerli ürün seçin.' });
  }
  const tedarikci = db.prepare('SELECT id FROM tedarikciler WHERE id=?').get(req.params.id);
  if (!tedarikci) return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
  const adap = depo.adaptor(tedarikci.id, fabrikalar(req));
  if (!adap?.fiyatStokSorgula) return res.status(409).json({ error: 'Bu depo canlı fiyat ve stok sorgusunu desteklemiyor.' });
  const idler = [...new Set(ilac_idler)];
  const urunler = db.prepare(`SELECT id, barkod FROM ilaclar WHERE id IN (${idler.map(() => '?').join(',')}) AND barkod IS NOT NULL`).all(...idler);
  const barkodlar = [...new Set(urunler.map((u) => u.barkod).filter(Boolean))];
  try {
    const teklifler = barkodlar.length ? await adap.fiyatStokSorgula(barkodlar) : [];
    const fiyatlar = new Map((Array.isArray(teklifler) ? teklifler : []).filter((t) => t && barkodlar.includes(t.barkod)).map((t) => [t.barkod,t]));
    res.json(urunler.map(({ id, barkod }) => {
      const teklif = fiyatlar.get(barkod);
      return { ilac_id: id, barkod, fiyat: Number.isFinite(teklif?.fiyat) && teklif.fiyat >= 0 ? Number(teklif.fiyat.toFixed(2)) : null,
        stok: Number.isSafeInteger(teklif?.stok) && teklif.stok >= 0 ? teklif.stok : null };
    }));
  } catch {
    res.status(502).json({ error: 'Depodan fiyat ve stok bilgisi alınamadı.' });
  }
});

const surenDepoSiparisleri = new Set();
router.post('/:id/depo-gonder', async (req, res) => {
  const f = siparisFormu(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  const id = f.siparis.id;
  if (f.siparis.depo_siparis_no) return res.json({ durum: 'gonderildi', siparis_no: f.siparis.depo_siparis_no });
  if (f.siparis.durum !== 'beklemede' || !f.kalemler.length) return res.status(409).json({ error: 'Gönderilebilir bir sipariş bulunamadı.' });
  if (surenDepoSiparisleri.has(id)) return res.status(409).json({ error: 'Sipariş zaten gönderiliyor.' });
  const adap = depo.adaptor(f.siparis.tedarikci_id, fabrikalar(req));
  if (!adap?.siparisGonder) return res.status(409).json({ error: 'Depo gönderim için yapılandırılmamış.' });
  surenDepoSiparisleri.add(id);
  try {
    const sonuc = await adap.siparisGonder(f, { tekrarAnahtari: `eczam-${f.siparis.sube_id}-${id}` });
    if (sonuc.durum === 'gonderildi') {
      const no = typeof sonuc.siparis_no === 'string' && sonuc.siparis_no.length <= 120 ? sonuc.siparis_no : null;
      db.prepare("UPDATE siparisler SET durum='gonderildi', depo_siparis_no=? WHERE id=? AND durum='beklemede'").run(no, id);
      return res.json({ durum: 'gonderildi', siparis_no: no });
    }
    if (sonuc.durum === 'gecersiz') return res.status(400).json({ error: 'Depo sipariş bilgilerini kabul etmedi.' });
    res.json({ durum: sonuc.durum, mailto: sonuc.mailto, csv: sonuc.durum === 'dosya' ? `/api/siparisler/${id}/csv` : undefined });
  } catch {
    res.status(502).json({ error: 'Siparişin depoya gönderildiği doğrulanamadı.' });
  } finally {
    surenDepoSiparisleri.delete(id);
  }
});

router.get('/:id/depo-durum', async (req, res) => {
  const f = siparisFormu(req.params.id, req.user.sube_id);
  if (!f) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  const adap = depo.adaptor(f.siparis.tedarikci_id, fabrikalar(req));
  if (!adap?.durumSorgula || !f.siparis.depo_siparis_no) return res.status(409).json({ error: 'Bu sipariş için depodan durum alınamıyor.' });
  try {
    const r = await adap.durumSorgula(f.siparis.depo_siparis_no);
    res.json({ durum: String(r?.durum || 'bilinmiyor').slice(0, 120) });
  } catch {
    res.status(502).json({ error: 'Sipariş durumu depodan alınamadı.' });
  }
});

router.get('/:id', (req, res) => {
  const siparis = db
    .prepare('SELECT s.*, t.firma_adi, t.email AS tedarikci_email FROM siparisler s LEFT JOIN tedarikciler t ON t.id = s.tedarikci_id WHERE s.id = ?')
    .get(req.params.id);
  if (!subeErisimi(req, siparis)) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  const kalemler = db.prepare('SELECT * FROM siparis_kalemleri WHERE siparis_id = ?').all(req.params.id);
  res.json({ ...siparis, kalemler });
});

function kalemEkle(siparisId, { ilac, adet, fiyat }) {
  return db.prepare(
    `INSERT INTO siparis_kalemleri (siparis_id, ilac_id, ilac_adi, istenen_adet, tahmini_birim_fiyat)
     VALUES (?, ?, ?, ?, ?)`
  ).run(siparisId, ilac.id, ilac.ad, adet, fiyat);
}

function taslakGetir(subeId, siparisId) {
  const siparis = db.prepare('SELECT * FROM siparisler WHERE id = ? AND sube_id = ?').get(siparisId, subeId);
  if (!siparis) return { kod: 404, hata: 'Sipariş bulunamadı' };
  if (siparis.durum !== 'beklemede') return { kod: 409, hata: 'Yalnızca beklemedeki sipariş taslağı düzenlenebilir' };
  const kalemler = db.prepare('SELECT * FROM siparis_kalemleri WHERE siparis_id = ? ORDER BY id').all(siparisId);
  return { siparis, kalemler };
}

function taslakKalemiHazirla(subeId, siparisId, girdi) {
  const taslak = taslakGetir(subeId, siparisId);
  if (taslak.hata) return taslak;
  const hazir = kalemleriHazirla([girdi]);
  if (hazir.hata) return hazir;
  const [kalem] = hazir.liste;
  const mevcut = db.prepare(`SELECT id, istenen_adet, tahmini_birim_fiyat, SUM(istenen_adet) OVER () AS toplam
    FROM siparis_kalemleri WHERE siparis_id = ? AND ilac_id = ? ORDER BY id LIMIT 1`).get(siparisId, kalem.ilac.id);
  if (mevcut && (!Number.isSafeInteger(mevcut.toplam) || mevcut.toplam < 1)) {
    return { kod: 409, hata: 'Taslak siparişte kayıtlı ürün adedi geçersiz' };
  }
  const once = { siparis_id: siparisId, ilac_id: kalem.ilac.id, urun: kalem.ilac.ad,
    adet: mevcut?.toplam ?? 0, birim_fiyat: mevcut?.tahmini_birim_fiyat ?? kalem.fiyat };
  const sonra = { ...once, adet: once.adet + kalem.adet };
  if (sonra.adet > URUN_SINIRLARI.EN_BUYUK_ADET) return { kod: 400, hata: 'Sipariş adedi üst sınırı aşılıyor' };
  return { once, sonra, kalemId: mevcut?.id, kalem, taslak };
}

function taslakKalemiEkle({ kalemId, kalem, sonra }) {
  if (kalemId) db.prepare('UPDATE siparis_kalemleri SET istenen_adet = istenen_adet + ? WHERE id = ?').run(kalem.adet, kalemId);
  else kalemEkle(sonra.siparis_id, kalem);
  return sonra;
}

function siparisHazirla({ tedarikci_id, kalemler, notlar }) {
  if (!tedarikci_id) return { kod: 400, hata: 'Tedarikçi seçimi zorunludur' };
  const not = notOku(notlar);
  if (not.hata) return { kod: 400, hata: not.hata };
  const k = kalemleriHazirla(kalemler);
  if (k.hata && k.kod === 400) return k;

  const tedarikci = Number.isSafeInteger(Number(tedarikci_id)) ? db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(Number(tedarikci_id)) : null;
  if (!tedarikci) return { kod: 404, hata: 'Tedarikçi bulunamadı' };
  return k.hata ? k : { tedarikci, kalemler: k.liste, not: not.not };
}

function siparisEkle(user, { tedarikci, kalemler, not }) {
  const { lastInsertRowid: id } = db
    .prepare('INSERT INTO siparisler (tedarikci_id, sube_id, kullanici_id, notlar) VALUES (?, ?, ?, ?)')
    .run(tedarikci.id, user.sube_id, user.id, not);
  for (const kalem of kalemler) kalemEkle(id, kalem);
  return id;
}

router.post('/', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const plan = siparisHazirla(req.body);
  if (plan.hata) return res.status(plan.kod).json({ error: plan.hata });
  db.exec('BEGIN IMMEDIATE');
  try {
    const siparisId = siparisEkle(req.user, plan);
    db.exec('COMMIT');

    const siparis = db.prepare('SELECT * FROM siparisler WHERE id = ?').get(siparisId);
    const kalemlerSonuc = db.prepare('SELECT * FROM siparis_kalemleri WHERE siparis_id = ?').all(siparisId);
    res.status(201).json({ ...siparis, kalemler: kalemlerSonuc });
  } catch {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Sipariş oluşturulamadı' });
  }
});

router.post('/:id/kapat', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const siparis = db.prepare('SELECT * FROM siparisler WHERE id = ?').get(req.params.id);
  if (!subeErisimi(req, siparis)) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  const gerekce = req.body.gerekce;
  if (!['iptal', 'depo_gonderemedi'].includes(gerekce)) return res.status(400).json({ error: 'Kapatma gerekçesi seçin' });
  const sonuc = db.prepare(`UPDATE siparisler SET durum = 'iptal', kapatma_gerekcesi = ?
    WHERE id = ? AND durum IN ('beklemede', 'gonderildi', 'kismi_teslim')`).run(gerekce, siparis.id);
  if (!sonuc.changes) return res.status(409).json({ error: 'Sipariş zaten sonuçlanmış' });
  res.json(db.prepare('SELECT * FROM siparisler WHERE id = ?').get(siparis.id));
});

// Siparişin bütün ürünleri, sipariş açıldıktan sonra başka bir siparişe bağlı olmayan bir mal kabulle (çoğunlukla
// faturadan) stoğa girmiş mi? "Teslim Alındı" aynı malı ikinci kez eklemesin diye sorulur.
function stogaGirmisKabul(siparis, kalemler) {
  const istenen = new Map();
  for (const k of kalemler) istenen.set(k.ilac_id, (istenen.get(k.ilac_id) || 0) + k.istenen_adet);
  const oku = db.prepare('SELECT ilac_id, SUM(adet) AS adet FROM mal_kabul_kalemleri WHERE mal_kabul_id = ? GROUP BY ilac_id');
  return db.prepare(`SELECT id, fatura_no, ${sqlYerelGun('tarih')} AS gun FROM mal_kabulleri
    WHERE sube_id = ? AND siparis_id IS NULL AND geri_alma_tarihi IS NULL AND tarih >= ?
      AND (tedarikci_id IS NULL OR tedarikci_id = ?) ORDER BY id DESC`)
    .all(siparis.sube_id, siparis.olusturma_tarihi, siparis.tedarikci_id)
    .find((mk) => {
      const gelen = new Map(oku.all(mk.id).map((k) => [k.ilac_id, k.adet]));
      return [...istenen].every(([id, adet]) => (gelen.get(id) || 0) >= adet);
    });
}

router.put('/:id/durum', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const siparis = db.prepare('SELECT * FROM siparisler WHERE id = ?').get(req.params.id);
  if (!subeErisimi(req, siparis)) return res.status(404).json({ error: 'Sipariş bulunamadı' });

  const { durum } = req.body;
  if (!['beklemede', 'gonderildi', 'teslim_alindi', 'iptal'].includes(durum)) {
    return res.status(400).json({ error: 'Geçersiz durum' });
  }
  if (siparis.durum === 'teslim_alindi' || siparis.durum === 'iptal') {
    return res.status(400).json({ error: 'Bu sipariş zaten sonuçlandırılmış, durumu değiştirilemez' });
  }

  if (siparis.durum === 'kismi_teslim') {
    return res.status(409).json({ error: 'Kısmi teslimi Mal Kabul ekranından tamamlayın veya gerekçeyle kapatın' });
  }
  let malKabulId = null;
  if (durum === 'teslim_alindi') {
    const kalemler = db.prepare('SELECT * FROM siparis_kalemleri WHERE siparis_id = ?').all(req.params.id);
    // Teslimde her kalem icin parti no / SKT girilebilir: partiler: { [kalem_id]: { parti_no, skt } }
    if (req.body.partiler !== undefined && !duzNesneMi(req.body.partiler)) {
      return res.status(400).json({ error: 'Parti bilgisi geçersiz' });
    }
    const partiBilgisi = req.body.partiler || {};
    for (const bilgi of Object.values(partiBilgisi)) {
      if (bilgi != null && !duzNesneMi(bilgi)) {
        return res.status(400).json({ error: 'Parti bilgisi geçersiz' });
      }
      if (bilgi && bilgi.parti_no != null && (!(typeof bilgi.parti_no === 'string' || typeof bilgi.parti_no === 'number') || String(bilgi.parti_no).length > 100)) {
        return res.status(400).json({ error: 'Parti no geçersiz' });
      }
      if (bilgi && bilgi.skt != null && (typeof bilgi.skt !== 'string' || (bilgi.skt && !require('../zaman').gecerliGun(bilgi.skt)))) {
        return res.status(400).json({ error: 'SKT YYYY-AA-GG formatında olmalı' });
      }
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const girmis = kalemler.length && req.body.ayri_mal_onay !== true ? stogaGirmisKabul(siparis, kalemler) : null;
      if (girmis && req.body.mal_kabul_id !== girmis.id) {
        db.exec('ROLLBACK');
        return res.status(409).json({
          error: `Bu siparişin ürünleri ${girmis.gun.split('-').reverse().join('.')} tarihinde mal kabul #${girmis.id}${girmis.fatura_no ? ` (fatura ${girmis.fatura_no})` : ''} ile stoğa girmiş görünüyor.`,
          kod: 'siparis_stokta', mal_kabul_id: girmis.id
        });
      }
      if (girmis) {
        // Stok ve borç o girişte yazıldı: yalnız sipariş bağlanır. Giriş geri alınırsa sipariş de yeniden teslim bekler.
        db.prepare('UPDATE mal_kabulleri SET siparis_id = ? WHERE id = ?').run(siparis.id, girmis.id);
        db.prepare('UPDATE siparis_kalemleri SET teslim_alinan = istenen_adet WHERE siparis_id = ?').run(siparis.id);
        db.prepare("UPDATE siparisler SET durum = 'teslim_alindi', teslim_tarihi = datetime('now') WHERE id = ?").run(siparis.id);
        db.exec('COMMIT');
        return res.json({ ...db.prepare('SELECT * FROM siparisler WHERE id = ?').get(siparis.id), mal_kabul_id: girmis.id, baglandi: true });
      }
      // Siparişe bağlı faturasız mal kabul: sonradan gelen fatura bu girişe bağlanabilir, mal ikinci kez stoğa girmez.
      // Borç ve katalog alış fiyatı tahmini fiyattan yazılmaz; fatura bağlanınca faturadan gelir.
      const { kod, veri } = require('./malKabul').kabulKaydet({ user: { ...req.user, sube_id: siparis.sube_id }, body: {
        siparis_id: siparis.id, tedarikci_id: siparis.tedarikci_id, fatura_odenecek: 0, alis_fiyati_guncelle: false,
        faturasiz_kabul_onay: true, skt_gecmis_onay: req.body.skt_gecmis_onay === true, skt_bos_sor: req.body.skt_bos_sor, skt_bos_onay: req.body.skt_bos_onay, geri_cagirma_onay: req.body.geri_cagirma_onay === true,
        kalemler: kalemler.map((k) => ({ ilac_id: k.ilac_id, adet: k.istenen_adet, alis_fiyati: k.tahmini_birim_fiyat,
          parti_no: partiBilgisi[k.id]?.parti_no ?? null, skt: partiBilgisi[k.id]?.skt || null }))
      } });
      if (kod !== 201) {
        db.exec('ROLLBACK');
        return res.status(kod).json(veri);
      }
      db.exec('COMMIT');
      malKabulId = veri.id;
    } catch {
      if (db.isTransaction) db.exec('ROLLBACK');
      return res.status(500).json({ error: 'Teslim alınamadı' });
    }
  } else {
    db.prepare('UPDATE siparisler SET durum=? WHERE id=?').run(durum, req.params.id);
  }

  res.json({ ...db.prepare('SELECT * FROM siparisler WHERE id = ?').get(req.params.id), ...(malKabulId ? { mal_kabul_id: malKabulId } : {}) });
});

router.delete('/:id', (req, res) => {
  const siparis = db.prepare('SELECT * FROM siparisler WHERE id = ?').get(req.params.id);
  if (!subeErisimi(req, siparis)) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  if (siparis.durum !== 'beklemede') {
    return res.status(400).json({ error: 'Sadece beklemede durumundaki siparişler silinebilir' });
  }
  db.prepare('DELETE FROM siparisler WHERE id = ?').run(req.params.id);
  res.status(204).end();
});

module.exports = router;
module.exports.siparisOnerisi = siparisOnerisi;
module.exports.siparisleriListele = siparisleriListele;
module.exports.taslakKalemiHazirla = taslakKalemiHazirla;
module.exports.taslakKalemiEkle = taslakKalemiEkle;
module.exports.taslakGetir = taslakGetir;
module.exports.siparisHazirla = siparisHazirla;
module.exports.siparisEkle = siparisEkle;
