const express = require('express');
const R = require('../aylikRapor');
const { smtpYapilandirilmisMi } = require('../bildirim');
const agirIs = require('../agirIs');
const { ayDegisimi } = require('../alisDegisim');
const AR = require('../alisRaporu');
const { yerelGun } = require('../zaman');

const router = express.Router();
const durum = (sube) => ({
  ...R.ayarGetir(sube), son_gonderim: R.sonGonderim(sube), onceki_ay: R.oncekiAy(), smtp: smtpYapilandirilmisMi()
});

router.get('/ayar', (req, res) => res.json(durum(req.user.sube_id)));

router.put('/ayar', (req, res) => {
  const { saat, aktif } = req.body;
  const adres = typeof req.body.adres === 'string' ? req.body.adres.trim() : '';
  if (typeof aktif !== 'boolean' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(saat || '') ||
      ((adres || aktif) && (adres.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(adres)))) {
    return res.status(400).json({ error: 'E-posta adresini, gönderim saatini ve otomatik gönderim ayarını kontrol edin.' });
  }
  R.ayarKaydet(req.user.sube_id, { adres, saat, aktif });
  res.json(durum(req.user.sube_id));
});

// Paket 12 pilotu: rapor verisi ve PDF salt okunur işçide tek anlık görüntüden üretilir; kasa beklemez.
async function pdf(_baglanti, { subeId, ay }) {
  const parcalar = [];
  for await (const parca of R.pdfRapor(R.raporVerisi(subeId, ay))) parcalar.push(parca);
  return Buffer.concat(parcalar);
}

// İstemci vazgeçerse sıradaki iş düşer, çalışan işçi sonlandırılır. Vazgeçilmişse undefined döner.
async function agirCalistir(res, isAdi, veri) {
  const iptal = new AbortController();
  const kapandi = () => { if (!res.writableEnded) iptal.abort(); };
  res.once('close', kapandi);
  let sonuc;
  try {
    sonuc = await agirIs.calistir(isAdi, veri, { signal: iptal.signal });
  } catch (err) {
    if (iptal.signal.aborted && err.code === 'ABORT_ERR') return undefined;
    throw err;
  } finally {
    res.off('close', kapandi);
  }
  return iptal.signal.aborted ? undefined : sonuc;
}

const ayGecerli = (ay) => typeof ay === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(ay) && ay >= '2000-01';

router.get('/pdf', async (req, res) => {
  const ay = req.query.ay || R.oncekiAy();
  if (!ayGecerli(ay) || ay >= R.oAy()) {
    return res.status(400).json({ error: 'Tamamlanmış bir ay seçin (YYYY-AA).' });
  }
  const govde = await agirCalistir(res, 'aylikRaporPdf', { subeId: req.user.sube_id, ay });
  if (govde === undefined) return;
  res.set('Cache-Control', 'no-store').attachment(`eczam-yonetici-raporu-${ay}.pdf`).type('application/pdf').send(govde);
});

// Fatura paketi 12: iki ayın kesinleşmiş net alış farkı ve nedenleri (şartname 24). Varsayılan son tamamlanmış ay.
async function harcamaDegisimi(_baglanti, { subeId, ay, onceki }) {
  return ayDegisimi(subeId, ay, onceki);
}

router.get('/harcama-degisimi', async (req, res) => {
  const ay = req.query.ay || R.oncekiAy();
  const onceki = req.query.onceki || undefined;
  if (!ayGecerli(ay) || ay > R.oAy() || (onceki !== undefined && (!ayGecerli(onceki) || onceki >= ay))) {
    return res.status(400).json({ error: 'Ayı YYYY-AA biçiminde seçin; önceki ay seçilen aydan önce olmalı.' });
  }
  const sonuc = await agirCalistir(res, 'harcamaDegisimi', { subeId: req.user.sube_id, ay, onceki });
  if (sonuc === undefined) return;
  if (sonuc.hata) return res.status(400).json({ error: sonuc.hata });
  res.set('Cache-Control', 'no-store').json({ ...sonuc, ay_tamamlanmadi: ay === R.oAy() });
});

// Fatura paketi 14: Ay Sonu Alış Özeti (şartname 22, 23, 35). Süren dönem canlı hesaplanır; kapanmış ayın
// arşivlenmiş sürümü döner. canli=1 ile kapanmış ay yeniden hesaplanır ve arşivle farkı gösterilir (yazmaz).
// Rota yalnız yöneticiye açıktır (app.js); veriler her zaman oturumdaki şubeden okunur.
const surumGecerli = (s) => /^[1-9]\d{0,5}$/.test(String(s));

router.get('/alis', async (req, res) => {
  const sube = req.user.sube_id;
  const bugun = yerelGun();
  const donem = AR.donemCoz(req.query, bugun);
  if (donem.hata) return res.status(400).json({ error: donem.hata });
  const kapali = Boolean(donem.ay) && donem.ay < R.oAy();
  const arsiv = kapali ? AR.sonSurum(sube, donem.ay) : null;
  res.set('Cache-Control', 'no-store');
  if (arsiv && req.query.canli !== '1') {
    return res.json({ kaynak: 'arsiv', donem, surum: arsiv.meta, bekleyen_guncelleme: AR.kuyruktaMi(sube, donem.ay), rapor: arsiv.veri });
  }
  const rapor = await agirCalistir(res, 'alisRaporu', { subeId: sube, ...donem, bugun: kapali ? donem.bit : bugun });
  if (rapor === undefined) return;
  res.json({ kaynak: 'canli', donem, surum: arsiv ? arsiv.meta : null, arsiv_bekleniyor: kapali && !arsiv,
    arsivle_fark: arsiv ? AR.farkHesapla(arsiv.veri, rapor) : null, rapor });
});

router.get('/alis/arsiv', (req, res) => {
  res.set('Cache-Control', 'no-store').json(AR.arsivListesi(req.user.sube_id));
});

router.get('/alis/arsiv/:ay', (req, res) => {
  if (!ayGecerli(req.params.ay)) return res.status(400).json({ error: 'Ayı YYYY-AA biçiminde seçin.' });
  const surumler = AR.surumleriListele(req.user.sube_id, req.params.ay);
  if (!surumler.length) return res.status(404).json({ error: 'Bu ay için arşivlenmiş rapor yok.' });
  res.set('Cache-Control', 'no-store').json({ ay: req.params.ay, bekleyen_guncelleme: AR.kuyruktaMi(req.user.sube_id, req.params.ay), surumler });
});

router.get('/alis/arsiv/:ay/:surum', (req, res) => {
  if (!ayGecerli(req.params.ay) || !surumGecerli(req.params.surum)) return res.status(400).json({ error: 'Ay ya da sürüm geçersiz.' });
  const s = AR.surumGetir(req.user.sube_id, req.params.ay, Number(req.params.surum));
  if (!s) return res.status(404).json({ error: 'Rapor sürümü bulunamadı.' });
  res.set('Cache-Control', 'no-store').json({ surum: s.meta, rapor: s.veri });
});

// Düzeltme nedeniyle yeniden hesap. Veri değişmediyse yeni sürüm açılmaz, eski sürüm olduğu gibi kalır.
router.post('/alis/arsiv/:ay/yeniden-hesapla', async (req, res) => {
  const ay = req.params.ay;
  const aciklama = typeof req.body?.aciklama === 'string' ? req.body.aciklama.trim() : '';
  if (!ayGecerli(ay) || ay >= R.oAy()) return res.status(400).json({ error: 'Tamamlanmış bir ay seçin (YYYY-AA).' });
  if (aciklama.length < 3 || aciklama.length > 500) return res.status(400).json({ error: 'Düzeltme nedenini yazın (3-500 karakter).' });
  const sonuc = await AR.elleYenidenHesapla(req.user.sube_id, ay, { kullaniciId: req.user.id, aciklama });
  if (sonuc.durum === 'bayat') return res.status(409).json({ error: 'Hesap sırasında veri değişti. Birazdan yeniden deneyin.' });
  const son = AR.sonSurum(req.user.sube_id, ay);
  res.status(sonuc.durum === 'yeni' ? 201 : 200).json({ yeni_surum: sonuc.durum === 'yeni', surum: son?.meta ?? null });
});

module.exports = router;
module.exports.agirIsler = { pdf, harcamaDegisimi };
