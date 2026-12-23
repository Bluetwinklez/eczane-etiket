// Cek / senet takibi: alinan ve verilen belgeler, vade yaklasanlar, ortalama vade
const express = require('express');
const { db } = require('../db');
const { gecerliGun, sqlYerelGun, yerelGun } = require('../zaman');
const CH = require('../cekSenetHesap');

const router = express.Router();
const DURUMLAR = ['portfoyde', 'tahsil_edildi', 'odendi', 'ciro_edildi', 'karsiliksiz', 'iade'];
const DURUM_ADI = { tahsil_edildi: 'Tahsil edildi', odendi: 'Ödendi', ciro_edildi: 'Ciro edildi', karsiliksiz: 'Karşılıksız', iade: 'İade' };
const yuvarla = (n) => Math.round(n * 100) / 100;
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const pozitifTamSayi = (v) => {
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  if (typeof v === 'string' && !v.trim()) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const istegeBagliMetin = (v, enCok) => {
  if (v === undefined || v === null || v === '') return { gecerli: true, deger: null };
  if (typeof v !== 'string') return { gecerli: false, deger: null };
  const s = v.trim().slice(0, enCok);
  return { gecerli: true, deger: s || null };
};

function gunFarki(a, b) {
  return Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000);
}

// Ortalama vade: tutar agirlikli vade gunu
function ortalamaVade(belgeler, bugun) {
  const toplam = belgeler.reduce((t, b) => t + b.tutar, 0);
  if (!toplam) return null;
  const gun = belgeler.reduce((t, b) => t + gunFarki(b.vade_tarihi, bugun) * b.tutar, 0) / toplam;
  const tarih = new Date(Date.parse(bugun + 'T00:00:00Z') + Math.round(gun) * 86400000).toISOString().slice(0, 10);
  return { gun: Math.round(gun), tarih };
}

router.get('/', (req, res) => {
  const bugun = yerelGun();
  const params = [req.user.sube_id];
  let kosul = '';
  if (req.query.durum === 'acik') kosul = " AND c.durum = 'portfoyde'";
  else if (DURUMLAR.includes(req.query.durum)) {
    kosul = ' AND c.durum = ?';
    params.push(req.query.durum);
  }
  if (['alinan', 'verilen'].includes(req.query.yon)) {
    kosul += ' AND c.yon = ?';
    params.push(req.query.yon);
  }
  const belgeler = db
    .prepare(
      `SELECT c.*, u.ad_soyad AS kaydeden FROM cek_senetler c
       LEFT JOIN kullanicilar u ON u.id = c.kullanici_id
       WHERE c.sube_id = ?${kosul}
       ORDER BY c.durum <> 'portfoyde', c.vade_tarihi, c.id LIMIT 1000`
    )
    .all(...params)
    .map((b) => ({ ...b, kalan_gun: gunFarki(b.vade_tarihi, bugun) }));

  const acik = db.prepare("SELECT yon, tutar, vade_tarihi FROM cek_senetler WHERE sube_id = ? AND durum = 'portfoyde'").all(req.user.sube_id);
  const ozet = {};
  for (const yon of ['alinan', 'verilen']) {
    const l = acik.filter((b) => b.yon === yon);
    ozet[yon] = {
      adet: l.length,
      toplam: yuvarla(l.reduce((t, b) => t + b.tutar, 0)),
      vadesi_gecen: yuvarla(l.filter((b) => b.vade_tarihi < bugun).reduce((t, b) => t + b.tutar, 0)),
      yedi_gun: yuvarla(l.filter((b) => b.vade_tarihi >= bugun && gunFarki(b.vade_tarihi, bugun) <= 7).reduce((t, b) => t + b.tutar, 0)),
      ortalama_vade: ortalamaVade(l, bugun)
    };
  }
  res.json({ belgeler: CH.hesapBilgisi(req.user.sube_id, belgeler), ozet });
});

const { kilitliyseReddet } = require('../donemKilidi');
const { kopuklariCoz } = require('../bankaMutabakat');

const belgeOku = (id, subeId) => db.prepare(`SELECT *, ${sqlYerelGun('olusturma')} AS kayit_gunu FROM cek_senetler WHERE id = ? AND sube_id = ?`).get(id, subeId);
const belgeYaniti = (id) => db.prepare('SELECT * FROM cek_senetler WHERE id = ?').get(id);

// Belge ve hesap satırları tek işlemde yazılır; hesap engeli (CekHatasi) belgeyi de geri alır ve nedenini döner
function islem(res, yaz) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const sonuc = yaz();
    db.exec('COMMIT');
    return sonuc;
  } catch (err) {
    db.exec('ROLLBACK');
    if (!(err instanceof CH.CekHatasi)) throw err;
    res.status(err.status).json(err.govde);
    return null;
  }
}

router.post('/', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const b = req.body;
  const tutar = typeof b.tutar === 'number' || (typeof b.tutar === 'string' && b.tutar.trim() !== '') ? Number(b.tutar) : NaN;
  if (!['cek', 'senet'].includes(b.tur)) return res.status(400).json({ error: 'Tür çek veya senet olmalı' });
  if (!['alinan', 'verilen'].includes(b.yon)) return res.status(400).json({ error: 'Yön alınan veya verilen olmalı' });
  if (typeof b.taraf !== 'string') return res.status(400).json({ error: 'Kimden alındığı / kime verildiği zorunlu' });
  const taraf = b.taraf.trim().slice(0, 200);
  if (!taraf) return res.status(400).json({ error: 'Kimden alındığı / kime verildiği zorunlu' });
  if (!Number.isFinite(tutar) || !(yuvarla(tutar) > 0) || tutar > 1e9) return res.status(400).json({ error: 'Tutar geçersiz' });
  if (typeof b.vade_tarihi !== 'string' || !gecerliGun(b.vade_tarihi)) return res.status(400).json({ error: 'Vade tarihi geçersiz' });
  if (b.duzenleme_tarihi !== undefined && b.duzenleme_tarihi !== null && b.duzenleme_tarihi !== '') {
    if (typeof b.duzenleme_tarihi !== 'string' || !gecerliGun(b.duzenleme_tarihi)) {
      return res.status(400).json({ error: 'Düzenleme tarihi geçersiz' });
    }
  }
  const belgeNo = istegeBagliMetin(b.belge_no, 60);
  const banka = istegeBagliMetin(b.banka, 100);
  const aciklama = istegeBagliMetin(b.aciklama, 500);
  if (!belgeNo.gecerli || !banka.gecerli || !aciklama.gecerli) {
    return res.status(400).json({ error: 'Belge alanları geçersiz' });
  }
  if (kilitliyseReddet(res, b.duzenleme_tarihi || yerelGun())) return;
  let tedarikciId = null;
  if (b.tedarikci_id !== undefined && b.tedarikci_id !== null && b.tedarikci_id !== '') {
    tedarikciId = pozitifTamSayi(b.tedarikci_id);
    if (!tedarikciId) return res.status(400).json({ error: 'Tedarikçi geçersiz' });
    if (!db.prepare('SELECT 1 FROM tedarikciler WHERE id = ?').get(tedarikciId)) {
      return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
    }
  }
  let musteriId = null;
  if (b.musteri_id !== undefined && b.musteri_id !== null && b.musteri_id !== '') {
    musteriId = pozitifTamSayi(b.musteri_id);
    if (!musteriId) return res.status(400).json({ error: 'Müşteri geçersiz' });
    if (!db.prepare('SELECT 1 FROM musteriler WHERE id = ?').get(musteriId)) {
      return res.status(404).json({ error: 'Müşteri bulunamadı' });
    }
  }
  // Seçilen hesap: alınan belge müşterinin borcunu, verilen belge tedarikçiye borcu düşürür. Hesap seçilmezse yalnız liste kaydıdır
  const belge = islem(res, () => {
    const id = db
      .prepare(
        `INSERT INTO cek_senetler (sube_id, tur, yon, taraf, tedarikci_id, musteri_id, belge_no, banka, tutar,
           duzenleme_tarihi, vade_tarihi, aciklama, kullanici_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        req.user.sube_id, b.tur, b.yon, taraf, tedarikciId, musteriId,
        belgeNo.deger, banka.deger,
        yuvarla(tutar), b.duzenleme_tarihi || null, b.vade_tarihi,
        aciklama.deger, req.user.id
      ).lastInsertRowid;
    const yeni = belgeOku(id, req.user.sube_id);
    if (b.yon === 'alinan' && musteriId) CH.musteriyeIsle(yeni, musteriId, req.user.id, b.benzer_onay === true);
    if (b.yon === 'verilen' && tedarikciId) CH.tedarikciyeIsle(yeni, tedarikciId, req.user.id, b.benzer_onay === true);
    return belgeYaniti(id);
  });
  if (belge) res.status(201).json(belge);
});

// Hesap seçilmeden kaydedilmiş belgeyi sonradan tek tek hesaba işler (bugünün tarihiyle; eski kayıtlar kendiliğinden işlenmez)
router.post('/:id/hesaba-isle', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const belge = belgeOku(req.params.id, req.user.sube_id);
  if (!belge) return res.status(404).json({ error: 'Belge bulunamadı' });
  const [musteriId, tedarikciId] = ['musteri_id', 'tedarikci_id'].map((alan) => pozitifTamSayi(req.body[alan]));
  if (Boolean(musteriId) === Boolean(tedarikciId)) return res.status(400).json({ error: 'İşlenecek müşteriyi ya da tedarikçiyi seçin' });
  const sonuc = islem(res, () => {
    if (['karsiliksiz', 'iade'].includes(belge.durum)) {
      throw new CH.CekHatasi(409, 'Karşılıksız ya da iade edilmiş belge hesaba işlenmez; geçerliyse önce portföye alın.', { kod: 'durum' });
    }
    if (musteriId ? belge.yon !== 'alinan' : belge.yon !== 'verilen' && belge.durum !== 'ciro_edildi') {
      throw new CH.CekHatasi(400, 'Alınan belge müşteriye, verilen ya da ciro edilen belge tedarikçiye işlenir');
    }
    const onay = req.body.benzer_onay === true;
    if (musteriId) {
      CH.musteriyeIsle(belge, musteriId, req.user.id, onay);
      db.prepare('UPDATE cek_senetler SET musteri_id = ? WHERE id = ?').run(musteriId, belge.id);
    } else {
      CH.tedarikciyeIsle(belge, tedarikciId, req.user.id, onay);
      if (belge.yon === 'verilen') db.prepare('UPDATE cek_senetler SET tedarikci_id = ? WHERE id = ?').run(tedarikciId, belge.id);
    }
    return belgeYaniti(belge.id);
  });
  if (sonuc) res.status(201).json(sonuc);
});

// Durum degisikligi: alinan belge tahsil/ciro/karsiliksiz/iade, verilen belge odendi/iade
router.put('/:id/durum', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const belge = belgeOku(req.params.id, req.user.sube_id);
  if (!belge) return res.status(404).json({ error: 'Belge bulunamadı' });
  const durum = req.body.durum;
  const izinli = belge.yon === 'alinan'
    ? ['portfoyde', 'tahsil_edildi', 'ciro_edildi', 'karsiliksiz', 'iade']
    : ['portfoyde', 'odendi', 'karsiliksiz', 'iade'];
  if (!izinli.includes(durum)) return res.status(400).json({ error: 'Bu belge için geçersiz durum' });
  const aciklama = istegeBagliMetin(req.body.aciklama, 500);
  if (!aciklama.gecerli) return res.status(400).json({ error: 'Açıklama geçersiz' });
  // Ciroda tedarikçi seçilirse ona borcumuz belge tutarı kadar düşer
  const ciroSecili = req.body.tedarikci_id !== undefined && req.body.tedarikci_id !== null && req.body.tedarikci_id !== '';
  const ciroId = ciroSecili ? pozitifTamSayi(req.body.tedarikci_id) : null;
  if (ciroSecili && (!ciroId || durum !== 'ciro_edildi')) return res.status(400).json({ error: 'Tedarikçi yalnız ciro edilirken seçilir' });
  if (durum === belge.durum) return res.json(belgeYaniti(belge.id));
  // Ciro edilen belge sonradan karşılıksız çıkabilir: bu geri alma değil yeni olaydır, bugüne yazılır
  const cirodanKarsiliksiz = belge.durum === 'ciro_edildi' && durum === 'karsiliksiz';
  if (belge.durum !== 'portfoyde' && durum !== 'portfoyde' && !cirodanKarsiliksiz) {
    return res.status(409).json({ error: 'Yeni işlem için belgeyi önce portföye alın' });
  }
  // Kilitli dönemde yapılmış işlem geri alınamaz
  if (!cirodanKarsiliksiz && kilitliyseReddet(res, belge.durum_tarihi)) return;
  // Portföye geri alınırken tahsil/ödeme tarihi silinmeden önce açıklamaya yazılır
  let yeniAciklama = aciklama.deger;
  if (durum === 'portfoyde' && belge.durum_tarihi) {
    const iz = `Geri alındı: ${DURUM_ADI[belge.durum]} (${belge.durum_tarihi.split('-').reverse().join('.')})`;
    const eski = aciklama.deger ?? belge.aciklama;
    yeniAciklama = eski ? `${eski.slice(0, 499 - iz.length)}\n${iz}` : iz;
  }
  const sonuc = islem(res, () => {
    const r = db.prepare(
      `UPDATE cek_senetler SET durum = ?, durum_tarihi = ?, aciklama = COALESCE(?, aciklama) WHERE id = ? AND durum = ?`
    ).run(durum, durum === 'portfoyde' ? null : yerelGun(), yeniAciklama, belge.id, belge.durum);
    if (!r.changes) throw new CH.CekHatasi(409, 'Belgenin durumu değişti; listeyi yenileyin');
    CH.durumaGoreIsle(belge, durum, { ciroId, benzerOnay: req.body.benzer_onay === true, kullaniciId: req.user.id });
    kopuklariCoz(belge.sube_id, durum === 'portfoyde' ? ['cek_senet', belge.id] : []);
    return belgeYaniti(belge.id);
  });
  if (sonuc) res.json(sonuc);
});

router.delete('/:id', (req, res) => {
  if (req.user.rol !== 'admin') return res.status(403).json({ error: 'Silmek için yönetici yetkisi gerekir' });
  const belge = db.prepare('SELECT duzenleme_tarihi, olusturma, durum_tarihi FROM cek_senetler WHERE id = ? AND sube_id = ?').get(req.params.id, req.user.sube_id);
  if (belge && kilitliyseReddet(res, belge.duzenleme_tarihi || belge.olusturma, belge.durum_tarihi)) return;
  if (belge && CH.hesabaIslenmisMi(req.params.id)) {
    return res.status(409).json({ error: 'Bu çek/senet hesaba işlenmiş; silinemez. Yanlış girildiyse "İade" seçin: hesap ters kayıtla düzelir. Sonra doğrusunu yeniden girin.', kod: 'hesaba_islenmis' });
  }
  let r;
  db.exec('BEGIN IMMEDIATE');
  try {
    r = db.prepare('DELETE FROM cek_senetler WHERE id = ? AND sube_id = ?').run(req.params.id, req.user.sube_id);
    kopuklariCoz(req.user.sube_id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  if (!r.changes) return res.status(404).json({ error: 'Belge bulunamadı' });
  res.json({ ok: true });
});

module.exports = router;
module.exports.ortalamaVade = ortalamaVade;
