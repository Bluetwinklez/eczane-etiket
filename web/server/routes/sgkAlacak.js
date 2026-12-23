// SGK alacakları: fatura, kesinti ve ödeme takibi; Medula sayfasından ön izlemeli aktarma.
const express = require('express');
const { db } = require('../db');
const { requireRole } = require('../auth');
const { subeErisimi } = require('../subeErisim');
const { yerelGun, gecerliGun } = require('../zaman');
const { sendCsv, sendPdf } = require('../export');
const S = require('../sgkAlacak');
const R = require('../sgkAlacakRapor');

const router = express.Router();
const para = (k) => (k === null || k === undefined ? null : k / 100);

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const sube = req.query.sube_id === undefined ? req.user.sube_id : Number(req.query.sube_id);
  if (!Number.isSafeInteger(sube) || sube < 1 || !subeErisimi(req, { sube_id: sube }) || !db.prepare('SELECT 1 FROM subeler WHERE id = ?').get(sube)) {
    return res.status(404).json({ error: 'Şube bulunamadı' });
  }
  req.sgkSube = sube;
  next();
});
// Defterin kendi hataları kullanıcıya açık metinle döner; diğerleri genel hata yakalayıcıya gider
const sar = (is) => async (req, res, next) => {
  try {
    await is(req, res);
  } catch (err) {
    if (!err.sgkHata) return next(err);
    res.status(err.status).json({ error: err.message, ...err.ek });
  }
};
const donemOku = (req) => {
  if (!S.donemGecerli(req.params.donem) || req.params.donem > yerelGun().slice(0, 7)) throw S.hata(400, 'Geçerli bir dönem seçin');
  return req.params.donem;
};
function kesintiSuzgeci(q) {
  const s = {};
  for (const k of ['bas', 'bit']) if (q[k]) { if (!gecerliGun(q[k])) throw S.hata(400, 'Tarih geçersiz'); s[k] = q[k]; }
  if (q.tur) { if (!Object.hasOwn(S.KESINTI_TURLERI, q.tur)) throw S.hata(400, 'Kesinti türü geçersiz'); s.tur = q.tur; }
  if (q.grup) s.grup = String(q.grup);
  return s;
}
function farkSuzgeci(q) {
  const s = {};
  for (const k of ['bas', 'bit']) if (q[k]) { if (!S.donemGecerli(q[k])) throw S.hata(400, 'Dönem geçersiz'); s[k] = q[k]; }
  return s;
}

const ALAN_ADLARI = { ...Object.fromEntries(Object.entries(S.TUTAR_ALANLARI).map(([a, [, ad]]) => [a, ad])), donem: 'Dönem', grup: 'Grup', tur: 'Tür', dokum_no: 'Döküm / evrak no', efatura_no: 'e-Fatura no', fatura_tarihi: 'Fatura tarihi',
  teslim_tarihi: 'Teslim tarihi', beklenen_tarih: 'Beklenen ödeme günü', recete_sayisi: 'Reçete sayısı', indirim_kdv: 'İndirim KDV oranı', hizmet_kdv: 'Hizmet KDV oranı', notlar: 'Not', durum: 'Durum', itiraz: 'İtiraz',
  tutar_kurus: 'Kesinti tutarı', kabul_kurus: 'Kabul edilen', kalan_kurus: 'Kalan' };
router.get('/', sar((req, res) => {
  const liste = S.faturalar(req.sgkSube);
  res.json({
    ayar: S.ayarGetir(req.sgkSube), turler: S.TURLER, durumlar: S.DURUMLAR, alan_adlari: ALAN_ADLARI, kesinti_turleri: S.KESINTI_TURLERI, bugun: yerelGun(),
    ozet: R.ozet(req.sgkSube, liste), yaslandirma: R.yaslandirma(liste), donemler: R.donemTablosu(liste)
  });
}));
router.get('/ozet', sar((req, res) => res.json(R.ozet(req.sgkSube))));
router.put('/ayar', requireRole('admin'), sar((req, res) => res.json(S.ayarKaydet(req.sgkSube, req.body))));
router.get('/takvim', sar((req, res) => res.json(R.takvim(S.faturalar(req.sgkSube)))));
router.get('/kesinti-raporu', sar((req, res) => res.json(R.kesintiRaporu(req.sgkSube, kesintiSuzgeci(req.query)))));
router.get('/fark-raporu', sar((req, res) => res.json(R.farkRaporu(req.sgkSube, farkSuzgeci(req.query)))));
router.get('/dokum/:donem', sar((req, res) => res.json(R.dokum(req.sgkSube, donemOku(req)))));
router.get('/receteler/:donem', sar((req, res) => res.json(R.receteKarsilastir(req.sgkSube, donemOku(req), req.query.grup ? String(req.query.grup) : null))));
router.put('/receteler/:donem/grup', sar((req, res) => res.json(R.receteGrubuSec(req.sgkSube, req.user.id, donemOku(req), req.body))));
router.get('/taslak/:donem', sar((req, res) => res.json(R.taslakOnizle(req.sgkSube, donemOku(req)))));
router.post('/taslak/:donem', sar((req, res) => res.status(201).json(R.taslakOlustur(req.sgkSube, req.user.id, donemOku(req)))));

// ---- Medula'dan aktar: ön izleme yazmaz, aktarma yalnız ön izlemede görülen satırları yazar ----
router.post('/oku', sar(async (req, res) => res.json(await require('../sgkAktarim').onizle(req))));
router.post('/rapor', sar(async (req, res) => res.json(await require('../sgkAktarim').rapor(req))));
router.delete('/esleme/:imza', sar((req, res) => res.json(require('../sgkAktarim').eslemeSil(req.sgkSube, req.params.imza))));
router.post('/aktar', sar(async (req, res) => res.status(201).json(await require('../sgkAktarim').aktar(req))));

// ---- Faturalar ----
router.post('/faturalar', sar((req, res) => res.status(201).json(S.detay(req.sgkSube, S.faturaEkle(req.sgkSube, req.user.id, req.body)))));
router.get('/faturalar/:id', sar((req, res) => res.json(S.detay(req.sgkSube, req.params.id))));
router.put('/faturalar/:id', sar((req, res) => res.json(S.detay(req.sgkSube, S.faturaDuzelt(req.sgkSube, req.user.id, req.params.id, req.body)))));
router.post('/faturalar/:id/durum', sar((req, res) => res.json(S.detay(req.sgkSube, S.durumDegistir(req.sgkSube, req.user.id, req.params.id, req.body)))));

// ---- Kesintiler ----
router.post('/faturalar/:id/kesintiler', sar((req, res) => {
  S.kesintiEkle(req.sgkSube, req.user.id, req.params.id, req.body);
  res.status(201).json(S.detay(req.sgkSube, req.params.id));
}));
router.post('/kesintiler/:id/geri-al', sar((req, res) => res.json(S.detay(req.sgkSube, S.kesintiTers(req.sgkSube, req.user.id, req.params.id, req.body).fatura_id))));
router.put('/kesintiler/:id/itiraz', sar((req, res) => {
  const id = S.itirazYaz(req.sgkSube, req.user.id, req.params.id, req.body);
  res.json(S.detay(req.sgkSube, db.prepare('SELECT fatura_id FROM sgk_kesintileri WHERE id = ?').get(id).fatura_id));
}));

// ---- Ödemeler ----
router.get('/odemeler', sar((req, res) => res.json(S.odemeler(req.sgkSube).slice(0, 500))));
router.post('/odemeler', sar((req, res) => {
  const { id, tekrar } = S.odemeEkle(req.sgkSube, req.user.id, req.body);
  res.status(tekrar ? 200 : 201).json(S.odemeGetir(req.sgkSube, id));
}));
router.post('/odemeler/:id/dagit', sar((req, res) => res.json(S.odemeGetir(req.sgkSube, S.odemeDagit(req.sgkSube, req.params.id, req.body)))));
router.post('/odemeler/:id/geri-al', sar((req, res) => res.json(S.odemeGetir(req.sgkSube, S.odemeTers(req.sgkSube, req.user.id, req.params.id, req.body)))));

// ---- Banka mutabakatından SGK ödemesi ----
router.get('/banka/:id', sar((req, res) => res.json(S.bankaOnerisi(req.sgkSube, req.params.id))));
router.post('/banka/:id', sar((req, res) => res.status(201).json(S.odemeGetir(req.sgkSube, S.bankadanOdeme(req.sgkSube, req.user.id, req.params.id, req.body)))));

// ---- Çıktılar (PDF, CSV, Excel) ----
const T = (alan, baslik) => ({ alan, baslik, para: true });
const K = (alan, baslik) => ({ alan, baslik });
const CIKTILAR = {
  alacaklar: { baslik: 'SGK Alacakları', kolonlar: [K('donem', 'Dönem'), K('grup_adi', 'Grup'), K('tur_adi', 'Tür'), K('dokum_no', 'Döküm no'), T('odenecek_kurus', 'Kesilen (TL)'), T('etkin_kesinti_kurus', 'Kesinti (TL)'), T('odenen_kurus', 'Ödenen (TL)'), T('kalan_kurus', 'Kalan (TL)'), K('beklenen_gun', 'Beklenen gün'), K('durum_adi', 'Durum')],
    satirlar: (sube) => S.faturalar(sube) },
  kesintiler: { baslik: 'SGK Kesintileri', kolonlar: [K('tarih', 'Tarih'), K('donem', 'Dönem'), K('grup_adi', 'Grup'), K('dokum_no', 'Döküm no'), K('tur_adi', 'Tür'), K('neden', 'Neden'), K('recete_no', 'Reçete no'), T('tutar_kurus', 'Kesinti (TL)'), T('iade_kurus', 'Geri ödenen (TL)'), T('etkin_kurus', 'Net (TL)'), K('durum_metni', 'İtiraz')],
    satirlar: (sube, q) => R.kesintiRaporu(sube, kesintiSuzgeci(q)).satirlar.map((k) => ({ ...k, durum_metni: ITIRAZ[k.durum_kodu] })) },
  fark: { baslik: 'SGK Beklenen - Ödenen Farkı', kolonlar: [K('donem', 'Dönem'), K('grup_adi', 'Grup'), K('dokum_no', 'Döküm no'), T('beklenen_kurus', 'Beklenen (TL)'), T('odenen_kurus', 'Ödenen (TL)'), T('fark_kurus', 'Fark (TL)'), T('kesinti_kurus', 'Kesinti (TL)'), T('iade_bekleyen_kurus', 'Geri ödenmesi beklenen (TL)'), T('bekleyen_kurus', 'Ödemesi beklenen (TL)'), T('aciklanamayan_kurus', 'Açıklanamayan (TL)')],
    satirlar: (sube, q) => R.farkRaporu(sube, farkSuzgeci(q)).satirlar },
  takvim: { baslik: 'SGK Ödeme Takvimi', kolonlar: [K('beklenen_gun', 'Beklenen gün'), K('donem', 'Dönem'), K('grup_adi', 'Grup'), K('tur_adi', 'Tür'), K('dokum_no', 'Döküm no'), T('acik_kurus', 'Açık tutar (TL)'), K('gecikme_gun', 'Geciken gün')],
    satirlar: (sube) => S.faturalar(sube).filter((f) => f.acik_kurus !== 0).sort((a, b) => (a.beklenen_gun || '9').localeCompare(b.beklenen_gun || '9')) }
};
const ITIRAZ = { yok: 'İtiraz edilmedi', edildi: 'İtiraz edildi', kabul: 'Kabul edildi', ret: 'Reddedildi', iade_edildi: 'Geri ödendi', kismen_iade: 'Kısmen geri ödendi' };

router.get('/cikti/:ad', sar((req, res) => {
  const c = Object.hasOwn(CIKTILAR, req.params.ad) ? CIKTILAR[req.params.ad] : null;
  if (!c) throw S.hata(404, 'Çıktı bulunamadı');
  const { format } = req.query;
  if (!['csv', 'pdf', 'xlsx'].includes(format)) throw S.hata(400, 'Çıktı biçimi PDF, CSV ya da Excel olmalı');
  const ham = c.satirlar(req.sgkSube, req.query);
  const satirlar = ham.map((r) => Object.fromEntries(c.kolonlar.map((k) => [k.alan, k.para ? para(r[k.alan]) : r[k.alan] ?? ''])));
  satirlar.push({ [c.kolonlar[0].alan]: 'Toplam', ...Object.fromEntries(c.kolonlar.filter((k) => k.para).map((k) => [k.alan, para(ham.reduce((t, r) => t + (r[k.alan] || 0), 0))])) });
  const ad = `sgk-${req.params.ad}-${yerelGun()}`;
  if (format === 'csv') return sendCsv(res, ad + '.csv', satirlar, c.kolonlar);
  if (format === 'pdf') {
    const tl = (n) => (n === null || n === undefined ? '' : n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    return sendPdf(res, ad + '.pdf', c.baslik, satirlar.map((r) => ({ ...r, ...Object.fromEntries(c.kolonlar.filter((k) => k.para).map((k) => [k.alan, tl(r[k.alan])])) })), c.kolonlar);
  }
  const { xlsxYaz } = require('../xlsxYaz');
  const govde = xlsxYaz([{ ad: c.baslik.slice(0, 30), satirlar: [c.kolonlar.map((k) => k.baslik), ...satirlar.map((r) => c.kolonlar.map((k) => r[k.alan] ?? ''))], genislikler: c.kolonlar.map((k) => (k.para ? 16 : 14)) }]);
  res.attachment(ad + '.xlsx').type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(govde);
}));

module.exports = router;
module.exports.sar = sar;
