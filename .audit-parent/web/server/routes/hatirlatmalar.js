const { yerelGun, sqlYerelGun } = require('../zaman');
const express = require('express');
const { db } = require('../db');
const { bildirimGonder } = require('../bildirim');

const router = express.Router();

const GUN_MS = 24 * 60 * 60 * 1000;
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const pozitifTamSayi = (v) => {
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  if (typeof v === 'string' && !v.trim()) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

function resolveSubeId(req, queryValue) {
  if (req.user.rol === 'admin' && queryValue) {
    return queryValue === 'all' ? null : Number(queryValue);
  }
  return req.user.sube_id;
}

function bugun() {
  return yerelGun();
}

// Kronik ilaclarin (kutu_gun tanimli) musteri bazinda tahmini bitis tarihleri.
// Son alim gununde alinan net kutu sayisi (iadeler dusulur) x kutu suresi kadar yeter.
function bitisTahminleri(subeId, filtre = {}) {
  const gunIfadesi = sqlYerelGun('sa.tarih');
  const kronikKosullar = ['i.kutu_gun > 0'];
  const satisKosullar = ['sa.musteri_id IS NOT NULL'];
  const params = [];
  const bugunTarihi = bugun();

  if (filtre.ilacId) {
    kronikKosullar.push('i.id = ?');
    params.push(filtre.ilacId);
  }
  if (subeId) {
    satisKosullar.push('sa.sube_id = ?');
    params.push(subeId);
  }
  if (filtre.musteriId) {
    satisKosullar.push('sa.musteri_id = ?');
    params.push(filtre.musteriId);
  }
  let bitisKosulu = 'h.bitis_tarihi IS NOT NULL';
  if (filtre.gun !== undefined) {
    bitisKosulu = "h.bitis_tarihi BETWEEN date(?, '-30 days') AND date(?, '+' || ? || ' days')";
    params.push(bugunTarihi, bugunTarihi, Math.floor(filtre.gun));
  }

  const sql = `
    WITH kronik AS (
      SELECT i.id, i.kutu_gun
      FROM ilaclar i
      WHERE ${kronikKosullar.join(' AND ')}
    ),
    satis_gunluk AS (
      SELECT
        sa.musteri_id,
        sk.ilac_id,
        ${gunIfadesi} AS alim_gunu,
        sk.id AS satis_kalem_id,
        sk.adet AS satis_adet,
        i.kutu_gun
      FROM kronik i
      CROSS JOIN satis_kalemleri sk ON sk.ilac_id = i.id
      JOIN satislar sa ON sa.id = sk.satis_id
      WHERE ${satisKosullar.join(' AND ')}
    ),
    alim_gunleri AS (
      SELECT *, MAX(alim_gunu) OVER (PARTITION BY musteri_id, ilac_id) AS son_alim
      FROM satis_gunluk
    ),
    son_kalemler AS MATERIALIZED (
      SELECT musteri_id, ilac_id, son_alim, satis_kalem_id, satis_adet, kutu_gun
      FROM alim_gunleri
      WHERE alim_gunu = son_alim
    ),
    iade_toplam AS (
      SELECT ik.satis_kalem_id, SUM(ik.adet) AS iade_adet
      FROM iade_kalemleri ik
      WHERE ik.satis_kalem_id IN (SELECT satis_kalem_id FROM son_kalemler)
      GROUP BY ik.satis_kalem_id
    ),
    net_son AS (
      SELECT
        sk.musteri_id,
        sk.ilac_id,
        sk.son_alim,
        sk.kutu_gun,
        COALESCE(SUM(sk.satis_adet), 0) - COALESCE(SUM(COALESCE(it.iade_adet, 0)), 0) AS adet
      FROM son_kalemler sk
      LEFT JOIN iade_toplam it ON it.satis_kalem_id = sk.satis_kalem_id
      GROUP BY sk.musteri_id, sk.ilac_id, sk.son_alim, sk.kutu_gun
      HAVING adet > 0
    ),
    hesap AS MATERIALIZED (
      SELECT
        n.musteri_id,
        n.ilac_id,
        n.son_alim,
        n.kutu_gun,
        n.adet,
        date(n.son_alim, '+' || (n.adet * n.kutu_gun) || ' days') AS bitis_tarihi
      FROM net_son n
    )
    SELECT
      h.musteri_id,
      m.ad_soyad,
      m.telefon,
      m.email,
      m.ileti_izni,
      h.ilac_id,
      i.ad AS ilac_adi,
      h.son_alim,
      h.adet,
      h.kutu_gun,
      h.bitis_tarihi,
      ih.tarih AS hatirlatildi
    FROM hesap h
    JOIN ilaclar i ON i.id = h.ilac_id
    JOIN musteriler m ON m.id = h.musteri_id
    LEFT JOIN ilac_hatirlatmalari ih
      ON ih.musteri_id = h.musteri_id
     AND ih.ilac_id = h.ilac_id
     AND ih.bitis_tarihi = h.bitis_tarihi
    WHERE ${bitisKosulu}
    ORDER BY h.bitis_tarihi ASC`;

  const bugunMs = new Date(bugunTarihi + 'T00:00:00Z').getTime();
  return db
    .prepare(sql)
    .all(...params)
    .map((r) => ({
      musteri_id: r.musteri_id,
      ad_soyad: r.ad_soyad,
      telefon: r.telefon,
      email: r.email,
      ileti_izni: Boolean(r.ileti_izni),
      ilac_id: r.ilac_id,
      ilac_adi: r.ilac_adi,
      son_alim: r.son_alim,
      adet: r.adet,
      kutu_gun: r.kutu_gun,
      bitis_tarihi: r.bitis_tarihi,
      kalan_gun: Math.round((new Date(r.bitis_tarihi + 'T00:00:00Z').getTime() - bugunMs) / GUN_MS),
      hatirlatildi: r.hatirlatildi || null
    }));
}

// Onumuzdeki `gun` gun icinde bitecek veya en fazla 30 gun once bitmis ilaclar
// (daha eskisi muhtemelen baska yerden alinmistir, listeyi kalabaliklastirmaz).
router.get('/ilac-bitis', (req, res) => {
  const gun = Math.min(90, Math.max(0, Number(req.query.gun ?? 7) || 0));
  const subeId = resolveSubeId(req, req.query.sube_id);
  res.json(bitisTahminleri(subeId, { gun }));
});

function varsayilanMesaj(kayit, eczaneAdi) {
  const ne_zaman = kayit.kalan_gun < 0 ? `${kayit.bitis_tarihi} tarihinde bitmiş olmalı` : `${kayit.bitis_tarihi} tarihinde bitecek`;
  return `Sayın ${kayit.ad_soyad}, ${kayit.ilac_adi} ilacınız ${ne_zaman}. Reçeteniz varsa yenilemeyi unutmayın. Sağlıklı günler dileriz - ${eczaneAdi}`;
}

router.post('/ilac-bitis/gonder', async (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const musteriId = pozitifTamSayi(req.body.musteri_id);
  const ilacId = pozitifTamSayi(req.body.ilac_id);
  if (!musteriId || !ilacId) return res.status(400).json({ error: 'Müşteri ve ürün bilgisi geçersiz' });
  const kanal = req.body.kanal || 'sms';
  if (!['sms', 'email', 'whatsapp'].includes(kanal)) return res.status(400).json({ error: 'Kanal sms, email veya whatsapp olmalı' });
  if (req.body.mesaj !== undefined && req.body.mesaj !== null && typeof req.body.mesaj !== 'string') {
    return res.status(400).json({ error: 'Mesaj metni geçersiz' });
  }

  const kayit = bitisTahminleri(resolveSubeId(req, req.body.sube_id), { musteriId, ilacId }).find(
    (r) => r.musteri_id === musteriId && r.ilac_id === ilacId
  );
  if (!kayit) return res.status(404).json({ error: 'Bu müşteri için takip edilen ilaç bulunamadı' });
  if (kayit.hatirlatildi) {
    return res.status(409).json({ error: `Bu dönem için zaten hatırlatıldı (${kayit.hatirlatildi})` });
  }
  if ((kanal === 'sms' || kanal === 'whatsapp') && !kayit.telefon) return res.status(400).json({ error: 'Müşterinin telefon numarası yok' });
  if (kanal === 'email' && !kayit.email) return res.status(400).json({ error: 'Müşterinin e-posta adresi yok' });

  const sube = db.prepare('SELECT ad FROM subeler WHERE id = ?').get(req.user.sube_id);
  // Ozel metni yalnizca eczaci/yonetici yazar; kasiyer hazir hatirlatma metnini gonderir
  const ozel = req.user.rol !== 'kasiyer' && typeof req.body.mesaj === 'string' ? req.body.mesaj.trim() : '';
  if (ozel.length > 459) return res.status(400).json({ error: 'Mesaj en fazla 459 karakter olabilir' });
  const mesaj = ozel || varsayilanMesaj(kayit, sube ? sube.ad : 'Eczaneniz');
  const musteri = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(musteriId);
  // Hatirlatmada ilac adi gecer (saglik verisi): SMS ve e-posta, hazir metin de olsa, yalnizca ileti izni vermis musteriye gider.
  // WhatsApp iletisini eczaci kendi telefonundan elle gonderir; burada yalnizca isaretlenir.
  if (kanal !== 'whatsapp' && !musteri.ileti_izni) {
    return res.status(409).json({ error: 'Müşterinin ileti izni yok. Müşteri kartından izni işaretleyin; izin olmadan SMS ya da e-posta gönderilmez.' });
  }

  // Once donemi isaretle: ayni anda iki kez basilirsa ikinci istek UNIQUE ile reddedilir
  let isaretId;
  try {
    isaretId = db
      .prepare('INSERT INTO ilac_hatirlatmalari (musteri_id, ilac_id, bitis_tarihi, kullanici_id) VALUES (?, ?, ?, ?)')
      .run(musteriId, ilacId, kayit.bitis_tarihi, req.user.id).lastInsertRowid;
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) return res.status(409).json({ error: 'Bu dönem için zaten hatırlatıldı' });
    throw err;
  }
  // WhatsApp mesaji eczanenin kendi WhatsApp'indan (wa.me) gonderilir; burada yalnizca hatirlatildi olarak isaretlenir
  if (kanal === 'whatsapp') return res.status(201).json({ bildirim: { durum: 'whatsapp', kanal: 'whatsapp', mesaj }, bitis_tarihi: kayit.bitis_tarihi });
  const bildirim = await bildirimGonder(musteri, kanal, mesaj);
  db.prepare('UPDATE ilac_hatirlatmalari SET bildirim_id = ? WHERE id = ?').run(bildirim.id, isaretId);
  res.status(201).json({ bildirim, bitis_tarihi: kayit.bitis_tarihi });
});

module.exports = router;
module.exports.bitisTahminleri = bitisTahminleri;
