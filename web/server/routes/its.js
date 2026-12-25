// Karekod hareket defteri, ITS hazirlik dosyasi ve ITS stok listesi karsilastirma.
// Bu modul ITS/TITCK servislerine baglanmaz; eczacinin kendi ITS ekranindan aldigi
// veya girecegi bilgilerle sistem kayitlarini kiyaslamasina yardim eder.
const express = require('express');
const { db } = require('../db');
const { sendCsv, sendPdf } = require('../export');
const { sqlSaatFarki, yerelSimdi, yerelDamgaliSatir } = require('../zaman');
const { TIP_ADI, gtinAnahtar } = require('../its');
const { karekodCoz } = require('../karekod');

const { itsListesiCoz } = require('../itsStokKiyas');
const router = express.Router();
router.use('/sabah', require('./itsSabah'));
const TARIH = require('../zaman').GUN_DENETIMI;
const gunSql = `date(h.tarih, '${sqlSaatFarki()}')`;

function subeOku(req) {
  const q = Number(req.query.sube_id);
  return req.user.rol === 'admin' && Number.isInteger(q) && q > 0 ? q : req.user.sube_id;
}

function belgeAdi(h) {
  if (h.satis_id && h.tip === 'satis') return `Satış #${h.satis_id}`;
  if (h.iade_id) return `İade #${h.iade_id} (Satış #${h.satis_id})`;
  if (h.mal_kabul_id) return `Mal kabul #${h.mal_kabul_id}`;
  return '';
}

const KOLONLAR = [
  { baslik: 'Tarih', alan: 'tarih' },
  { baslik: 'İşlem', alan: 'islem' },
  { baslik: 'GTIN', alan: 'gtin' },
  { baslik: 'Seri no', alan: 'seri_no' },
  { baslik: 'Parti', alan: 'parti_no' },
  { baslik: 'SKT', alan: 'skt' },
  { baslik: 'Ürün', alan: 'ilac_adi' },
  { baslik: 'Belge', alan: 'belge' }
];

function hareketleriGetir(subeId, { bas, bit, tip, seri }) {
  let sql = `SELECT h.*, i.ad AS ilac_adi FROM karekod_hareketleri h LEFT JOIN ilaclar i ON i.id = h.ilac_id
             WHERE h.sube_id = ? AND ${gunSql} BETWEEN ? AND ?`;
  const params = [subeId, bas, bit];
  if (tip) {
    sql += ' AND h.tip = ?';
    params.push(tip);
  }
  if (seri) {
    sql += ' AND h.seri_no = ?';
    params.push(seri);
  }
  sql += ' ORDER BY h.id DESC LIMIT 5000';
  return db
    .prepare(sql)
    .all(...params)
    .map((h) => ({
      id: h.id,
      tarih: h.tarih.slice(0, 16).replace('T', ' '),
      tip: h.tip,
      islem: TIP_ADI[h.tip],
      gtin: h.gtin,
      seri_no: h.seri_no,
      parti_no: h.parti_no || '',
      skt: h.skt || '',
      ilac_adi: h.ilac_adi || '',
      belge: belgeAdi(h)
    }));
}

router.get('/hareketler', (req, res) => {
  const bugun = yerelSimdi().toISOString().slice(0, 10);
  const bas = req.query.baslangic || bugun.slice(0, 8) + '01';
  const bit = req.query.bitis || bugun;
  if (!TARIH.test(bas) || !TARIH.test(bit)) return res.status(400).json({ error: 'Tarihler YYYY-AA-GG biçiminde olmalı' });
  if (req.query.tip && !(typeof req.query.tip === 'string' && Object.hasOwn(TIP_ADI, req.query.tip))) return res.status(400).json({ error: 'Geçersiz işlem tipi' });
  const satirlar = hareketleriGetir(subeOku(req), { bas, bit, tip: req.query.tip, seri: req.query.seri_no });
  const ad = `its-hareket-defteri-${bas}_${bit}`;
  if (req.query.format === 'csv') return sendCsv(res, ad + '.csv', satirlar.map(yerelDamgaliSatir), KOLONLAR);
  if (req.query.format === 'pdf') return sendPdf(res, ad + '.pdf', `Karekod hareket defteri ${bas} – ${bit}`, satirlar.map(yerelDamgaliSatir), KOLONLAR);
  const sayim = { giris: 0, satis: 0, iade: 0 };
  for (const s of satirlar) sayim[s.tip] += 1;
  res.json({ baslangic: bas, bitis: bit, sayim, satirlar });
});

// Bir kutunun (seri no) tum gecmisi
router.get('/seri', (req, res) => {
  const k = karekodCoz(req.query.kod);
  const seriNo = k ? k.seri_no : String(req.query.seri_no || '');
  if (!seriNo) return res.status(400).json({ error: 'Karekod veya seri no girin' });
  const gtin = k ? gtinAnahtar(k.gtin) : req.query.gtin ? gtinAnahtar(req.query.gtin) : null;
  const satirlar = hareketleriGetir(subeOku(req), { bas: '2000-01-01', bit: '2999-12-31', seri: seriNo }).filter(
    (s) => !gtin || gtinAnahtar(s.gtin) === gtin
  );
  res.json({ seri_no: seriNo, durum: satirlar.length ? satirlar[0].tip : null, satirlar });
});

// ---- ITS stok listesi ile sistem stogunu karsilastirma ----
router.post('/karsilastir', async (req, res) => {
  const cozum = itsListesiCoz(req.body.metin);
  if (cozum.hata) return res.status(400).json({ error: cozum.hata });
  res.json(await require('../agirIs').calistir('itsStokKiyas', { subeId: subeOku(req), toplam: [...cozum.toplam], gecersiz: cozum.gecersiz }));
});

module.exports = router;
module.exports.itsListesiCoz = itsListesiCoz;
