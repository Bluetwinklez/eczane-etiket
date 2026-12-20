const { yerelGun } = require('../zaman');
const agirIs = require('../agirIs');
const express = require('express');
const { db } = require('../db');
const { bildirimGonder } = require('../bildirim');

const router = express.Router();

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

// Kronik ilaclarin (kutu_gun tanimli) musteri bazinda tahmini bitis tarihleri.
// Son alim gununde alinan net kutu sayisi (iadeler dusulur) x kutu suresi kadar yeter.
function bitisTahminleri(subeId, filtre = {}) {
  return require('../adayListeleri').bitisTahminleri(db, subeId, filtre);
}

// Onumuzdeki `gun` gun icinde bitecek veya en fazla 30 gun once bitmis ilaclar
// (daha eskisi muhtemelen baska yerden alinmistir, listeyi kalabaliklastirmaz).
router.get('/ilac-bitis', async (req, res) => {
  const gun = Math.min(90, Math.max(0, Number(req.query.gun ?? 7) || 0));
  const subeId = resolveSubeId(req, req.query.sube_id);
  res.json(await agirIs.calistir('ilacBitisAdaylari', { subeId, filtre: { gun, bugun: yerelGun() } }));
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
