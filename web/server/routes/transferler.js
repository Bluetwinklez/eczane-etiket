const express = require('express');
const { db } = require('../db');
const { partiGiris, partiCikis } = require('../partiler');
const GC = require('../geriCagirma');
const { yerelGun } = require('../zaman');
const { transferOnerileri } = require('../transferOnerileri');
const TE = require('../transferEksik');

const router = express.Router();

function stokDegistir(ilacId, subeId, fark, tip, aciklama) {
  db.prepare(
    `INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)
     ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = stok + excluded.stok`
  ).run(ilacId, subeId, fark);
  db.prepare('INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, ?, ?, ?)').run(
    ilacId,
    subeId,
    tip,
    Math.abs(fark),
    aciklama
  );
}

function transferGetir(id) {
  const t = db
    .prepare(
      `SELECT t.*, k.ad AS kaynak_sube, h.ad AS hedef_sube, g.ad_soyad AS gonderen, a.ad_soyad AS teslim_alan
       FROM transferler t
       JOIN subeler k ON k.id = t.kaynak_sube_id
       JOIN subeler h ON h.id = t.hedef_sube_id
       LEFT JOIN kullanicilar g ON g.id = t.gonderen_id
       LEFT JOIN kullanicilar a ON a.id = t.teslim_alan_id
       WHERE t.id = ?`
    )
    .get(id);
  if (!t) return null;
  t.kalemler = db
    .prepare(
      `SELECT tk.*, i.ad AS ilac_adi FROM transfer_kalemleri tk JOIN ilaclar i ON i.id = tk.ilac_id
       WHERE tk.transfer_id = ? ORDER BY i.ad, tk.skt`
    )
    .all(id);
  return TE.ayrintiEkle(t);
}

function yetkiliMi(req, t, taraf) {
  if (req.user.rol === 'admin') return true;
  if (taraf === 'kaynak') return t.kaynak_sube_id === req.user.sube_id;
  if (taraf === 'hedef') return t.hedef_sube_id === req.user.sube_id;
  return t.kaynak_sube_id === req.user.sube_id || t.hedef_sube_id === req.user.sube_id;
}

// Transfer formu icin sube listesi (sube yonetimi sayfasi yalnizca admin'e acik)
router.get('/subeler', (req, res) => {
  res.json(db.prepare('SELECT id, ad FROM subeler ORDER BY id').all());
});

router.get('/', (req, res) => {
  let sql = `
    SELECT t.*, k.ad AS kaynak_sube, h.ad AS hedef_sube, g.ad_soyad AS gonderen,
           (SELECT SUM(adet) FROM transfer_kalemleri WHERE transfer_id = t.id) AS toplam_adet,
           (SELECT COALESCE(SUM(kalan), 0) FROM transfer_eksikleri WHERE transfer_id = t.id) AS acik_eksik,
           (SELECT GROUP_CONCAT(DISTINCT i.ad) FROM transfer_kalemleri tk JOIN ilaclar i ON i.id = tk.ilac_id
             WHERE tk.transfer_id = t.id) AS urunler
    FROM transferler t
    JOIN subeler k ON k.id = t.kaynak_sube_id
    JOIN subeler h ON h.id = t.hedef_sube_id
    LEFT JOIN kullanicilar g ON g.id = t.gonderen_id
    WHERE 1=1`;
  const params = [];
  if (req.user.rol !== 'admin') {
    sql += ' AND (t.kaynak_sube_id = ? OR t.hedef_sube_id = ?)';
    params.push(req.user.sube_id, req.user.sube_id);
  }
  sql += ' ORDER BY t.id DESC LIMIT 200';
  res.json(db.prepare(sql).all(...params));
});

router.get('/oneri', (req, res) => {
  res.json(transferOnerileri(req.user));
});

// Bu subenin gonderdigi ya da aldigi transferlerde cozum bekleyen eksik kutular
router.get('/eksikler', (req, res) => {
  res.json(TE.acikEksikler(req.user));
});

router.get('/:id', (req, res) => {
  const t = transferGetir(req.params.id);
  if (!t || !yetkiliMi(req, t)) return res.status(404).json({ error: 'Transfer bulunamadı' });
  res.json(t);
});

router.post('/', (req, res) => {
  const kaynak = req.user.rol === 'admin' && req.body.kaynak_sube_id ? Number(req.body.kaynak_sube_id) : req.user.sube_id;
  const hedef = Number(req.body.hedef_sube_id);
  if (!db.prepare('SELECT id FROM subeler WHERE id = ?').get(hedef)) return res.status(400).json({ error: 'Hedef şube bulunamadı' });
  if (hedef === kaynak) return res.status(400).json({ error: 'Kaynak ve hedef şube aynı olamaz' });

  if (req.body.aciklama != null && (typeof req.body.aciklama !== 'string' || req.body.aciklama.length > 300)) {
    return res.status(400).json({ error: 'Açıklama en fazla 300 karakterlik metin olmalı' });
  }
  const kalemler = Array.isArray(req.body.kalemler) ? req.body.kalemler : [];
  const birlesik = new Map();
  for (const k of kalemler) {
    if (!k || typeof k !== 'object') return res.status(400).json({ error: 'Geçersiz kalem' });
    const adet = typeof k.adet === 'string' ? Number(k.adet) : k.adet;
    if (!Number.isSafeInteger(adet) || adet <= 0) return res.status(400).json({ error: 'Geçersiz adet' });
    const ilacId = Number(k.ilac_id);
    const toplam = (birlesik.get(ilacId) || 0) + adet;
    if (!Number.isSafeInteger(toplam)) return res.status(400).json({ error: 'Geçersiz adet' });
    birlesik.set(ilacId, toplam);
  }
  if (!birlesik.size) return res.status(400).json({ error: 'En az bir ürün ekleyin' });

  const kutular = TE.gonderilenKutular(req.body.karekodlar, birlesik);
  if (kutular.hata) return res.status(400).json({ error: kutular.hata });

  const hedefAdi = db.prepare('SELECT ad FROM subeler WHERE id = ?').get(hedef).ad;
  const enErkenSkt = req.body.oneri === true ? yerelGun() : null;
  let transferId;
  db.exec('BEGIN IMMEDIATE');
  try {
    const stokOku = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?');
    const ilacOku = db.prepare('SELECT ad FROM ilaclar WHERE id = ?');
    for (const [ilacId, adet] of birlesik) {
      const ilac = ilacOku.get(ilacId);
      if (!ilac) {
        db.exec('ROLLBACK');
        return res.status(404).json({ error: `Ürün bulunamadı: ${ilacId}` });
      }
      const stok = stokOku.get(ilacId, kaynak)?.stok ?? 0;
      if (stok < adet) {
        db.exec('ROLLBACK');
        return res.status(400).json({ error: `Yetersiz stok: ${ilac.ad} (mevcut: ${stok})` });
      }
    }
    const { plan, engel } = TE.kutuPlani(kutular.urunler, kaynak, req.body.oneri !== true && req.body.miadi_gecmis_dahil === true);
    if (engel) {
      db.exec('ROLLBACK');
      return res.status(engel.status).json(engel.govde);
    }
    // Elle transferde miadi gecmis kutu yalnizca acikca istenirse gider
    const gecmisDahil = !enErkenSkt && req.body.miadi_gecmis_dahil === true;
    const bugun = yerelGun();
    if (!enErkenSkt && !gecmisDahil) {
      const gecmis = db.prepare('SELECT COALESCE(SUM(miktar),0) AS n FROM ilac_partileri WHERE ilac_id=? AND sube_id=? AND miktar>0 AND skt<?');
      const eksik = [...birlesik].flatMap(([id, adet]) => {
        const kullanilabilir = stokOku.get(id, kaynak).stok - gecmis.get(id, kaynak, bugun).n;
        return kullanilabilir < adet ? [`${ilacOku.get(id).ad} (miadı geçmemiş: ${Math.max(0, kullanilabilir)}, istenen: ${adet})`] : [];
      });
      if (eksik.length) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: `Miadı geçmemiş stok yetmiyor: ${eksik.join(', ')}`, kod: 'miadi_gecmis' });
      }
    }
    if (enErkenSkt) {
      const uygun = db.prepare(`SELECT COALESCE(SUM(miktar),0) AS n FROM ilac_partileri
        WHERE ilac_id=? AND sube_id=? AND miktar>0 AND (skt IS NULL OR skt>=?)`);
      for (const [id, adet] of birlesik) {
        if (uygun.get(id, kaynak, enErkenSkt).n < adet) {
          db.exec('ROLLBACK');
          return res.status(409).json({ error: 'Önerideki geçerli parti stoku değişti. Taslağı yeniden oluşturun.' });
        }
      }
    }

    // Geri çağrılan parti başka şubeye gönderilmez: alan şubede kaydı olmayabilir, orada satılır
    const cagrilan = new Map([...birlesik.keys()].map((id) => [id, GC.cagrilanPartiler(kaynak, id)]));
    for (const [id, adet] of birlesik) {
      const alt = enErkenSkt || (gecmisDahil ? '' : bugun);
      const parti = cagrilan.get(id).filter((p) => !p.skt || p.skt >= alt);
      const gecmisAdet = alt ? db.prepare('SELECT COALESCE(SUM(miktar),0) AS n FROM ilac_partileri WHERE ilac_id=? AND sube_id=? AND miktar>0 AND skt<?').get(id, kaynak, alt).n : 0;
      const uygun = stokOku.get(id, kaynak).stok - gecmisAdet - parti.reduce((t, p) => t + p.miktar, 0);
      if (parti.length && uygun < adet) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: `${ilacOku.get(id).ad}: geri çağrılan parti (${[...new Set(parti.map((p) => p.parti_no))].join(', ')}) başka şubeye gönderilmez. Gönderilebilir: ${Math.max(0, uygun)}`, kod: 'geri_cagirma' });
      }
    }

    transferId = Number(
      db
        .prepare('INSERT INTO transferler (kaynak_sube_id, hedef_sube_id, gonderen_id, aciklama) VALUES (?, ?, ?, ?)')
        .run(kaynak, hedef, req.user.id, req.body.aciklama || null).lastInsertRowid
    );
    const partiOku = db.prepare('SELECT parti_no, skt FROM ilac_partileri WHERE id = ?');
    const kalemEkle = db.prepare('INSERT INTO transfer_kalemleri (transfer_id, ilac_id, adet, parti_no, skt, kaynak_parti_id) VALUES (?, ?, ?, ?, ?, ?)');
    for (const [ilacId, adet] of birlesik) {
      stokDegistir(ilacId, kaynak, -adet, 'cikis', `Transfer #${transferId} -> ${hedefAdi}`);
      if (plan.has(ilacId)) {
        TE.kutulariGonder(transferId, ilacId, plan.get(ilacId));
        continue;
      }
      // SKT'si en yakin partiler gonderilir; parti bilgisi hedefe tasinir
      let kalan = adet;
      for (const d of partiCikis(ilacId, kaynak, adet, null, { enErkenSkt: gecmisDahil ? null : bugun, haric: new Set(cagrilan.get(ilacId).map((p) => p.id)) })) {
        const p = partiOku.get(d.parti_id);
        kalemEkle.run(transferId, ilacId, d.adet, p.parti_no, p.skt, d.parti_id);
        kalan -= d.adet;
      }
      if (kalan > 0) kalemEkle.run(transferId, ilacId, kalan, null, null, null);
    }
    db.exec('COMMIT');
  } catch {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: 'Transfer oluşturulamadı' });
  }
  res.status(201).json(transferGetir(transferId));
});

function transferiKapat(req, res, yeniDurum) {
  const t = transferGetir(req.params.id);
  if (!t || !yetkiliMi(req, t)) return res.status(404).json({ error: 'Transfer bulunamadı' });
  if (t.durum !== 'yolda') return res.status(400).json({ error: 'Transfer zaten sonuçlanmış' });
  const teslim = yeniDurum === 'teslim_alindi';
  if (!yetkiliMi(req, t, teslim ? 'hedef' : 'kaynak')) {
    return res.status(403).json({ error: teslim ? 'Yalnizca alici sube teslim alabilir' : 'Yalnizca gonderen sube iptal edebilir' });
  }

  const gelen = teslim ? TE.gelenOku(t, req.body) : null;
  if (gelen?.hata) return res.status(400).json({ error: gelen.hata, kod: gelen.kod });
  if (teslim && req.body?.geri_cagirma_onay !== true) {
    const uyari = TE.teslimUyarisi(t, gelen);
    if (uyari) return res.status(409).json(uyari);
  }

  // Teslimde hedefe, iptalde kaynaga ayni parti/SKT ile girer
  const subeId = teslim ? t.hedef_sube_id : t.kaynak_sube_id;
  const aciklama = teslim ? `Transfer #${t.id} <- ${t.kaynak_sube}` : `Transfer #${t.id} iptal`;
  db.exec('BEGIN IMMEDIATE');
  try {
    const sonuc = db.prepare(
      `UPDATE transferler SET durum = ?, teslim_tarihi = datetime('now'), teslim_alan_id = ? WHERE id = ? AND durum = 'yolda'`
    ).run(yeniDurum, req.user.id, t.id);
    if (!sonuc.changes) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: 'Transfer zaten sonuçlanmış' });
    }
    for (const k of t.kalemler) {
      const adet = gelen ? gelen.adetler.get(k.id) : k.adet;
      if (!adet) continue;
      stokDegistir(k.ilac_id, subeId, adet, 'giris', aciklama);
      partiGiris(k.ilac_id, subeId, adet, { parti_no: k.parti_no, skt: k.skt, kaynak: `transfer #${t.id}` });
    }
    TE.kapanisYaz(t, gelen, req.user);
    db.exec('COMMIT');
  } catch {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: 'Transfer güncellenemedi' });
  }
  res.json(transferGetir(t.id));
}

router.post('/:id/teslim-al', (req, res) => transferiKapat(req, res, 'teslim_alindi'));
router.post('/:id/iptal', (req, res) => transferiKapat(req, res, 'iptal'));

router.post('/:id/eksik-coz', (req, res) => {
  const t = transferGetir(req.params.id);
  if (!t || !yetkiliMi(req, t)) return res.status(404).json({ error: 'Transfer bulunamadı' });
  db.exec('BEGIN IMMEDIATE');
  try {
    const engel = TE.coz(t, req.body, req.user, stokDegistir);
    db.exec(engel ? 'ROLLBACK' : 'COMMIT');
    if (engel) return res.status(engel.status).json(engel.govde);
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    // İleti metni kişisel veri içerebilir; günlüğe yalnız hata türü ve kodu yazılır
    console.error('[transfer] eksik kutu kayıt hatası:', err?.name || 'Error', err?.code || err?.errcode || '-');
    return res.status(500).json({ error: 'Eksik kutu kaydedilemedi' });
  }
  res.json(transferGetir(t.id));
});

module.exports = router;
