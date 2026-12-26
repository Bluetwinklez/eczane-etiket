const express = require('express');
const { servisYaniti, yanitla } = require('../servis');
const { db } = require('../db');
const { subeErisimi } = require('../subeErisim');
const { ETIKETLER, etiketCoz, etiketOku } = require('../gorevEtiketleri');

const router = express.Router();
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const ONCELIKLER = ['dusuk', 'orta', 'yuksek'];
// Gorev yalnizca ayni subedeki aktif bir calisana atanir; bos deger "kimseye atanmadi" demektir
function atananHatasi(deger, subeId) {
  if (deger === undefined || deger === null || deger === '' || deger === 0) return null;
  const id = Number(deger);
  const gecerli = (typeof deger === 'number' || typeof deger === 'string') && Number.isSafeInteger(id) && id > 0
    && db.prepare('SELECT 1 FROM kullanicilar WHERE id = ? AND sube_id = ? AND aktif = 1').get(id, subeId);
  return gecerli ? null : 'Görevin atanacağı kişi bu şubede bulunamadı';
}
function metinHatasi(baslik, aciklama) {
  if (baslik != null && (typeof baslik !== 'string' || baslik.trim().length > 200)) return 'Başlık en fazla 200 karakterlik yazı olmalı';
  if (aciklama != null && (typeof aciklama !== 'string' || aciklama.length > 2000)) return 'Açıklama en fazla 2000 karakterlik yazı olmalı';
  return null;
}

router.get('/ekip', (req, res) => {
  const rows = db
    .prepare('SELECT id, ad_soyad, rol FROM kullanicilar WHERE sube_id = ? AND aktif = 1 ORDER BY ad_soyad')
    .all(req.user.sube_id);
  res.json(rows);
});

router.get('/etiketler', (req, res) => res.json(ETIKETLER));

const disari = (g) => (g ? { ...g, etiketler: etiketOku(g.etiketler) } : g);

router.get('/', (req, res) => {
  const { durum, etiket } = req.query;
  // Gecersiz durum ve etiket 400 (tekrarli parametreyi uygulama zaten genel olarak reddeder)
  if (durum !== undefined && durum !== '' && !['bekliyor', 'tamamlandi'].includes(durum)) return res.status(400).json({ error: 'Geçersiz durum' });
  if (etiket !== undefined && etiket !== '' && (typeof etiket !== 'string' || !Object.hasOwn(ETIKETLER, etiket))) return res.status(400).json({ error: 'Geçersiz etiket' });
  let sql = `
    SELECT g.*, a.ad_soyad AS atanan_adi, o.ad_soyad AS olusturan_adi
    FROM gorevler g
    LEFT JOIN kullanicilar a ON a.id = g.atanan_kullanici_id
    LEFT JOIN kullanicilar o ON o.id = g.olusturan_kullanici_id
    WHERE g.sube_id = ?
  `;
  const params = [req.user.sube_id];
  if (durum) {
    sql += ' AND g.durum = ?';
    params.push(durum);
  }
  if (etiket) {
    sql += ' AND EXISTS (SELECT 1 FROM json_each(g.etiketler) WHERE value = ?)';
    params.push(etiket);
  }
  sql += " ORDER BY (g.durum = 'tamamlandi'), CASE g.oncelik WHEN 'yuksek' THEN 0 WHEN 'orta' THEN 1 ELSE 2 END, g.olusturma_tarihi DESC";
  res.json(db.prepare(sql).all(...params).map(disari));
});

function gorevHazirla(user, girdi) {
  if (!duzNesneMi(girdi)) return { hata: 'Geçersiz istek gövdesi' };
  const { baslik, aciklama, atanan_kullanici_id, oncelik, etiketler } = girdi;
  const et = etiketCoz(etiketler);
  if (et.hata) return { hata: et.hata };
  if (typeof baslik !== 'string' || !baslik.trim()) return { hata: 'Başlık zorunludur' };
  if (baslik.trim().length > 200 || (aciklama != null && (typeof aciklama !== 'string' || aciklama.length > 2000))) {
    return { hata: 'Başlık en fazla 200, açıklama en fazla 2000 karakter olabilir' };
  }
  if (oncelik && !ONCELIKLER.includes(oncelik)) {
    return { hata: 'Geçersiz öncelik' };
  }
  const atanan = atananHatasi(atanan_kullanici_id, user.sube_id);
  if (atanan) return { hata: atanan };
  return { baslik: baslik.trim(), aciklama: aciklama || null, atanan: atanan_kullanici_id || null,
    oncelik: oncelik || 'orta', etiketler: et.etiketler };
}

function gorevEkle(user, { baslik, aciklama, atanan, oncelik, etiketler }) {
  const info = db
    .prepare(
      `INSERT INTO gorevler (sube_id, baslik, aciklama, atanan_kullanici_id, olusturan_kullanici_id, oncelik, etiketler)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(user.sube_id, baslik, aciklama, atanan, user.id, oncelik, JSON.stringify(etiketler));
  return disari(db.prepare('SELECT * FROM gorevler WHERE id = ?').get(info.lastInsertRowid));
}

router.post('/', (req, res) => {
  const plan = gorevHazirla(req.user, req.body);
  if (plan.hata) return res.status(400).json({ error: plan.hata });
  res.status(201).json(gorevEkle(req.user, plan));
});

function gorevGuncelle(user, id, govde) {
  if (!duzNesneMi(govde)) return servisYaniti(400, { error: 'Geçersiz istek gövdesi' });
  const mevcut = db.prepare('SELECT * FROM gorevler WHERE id = ?').get(id);
  if (!subeErisimi({ user }, mevcut)) return servisYaniti(404, { error: 'Görev bulunamadı' });

  const { baslik, aciklama, atanan_kullanici_id, oncelik, durum } = govde;
  // Guncellemede de olusturmadaki kurallar gecerli (once uzunluk siniri yoktu, yanlis oncelik 500 veriyordu)
  const metin = metinHatasi(baslik, aciklama);
  if (metin) return servisYaniti(400, { error: metin });
  if (baslik !== undefined && !baslik.trim()) return servisYaniti(400, { error: 'Başlık boş olamaz' });
  if (oncelik && !ONCELIKLER.includes(oncelik)) return servisYaniti(400, { error: 'Geçersiz öncelik' });
  const atanan = atananHatasi(atanan_kullanici_id, mevcut.sube_id);
  if (atanan) return servisYaniti(400, { error: atanan });
  if (durum && !['bekliyor', 'tamamlandi'].includes(durum)) {
    return servisYaniti(400, { error: 'Geçersiz durum' });
  }
  // Etiketler gonderilmezse oldugu gibi kalir
  const et = govde.etiketler === undefined ? null : etiketCoz(govde.etiketler);
  if (et && et.hata) return servisYaniti(400, { error: et.hata });

  db.prepare(
    `UPDATE gorevler SET
       baslik = COALESCE(?, baslik),
       aciklama = ?,
       atanan_kullanici_id = ?,
       oncelik = COALESCE(?, oncelik),
       durum = COALESCE(?, durum),
       tamamlanma_tarihi = CASE WHEN ? = 'tamamlandi' THEN datetime('now') WHEN ? = 'bekliyor' THEN NULL ELSE tamamlanma_tarihi END,
       etiketler = COALESCE(?, etiketler)
     WHERE id = ?`
  ).run(
    baslik ? baslik.trim() : null,
    aciklama !== undefined ? aciklama || null : mevcut.aciklama,
    atanan_kullanici_id !== undefined ? atanan_kullanici_id || null : mevcut.atanan_kullanici_id,
    oncelik || null,
    durum || null,
    durum || '',
    durum || '',
    et ? JSON.stringify(et.etiketler) : null,
    id
  );

  return servisYaniti(200, disari(db.prepare('SELECT * FROM gorevler WHERE id = ?').get(id)));
}

router.put('/:id', (req, res) => yanitla(res, gorevGuncelle(req.user, req.params.id, req.body)));

function gorevSil(user, id) {
  const mevcut = db.prepare('SELECT * FROM gorevler WHERE id = ?').get(id);
  if (!subeErisimi({ user }, mevcut)) return servisYaniti(404, { error: 'Görev bulunamadı' });
  // Kasiyer yalnizca kendi actigi gorevi silebilir
  if (user.rol === 'kasiyer' && mevcut.olusturan_kullanici_id !== user.id) {
    return servisYaniti(403, { error: 'Yalnızca kendi oluşturduğunuz görevi silebilirsiniz' });
  }
  db.prepare('DELETE FROM gorevler WHERE id = ?').run(id);
  return servisYaniti(204, null);
}
router.delete('/:id', (req, res) => yanitla(res, gorevSil(req.user, req.params.id)));

module.exports = router;
module.exports.gorevHazirla = gorevHazirla;
module.exports.gorevEkle = gorevEkle;
module.exports.servis = { gorevGuncelle, gorevSil };
