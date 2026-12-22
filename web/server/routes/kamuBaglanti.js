// Medula (SGK) ve ITS (TITCK) baglanti ayarlari, recete aktarimi ve bildirim kuyrugu
const express = require('express');
const { db } = require('../db');
const { requireRole } = require('../auth');
const { yerelGun } = require('../zaman');
const { kodlariCoz } = require('../its');
const medula = require('../kamu/medula');
const its = require('../kamu/its');
const { KamuHatasi } = require('../kamu/xml');
const { hataTuru, anlat } = require('../kamu/medulaHata');

const router = express.Router();
const yonetici = requireRole('admin');
const TARIH = require('../zaman').GUN_DENETIMI;

function hata(res, err) {
  if (err instanceof KamuHatasi) {
    const tur = hataTuru(err);
    return res.status(err.tur === 'mesgul' ? 409 : err.kod && /^\d{3}$/.test(err.kod) ? 502 : 400).json({ error: err.message, kod: err.kod,
      ...(err.tur !== 'mesgul' && (err.ag || err.http || err.bicim || err.servis_mesaji) && { tur, ...anlat(tur) }) });
  }
  throw err;
}
// Deneme sunucusunda gercek kamu servislerine baglanilmaz
const demoKontrol = (mod) => process.env.ECZAM_DEMO === '1' && mod && !['kapali', 'deneme'].includes(mod);

router.get('/durum', (req, res) => {
  res.json({
    medula: { ...medula.durum(req.user.sube_id), son: medula.sonEsitleme(req.user.sube_id), karar_bekleyen: medula.kararBekleyenler(req.user.sube_id) },
    its: its.durum(req.user.sube_id),
    its_servisleri: Object.fromEntries(Object.entries(its.SERVISLER).map(([k, v]) => [k, v.ad]))
  });
});

router.put('/medula/ayar', yonetici, (req, res) => {
  if (demoKontrol(req.body.mod)) return res.status(403).json({ error: 'Deneme sürümünde yalnızca deneme modu kullanılabilir' });
  try {
    res.json(medula.ayarKaydet(req.user.sube_id, req.body || {}));
  } catch (err) {
    hata(res, err);
  }
});

router.put('/its/ayar', yonetici, (req, res) => {
  if (demoKontrol(req.body.mod)) return res.status(403).json({ error: 'Deneme sürümünde yalnızca deneme modu kullanılabilir' });
  try {
    res.json(its.ayarKaydet(req.user.sube_id, req.body || {}));
  } catch (err) {
    hata(res, err);
  }
});

// Gunun (ya da secilen gunun) Medula recetelerini al ve satis olarak kaydet
router.post('/medula/esitle', async (req, res) => {
  const tarih = req.body && req.body.tarih ? String(req.body.tarih) : yerelGun();
  if (!TARIH.test(tarih) || tarih > yerelGun()) return res.status(400).json({ error: 'Tarih geçersiz' });
  try {
    res.json(await medula.esitle(req.user.sube_id, req.user.id, tarih, { onizle: req.body?.onizle === true }));
  } catch (err) {
    hata(res, err);
  }
});

// Bağlantıyı adım adım sınar; hiçbir şey yazmaz
router.post('/medula/sina', async (req, res) => {
  try {
    res.json(await require('../kamu/medulaSinama').sina(req.user.sube_id));
  } catch (err) {
    hata(res, err);
  }
});

// Seçilen aralığın eksik günleri arka planda alınır; ekran ilerlemeyi /durum'dan izler
const arkaPlanda = (is) => (req, res) => {
  try {
    is(req).catch((err) => console.error('Medula eksik gün hatası', err.message));
    res.status(202).json(medula.durum(req.user.sube_id).takip.is);
  } catch (err) {
    hata(res, err);
  }
};
router.post('/medula/eksik', arkaPlanda((req) => medula.eksikAl(req.user.sube_id, req.user.id, req.body || {})));
router.post('/medula/eksik/surdur', arkaPlanda((req) => medula.eksikSurdur(req.user.sube_id)));
router.post('/medula/eksik/durdur', (req, res) => {
  medula.eksikDurdur(req.user.sube_id);
  res.json({ ok: true });
});

router.get('/medula/rapor', (req, res) => res.set('Cache-Control', 'no-store').json(require('../medulaRapor').baglantiRaporu(req.user.sube_id)));

// Kasadaki satışla birebir eşleşmeyen reçete: satışa bağla ya da onayla yeni satış yaz
router.post('/medula/karar', (req, res) => {
  try {
    res.json(medula.kararVer(req.user.sube_id, req.user.id, req.body || {}));
  } catch (err) {
    hata(res, err);
  }
});

router.get('/medula/receteler', (req, res) => {
  const tarih = TARIH.test(String(req.query.tarih || '')) ? req.query.tarih : null;
  const satirlar = db
    .prepare(
      `SELECT r.*, (SELECT GROUP_CONCAT(k.ilac_adi || ' x' || k.adet, ', ') FROM satis_kalemleri k WHERE k.satis_id = r.satis_id) AS ilaclar
       FROM medula_receteler r WHERE r.sube_id = ? ${tarih ? 'AND r.alim_tarihi = ?' : ''}
       ORDER BY r.id DESC LIMIT 300`
    )
    .all(req.user.sube_id, ...(tarih ? [tarih] : []));
  res.json(satirlar);
});

router.get('/its/kuyruk', (req, res) => {
  const durum = ['bekliyor', 'gonderildi', 'hata', 'reddedildi'].includes(req.query.durum) ? req.query.durum : null;
  const satirlar = db
    .prepare(
      `SELECT b.*, (SELECT i.ad FROM ilaclar i WHERE ltrim(i.barkod, '0') = ltrim(b.gtin, '0') LIMIT 1) AS ilac_adi
       FROM its_bildirimleri b WHERE b.sube_id = ? ${durum ? 'AND b.durum = ?' : ''} ORDER BY b.id DESC LIMIT 300`
    )
    .all(req.user.sube_id, ...(durum ? [durum] : []));
  res.json(satirlar.map((s) => ({ ...s, tip_adi: its.SERVISLER[s.tip].ad })));
});

// Deneme modunda olusan (gercekte gonderilmemis) kayitlari temizle
router.delete('/its/deneme-kayitlari', requireRole('admin'), (req, res) => {
  const n = db.prepare('DELETE FROM its_bildirimleri WHERE sube_id = ? AND deneme_kaydi = 1').run(req.user.sube_id).changes;
  res.json({ silinen: n });
});

router.post('/its/gonder', async (req, res) => {
  res.json(await its.gonder(req.user.sube_id));
});

// 5 denemede gonderilemeyenlerin hepsini yeniden dene
router.post('/its/tekrar-hepsi', (req, res) => {
  res.json({ alinan: its.takilanlariTekrarDene(req.user.sube_id) });
});

router.post('/its/:id/tekrar', (req, res) => {
  if (!its.tekrarDene(req.user.sube_id, req.params.id)) return res.status(404).json({ error: 'Tekrar denenecek bildirim bulunamadı' });
  res.json({ ok: true });
});

// Elle bildirim: depoya iade, baska eczaneye devir, deaktivasyon (imha/kayip)
router.post('/its/bildirim', requireRole('admin', 'eczaci'), (req, res) => {
  const b = req.body || {};
  if (!['iade', 'devir', 'deaktivasyon'].includes(b.tip)) return res.status(400).json({ error: 'Tür iade, devir veya deaktivasyon olmalı' });
  const a = its.ayarlar(req.user.sube_id);
  if (a.mod === 'kapali') return res.status(400).json({ error: 'İTS bağlantısı kapalı; önce ayarlardan açın' });
  const togln = String(b.togln || '').trim();
  if (b.tip !== 'deaktivasyon' && !/^\d{13}$/.test(togln)) return res.status(400).json({ error: 'Karşı tarafın 13 haneli GLN numarası gerekli' });
  const ds = String(b.ds || '').trim();
  if (b.tip === 'deaktivasyon' && !/^\d{1,2}$/.test(ds)) return res.status(400).json({ error: 'Deaktivasyon sebep kodu (DS) gerekli' });
  const { kayitlar, hata: kodHata } = kodlariCoz(b.karekodlar);
  if (kodHata) return res.status(400).json({ error: kodHata });
  if (!kayitlar.length) return res.status(400).json({ error: 'Karekod okutun' });
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const k of kayitlar) {
      its.kuyrugaEkle({
        subeId: req.user.sube_id, tip: b.tip, k, togln: b.tip === 'deaktivasyon' ? null : togln,
        ds: b.tip === 'deaktivasyon' ? ds.padStart(2, '0') : null,
        belge: b.aciklama ? { ISACIKLAMA: String(b.aciklama).slice(0, 100) } : null
      });
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.status(201).json({ eklenen: kayitlar.length });
});

module.exports = router;
