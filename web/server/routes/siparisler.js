const express = require('express');
const { db } = require('../db');
const { partiGiris } = require('../partiler');
const { sendPdf, sendCsv, toCsv } = require('../export');
// Modul nesnesi uzerinden cagrilir: testlerde gonderici degistirilebilir
const bildirim = require('../bildirim');
const { stokYeterlilik } = require('../stokAnaliz');

const { mevsimselTahmin } = require('../mevsimsel');
const router = express.Router();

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

router.get('/', (req, res) => {
  const { durum, tedarikci_id } = req.query;
  let sql = `
    SELECT sp.*, t.firma_adi AS tedarikci_adi, u.ad_soyad AS olusturan,
           (SELECT COUNT(*) FROM siparis_kalemleri WHERE siparis_id = sp.id) AS kalem_sayisi
    FROM siparisler sp
    LEFT JOIN tedarikciler t ON t.id = sp.tedarikci_id
    LEFT JOIN kullanicilar u ON u.id = sp.kullanici_id
    WHERE sp.sube_id = ?
  `;
  const params = [req.user.sube_id];
  if (durum) {
    sql += ' AND sp.durum = ?';
    params.push(durum);
  }
  if (tedarikci_id) {
    sql += ' AND sp.tedarikci_id = ?';
    params.push(Number(tedarikci_id));
  }
  sql += ' ORDER BY sp.olusturma_tarihi DESC';
  res.json(db.prepare(sql).all(...params));
});

// Tedarikciye gonderilecek siparisin baslik ve kalemleri (PDF, CSV ve e-posta ortak)
function siparisFormu(id) {
  const siparis = db
    .prepare(
      `SELECT s.*, t.firma_adi, t.telefon AS tedarikci_tel, t.email AS tedarikci_email, sb.ad AS sube_adi, sb.telefon AS sube_tel
       FROM siparisler s JOIN tedarikciler t ON t.id = s.tedarikci_id JOIN subeler sb ON sb.id = s.sube_id
       WHERE s.id = ?`
    )
    .get(id);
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

// Depo B2B portallarinin "dosyadan siparis" ekranlari barkod + adet sutunlarini okur
const CSV_SUTUNLARI = [
  { alan: 'barkod', baslik: 'Barkod' },
  { alan: 'ilac_adi', baslik: 'Ürün' },
  { alan: 'istenen_adet', baslik: 'Adet' },
  { alan: 'tahmini_birim_fiyat', baslik: 'Birim Fiyat' }
];

function epostaMetni(f) {
  const { siparis, kalemler } = f;
  return [
    `Merhaba${siparis.firma_adi ? ' ' + siparis.firma_adi : ''},`,
    '',
    `${siparis.sube_adi} için sipariş #${siparis.id}:`,
    '',
    ...kalemler.map((k) => `${k.barkod || '-'}  ${k.ilac_adi}  x ${k.istenen_adet}`),
    '',
    `Toplam ${kalemler.reduce((t, k) => t + k.istenen_adet, 0)} kutu, ${kalemler.length} kalem.${siparis.notlar ? '\nNot: ' + siparis.notlar : ''}`,
    'Barkod/adet listesi ektedir (CSV).',
    '',
    `İyi çalışmalar${siparis.sube_tel ? ' — ' + siparis.sube_tel : ''}`
  ].join('\n');
}

// ---- Otomatik siparis onerisi: bitmek uzere olan urunler, en ucuza aldiginiz depoya gore gruplanir ----
function siparisOnerisi(subeId, gun) {
  const { bitmekUzere } = require('../oneriler');
  // Bekleyen (gonderilmis / beklemede) siparislerde zaten olan miktar dusulur
  const yolda = new Map(
    db
      .prepare(
        `SELECT k.ilac_id, SUM(k.istenen_adet) AS adet FROM siparis_kalemleri k JOIN siparisler s ON s.id = k.siparis_id
         WHERE s.sube_id = ? AND s.durum IN ('beklemede', 'gonderildi') GROUP BY k.ilac_id`
      )
      .all(subeId)
      .map((r) => [r.ilac_id, r.adet])
  );
  // Son 180 gundeki alimlardan urun-depo bazinda ortalama birim maliyet (MF dahil)
  const gecmis = db.prepare(
    `SELECT mk.tedarikci_id, t.firma_adi, ROUND(SUM(mkk.birim_maliyet * (mkk.adet + mkk.mf)) / SUM(mkk.adet + mkk.mf), 2) AS maliyet,
            ROUND(SUM(mkk.alis_fiyati * mkk.adet) / SUM(mkk.adet), 2) AS alis, MAX(mk.tarih) AS son
     FROM mal_kabul_kalemleri mkk JOIN mal_kabulleri mk ON mk.id = mkk.mal_kabul_id JOIN tedarikciler t ON t.id = mk.tedarikci_id
     WHERE mkk.ilac_id = ? AND mk.sube_id = ? AND mk.tarih >= datetime('now', '-180 days')
     GROUP BY mk.tedarikci_id ORDER BY maliyet, son DESC`
  );
  const gruplar = new Map();
  for (const u of bitmekUzere(subeId, gun)) {
    const adet = Math.max(0, u.onerilen_adet - (yolda.get(u.ilac_id) || 0));
    if (!adet) continue;
    const depolar = gecmis.all(u.ilac_id, subeId);
    const en = depolar[0] || null;
    const ilac = db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id = ?').get(u.ilac_id);
    const anahtar = en ? en.tedarikci_id : 0;
    if (!gruplar.has(anahtar)) gruplar.set(anahtar, { tedarikci_id: en ? en.tedarikci_id : null, tedarikci: en ? en.firma_adi : 'Depo seçilmeli (alım geçmişi yok)', kalemler: [], tutar: 0 });
    const g = gruplar.get(anahtar);
    const fiyat = en ? en.alis : ilac.alis_fiyati;
    g.kalemler.push({
      ilac_id: u.ilac_id, ad: u.ad, stok: u.stok, yetecek_gun: u.yetecek_gun, gunluk_ortalama: u.gunluk_ortalama, yolda: yolda.get(u.ilac_id) || 0,
      istenen_adet: adet, tahmini_birim_fiyat: fiyat,
      alternatifler: depolar.slice(1, 3).map((d) => ({ tedarikci: d.firma_adi, maliyet: d.maliyet, fark_yuzde: en.maliyet ? Math.round(((d.maliyet - en.maliyet) / en.maliyet) * 1000) / 10 : null }))
    });
    g.tutar = Math.round((g.tutar + fiyat * adet) * 100) / 100;
  }
  return [...gruplar.values()].sort((a, b) => (a.tedarikci_id ? 0 : 1) - (b.tedarikci_id ? 0 : 1) || b.tutar - a.tutar);
}

router.get('/oneri', (req, res) => {
  const gun = Math.min(30, Math.max(1, Number(req.query.gun) || 7));
  res.json({ gun, gruplar: siparisOnerisi(req.user.sube_id, gun) });
});

// Secilen gruplardan tek tikla taslak siparisler
router.post('/oneri', (req, res) => {
  const gruplar = Array.isArray(req.body && req.body.gruplar) ? req.body.gruplar : [];
  const gecerli = gruplar.filter((g) => g.tedarikci_id && Array.isArray(g.kalemler) && g.kalemler.length);
  if (!gecerli.length) return res.status(400).json({ error: 'Depo seçili ve ürünü olan grup yok' });
  const tedarikci = db.prepare('SELECT id FROM tedarikciler WHERE id = ?');
  const ilacBul = db.prepare('SELECT id, ad, alis_fiyati FROM ilaclar WHERE id = ?');
  for (const g of gecerli) {
    if (!tedarikci.get(Number(g.tedarikci_id))) return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
    for (const k of g.kalemler) {
      if (!ilacBul.get(Number(k.ilac_id)) || !(Number(k.istenen_adet) > 0)) return res.status(400).json({ error: 'Geçersiz sipariş kalemi' });
    }
  }
  const olusan = [];
  db.exec('BEGIN');
  try {
    const sip = db.prepare('INSERT INTO siparisler (tedarikci_id, sube_id, kullanici_id, notlar) VALUES (?, ?, ?, ?)');
    const kalem = db.prepare('INSERT INTO siparis_kalemleri (siparis_id, ilac_id, ilac_adi, istenen_adet, tahmini_birim_fiyat) VALUES (?, ?, ?, ?, ?)');
    for (const g of gecerli) {
      const id = Number(sip.run(Number(g.tedarikci_id), req.user.sube_id, req.user.id, 'Otomatik sipariş önerisinden').lastInsertRowid);
      for (const k of g.kalemler) {
        const ilac = ilacBul.get(Number(k.ilac_id));
        kalem.run(id, ilac.id, ilac.ad, Math.round(Number(k.istenen_adet)), Number(k.tahmini_birim_fiyat) || ilac.alis_fiyati);
      }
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
  const f = siparisFormu(req.params.id);
  if (!f) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  const { siparis, kalemler, toplam } = f;
  const baslik = `Sipariş Formu #${siparis.id} — ${siparis.sube_adi} → ${siparis.firma_adi} — ${siparis.olusturma_tarihi.slice(0, 10)}`;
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
  const f = siparisFormu(req.params.id);
  if (!f) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  sendCsv(res, `siparis-${f.siparis.id}.csv`, f.kalemler, CSV_SUTUNLARI);
});

// Siparisi tedarikcinin e-postasina CSV ekiyle gonderir. SMTP yoksa e-posta programinda acilacak mailto baglantisi doner.
router.post('/:id/eposta', async (req, res) => {
  const f = siparisFormu(req.params.id);
  if (!f) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  if (!f.kalemler.length) return res.status(400).json({ error: 'Siparişte ürün yok' });
  const adres = String((req.body && req.body.adres) || f.siparis.tedarikci_email || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adres)) return res.status(400).json({ error: 'Tedarikçinin geçerli bir e-posta adresi yok' });
  const konu = `Sipariş #${f.siparis.id} — ${f.siparis.sube_adi}`;
  const metin = epostaMetni(f);
  const sonuc = { adres, konu, metin, mailto: `mailto:${encodeURIComponent(adres)}?subject=${encodeURIComponent(konu)}&body=${encodeURIComponent(metin)}` };
  if (!bildirim.smtpYapilandirilmisMi()) return res.json({ ...sonuc, durum: 'simule' });
  try {
    await bildirim.getTransporter().sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: adres,
      subject: konu,
      text: metin,
      attachments: [{ filename: `siparis-${f.siparis.id}.csv`, content: '\ufeff' + toCsv(f.kalemler, CSV_SUTUNLARI), contentType: 'text/csv; charset=utf-8' }]
    });
  } catch (err) {
    return res.status(502).json({ error: `E-posta gönderilemedi: ${String(err.message).slice(0, 200)}` });
  }
  if (f.siparis.durum === 'beklemede') db.prepare("UPDATE siparisler SET durum = 'gonderildi' WHERE id = ?").run(f.siparis.id);
  res.json({ ...sonuc, durum: 'gonderildi' });
});

router.get('/:id', (req, res) => {
  const siparis = db
    .prepare('SELECT s.*, t.firma_adi, t.email AS tedarikci_email FROM siparisler s LEFT JOIN tedarikciler t ON t.id = s.tedarikci_id WHERE s.id = ?')
    .get(req.params.id);
  if (!siparis) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  const kalemler = db.prepare('SELECT * FROM siparis_kalemleri WHERE siparis_id = ?').all(req.params.id);
  res.json({ ...siparis, kalemler });
});

router.post('/', (req, res) => {
  const { tedarikci_id, notlar, kalemler } = req.body;
  if (!tedarikci_id) return res.status(400).json({ error: 'Tedarikçi seçimi zorunludur' });
  if (!Array.isArray(kalemler) || kalemler.length === 0) {
    return res.status(400).json({ error: 'En az bir ilaç eklemelisiniz' });
  }

  const tedarikci = db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(tedarikci_id);
  if (!tedarikci) return res.status(404).json({ error: 'Tedarikçi bulunamadı' });

  const hazirlanmis = [];
  for (const k of kalemler) {
    const adet = Number(k.istenen_adet);
    if (!k.ilac_id || !Number.isFinite(adet) || adet <= 0) {
      return res.status(400).json({ error: 'Geçersiz sipariş kalemi' });
    }
    const ilac = db.prepare('SELECT * FROM ilaclar WHERE id = ?').get(k.ilac_id);
    if (!ilac) return res.status(404).json({ error: `İlaç bulunamadı: ${k.ilac_id}` });
    hazirlanmis.push({ ilac, adet, fiyat: Number(k.tahmini_birim_fiyat) || ilac.alis_fiyati });
  }

  db.exec('BEGIN');
  try {
    const info = db
      .prepare('INSERT INTO siparisler (tedarikci_id, sube_id, kullanici_id, notlar) VALUES (?, ?, ?, ?)')
      .run(tedarikci_id, req.user.sube_id, req.user.id, notlar || null);
    const siparisId = info.lastInsertRowid;

    const insertKalem = db.prepare(
      `INSERT INTO siparis_kalemleri (siparis_id, ilac_id, ilac_adi, istenen_adet, tahmini_birim_fiyat)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const { ilac, adet, fiyat } of hazirlanmis) {
      insertKalem.run(siparisId, ilac.id, ilac.ad, adet, fiyat);
    }
    db.exec('COMMIT');

    const siparis = db.prepare('SELECT * FROM siparisler WHERE id = ?').get(siparisId);
    const kalemlerSonuc = db.prepare('SELECT * FROM siparis_kalemleri WHERE siparis_id = ?').all(siparisId);
    res.status(201).json({ ...siparis, kalemler: kalemlerSonuc });
  } catch {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Sipariş oluşturulamadı' });
  }
});

router.put('/:id/durum', (req, res) => {
  const siparis = db.prepare('SELECT * FROM siparisler WHERE id = ?').get(req.params.id);
  if (!siparis) return res.status(404).json({ error: 'Sipariş bulunamadı' });

  const { durum } = req.body;
  if (!['beklemede', 'gonderildi', 'teslim_alindi', 'iptal'].includes(durum)) {
    return res.status(400).json({ error: 'Geçersiz durum' });
  }
  if (siparis.durum === 'teslim_alindi' || siparis.durum === 'iptal') {
    return res.status(400).json({ error: 'Bu sipariş zaten sonuçlandırılmış, durumu değiştirilemez' });
  }

  if (durum === 'teslim_alindi') {
    const kalemler = db.prepare('SELECT * FROM siparis_kalemleri WHERE siparis_id = ?').all(req.params.id);
    // Teslimde her kalem icin parti no / SKT girilebilir: partiler: { [kalem_id]: { parti_no, skt } }
    const partiBilgisi = req.body.partiler && typeof req.body.partiler === 'object' ? req.body.partiler : {};
    for (const bilgi of Object.values(partiBilgisi)) {
      if (bilgi && bilgi.skt && !/^\d{4}-\d{2}-\d{2}$/.test(bilgi.skt)) {
        return res.status(400).json({ error: 'SKT YYYY-AA-GG formatında olmalı' });
      }
    }
    db.exec('BEGIN');
    try {
      for (const kalem of kalemler) {
        const mevcut = db
          .prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?')
          .get(kalem.ilac_id, siparis.sube_id);
        const mevcutStok = mevcut ? mevcut.stok : 0;
        db.prepare(
          `INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)
           ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = excluded.stok`
        ).run(kalem.ilac_id, siparis.sube_id, mevcutStok + kalem.istenen_adet);
        const bilgi = partiBilgisi[kalem.id] || {};
        partiGiris(kalem.ilac_id, siparis.sube_id, kalem.istenen_adet, {
          parti_no: bilgi.parti_no,
          skt: bilgi.skt,
          kaynak: `sipariş #${siparis.id}`
        });
        db.prepare(
          `INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, 'giris', ?, ?)`
        ).run(kalem.ilac_id, siparis.sube_id, kalem.istenen_adet, `Sipariş #${siparis.id} teslim alındı`);
      }
      db.prepare('UPDATE siparisler SET durum=?, teslim_tarihi=datetime(\'now\') WHERE id=?').run(durum, req.params.id);
      db.exec('COMMIT');
    } catch {
      db.exec('ROLLBACK');
      return res.status(500).json({ error: 'Teslim alınamadı' });
    }
  } else {
    db.prepare('UPDATE siparisler SET durum=? WHERE id=?').run(durum, req.params.id);
  }

  res.json(db.prepare('SELECT * FROM siparisler WHERE id = ?').get(req.params.id));
});

router.delete('/:id', (req, res) => {
  const siparis = db.prepare('SELECT * FROM siparisler WHERE id = ?').get(req.params.id);
  if (!siparis) return res.status(404).json({ error: 'Sipariş bulunamadı' });
  if (siparis.durum !== 'beklemede') {
    return res.status(400).json({ error: 'Sadece beklemede durumundaki siparişler silinebilir' });
  }
  db.prepare('DELETE FROM siparisler WHERE id = ?').run(req.params.id);
  res.status(204).end();
});

module.exports = router;
