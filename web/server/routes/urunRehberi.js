// Urun rehberi API: herkes okur; yoksa yapay zekayla olusturulur; eczaci/yonetici duzeltir ve yeniler.
const express = require('express');
const { db } = require('../db');
const { requireRole } = require('../auth');
const { asistanEtkinMi } = require('../asistan');
const R = require('../urunRehberi');

const router = express.Router();
const yonetici = requireRole('admin', 'eczaci');
R.ornekleriYukle();

// Ayni urun icin ayni anda tek uretim (cift dokunma, birden fazla cihaz)
const suruyor = new Map();

function ilacGetir(id) {
  return db
    .prepare(
      `SELECT i.id, i.ad, i.etken_madde, i.kategori, i.uretici, i.urun_tipi, i.receteli, i.recete_turu, i.gebelik_uyari, i.min_yas, i.yasli_uyari,
              b.endikasyon, b.atc_kodu, b.kub_url, b.kt_url
       FROM ilaclar i LEFT JOIN ilac_bilgi b ON b.ilac_id = i.id WHERE i.id = ?`
    )
    .get(Number(id));
}
const kayitGetir = (id) => db.prepare('SELECT * FROM urun_rehberi WHERE ilac_id = ?').get(Number(id));
function yanit(req, ilac, kayit) {
  const rehber = kayit ? JSON.parse(kayit.veri) : null;
  return {
    ilac_id: ilac.id,
    bilgi: { endikasyon: ilac.endikasyon, atc_kodu: ilac.atc_kodu, kub_url: ilac.kub_url, kt_url: ilac.kt_url, gebelik_uyari: ilac.gebelik_uyari, min_yas: ilac.min_yas, yasli_uyari: Boolean(ilac.yasli_uyari), receteli: Boolean(ilac.receteli) },
    rehber: rehber ? { ...rehber, birlikte_onerilebilir: R.katalogEslestir(rehber, ilac.id, req.user.sube_id) } : null,
    kaynak: kayit ? kayit.kaynak : null,
    olusturan: kayit ? kayit.olusturan : null,
    guncelleme: kayit ? kayit.guncelleme : null,
    yapay_zeka: asistanEtkinMi(),
    duzenleyebilir: ['admin', 'eczaci'].includes(req.user.rol)
  };
}

router.get('/:id', (req, res) => {
  const ilac = ilacGetir(req.params.id);
  if (!ilac) return res.status(404).json({ error: 'Ürün bulunamadı' });
  res.json(yanit(req, ilac, kayitGetir(ilac.id)));
});

// Olustur: rehberi olmayan urunde herkes; var olani yenilemek yalnizca eczaci/yonetici
router.post('/:id/olustur', async (req, res) => {
  const ilac = ilacGetir(req.params.id);
  if (!ilac) return res.status(404).json({ error: 'Ürün bulunamadı' });
  const mevcut = kayitGetir(ilac.id);
  if (mevcut && !['admin', 'eczaci'].includes(req.user.rol)) return res.status(403).json({ error: 'Bilgiyi yalnızca eczacı yenileyebilir' });
  if (!asistanEtkinMi()) return res.status(503).json({ error: 'Yapay zeka bağlı değil. Sistem → Yapay Zeka Bağlantısı bölümünden bağlayın ya da bilgileri elle girin.' });
  try {
    if (!suruyor.has(ilac.id)) {
      const uret = req.app.locals.rehberUretici || ((i) => R.yapayZekaIleOlustur(i));
      suruyor.set(ilac.id, Promise.resolve().then(() => uret(ilac)).finally(() => suruyor.delete(ilac.id)));
    }
    const { veri, olusturan } = await suruyor.get(ilac.id);
    db.prepare(
      `INSERT INTO urun_rehberi (ilac_id, veri, kaynak, olusturan, guncelleyen_id, guncelleme) VALUES (?, ?, 'yapay-zeka', ?, ?, datetime('now'))
       ON CONFLICT(ilac_id) DO UPDATE SET veri = excluded.veri, kaynak = 'yapay-zeka', olusturan = excluded.olusturan, guncelleyen_id = excluded.guncelleyen_id, guncelleme = excluded.guncelleme`
    ).run(ilac.id, JSON.stringify(R.normalize(veri)), olusturan, req.user.id);
    res.json(yanit(req, ilac, kayitGetir(ilac.id)));
  } catch (err) {
    console.error('Urun rehberi olusturulamadi', ilac.id, err.status || '', err.message);
    const mesaj = err.kullanici ? err.message : err.status === 401 ? 'Yapay zeka anahtarı geçersiz.' : /credit|quota|billing/i.test(String(err.message)) ? 'Yapay zeka hesabında kredi kalmadı.' : 'Ürün bilgisi şu an oluşturulamadı; biraz sonra yeniden deneyin.';
    res.status(err.kullanici ? 422 : 502).json({ error: mesaj });
  }
});

// Eczaci duzeltmesi (tum rehber gonderilir)
router.put('/:id', yonetici, (req, res) => {
  const ilac = ilacGetir(req.params.id);
  if (!ilac) return res.status(404).json({ error: 'Ürün bulunamadı' });
  const veri = R.normalize(req.body || {});
  if (R.bosMu(veri)) return res.status(400).json({ error: 'En az özet ya da bir bölüm doldurulmalı' });
  db.prepare(
    `INSERT INTO urun_rehberi (ilac_id, veri, kaynak, olusturan, guncelleyen_id, guncelleme) VALUES (?, ?, 'eczaci', ?, ?, datetime('now'))
     ON CONFLICT(ilac_id) DO UPDATE SET veri = excluded.veri, kaynak = 'eczaci', olusturan = excluded.olusturan, guncelleyen_id = excluded.guncelleyen_id, guncelleme = excluded.guncelleme`
  ).run(ilac.id, JSON.stringify(veri), req.user.ad_soyad || req.user.kullanici_adi || 'Eczacı', req.user.id);
  res.json(yanit(req, ilac, kayitGetir(ilac.id)));
});

router.delete('/:id', yonetici, (req, res) => {
  db.prepare('DELETE FROM urun_rehberi WHERE ilac_id = ?').run(Number(req.params.id));
  res.status(204).end();
});

module.exports = router;
