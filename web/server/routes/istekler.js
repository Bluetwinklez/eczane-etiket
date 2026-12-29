const express = require('express');
const { randomBytes } = require('node:crypto');
const { requireRole } = require('../auth');
const { db } = require('../db');
const { bildirimGonder } = require('../bildirim');

const { servisYaniti, yanitla } = require('../servis');
const router = express.Router();
const DURUMLAR = ['bekliyor', 'haber_verildi', 'teslim_edildi', 'iptal'];
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const pozitifTamSayi = (v) => {
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  if (typeof v === 'string' && !v.trim()) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

function istekGetir(id, subeId) {
  return db
    .prepare(
      `SELECT ist.*, COALESCE(s.stok, 0) AS stok, m.ad_soyad AS kayitli_musteri, m.telefon AS musteri_telefon, m.email AS musteri_email,
              u.ad_soyad AS kaydeden
       FROM istekler ist
       LEFT JOIN ilac_stok s ON s.ilac_id = ist.ilac_id AND s.sube_id = ist.sube_id
       LEFT JOIN musteriler m ON m.id = ist.musteri_id
       LEFT JOIN kullanicilar u ON u.id = ist.kullanici_id
       WHERE ist.id = ? AND ist.sube_id = ?`
    )
    .get(id, subeId);
}

// stokta_var: bekleyen istekteki urun artik stokta (haber verilebilir)
router.get('/', (req, res) => {
  const durum = req.query.durum;
  let sql = `
    SELECT ist.*, COALESCE(s.stok, 0) AS stok, m.ad_soyad AS kayitli_musteri, u.ad_soyad AS kaydeden
    FROM istekler ist
    LEFT JOIN ilac_stok s ON s.ilac_id = ist.ilac_id AND s.sube_id = ist.sube_id
    LEFT JOIN musteriler m ON m.id = ist.musteri_id
    LEFT JOIN kullanicilar u ON u.id = ist.kullanici_id
    WHERE ist.sube_id = ?`;
  const params = [req.user.sube_id];
  if (durum === 'acik') sql += " AND ist.durum IN ('bekliyor', 'haber_verildi')";
  else if (DURUMLAR.includes(durum)) {
    sql += ' AND ist.durum = ?';
    params.push(durum);
  }
  sql += ' ORDER BY ist.id DESC LIMIT 500';
  res.json(
    db
      .prepare(sql)
      .all(...params)
      .map((r) => ({ ...r, stokta_var: Boolean(r.ilac_id) && r.stok >= r.adet && r.durum === 'bekliyor' }))
  );
});

function istekEkle(user, govde) {
  if (!duzNesneMi(govde)) return servisYaniti(400, { error: 'Geçersiz istek gövdesi' });
  const { musteri_id, musteri_adi, telefon, ilac_id, urun_adi, notlar } = govde;
  const hamAdet = govde.adet === undefined ? 1 : govde.adet;
  const adet = typeof hamAdet === 'number' || typeof hamAdet === 'string' ? Number(hamAdet) : NaN;
  if (!Number.isInteger(adet) || adet < 1 || adet > 100000) return servisYaniti(400, { error: 'Adet geçersiz' });
  if (urun_adi != null && (typeof urun_adi !== 'string' || urun_adi.length > 200)) return servisYaniti(400, { error: 'Ürün adı geçersiz' });
  if (musteri_adi != null && (typeof musteri_adi !== 'string' || musteri_adi.length > 120)) return servisYaniti(400, { error: 'Müşteri adı geçersiz' });
  if (telefon != null && (!((typeof telefon === 'string' || typeof telefon === 'number') && String(telefon).length <= 40))) return servisYaniti(400, { error: 'Telefon geçersiz' });
  if (notlar != null && (typeof notlar !== 'string' || notlar.length > 500)) return servisYaniti(400, { error: 'Not geçersiz' });
  let ilac = null;
  if (ilac_id != null && ilac_id !== '') {
    const ilacId = pozitifTamSayi(ilac_id);
    if (!ilacId) return servisYaniti(400, { error: 'Ürün geçersiz' });
    ilac = db.prepare('SELECT id, ad FROM ilaclar WHERE id = ?').get(ilacId);
    if (!ilac) return servisYaniti(404, { error: 'Ürün bulunamadı' });
  }
  const ad = ilac ? ilac.ad : String(urun_adi || '').trim();
  if (!ad) return servisYaniti(400, { error: 'Ürün seçin veya ürün adı yazın' });
  let musteri = null;
  if (musteri_id != null && musteri_id !== '') {
    const musteriId = pozitifTamSayi(musteri_id);
    if (!musteriId) return servisYaniti(400, { error: 'Müşteri geçersiz' });
    musteri = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(musteriId);
    if (!musteri) return servisYaniti(404, { error: 'Müşteri bulunamadı' });
  }
  if (!musteri && !String(musteri_adi || '').trim()) return servisYaniti(400, { error: 'Müşteri seçin veya adını yazın' });

  const info = db
    .prepare(
      `INSERT INTO istekler (sube_id, musteri_id, musteri_adi, telefon, ilac_id, urun_adi, adet, notlar, kullanici_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      user.sube_id,
      musteri ? musteri.id : null,
      musteri ? musteri.ad_soyad : String(musteri_adi).trim(),
      (telefon != null && String(telefon).trim()) || (musteri && musteri.telefon) || null,
      ilac ? ilac.id : null,
      ad,
      adet,
      (notlar && notlar.trim()) || null,
      user.id
    );
  return servisYaniti(201, istekGetir(info.lastInsertRowid, user.sube_id));
}
router.post('/', (req, res) => yanitla(res, istekEkle(req.user, req.body)));

const hastaYetkisi = requireRole('admin', 'eczaci');

router.get('/hasta-baglantisi', hastaYetkisi, (req, res) => {
  const kayit = db.prepare('SELECT baglanti FROM hasta_istek_baglantilari WHERE sube_id = ?').get(req.user.sube_id);
  res.set('Cache-Control', 'no-store').json({ baglanti: kayit?.baglanti || null });
});

router.post('/hasta-baglantisi', hastaYetkisi, (req, res) => {
  const baglanti = randomBytes(24).toString('base64url');
  db.prepare(`INSERT INTO hasta_istek_baglantilari (sube_id, baglanti) VALUES (?, ?)
    ON CONFLICT (sube_id) DO UPDATE SET baglanti = excluded.baglanti`).run(req.user.sube_id, baglanti);
  res.set('Cache-Control', 'no-store').status(201).json({ baglanti });
});

router.delete('/hasta-baglantisi', hastaYetkisi, (req, res) => {
  db.prepare('DELETE FROM hasta_istek_baglantilari WHERE sube_id = ?').run(req.user.sube_id);
  res.status(204).end();
});

router.post('/:id/hasta-onayla', hastaYetkisi, (req, res) => {
  const ist = istekGetir(req.params.id, req.user.sube_id);
  if (!ist || ist.kaynak !== 'hasta') return res.status(404).json({ error: 'Hasta isteği bulunamadı.' });
  if (ist.durum !== 'bekliyor') return res.status(409).json({ error: 'Yalnızca bekleyen istekler hazır işaretlenebilir.' });
  db.prepare(`UPDATE istekler SET hasta_onay_zamani = COALESCE(hasta_onay_zamani, datetime('now')),
    guncelleme = datetime('now') WHERE id = ?`).run(ist.id);
  res.json(istekGetir(ist.id, req.user.sube_id));
});

router.put('/:id/durum', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const ist = istekGetir(req.params.id, req.user.sube_id);
  if (!ist) return res.status(404).json({ error: 'İstek bulunamadı' });
  if (ist.kaynak === 'hasta' && !ist.hasta_onay_zamani &&
      ['haber_verildi', 'teslim_edildi'].includes(req.body.durum)) {
    return res.status(409).json({ error: 'Önce eczacı veya yönetici ürünü hazır işaretlemeli.' });
  }
  if (!DURUMLAR.includes(req.body.durum)) return res.status(400).json({ error: 'Geçersiz durum' });
  db.prepare("UPDATE istekler SET durum = ?, guncelleme = datetime('now') WHERE id = ?").run(req.body.durum, ist.id);
  res.json(istekGetir(ist.id, req.user.sube_id));
});

// Urun geldi haberi: kayitli musteriye SMS/e-posta (SMS saglayici yoksa simule edilir)
router.post('/:id/haber-ver', async (req, res) => {
  if (req.body !== undefined && !duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const ist = istekGetir(req.params.id, req.user.sube_id);
  if (!ist) return res.status(404).json({ error: 'İstek bulunamadı' });
  if (!ist.musteri_id) return res.status(400).json({ error: 'Kayıtlı müşteri değil; telefonla arayıp durumu elle güncelleyin' });
  const kanal = (req.body || {}).kanal || 'sms';
  if (!['sms', 'email'].includes(kanal)) return res.status(400).json({ error: 'Kanal sms veya email olmalı' });
  if (kanal === 'sms' && !ist.musteri_telefon) return res.status(400).json({ error: 'Müşterinin telefonu yok' });
  if (kanal === 'email' && !ist.musteri_email) return res.status(400).json({ error: 'Müşterinin e-postası yok' });

  const sube = db.prepare('SELECT ad FROM subeler WHERE id = ?').get(req.user.sube_id);
  const musteri = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(ist.musteri_id);
  const mesaj = `Sayın ${musteri.ad_soyad}, istediğiniz ${ist.urun_adi} eczanemize gelmiştir. Uygun olduğunuzda alabilirsiniz. - ${sube ? sube.ad : ''}`;
  const bildirim = await bildirimGonder(musteri, kanal, mesaj);
  // Gönderim hata verdiyse müşterinin haberi yoktur: istek beklemede kalır, yeniden denenebilir
  if (bildirim.durum !== 'hata') db.prepare("UPDATE istekler SET durum = 'haber_verildi', guncelleme = datetime('now') WHERE id = ?").run(ist.id);
  res.json({ bildirim, istek: istekGetir(ist.id, req.user.sube_id) });
});

module.exports = router;
module.exports.servis = { istekEkle };
