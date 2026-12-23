const express = require('express');
const { db } = require('../db');
const { partiGiris, partiCikis } = require('../partiler');
const { gtinAnahtar, kodlariCoz, hareketYaz } = require('../its');
const its = require('../kamu/its');
const GC = require('../geriCagirma');
const { subeErisimi } = require('../subeErisim');
const { sendPdf, sendCsv } = require('../export');
const { URUN_SINIRLARI: SINIRLAR } = require('../sabitler');

const router = express.Router();
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const pozitifTamSayi = (v) => {
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  if (typeof v === 'string' && !v.trim()) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

function stokDegistir(ilacId, subeId, fark, aciklama, kutu, cikisPartiId) {
  db.prepare(
    `INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)
     ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = stok + excluded.stok`
  ).run(ilacId, subeId, fark);
  if (fark > 0) partiGiris(ilacId, subeId, fark, { kaynak: aciklama, parti_no: kutu?.parti_no, skt: kutu?.skt });
  else if (cikisPartiId) partiCikis(ilacId, subeId, -fark, cikisPartiId);
  else GC.emanetCikisi(subeId, ilacId, -fark);
  db.prepare('INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, ?, ?, ?)').run(
    ilacId,
    subeId,
    fark > 0 ? 'giris' : 'cikis',
    Math.abs(fark),
    aciklama
  );
}

const stokAdedi = (ilacId, subeId) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(ilacId, subeId)?.stok ?? 0;
const stokYeterliMi = (ilacId, subeId, adet) => stokAdedi(ilacId, subeId) >= adet;
// Stoga giren kutu geri cagrilmissa mal kabuldeki gibi onay istenir
const girisUyarisi = (req, ilac, kutular, subeId = req.user.sube_id) => req.body?.geri_cagirma_onay === true ? null
  : GC.girisUyarisi(subeId, [{ ilac_id: ilac.id, ad: ilac.ad, partiler: kutular.map((k) => k.parti_no) }]);
const emanetUrunu = (e) => ({ id: e.ilac_id, ad: db.prepare('SELECT ad FROM ilaclar WHERE id = ?').get(e.ilac_id).ad });

const kayitOku = (id) => db.prepare('SELECT * FROM emanetler WHERE id = ?').get(id);
const subeOku = (req) => req.user.rol === 'admin' && req.query.sube_id ? Number(req.query.sube_id) : req.user.sube_id;

function seriHareketi(e, k, giris, kullaniciId, cikisPartiId) {
  stokDegistir(e.ilac_id, e.sube_id, giris ? 1 : -1, `Emanet #${e.id}`, k, cikisPartiId);
  hareketYaz({ subeId: e.sube_id, tip: giris ? 'giris' : 'satis', k: { ...k, gtin: k.gtin.padStart(14, '0') },
    ilacId: e.ilac_id, kullaniciId, itsBildir: false });
}

function kodGirdisi(girdi) {
  if (girdi != null && (!Array.isArray(girdi) || girdi.length > 500 || girdi.some((k) => typeof k !== 'string' || k.length > 240))) {
    return { hata: 'En fazla 500 karekod içeren bir liste gönderin' };
  }
  return kodlariCoz(girdi);
}

router.get('/', (req, res) => {
  const rows = db
    .prepare(
      `SELECT e.*, i.ad AS ilac_adi, i.alis_fiyati, u.ad_soyad AS kaydeden,
         (SELECT COUNT(*) FROM emanet_karekodlari k WHERE k.emanet_id = e.id) AS karekod_sayisi,
         (SELECT COUNT(*) FROM emanet_karekodlari k WHERE k.emanet_id = e.id AND k.durum = 'geri_geldi') AS iade_adedi
       FROM emanetler e JOIN ilaclar i ON i.id = e.ilac_id
       LEFT JOIN kullanicilar u ON u.id = e.kullanici_id
       WHERE e.sube_id = ? ORDER BY e.durum = 'kapandi', e.id DESC LIMIT 500`
    )
    .all(subeOku(req));
  // Eczane bazinda acik bakiye: + bizim borcumuz (alinan), - alacagimiz (verilen)
  const ozet = Object.create(null);
  for (const e of rows.filter((x) => x.durum === 'acik')) {
    const o = (ozet[e.karsi_eczane] ||= { karsi_eczane: e.karsi_eczane, alinan_adet: 0, verilen_adet: 0, borc_degeri: 0, alacak_degeri: 0 });
    const acik = e.adet - e.iade_adedi;
    const deger = Math.round(acik * e.alis_fiyati * 100) / 100;
    if (e.yon === 'alinan') {
      o.alinan_adet += acik;
      o.borc_degeri += deger;
    } else {
      o.verilen_adet += acik;
      o.alacak_degeri += deger;
    }
  }
  res.json({ emanetler: rows, eczaneler: Object.values(ozet) });
});

router.post('/', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const { yon, karsi_eczane, telefon, notlar } = req.body;
  const ilacId = pozitifTamSayi(req.body.ilac_id);
  const adet = typeof req.body.adet === 'string' ? Number(req.body.adet) : req.body.adet;
  if (!['alinan', 'verilen'].includes(yon)) return res.status(400).json({ error: 'Yön alınan veya verilen olmalı' });
  if (typeof karsi_eczane !== 'string' || !karsi_eczane.trim() || karsi_eczane.length > 120) return res.status(400).json({ error: 'Karşı eczane adı zorunlu (en fazla 120 karakter)' });
  if ((telefon != null && !((typeof telefon === 'string' || typeof telefon === 'number') && String(telefon).length <= 40)) ||
      (notlar != null && (typeof notlar !== 'string' || notlar.length > 500))) {
    return res.status(400).json({ error: 'Telefon ya da not geçersiz' });
  }
  if (!Number.isInteger(adet) || adet < 1 || adet > SINIRLAR.EN_BUYUK_ADET) return res.status(400).json({ error: 'Adet geçersiz' });
  if (!ilacId) return res.status(400).json({ error: 'Ürün geçersiz' });
  const ilac = db.prepare('SELECT id, ad, barkod FROM ilaclar WHERE id = ?').get(ilacId);
  if (!ilac) return res.status(404).json({ error: 'Ürün bulunamadı' });
  const { kayitlar, hata } = kodGirdisi(req.body.karekodlar);
  if (hata) return res.status(400).json({ error: hata });
  const gln = String(req.body.karsi_gln || '').trim();
  if ((kayitlar.length || gln) && !/^\d{13}$/.test(gln)) return res.status(400).json({ error: 'Karşı eczanenin 13 haneli GLN numarası gerekli' });
  if (kayitlar.length && kayitlar.length !== adet) return res.status(400).json({ error: 'Karekod sayısı adetle eşleşmiyor' });
  const subeId = req.user.sube_id;
  if (kayitlar.some((k) => gtinAnahtar(k.gtin) !== gtinAnahtar(ilac.barkod))) return res.status(400).json({ error: 'Karekod seçilen ürüne ait değil' });
  const mod = its.ayarlar(subeId).mod;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (yon === 'verilen' && !stokYeterliMi(ilac.id, subeId, adet)) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: `Yetersiz stok: ${ilac.ad}` });
    }
    const geriCagirma = yon === 'verilen' ? GC.emanetEngeli(subeId, ilac, adet, stokAdedi(ilac.id, subeId), kayitlar) : girisUyarisi(req, ilac, kayitlar);
    if (geriCagirma) {
      db.exec('ROLLBACK');
      return res.status(409).json(geriCagirma);
    }
    const acik = db.prepare("SELECT 1 FROM emanet_karekodlari WHERE gtin = ? AND seri_no = ? AND durum = 'gitti'");
    const son = db.prepare("SELECT sube_id, tip FROM karekod_hareketleri WHERE ltrim(gtin, '0') = ? AND seri_no = ? ORDER BY id DESC LIMIT 1");
    for (const k of kayitlar) {
      const gtin = gtinAnahtar(k.gtin);
      const hareket = son.get(gtin, k.seri_no);
      const stokta = hareket && ['giris', 'iade'].includes(hareket.tip);
      if (acik.get(gtin, k.seri_no) || (yon === 'verilen' && hareket && (!stokta || hareket.sube_id !== subeId)) || (yon === 'alinan' && stokta)) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'Kutu açık bir emanette veya son karekod hareketi bu takasa uygun değil' });
      }
    }
    if (kayitlar.length && mod === 'deneme') {
      db.exec('ROLLBACK');
      return res.json({ onizleme: true, mod, adet });
    }
    const id = Number(db.prepare(`INSERT INTO emanetler (sube_id, yon, karsi_eczane, telefon, ilac_id, adet, notlar, kullanici_id, karsi_gln)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(subeId, yon, String(karsi_eczane).trim(), telefon || null, ilac.id, adet, notlar || null, req.user.id, gln || null).lastInsertRowid);
    const e = kayitOku(id);
    if (kayitlar.length) {
      const ekle = db.prepare('INSERT INTO emanet_karekodlari (emanet_id, gtin, seri_no, parti_no, skt) VALUES (?, ?, ?, ?, ?)');
      for (const k of kayitlar) {
        ekle.run(id, gtinAnahtar(k.gtin), k.seri_no, k.parti_no, k.skt);
        seriHareketi(e, k, yon === 'alinan', req.user.id);
        if (yon === 'verilen' && mod === 'canli') its.kuyrugaEkle({ subeId, tip: 'devir', k, togln: gln });
      }
    } else stokDegistir(ilac.id, subeId, yon === 'alinan' ? adet : -adet, `Emanet #${id} · ${e.karsi_eczane}`);
    db.exec('COMMIT');
    res.status(201).json({ ...kayitOku(id), uyarilar: GC.partisizUyari(subeId, ilac, kayitlar) });
  } catch {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Emanet kaydedilemedi' });
  }
});

// Takas/emanet mutabakati: karsi eczaneyle acik kalemler ve bakiye
// Karsi eczaneye imzalatmak icin PDF; ?format=csv ile tablo
router.get('/mutabakat', (req, res) => {
  const eczane = String(req.query.eczane || '').trim();
  if (!eczane) return res.status(400).json({ error: 'Eczane seçin' });
  const subeId = subeOku(req);
  const sube = db.prepare('SELECT ad FROM subeler WHERE id = ?').get(subeId);
  const kalemler = db
    .prepare(
      `SELECT e.id, e.tarih, e.yon, e.adet, i.ad AS ilac_adi, i.barkod, i.alis_fiyati
       FROM emanetler e JOIN ilaclar i ON i.id = e.ilac_id
       WHERE e.sube_id = ? AND e.durum = 'acik' AND e.karsi_eczane = ? ORDER BY e.tarih, e.id`
    )
    .all(subeId, eczane);
  let net = 0;
  const rows = kalemler.map((k) => {
    const barkodlar = db.prepare('SELECT seri_no, durum FROM emanet_karekodlari WHERE emanet_id = ? ORDER BY id').all(k.id);
    const acik = k.adet - barkodlar.filter((b) => b.durum === 'geri_geldi').length;
    const deger = Math.round(acik * k.alis_fiyati * 100) / 100;
    net += k.yon === 'verilen' ? deger : -deger;
    return {
      tarih: String(k.tarih).slice(0, 10),
      yon: k.yon === 'verilen' ? `Biz verdik -> ${eczane}` : `${eczane} verdi -> biz`,
      ilac: k.ilac_adi,
      barkod: k.barkod || '',
      adet: acik,
      seriler: barkodlar.map((b) => b.seri_no + (b.durum === 'geri_geldi' ? ' (iade)' : '')).join(', '),
      deger: deger.toFixed(2)
    };
  });
  net = Math.round(net * 100) / 100;
  rows.push({
    tarih: '', yon: 'NET BAKİYE', ilac: net > 0 ? `${eczane} bize ${net.toFixed(2)} TL borçlu` : net < 0 ? `Biz ${eczane} eczanesine ${(-net).toFixed(2)} TL borçluyuz` : 'Hesap kapalı',
    barkod: '', adet: '', deger: net.toFixed(2)
  });
  const kolonlar = [
    { alan: 'tarih', baslik: 'Tarih' },
    { alan: 'yon', baslik: 'Yön' },
    { alan: 'ilac', baslik: 'Ürün' },
    { alan: 'barkod', baslik: 'Barkod' },
    { alan: 'adet', baslik: 'Adet' },
    { alan: 'seriler', baslik: 'Seri numaraları' },
    { alan: 'deger', baslik: 'Değer (alış, TL)' }
  ];
  // Dosya adi basliga ASCII olarak yazilir
  const dosya = 'mutabakat-' + (eczane.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'eczane');
  if (req.query.format === 'csv') return sendCsv(res, dosya + '.csv', rows, kolonlar);
  sendPdf(res, dosya + '.pdf', `Emanet / Takas Mutabakatı · ${sube ? sube.ad : ''} ↔ ${eczane} · ${new Date().toLocaleDateString('tr-TR')}`, rows, kolonlar);
});

router.put('/:id/kabul', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const e = kayitOku(req.params.id);
  if (!subeErisimi(req, e)) return res.status(404).json({ error: 'Emanet bulunamadı' });
  const durum = req.body.durum;
  if (!['kabul', 'ret'].includes(durum)) return res.status(400).json({ error: 'Kabul veya ret seçin' });
  if (!e.karsi_gln || e.durum !== 'acik') return res.status(409).json({ error: 'Bu kayıt için karşı taraf yanıtı kaydedilemez' });
  const sonuc = db.prepare(`UPDATE emanetler SET kabul_durumu = ?, kabul_zamani = datetime('now'), kabul_kullanici_id = ?
    WHERE id = ? AND durum = 'acik' AND kabul_durumu <> ?`).run(durum, req.user.id, e.id, durum);
  const guncel = kayitOku(e.id);
  if (!sonuc.changes && guncel?.durum !== 'acik') return res.status(409).json({ error: 'Bu kayıt için karşı taraf yanıtı kaydedilemez' });
  res.json(guncel);
});

router.post('/:id/kismi-kapat', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const e = kayitOku(req.params.id);
  if (!subeErisimi(req, e)) return res.status(404).json({ error: 'Emanet bulunamadı' });
  const { kayitlar, hata } = kodGirdisi(req.body.karekodlar);
  if (hata || !kayitlar?.length) return res.status(400).json({ error: hata || 'İade edilen kutuları okutun' });
  db.exec('BEGIN IMMEDIATE');
  try {
    const bul = db.prepare('SELECT * FROM emanet_karekodlari WHERE emanet_id = ? AND gtin = ? AND seri_no = ?');
    const kutular = kayitlar.map((k) => bul.get(e.id, gtinAnahtar(k.gtin), k.seri_no));
    if (kutular.some((k) => !k || k.durum === 'mahsup')) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: 'İade karekodu bu emanete ait değil veya mahsup edilmiş' });
    }
    const yeni = kutular.filter((k) => k.durum === 'gitti');
    if (yeni.length && (kayitOku(e.id).durum !== 'acik' || (e.yon === 'alinan' && !stokYeterliMi(e.ilac_id, e.sube_id, yeni.length)))) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Emanet kapalı veya iade için stok yetersiz' });
    }
    const son = db.prepare("SELECT sube_id, tip FROM karekod_hareketleri WHERE ltrim(gtin, '0') = ? AND seri_no = ? ORDER BY id DESC LIMIT 1");
    if (yeni.some((k) => {
      const h = son.get(k.gtin, k.seri_no);
      return !h || h.sube_id !== e.sube_id || (e.yon === 'alinan' ? h.tip === 'satis' : h.tip !== 'satis');
    })) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Kutunun son karekod hareketi iadeye uygun değil' });
    }
    const geriCagirma = e.yon === 'verilen' && girisUyarisi(req, emanetUrunu(e), yeni, e.sube_id);
    if (geriCagirma) {
      db.exec('ROLLBACK');
      return res.status(409).json(geriCagirma);
    }
    const guncelle = db.prepare("UPDATE emanet_karekodlari SET durum = 'geri_geldi' WHERE id = ?");
    const partiBul = db.prepare(`SELECT p.id FROM ilac_partileri p JOIN ilaclar i ON i.id = p.ilac_id
      WHERE p.ilac_id = ? AND p.sube_id = ? AND p.parti_no IS ? AND p.skt IS COALESCE(?, i.skt) AND p.miktar >= 1
      ORDER BY p.id LIMIT 1`);
    for (const k of yeni) {
      let cikisPartiId;
      if (e.yon === 'alinan' && (k.parti_no || k.skt)) {
        cikisPartiId = partiBul.get(e.ilac_id, e.sube_id, k.parti_no, k.skt)?.id;
        if (!cikisPartiId) {
          db.exec('ROLLBACK');
          return res.status(409).json({ error: 'İade edilen kutunun parti stoku yetersiz' });
        }
      }
      seriHareketi(e, k, e.yon === 'verilen', req.user.id, cikisPartiId);
      guncelle.run(k.id);
    }
    const { kalan, iade_adedi } = db.prepare(`SELECT COUNT(CASE WHEN durum = 'gitti' THEN 1 END) AS kalan,
      COUNT(CASE WHEN durum = 'geri_geldi' THEN 1 END) AS iade_adedi FROM emanet_karekodlari WHERE emanet_id = ?`).get(e.id);
    if (!kalan && yeni.length) db.prepare("UPDATE emanetler SET durum = 'kapandi', kapanis_sekli = 'urun_iade', kapanis_tarihi = datetime('now') WHERE id = ?").run(e.id);
    db.exec('COMMIT');
    res.json({ ...kayitOku(e.id), iade_adedi, kalan });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

// Kapanis: 'urun_iade' ile emanet urun olarak geri doner (stok ters islenir);
// 'mahsup' ile para/baska urunle kapatilir (stoga dokunulmaz)
router.post('/:id/kapat', (req, res) => {
  if (req.body !== undefined && !duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const e = kayitOku(req.params.id);
  if (!subeErisimi(req, e)) return res.status(404).json({ error: 'Emanet bulunamadı' });
  if (e.durum !== 'acik') return res.status(400).json({ error: 'Emanet zaten kapanmış' });
  const sekil = (req.body || {}).sekil || 'urun_iade';
  if (!['urun_iade', 'mahsup'].includes(sekil)) return res.status(400).json({ error: 'Geçersiz kapanış şekli' });
  if (sekil === 'urun_iade' && db.prepare('SELECT 1 FROM emanet_karekodlari WHERE emanet_id = ?').get(e.id)) {
    return res.status(409).json({ error: 'Seri numaralı emaneti okutulan kutularla kapatın' });
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const sonuc = db.prepare(`UPDATE emanetler SET durum = 'kapandi', kapanis_sekli = ?, kapanis_tarihi = datetime('now')
      WHERE id = ? AND durum = 'acik'`).run(sekil, e.id);
    if (!sonuc.changes) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: 'Emanet zaten kapanmış' });
    }
    if (sekil === 'urun_iade') {
      if (e.yon === 'alinan' && !stokYeterliMi(e.ilac_id, e.sube_id, e.adet)) {
        db.exec('ROLLBACK');
        return res.status(400).json({ error: 'Geri vermek için stok yetersiz' });
      }
      stokDegistir(e.ilac_id, e.sube_id, e.yon === 'alinan' ? -e.adet : e.adet, `Emanet #${e.id} kapanış (${e.karsi_eczane})`);
    }
    if (sekil === 'mahsup') db.prepare("UPDATE emanet_karekodlari SET durum = 'mahsup' WHERE emanet_id = ? AND durum = 'gitti'").run(e.id);
    db.exec('COMMIT');
  } catch {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: 'Emanet kapatılamadı' });
  }
  res.json({ ...kayitOku(e.id), uyarilar: sekil === 'urun_iade' ? GC.partisizUyari(e.sube_id, emanetUrunu(e)) : [] });
});

module.exports = router;
