const { yerelGun } = require('../zaman');
const agirIs = require('../agirIs');
const express = require('express');
const { db } = require('../db');
const { bildirimGonder } = require('../bildirim');
const { requireRole } = require('../auth');
const { gunEkle } = require('../kronikTakvim');

const { servisYaniti, yanitla } = require('../servis');
const router = express.Router();

const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const pozitifTamSayi = (v) => {
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  if (typeof v === 'string' && !v.trim()) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

// Kronik ilaclarin (kutu_gun tanimli) musteri bazinda tahmini bitis tarihleri.
// Son alim gununde alinan net kutu sayisi (iadeler dusulur) x kutu suresi kadar yeter.
function bitisTahminleri(subeId, filtre = {}) {
  return require('../adayListeleri').bitisTahminleri(db, subeId, filtre);
}

// Onumuzdeki `gun` gun icinde bitecek veya en fazla 30 gun once bitmis ilaclar
// (daha eskisi muhtemelen baska yerden alinmistir, listeyi kalabaliklastirmaz).
router.get('/ilac-bitis', async (req, res) => {
  const gun = Math.min(90, Math.max(0, Number(req.query.gun ?? 7) || 0));
  const subeId = req.user.sube_id;
  res.json(await agirIs.calistir('ilacBitisAdaylari', { subeId, filtre: { gun, bugun: yerelGun() } }));
});

router.get('/takvim', requireRole('admin', 'eczaci', 'kasiyer'), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await agirIs.calistir('kronikTakvim', { subeId: req.user.sube_id, bugun: yerelGun(), kapsam: req.query.kapsam === 'tumu' ? 'tumu' : 'duzenli' }));
});

function takipIsle(user, govde) {
  if (!duzNesneMi(govde)) return servisYaniti(400, { error: 'Geçersiz istek gövdesi' });
  const musteriId = pozitifTamSayi(govde.musteri_id);
  const ilacId = pozitifTamSayi(govde.ilac_id);
  const islem = govde.islem;
  if (!musteriId || !ilacId || !['ertele', 'birak', 'doz'].includes(islem)) return servisYaniti(400, { error: 'Takip bilgisi geçersiz' });
  const gun = pozitifTamSayi(govde.gun);
  if (islem === 'ertele' && (!gun || gun > 365)) return servisYaniti(400, { error: 'Erteleme 1 ile 365 gün arasında olmalı' });
  const { gunluk_birim: doz, kutu_birim: kutu } = govde;
  const bosDoz = doz === null && kutu === null;
  if (islem === 'doz' && !bosDoz && !(typeof doz === 'number' && Number.isFinite(doz) && doz > 0 && doz <= 1000000 && Number.isSafeInteger(kutu) && kutu > 0 && kutu <= 1000000)) {
    return servisYaniti(400, { error: 'Günlük kullanım ve kutudaki birim sayısı pozitif olmalı' });
  }
  const subeId = user.sube_id;
  const varMi = db.prepare(`SELECT 1 FROM satislar sa JOIN satis_kalemleri sk ON sk.satis_id = sa.id
    WHERE sa.sube_id = ? AND sa.musteri_id = ? AND sk.ilac_id = ? LIMIT 1`).get(subeId, musteriId, ilacId);
  if (!varMi) return servisYaniti(404, { error: 'Takip kaydı bulunamadı' });
  db.prepare('INSERT OR IGNORE INTO ilac_takipleri (sube_id, musteri_id, ilac_id) VALUES (?, ?, ?)').run(subeId, musteriId, ilacId);
  if (islem === 'ertele') db.prepare('UPDATE ilac_takipleri SET erteleme_tarihi = ? WHERE sube_id = ? AND musteri_id = ? AND ilac_id = ?').run(gunEkle(yerelGun(), gun), subeId, musteriId, ilacId);
  if (islem === 'birak') db.prepare('UPDATE ilac_takipleri SET birakildi = 1 WHERE sube_id = ? AND musteri_id = ? AND ilac_id = ?').run(subeId, musteriId, ilacId);
  if (islem === 'doz') db.prepare('UPDATE ilac_takipleri SET gunluk_birim = ?, kutu_birim = ? WHERE sube_id = ? AND musteri_id = ? AND ilac_id = ?').run(doz, kutu, subeId, musteriId, ilacId);
  return servisYaniti(200, { tamam: true });
}
router.post('/takvim/takip', requireRole('admin', 'eczaci'), (req, res) => yanitla(res, takipIsle(req.user, req.body)));

// Metinde ilaç adı yazmaz: mesajı hastanın telefonunu gören başkası okuyabilir
function varsayilanMesaj(kayit, eczaneAdi) {
  const tarih = kayit.bitis_tarihi.split('-').reverse().join('.');
  const ne_zaman = kayit.kalan_gun < 0 ? `${tarih} tarihinde bitmiş olmalı` : `${tarih} tarihinde bitecek`;
  return `Sayın ${kayit.ad_soyad}, eczanemizden aldığınız ilacınız ${ne_zaman}. Reçeteniz varsa yenilemeyi unutmayın. Sağlıklı günler dileriz - ${eczaneAdi}`;
}

router.post('/ilac-bitis/gonder', requireRole('admin', 'eczaci', 'kasiyer'), async (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const musteriId = pozitifTamSayi(req.body.musteri_id);
  const ilacId = pozitifTamSayi(req.body.ilac_id);
  if (!musteriId || !ilacId) return res.status(400).json({ error: 'Müşteri ve ürün bilgisi geçersiz' });
  const kanal = req.body.kanal || 'sms';
  if (!['sms', 'email', 'whatsapp'].includes(kanal)) return res.status(400).json({ error: 'Kanal sms, email veya whatsapp olmalı' });
  if (req.body.mesaj !== undefined && req.body.mesaj !== null && typeof req.body.mesaj !== 'string') {
    return res.status(400).json({ error: 'Mesaj metni geçersiz' });
  }

  const subeId = req.user.sube_id;
  const kayit = (await agirIs.calistir('ilacBitisAdaylari', { subeId, filtre: { musteriId, ilacId, takvim: true } })).find(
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
  const musteri = db.prepare(`SELECT m.* FROM musteriler m WHERE m.id = ? AND EXISTS
    (SELECT 1 FROM satislar sa WHERE sa.musteri_id = m.id AND sa.sube_id = ?)`).get(musteriId, subeId);
  // Hatirlatma ilac kullanimini belli eder (saglik verisi): SMS ve e-posta, hazir metin de olsa, yalnizca ileti izni vermis musteriye gider.
  if (!musteri?.ileti_izni) {
    return res.status(409).json({ error: 'Müşterinin ileti izni yok. Müşteri kartından izni işaretleyin; izin olmadan hatırlatma gönderilmez.' });
  }

  // Once donemi isaretle: ayni anda iki kez basilirsa ikinci istek UNIQUE ile reddedilir
  let isaretId;
  try {
    isaretId = db
      .prepare('INSERT INTO ilac_hatirlatmalari (sube_id, musteri_id, ilac_id, bitis_tarihi, kullanici_id) VALUES (?, ?, ?, ?, ?)')
      .run(subeId, musteriId, ilacId, kayit.bitis_tarihi, req.user.id).lastInsertRowid;
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) return res.status(409).json({ error: 'Bu dönem için zaten hatırlatıldı' });
    throw err;
  }
  // WhatsApp mesaji eczanenin kendi WhatsApp'indan (wa.me) gonderilir; burada yalnizca hatirlatildi olarak isaretlenir
  if (kanal === 'whatsapp') return res.status(201).json({ bildirim: { durum: 'whatsapp', kanal: 'whatsapp', mesaj }, bitis_tarihi: kayit.bitis_tarihi });
  let bildirim;
  try {
    bildirim = await bildirimGonder(musteri, kanal, mesaj);
  } catch (err) {
    db.prepare('DELETE FROM ilac_hatirlatmalari WHERE id = ? AND sube_id = ?').run(isaretId, subeId);
    throw err;
  }
  // Gonderim basarisizsa donem "hatirlatildi" kalmaz: eczaci ayni donem icin yeniden deneyebilir
  if (bildirim.durum === 'hata') {
    db.prepare('DELETE FROM ilac_hatirlatmalari WHERE id = ? AND sube_id = ?').run(isaretId, subeId);
    return res.status(502).json({ error: 'Mesaj gönderilemedi. Hatırlatma kaydedilmedi; bağlantıyı kontrol edip yeniden deneyin.' });
  }
  // Saglayici ayarli degilse ('simule') hicbir sey gitmemistir: donem isaretli kalmaz
  if (bildirim.durum === 'simule') db.prepare('DELETE FROM ilac_hatirlatmalari WHERE id = ? AND sube_id = ?').run(isaretId, subeId);
  else db.prepare('UPDATE ilac_hatirlatmalari SET bildirim_id = ? WHERE id = ? AND sube_id = ?').run(bildirim.id, isaretId, subeId);
  res.status(201).json({ bildirim, bitis_tarihi: kayit.bitis_tarihi });
});

module.exports = router;
module.exports.servis = { takipIsle };
module.exports.bitisTahminleri = bitisTahminleri;
