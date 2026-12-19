const { yerelGun } = require('../zaman');
const express = require('express');
const { db } = require('../db');
const { partiGiris } = require('../partiler');
const { gtinAnahtar, kodlariCoz, seriDurumu, hareketYaz } = require('../its');
const { dosyadanFatura, netBirim } = require('../eFatura');
const { subeErisimi } = require('../subeErisim');
const { sadelestir } = require('../ilacBilgi');
const { belgeAdaylari, belgeAnahtari, ozetle } = require('../faturaKimligi');

const router = express.Router();
const TARIH = require('../zaman').GUN_DENETIMI;
const { EN_BUYUK_ADET } = require('../sabitler').URUN_SINIRLARI;
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const pozitifTamSayi = (v) => {
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  if (typeof v === 'string' && !v.trim()) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

function yuvarla(n) {
  return Math.round(n * 100) / 100;
}

function kabulGetir(id) {
  const k = db
    .prepare(
      `SELECT mk.*, t.firma_adi AS tedarikci_adi, u.ad_soyad AS kullanici_adi
       FROM mal_kabulleri mk
       LEFT JOIN tedarikciler t ON t.id = mk.tedarikci_id
       LEFT JOIN kullanicilar u ON u.id = mk.kullanici_id
       WHERE mk.id = ?`
    )
    .get(id);
  if (!k) return null;
  k.kalemler = db
    .prepare(
      `SELECT mkk.*, i.ad AS ilac_adi FROM mal_kabul_kalemleri mkk JOIN ilaclar i ON i.id = mkk.ilac_id
       WHERE mkk.mal_kabul_id = ? ORDER BY mkk.id`
    )
    .all(id);
  return k;
}

router.get('/', (req, res) => {
  let sql = `
    SELECT mk.*, t.firma_adi AS tedarikci_adi, u.ad_soyad AS kullanici_adi,
           (SELECT COUNT(*) FROM mal_kabul_kalemleri WHERE mal_kabul_id = mk.id) AS kalem_sayisi,
           (SELECT SUM(adet + mf) FROM mal_kabul_kalemleri WHERE mal_kabul_id = mk.id) AS toplam_adet
    FROM mal_kabulleri mk
    LEFT JOIN tedarikciler t ON t.id = mk.tedarikci_id
    LEFT JOIN kullanicilar u ON u.id = mk.kullanici_id
    WHERE 1=1`;
  const subeId = req.user.rol === 'admin' && req.query.sube_id ? Number(req.query.sube_id) : req.user.sube_id;
  sql += ' AND mk.sube_id = ?';
  const params = [subeId];
  sql += ' ORDER BY mk.id DESC LIMIT 200';
  res.json(db.prepare(sql).all(...params));
});

// e-Fatura (UBL-TR XML veya XML iceren ZIP): mal kabul formunu doldurmak icin onizleme
router.post('/e-fatura', express.raw({ type: () => true, limit: '10mb' }), (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Dosya gönderilmedi' });
  let sonuc;
  try {
    sonuc = dosyadanFatura(req.body);
  } catch (err) {
    return res.status(400).json({ error: 'e-Fatura okunamadı: ' + err.message });
  }
  res.json(onizlemeHazirla(sonuc, req.user.sube_id));
});

// e-Fatura ya da taranan faturadan gelen satirlari katalog, tedarikci ve mukerrer kontrolune gore hazirlar
function onizlemeHazirla({ fatura, satirlar, uyarilar }, subeId, faturaId = null) {
  // Tedarikci: once vergi no, sonra ad benzerligi (ilk iki kelime)
  const tedarikciler = db.prepare('SELECT id, firma_adi, vergi_no FROM tedarikciler').all();
  const vkn = (fatura.tedarikci.vkn || '').replace(/\D/g, '');
  const adAnahtar = sadelestir(fatura.tedarikci.ad).split(' ').slice(0, 2).join(' ');
  const ted =
    (vkn && tedarikciler.find((t) => t.vergi_no === vkn)) ||
    (adAnahtar && tedarikciler.find((t) => sadelestir(t.firma_adi).startsWith(adAnahtar) || adAnahtar.startsWith(sadelestir(t.firma_adi)))) ||
    null;
  fatura.tedarikci.eslesen = ted ? { id: ted.id, firma_adi: ted.firma_adi, vkn_ile: Boolean(vkn && ted.vergi_no === vkn) } : null;
  if (!faturaId) {
    const { kesin } = belgeAdaylari(subeId, {
      ettn: fatura.ettn, fatura_no: fatura.no, tarih: fatura.tarih, toplam: fatura.odenecek,
      tedarikci_vkn: vkn, para_birimi: fatura.para
    });
    if (kesin.length === 1) faturaId = kesin[0].kayit.id;
  }

  const mukerrer = fatura.no
    ? db.prepare('SELECT id, tarih FROM mal_kabulleri WHERE sube_id = ? AND fatura_no = ? AND (? IS NULL OR tedarikci_id = ?)').get(subeId, fatura.no, ted ? ted.id : null, ted ? ted.id : null)
    : null;
  if (mukerrer) uyarilar.unshift(`Bu fatura (${fatura.no}) daha önce mal kabul #${mukerrer.id} ile işlenmiş.`);

  const katalog = db.prepare('SELECT id, ad, barkod, alis_fiyati, satis_fiyati FROM ilaclar').all();
  const barkodla = new Map(katalog.filter((i) => i.barkod).map((i) => [gtinAnahtar(i.barkod), i]));
  const adla = new Map(katalog.map((i) => [sadelestir(i.ad), i]));
  const titckBul = db.prepare('SELECT barkod, ad, durum FROM titck_ilaclar WHERE barkod = ?');
  for (const s of satirlar) {
    const ilac = (s.barkod && barkodla.get(gtinAnahtar(s.barkod))) || adla.get(sadelestir(s.ad)) || null;
    s.ilac_id = ilac ? ilac.id : null;
    s.ilac_adi = ilac ? ilac.ad : null;
    s.eslesme = ilac ? (s.barkod && barkodla.get(gtinAnahtar(s.barkod)) ? 'barkod' : 'ad') : null;
    s.onceki_alis = ilac ? ilac.alis_fiyati : null;
    s.satis_fiyati = ilac ? ilac.satis_fiyati : null;
    s.titck = !ilac && s.barkod ? titckBul.get(s.barkod.padStart(13, '0').slice(-13)) || titckBul.get(s.barkod) || null : null;
  }
  return { fatura, satirlar, uyarilar, mukerrer: mukerrer ? mukerrer.id : null, fatura_id: faturaId, ozet: { satir: satirlar.length, eslesen: satirlar.filter((s) => s.ilac_id).length } };
}

// Alis fiyati %1'den fazla degisen urunler icin satis fiyati onerisi (mevcut kar marjini korunur)
function fiyatOnerileri(hazir) {
  const goruldu = new Set();
  const sonuc = [];
  for (const k of hazir) {
    if (goruldu.has(k.ilac.id)) continue;
    goruldu.add(k.ilac.id);
    const eski = Number(k.ilac.alis_fiyati) || 0;
    const yeni = k.birim;
    if (!(eski > 0) || !(yeni > 0) || Math.abs(yeni - eski) / eski < 0.01) continue;
    const satis = Number(k.ilac.satis_fiyati) || 0;
    // Marj korunur, fiyat 0,50 TL'ye yuvarlanir
    const onerilen = satis > 0 ? Math.max(yeni, Math.round(((satis * yeni) / eski) * 2) / 2) : null;
    sonuc.push({ ilac_id: k.ilac.id, ad: k.ilac.ad, eski_alis: eski, yeni_alis: yeni, degisim_yuzde: yuvarla(((yeni - eski) / eski) * 100), satis_fiyati: satis, onerilen_satis: onerilen });
  }
  return sonuc;
}

// Onerilen satis fiyatlarini uygula (fiyat gecmisine yazilir)
router.post('/satis-fiyatlari', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const liste = Array.isArray(req.body.fiyatlar) ? req.body.fiyatlar : [];
  if (!liste.length) return res.status(400).json({ error: 'Güncellenecek fiyat yok' });
  const bul = db.prepare('SELECT id, satis_fiyati FROM ilaclar WHERE id = ?');
  const guncelle = db.prepare('UPDATE ilaclar SET satis_fiyati = ? WHERE id = ?');
  const gecmis = db.prepare('INSERT INTO fiyat_gecmisi (ilac_id, eski_fiyat, yeni_fiyat) VALUES (?, ?, ?)');
  for (const f of liste) {
    if (!duzNesneMi(f)) return res.status(400).json({ error: 'Satış fiyatı geçersiz' });
    const ilacId = pozitifTamSayi(f.ilac_id);
    if (!ilacId) return res.status(400).json({ error: 'Ürün geçersiz' });
    const fiyat = Number(f.satis_fiyati);
    if (!bul.get(ilacId)) return res.status(404).json({ error: `Ürün bulunamadı: ${ilacId}` });
    if (!Number.isFinite(fiyat) || fiyat <= 0 || fiyat > 1e7) return res.status(400).json({ error: 'Satış fiyatı geçersiz' });
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    let adet = 0;
    for (const f of liste) {
      const u = bul.get(Number(f.ilac_id));
      const fiyat = yuvarla(Number(f.satis_fiyati));
      if (fiyat === u.satis_fiyati) continue;
      guncelle.run(fiyat, u.id);
      gecmis.run(u.id, u.satis_fiyati, fiyat);
      adet += 1;
    }
    db.exec('COMMIT');
    res.json({ guncellenen: adet });
  } catch {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Fiyatlar güncellenemedi' });
  }
});

function faturaUrunleri(id) {
  const rows = db.prepare(`SELECT k.*, COALESCE(k.ilac_id, (SELECT i.id FROM ilaclar i
    WHERE ltrim(i.barkod, '0') = ltrim(k.barkod, '0') ORDER BY i.id LIMIT 1)) AS eslesen_id
    FROM fatura_kalemleri k WHERE k.fatura_id = ? ORDER BY k.sira`).all(id);
  const urunler = new Map();
  for (const k of rows) {
    const anahtar = k.eslesen_id ?? `satir:${k.id}`;
    const u = urunler.get(anahtar) || { ilac_id: k.eslesen_id, ilac_adi: k.urun_adi, adet: 0, mf: 0, fatura_adedi: 0, net: 0, iskonto: 0, fiyat_var: true };
    const adet = Math.max(0, Math.round(k.miktar || 0));
    const net = netBirim(k).dahil;
    const mf = Math.max(0, Math.round(k.mf || 0));
    u.adet += adet;
    u.mf += mf;
    u.fatura_adedi += adet + mf;
    u.fiyat_var &&= net !== null;
    u.net += (net || 0) * adet;
    u.iskonto += (k.birim_fiyat || 0) * adet * ((k.iskonto_orani || 0) / 100);
    urunler.set(anahtar, u);
  }
  return urunler;
}

function faturaTeslimleri(faturaId) {
  return new Map(db.prepare(`SELECT k.ilac_id, SUM(k.adet) AS adet, SUM(k.mf) AS mf
    FROM mal_kabul_kalemleri k JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id
    WHERE mk.fatura_id = ? GROUP BY k.ilac_id`).all(faturaId).map((k) => [k.ilac_id, k]));
}

router.get('/uclu', (req, res) => {
  const siparis = db.prepare('SELECT * FROM siparisler WHERE id = ?').get(Number(req.query.siparis_id) || 0);
  if (!subeErisimi(req, siparis)) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  const fatura = req.query.fatura_id ? db.prepare('SELECT * FROM faturalar WHERE id = ?').get(Number(req.query.fatura_id) || 0) : null;
  if (req.query.fatura_id && (!subeErisimi(req, fatura) || fatura.sube_id !== siparis.sube_id)) {
    return res.status(404).json({ error: 'Fatura bulunamadı' });
  }
  if (fatura?.siparis_id && fatura.siparis_id !== siparis.id) return res.status(409).json({ error: 'Fatura başka bir siparişe bağlı' });
  const siparisUrunleri = db.prepare(`SELECT ilac_id, MIN(ilac_adi) AS ilac_adi, SUM(istenen_adet) AS siparis_adedi,
    SUM(teslim_alinan) AS teslim_adedi, SUM(istenen_adet * tahmini_birim_fiyat) / SUM(istenen_adet) AS siparis_birim_fiyati
    FROM siparis_kalemleri WHERE siparis_id = ? GROUP BY ilac_id`).all(siparis.id);
  const urunler = fatura ? faturaUrunleri(fatura.id) : new Map();
  const faturadanTeslim = fatura ? faturaTeslimleri(fatura.id) : new Map();
  const siparisMap = new Map(siparisUrunleri.map((k) => [k.ilac_id, k]));
  const anahtarlar = new Set([...siparisMap.keys(), ...urunler.keys()]);
  const kalemler = Array.from(anahtarlar, (anahtar) => {
    const s = siparisMap.get(anahtar);
    const f = urunler.get(anahtar);
    const faturaFiyati = f?.fiyat_var && f.fatura_adedi > 0 ? yuvarla(f.net / f.fatura_adedi) : null;
    const siparisFiyati = s?.siparis_birim_fiyati == null ? null : yuvarla(s.siparis_birim_fiyati);
    const fark = siparisFiyati > 0 && faturaFiyati !== null ? yuvarla(((faturaFiyati - siparisFiyati) * 100) / siparisFiyati) : null;
    const istenen = s?.siparis_adedi || 0;
    const teslim = s?.teslim_adedi ?? ((faturadanTeslim.get(f?.ilac_id)?.adet || 0) + (faturadanTeslim.get(f?.ilac_id)?.mf || 0));
    const kalan = Math.max(0, istenen - teslim);
    const farklar = [];
    if (!s) farklar.push('siparis_disi');
    if (s && (kalan || (fatura && (f?.fatura_adedi || 0) < istenen))) farklar.push('eksik');
    if (teslim > istenen || (f && f.fatura_adedi > istenen)) farklar.push('fazla');
    if (fark !== null && Math.abs(fark) >= 1) farklar.push('fiyat_farki');
    return {
      ilac_id: s?.ilac_id ?? f?.ilac_id, ilac_adi: s?.ilac_adi ?? f.ilac_adi,
      siparis_adedi: istenen, fatura_adedi: fatura ? (f?.fatura_adedi || 0) : null, teslim_adedi: teslim,
      fatura_teslim: faturadanTeslim.get(s?.ilac_id ?? f?.ilac_id) || { adet: 0, mf: 0 }, kalan,
      siparis_birim_fiyati: siparisFiyati, fatura_net_birim_fiyati: faturaFiyati, fatura_iskontosu: f ? yuvarla(f.iskonto) : null,
      fiyat_farki_yuzde: fark, farklar: farklar.length ? farklar : ['tamam']
    };
  });
  res.json({ siparis_id: siparis.id, fatura_id: fatura?.id ?? null, durum: siparis.durum, kalemler });
});

router.get('/:id', (req, res) => {
  const k = kabulGetir(req.params.id);
  if (!subeErisimi(req, k)) {
    return res.status(404).json({ error: 'Mal kabul bulunamadı' });
  }
  res.json(k);
});

function kabulKaydet(req, res) {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const { fatura_no, fatura_tarihi } = req.body;
  const metinMi = (v) => v == null || typeof v === 'string' || typeof v === 'number';
  if (!metinMi(fatura_no) || !metinMi(req.body.tedarikci_vkn) || (fatura_tarihi != null && typeof fatura_tarihi !== 'string')) return res.status(400).json({ error: 'Fatura bilgisi geçersiz' });
  if (req.body.fiyat_farki_notu != null && typeof req.body.fiyat_farki_notu !== 'string') return res.status(400).json({ error: 'Fiyat farkı notu geçersiz' });
  const tedarikci_id = req.body.tedarikci_id == null || req.body.tedarikci_id === '' ? null : pozitifTamSayi(req.body.tedarikci_id);
  if (req.body.tedarikci_id != null && req.body.tedarikci_id !== '' && !tedarikci_id) return res.status(400).json({ error: 'Tedarikçi geçersiz' });
  let faturaId = req.body.fatura_id == null || req.body.fatura_id === '' ? null : pozitifTamSayi(req.body.fatura_id);
  if (req.body.fatura_id != null && req.body.fatura_id !== '' && !faturaId) return res.status(400).json({ error: 'Fatura geçersiz' });
  const siparisGirdisi = req.body.siparis_id == null || req.body.siparis_id === '' ? null : pozitifTamSayi(req.body.siparis_id);
  if (req.body.siparis_id != null && req.body.siparis_id !== '' && !siparisGirdisi) return res.status(400).json({ error: 'Sipariş geçersiz' });
  const alisGuncelle = req.body.alis_fiyati_guncelle !== false;
  const subeId = req.user.sube_id;
  let fatura = faturaId ? db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, subeId) : null;
  if (faturaId && !fatura) return res.status(404).json({ error: 'Fatura bulunamadı' });
  const tedVkn = tedarikci_id ? db.prepare('SELECT vergi_no FROM tedarikciler WHERE id = ?').get(tedarikci_id)?.vergi_no : null;
  const girdiBasligi = { tedarikci_vkn: tedVkn || req.body.tedarikci_vkn, fatura_no, tarih: fatura_tarihi };
  const eskiBelgeAnahtari = belgeAnahtari(subeId, null, girdiBasligi);
  if (!fatura && eskiBelgeAnahtari) {
    const { olasi } = belgeAdaylari(subeId, girdiBasligi);
    const ayni = olasi.filter(({ kayit }) => belgeAnahtari(subeId, null, kayit) === eskiBelgeAnahtari);
    if (ayni.length > 1) return res.status(409).json({ error: 'Bu alım birden çok faturayla eşleşiyor. Faturayı arşivden seçin.', kod: 'olasi_mukerrer' });
    if (ayni.length === 1) {
      faturaId = ayni[0].kayit.id;
      fatura = db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, subeId);
    }
  }
  if (fatura?.mal_kabul_id) return res.status(409).json({ error: `Bu fatura zaten mal kabul #${fatura.mal_kabul_id} ile stoğa alındı` });
  if (fatura && ['okunuyor', 'hata'].includes(fatura.durum)) return res.status(409).json({ error: 'Faturanın okuma kontrolü tamamlanmadı' });
  if (fatura && belgeAdaylari(subeId, fatura, { haricId: fatura.id }).kesin.length) {
    return res.status(409).json({ error: 'Bu belge başka bir faturayla eşleşiyor.', kod: 'kesin_mukerrer' });
  }
  // Iade faturasi stoga ve tedarikci borcuna eklenmez (stok ve borc yanlis artar)
  if (fatura?.belge_tipi === 'iade') return res.status(409).json({ error: 'Bu bir iade faturası; stoğa alınmaz. Ürünleri depoya geri gönderdiyseniz "Depoya İade" ekranından işleyin.', kod: 'iade_faturasi' });
  if (fatura?.belge_tipi === 'fiyat_farki') return res.status(409).json({ error: 'Bu bir fiyat farkı faturası; mal gelmediği için stoğa alınmaz. Borcu Tedarikçiler ekranında fatura olarak işleyin.', kod: 'fiyat_farki_faturasi' });

  const siparisId = siparisGirdisi || fatura?.siparis_id;
  const siparis = siparisId ? db.prepare('SELECT * FROM siparisler WHERE id = ?').get(siparisId) : null;
  if (siparisId && (!subeErisimi(req, siparis) || siparis.sube_id !== subeId)) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  if (siparis && !['beklemede', 'gonderildi', 'kismi_teslim'].includes(siparis.durum)) {
    return res.status(400).json({ error: 'Sipariş zaten sonuçlanmış' });
  }
  if (fatura?.siparis_id && fatura.siparis_id !== siparis?.id) return res.status(409).json({ error: 'Fatura başka bir siparişe bağlı' });
  if (siparis && tedarikci_id && Number(tedarikci_id) !== siparis.tedarikci_id) {
    return res.status(400).json({ error: 'Tedarikçi sipariş ile eşleşmiyor' });
  }
  if (tedarikci_id && !db.prepare('SELECT id FROM tedarikciler WHERE id = ?').get(tedarikci_id)) {
    return res.status(400).json({ error: 'Tedarikçi bulunamadı' });
  }
  if (fatura_tarihi && !TARIH.test(fatura_tarihi)) return res.status(400).json({ error: 'Fatura tarihi geçersiz' });
  // Faturada yazan vade (e-Fatura ya da Alis Faturalari ekrani) tedarikcinin varsayilan vade gununden once gelir
  const vadeGirdisi = req.body.vade_tarihi;
  if (vadeGirdisi != null && vadeGirdisi !== '' && !(typeof vadeGirdisi === 'string' && TARIH.test(vadeGirdisi))) return res.status(400).json({ error: 'Vade tarihi geçersiz' });
  const faturaVadesi = (typeof vadeGirdisi === 'string' && vadeGirdisi) || (fatura?.vade_tarihi && TARIH.test(fatura.vade_tarihi) ? fatura.vade_tarihi : null);

  const bagliFatura = Boolean(siparis && fatura);
  const faturaKalemleri = bagliFatura ? faturaUrunleri(fatura.id) : new Map();
  const teslimler = bagliFatura ? faturaTeslimleri(fatura.id) : new Map();
  const faturaFarkiNotu = String(req.body.fiyat_farki_notu || '').trim().slice(0, 500);
  const kalemler = Array.isArray(req.body.kalemler) ? req.body.kalemler : [];
  if (!kalemler.length) return res.status(400).json({ error: 'En az bir kalem girin' });
  const hazir = [];
  const seriler = new Set();
  for (const k of kalemler) {
    if (!duzNesneMi(k)) return res.status(400).json({ error: 'Geçersiz kalem' });
    const ilacId = pozitifTamSayi(k.ilac_id);
    if (!ilacId) return res.status(400).json({ error: 'Ürün geçersiz' });
    if ((k.skt != null && typeof k.skt !== 'string') || !(k.parti_no == null || typeof k.parti_no === 'string' || typeof k.parti_no === 'number') || String(k.parti_no ?? '').length > 100) {
      return res.status(400).json({ error: 'Parti no ya da SKT geçersiz' });
    }
    const ilac = db.prepare('SELECT id, ad, barkod, alis_fiyati, satis_fiyati FROM ilaclar WHERE id = ?').get(ilacId);
    if (!ilac) return res.status(404).json({ error: `Ürün bulunamadı: ${ilacId}` });
    const adet = Number(k.adet);
    const mf = Number(k.mf || 0);
    const alis = Number(k.alis_fiyati);
    // Ust sinir: adet kutusuna barkod okutulursa (13 haneli sayi) stok trilyonlara cikmasin
    if (!Number.isInteger(adet) || adet < 0 || adet > EN_BUYUK_ADET || (!adet && !mf)) return res.status(400).json({ error: `${ilac.ad}: adet geçersiz (en fazla ${EN_BUYUK_ADET.toLocaleString('tr-TR')})` });
    if (!Number.isInteger(mf) || mf < 0 || mf > EN_BUYUK_ADET) return res.status(400).json({ error: `${ilac.ad}: mal fazlası geçersiz` });
    if (!Number.isFinite(alis) || alis < 0 || alis > 1e7) return res.status(400).json({ error: `${ilac.ad}: alış fiyatı geçersiz` });
    if (k.skt && !TARIH.test(k.skt)) return res.status(400).json({ error: `${ilac.ad}: SKT geçersiz` });
    // Karekodlu kutular: seri no urunle eslesmeli, zaten stokta olan kutu tekrar girilemez
    const kc = kodlariCoz(k.karekodlar);
    if (kc.hata) return res.status(400).json({ error: `${ilac.ad}: ${kc.hata}` });
    for (const kod of kc.kayitlar) {
      if (gtinAnahtar(kod.gtin) !== gtinAnahtar(ilac.barkod)) {
        return res.status(400).json({ error: `${ilac.ad}: karekod (seri ${kod.seri_no}) başka bir ürüne ait` });
      }
      const seri = JSON.stringify([gtinAnahtar(kod.gtin), kod.seri_no]);
      if (seriler.has(seri)) return res.status(400).json({ error: 'Aynı kutu birden fazla okutuldu' });
      seriler.add(seri);
      if (['giris', 'iade'].includes(seriDurumu(kod.gtin, kod.seri_no))) {
        return res.status(409).json({ error: `${ilac.ad}: seri ${kod.seri_no} zaten stokta görünüyor` });
      }
    }
    if (kc.kayitlar.length > adet + mf) return res.status(400).json({ error: `${ilac.ad}: karekod sayısı gelen adetten fazla` });
    if (siparis && kc.kayitlar.length && kc.kayitlar.length !== adet + mf) {
      return res.status(400).json({ error: `${ilac.ad}: karekod sayısı teslim adediyle eşleşmiyor` });
    }
    if (bagliFatura) {
      const f = faturaKalemleri.get(ilac.id);
      if (!f) return res.status(400).json({ error: `${ilac.ad}: ürün faturada bulunamadı` });
      const onceki = teslimler.get(ilac.id) || { adet: 0, mf: 0 };
      if (onceki.adet + adet > f.adet || onceki.mf + mf > f.mf) return res.status(409).json({ error: `${ilac.ad}: faturada kalan miktar aşıldı` });
      teslimler.set(ilac.id, { adet: onceki.adet + adet, mf: onceki.mf + mf });
    }
    hazir.push({ ilac, adet, mf, alis, birim: yuvarla((alis * adet) / (adet + mf)), parti_no: k.parti_no || null, skt: k.skt || null, karekodlar: kc.kayitlar });
  }
  const toplam = yuvarla(hazir.reduce((t, k) => t + k.alis * k.adet, 0));
  const belgeNo = String(fatura?.fatura_no || fatura_no || '').trim() || null;
  const belgeTarihi = fatura?.tarih || fatura_tarihi || null;
  const tedarikciId = tedarikci_id || siparis?.tedarikci_id || null;
  const belgeBasligi = {
    tedarikci_vkn: fatura?.tedarikci_vkn || tedVkn || (tedarikciId && db.prepare('SELECT vergi_no FROM tedarikciler WHERE id = ?').get(tedarikciId)?.vergi_no) || req.body.tedarikci_vkn,
    fatura_no: belgeNo, tarih: belgeTarihi
  };
  const anahtar = belgeAnahtari(subeId, fatura, belgeBasligi);
  const eskiAnahtar = belgeAnahtari(subeId, null, belgeBasligi);
  const teslimOzeti = bagliFatura ? ozetle(hazir.map((k) => JSON.stringify([
    k.ilac.id, k.adet, k.mf, String(k.parti_no ?? ''), k.skt, k.karekodlar.map((kod) => kod.seri_no).sort()
  ])).sort()) : null;
  if (anahtar) {
    const onceki = db.prepare(`SELECT id FROM mal_kabulleri
      WHERE sube_id = ? AND (belge_anahtari = ? OR fatura_id = ?)
        AND (? IS NULL OR siparis_id IS NOT ? OR teslim_ozeti = ?)
      ORDER BY id LIMIT 1`).get(subeId, anahtar, faturaId, teslimOzeti, siparisId ?? null, teslimOzeti);
    const cari = fatura?.tedarikci_hareket_id || db.prepare(`SELECT id FROM tedarikci_hareketleri
      WHERE sube_id = ? AND belge_anahtari = ? AND mal_kabul_id IS NULL AND tip = 'fatura' LIMIT 1`).get(subeId, anahtar)?.id;
    if (onceki || cari) return res.status(409).json({ error: 'Bu belge daha önce stok veya cari hesaba işlendi.', kod: 'kesin_mukerrer' });
  }
  if (eskiAnahtar) {
    const eskiKabuller = db.prepare(`SELECT m.belge_anahtari, m.fatura_no, m.fatura_tarihi AS tarih, t.vergi_no AS tedarikci_vkn
      FROM mal_kabulleri m LEFT JOIN tedarikciler t ON t.id = m.tedarikci_id
      WHERE m.sube_id = ? AND m.fatura_id IS NULL AND m.fatura_tarihi = ?`).all(subeId, belgeTarihi);
    if (eskiKabuller.some((k) => (k.belge_anahtari || belgeAnahtari(subeId, null, k)) === eskiAnahtar)) {
      return res.status(409).json({ error: 'Bu belge daha önce stoğa işlendi.', kod: 'kesin_mukerrer' });
    }
  }

  // Siparise bagli olmayan ayni fatura numarasi (ayni tedarikci) ikinci kez islenmez; eczaci "yine de kaydet" derse islenir
  if (!siparis && belgeNo && req.body.mukerrer_onay !== true) {
    const onceki = db
      .prepare(`SELECT id, fatura_id, fatura_tarihi AS tarih FROM mal_kabulleri WHERE sube_id = ? AND fatura_no = ?
        AND (? IS NULL OR tedarikci_id IS NULL OR tedarikci_id = ?) ORDER BY id`)
      .all(subeId, belgeNo, tedarikciId, tedarikciId)
      .find((k) => !(faturaId && k.fatura_id && k.fatura_id !== faturaId)
        && !(belgeTarihi && k.tarih && belgeTarihi !== k.tarih));
    if (onceki) {
      return res.status(409).json({ error: `Bu fatura (${belgeNo}) daha önce mal kabul #${onceki.id} ile stoğa işlenmiş. Aynı ürünler ikinci kez stoğa girer.`, mukerrer: onceki.id });
    }
  }
  try {
    const siparisKalemleri = siparis ? db.prepare('SELECT * FROM siparis_kalemleri WHERE siparis_id = ? ORDER BY id').all(siparis.id) : [];
    const teslimYaz = db.prepare('UPDATE siparis_kalemleri SET teslim_alinan = ? WHERE id = ?');
    const kabulId = Number(
      db
        .prepare(
          `INSERT INTO mal_kabulleri (sube_id, tedarikci_id, siparis_id, fatura_no, fatura_tarihi, toplam_tutar, kullanici_id, fatura_id, belge_anahtari, teslim_ozeti)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(subeId, tedarikciId, siparis?.id ?? null, belgeNo, belgeTarihi, toplam, req.user.id, faturaId, anahtar, teslimOzeti)
        .lastInsertRowid
    );
    const kalemEkle = db.prepare(
      `INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet, parti_no, skt, siparis_kalem_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const k of hazir) {
      const giren = k.adet + k.mf;
      let kalan = k.adet;
      let siparisKalemId = null;
      for (const kalem of siparisKalemleri) {
        if (!kalan || kalem.ilac_id !== k.ilac.id || kalem.teslim_alinan >= kalem.istenen_adet) continue;
        const pay = Math.min(kalan, kalem.istenen_adet - kalem.teslim_alinan);
        kalem.teslim_alinan += pay;
        teslimYaz.run(kalem.teslim_alinan, kalem.id);
        siparisKalemId ??= kalem.id;
        kalan -= pay;
      }
      kalemEkle.run(kabulId, k.ilac.id, k.adet, k.mf, k.alis, k.birim, k.parti_no, k.skt, siparisKalemId);
      db.prepare(
        `INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)
         ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = stok + excluded.stok`
      ).run(k.ilac.id, subeId, giren);
      partiGiris(k.ilac.id, subeId, giren, { parti_no: k.parti_no, skt: k.skt, kaynak: `mal kabul #${kabulId}` });
      db.prepare('INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama, belge_anahtari) VALUES (?, ?, ?, ?, ?, ?)').run(
        k.ilac.id,
        subeId,
        'giris',
        giren,
        `Mal kabul #${kabulId}${belgeNo ? ` (fatura ${belgeNo})` : ''}${k.mf ? ` ${k.adet}+${k.mf} MF` : ''}`,
        anahtar
      );
      for (const kod of k.karekodlar) {
        hareketYaz({ subeId, tip: 'giris', k: kod, ilacId: k.ilac.id, malKabulId: kabulId, kullaniciId: req.user.id });
      }
      // Kar hesaplari icin urunun alis fiyati MF dahil gercek birim maliyete cekilir
      if (alisGuncelle && k.adet) db.prepare('UPDATE ilaclar SET alis_fiyati = ? WHERE id = ?').run(k.birim, k.ilac.id);
    }
    // e-faturadan gelen vergi no, tedarikci kaydinda yoksa eklenir (sonraki faturalarda otomatik eslesir)
    const vknYeni = String(req.body.tedarikci_vkn || '').replace(/\D/g, '');
    if (tedarikci_id && /^\d{10,11}$/.test(vknYeni)) {
      db.prepare("UPDATE tedarikciler SET vergi_no = ? WHERE id = ? AND (vergi_no IS NULL OR vergi_no = '')").run(vknYeni, tedarikci_id);
    }
    if (faturaId) {
      const faturaTamam = !bagliFatura || [...faturaKalemleri.values()].every((f) => (teslimler.get(f.ilac_id)?.adet || 0) + (teslimler.get(f.ilac_id)?.mf || 0) >= f.fatura_adedi);
      db.prepare(`UPDATE faturalar SET siparis_id = ?, mal_kabul_id = ?,
        notlar = CASE WHEN ? = '' THEN notlar ELSE trim(COALESCE(notlar || char(10), '') || ?) END WHERE id = ?`)
        .run(siparis?.id ?? null, faturaTamam ? kabulId : null, faturaFarkiNotu, faturaFarkiNotu, faturaId);
    }
    if (siparis) {
      const tamam = siparisKalemleri.every((k) => k.teslim_alinan >= k.istenen_adet);
      db.prepare("UPDATE siparisler SET durum = ?, teslim_tarihi = CASE WHEN ? THEN datetime('now') ELSE NULL END WHERE id = ?")
        .run(tamam ? 'teslim_alindi' : 'kismi_teslim', Number(tamam), siparis.id);
    }
    // Faturali mal kabul tedarikci cari hesabina borc olarak islenir (vade: faturada yazan vade, yoksa fatura tarihi + tedarikci vade gunu)
    const tedarikci = tedarikciId ? db.prepare('SELECT id, vade_gun FROM tedarikciler WHERE id = ?').get(tedarikciId) : null;
    if (tedarikci && toplam > 0) {
      const cariTarihi = belgeTarihi || yerelGun();
      const vade = faturaVadesi || new Date(new Date(cariTarihi + 'T00:00:00Z').getTime() + (tedarikci.vade_gun ?? 30) * 86400000).toISOString().slice(0, 10);
      db.prepare(
        `INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, vade_tarihi, aciklama, mal_kabul_id, kullanici_id, belge_anahtari)
         VALUES (?, ?, 'fatura', ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(tedarikci.id, subeId, toplam, belgeNo, cariTarihi, vade, `Mal kabul #${kabulId}`, kabulId, req.user.id, anahtar);
    }
    db.exec('COMMIT');
    res.status(201).json({ ...kabulGetir(kabulId), fiyat_onerileri: fiyatOnerileri(hazir) });
  } catch {
    res.status(500).json({ error: 'Mal kabul kaydedilemedi' });
  }
}

router.post('/', (req, res) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    kabulKaydet(req, res);
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
});

module.exports = router;
module.exports.onizlemeHazirla = onizlemeHazirla;
