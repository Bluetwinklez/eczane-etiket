// Stok Analizi: cok satan / satmayan / bitecek / yavas giden urunler, SKT riski ve Excel.
const express = require('express');
const { stokAnalizi, DONEMLER } = require('../stokAnalizi');
const { xlsxYaz } = require('../xlsxYaz');
const { yerelGun } = require('../zaman');

const router = express.Router();

function donem(req) {
  if (req.query.gun !== undefined && typeof req.query.gun !== 'string') return null;
  const g = Number(req.query.gun ?? 30);
  return DONEMLER.includes(g) ? g : null;
}

const ETIKET_ADI = {
  cok_satan: 'Çok satan', satmayan: 'Satmayan', bitecek: 'Bitecek', tukendi: 'Tükendi', yavas: 'Yavaş gidiyor',
  skt_riskli: 'SKT riski', miadi_gecmis: 'Miadı geçmiş', yukselen: 'Satışı artıyor', dusen: 'Satışı düşüyor'
};

router.get('/', (req, res) => {
  const gun = donem(req);
  if (!gun) return res.status(400).json({ error: `Dönem ${DONEMLER.join(', ')} günden biri olmalı` });
  res.json({ ...stokAnalizi(req.user.sube_id, gun, yerelGun()), donemler: DONEMLER, etiket_adlari: ETIKET_ADI });
});

router.get('/excel', (req, res) => {
  const gun = donem(req);
  if (!gun) return res.status(400).json({ error: `Dönem ${DONEMLER.join(', ')} günden biri olmalı` });
  const v = stokAnalizi(req.user.sube_id, gun, yerelGun());
  const urun = [[
    'Ürün', 'Barkod', 'Kategori', 'Durum', 'ABC', 'Stok', 'Stok değeri (alış)', `Son ${gun} gün satış`, `Önceki ${gun} gün`, 'Değişim %',
    'Ciro', 'Brüt kâr', 'Günlük satış', 'Kaç gün yeter', 'Son satış', 'En yakın SKT', 'SKT riski (adet)', 'SKT riski (TL)'
  ]];
  for (const u of v.urunler) {
    urun.push([u.ad, u.barkod, u.kategori, u.etiketler.map((e) => ETIKET_ADI[e]).join(', '), u.abc, u.stok, u.stok_degeri, u.adet, u.onceki_adet, u.degisim,
      u.ciro, u.kar, u.gunluk, u.yetecek_gun, u.son_satis, u.en_yakin_skt, u.skt_risk_adet, u.skt_risk_deger]);
  }
  const skt = [['Ürün', 'Parti', 'SKT', 'Kalan gün', 'Miktar', 'Satış hızıyla satılır', 'Riskli adet', 'Riskli tutar (alış)', 'Öneri'],
    ...v.skt.map((p) => [p.ad, p.parti_no, p.skt, p.kalan_gun, p.miktar, p.satilabilir, p.risk, p.risk_deger, p.oneri])];
  const o = v.ozet;
  const ozet = [['Gösterge', 'Değer'], ['Dönem (gün)', gun], ['Ürün', o.urun], ['Stok değeri (alış)', o.stok_degeri], ['Ciro', o.ciro], ['Brüt kâr', o.kar],
    ['Çok satan', o.cok_satan], ['Satmayan', o.satmayan], ['Satmayan stok değeri', o.satmayan_deger], ['Bitecek / tükenen', o.bitecek],
    ['Yavaş giden', o.yavas], ['SKT riskli ürün', o.skt_riskli], ['SKT riskli tutar', o.skt_risk_deger], ['Miadı geçmiş ürün', o.miadi_gecmis],
    ['İlk 10 ürünün ciro payı (%)', o.ilk10_pay], ['Not', 'Tahminler geçmiş satış hızına dayanır; kesin değildir.']];
  res.set('Content-Disposition', `attachment; filename="stok-analizi-${gun}-gun-${yerelGun()}.xlsx"`);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(
    xlsxYaz([
      { ad: 'Özet', satirlar: ozet, genislikler: [30, 18] },
      { ad: 'Ürünler', satirlar: urun, genislikler: [36, 15, 16, 28, 5, 8, 14, 12, 12, 9, 12, 12, 10, 10, 12, 12, 10, 12] },
      { ad: 'SKT', satirlar: skt, genislikler: [36, 14, 12, 9, 8, 12, 10, 14, 60] }
    ])
  );
});

module.exports = router;
