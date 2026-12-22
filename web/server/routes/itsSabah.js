const router = require('express').Router();
const { db } = require('../db');
const sabah = require('../itsSabah');
const { itsListesiCoz } = require('../itsStokKiyas');

router.use((req, res, next) => {
  if (!['admin', 'eczaci'].includes(req.user?.rol)) return res.status(403).json({ error: 'Bu ekran için yetkiniz yok' });
  // Yönetici dahil, sorgu veya gövde ile başka şube seçilemez.
  if (!Number.isInteger(req.user.sube_id) || req.user.sube_id < 1) return res.status(403).json({ error: 'Şube seçimi gerekli' });
  res.set('Cache-Control', 'no-store');
  next();
});
router.get('/', (req, res) => {
  const ayar = sabah.ayarOku(req.user.sube_id);
  res.json({ ayar: { ...ayar, ...sabah.listeBilgisi(ayar.liste_tarihi) }, sunucu_saati: new Date().toLocaleString('tr-TR'),
    kosular: db.prepare(`SELECT * FROM its_sabah_kosular WHERE sube_id = ? ORDER BY id DESC LIMIT 60`).all(req.user.sube_id) });
});
router.put('/ayar', (req, res) => {
  if (req.user.rol !== 'admin') return res.status(403).json({ error: 'Ayarı yalnızca yönetici değiştirebilir' });
  if (!sabah.ayarKaydet(req.user.sube_id, req.body)) return res.status(400).json({ error: 'Açık/kapalı seçimi ve geçerli saat gerekli' });
  res.json(sabah.ayarOku(req.user.sube_id));
});
// Hatayla biten bugünkü kontrolü elle yeniden başlatır (özellik kapalıysa çalışmaz; yalnızca okur)
router.post('/yeniden-dene', async (req, res) => {
  if (!sabah.ayarOku(req.user.sube_id).acik) return res.status(409).json({ error: 'Günlük kontrol kapalı' });
  const id = await sabah.subeKontrol(req.user.sube_id, new Date(), undefined, { elle: true });
  if (!id) return res.status(409).json({ error: 'Yeniden denenecek hatalı kontrol yok ya da kontrol şu an çalışıyor' });
  res.json({ kosu_id: id });
});
router.post('/liste', (req, res) => {
  if (req.user.rol !== 'admin') return res.status(403).json({ error: 'Listeyi yalnızca yönetici kaydedebilir' });
  if (typeof req.body.metin !== 'string' || req.body.metin.length > 2_000_000 || req.body.metin.split('\n').length > 100_001) {
    return res.status(400).json({ error: 'Liste en fazla 100.000 satır ve 2 MB olabilir' });
  }
  const cozum = itsListesiCoz(req.body.metin, { tamDogrulama: true });
  if (cozum.hata || cozum.gecersiz || [...(cozum.toplam?.values() || [])].some((n) => !Number.isSafeInteger(n) || n < 0)) {
    return res.status(400).json({ error: cozum.hata || 'Liste kaydedilmedi. Tüm satırlar geçerli olmalı; adetler sıfır veya pozitif tamsayı olmalı.' });
  }
  sabah.listeKaydet(req.user.sube_id, cozum.toplam);
  res.json(sabah.ayarOku(req.user.sube_id));
});
router.get('/:id', (req, res) => {
  const id = /^\d{1,15}$/.test(req.params.id) ? Number(req.params.id) : 0;
  const kosu = db.prepare('SELECT * FROM its_sabah_kosular WHERE sube_id = ? AND id = ?').get(req.user.sube_id, id);
  if (!kosu) return res.status(404).json({ error: 'Kontrol bulunamadı' });
  const sayfa = Math.min(Math.max(Number.parseInt(req.query.sayfa, 10) || 1, 1), 1_000_000);
  const adet = kosu.yeni + kosu.devam + kosu.kapandi;
  const satirlar = kosu.durum === 'tamam' ? db.prepare(`SELECT * FROM its_sabah_farklar WHERE sube_id = ? AND kosu_id = ?
    ORDER BY kontrollu DESC, durum, gtin LIMIT 100 OFFSET ?`).all(req.user.sube_id, id, (sayfa - 1) * 100) : [];
  res.json({ kosu: { ...kosu, ...sabah.listeBilgisi(kosu.liste_tarihi) }, satirlar, sayfa, sayfa_sayisi: Math.max(1, Math.ceil(adet / 100)) });
});
module.exports = router;
