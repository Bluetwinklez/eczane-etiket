const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const faturaOku = require('../server/faturaOku');

describe('faturaOku.kontrolEt kuruş farkı kontrolleri', () => {
  it('iki satırda net toplam 100,00 ile başlık 100,01 arasındaki yuvarlama farkı uyarı vermez', () => {
    const uyarilar = faturaOku.kontrolEt({
      baslik: {
        fatura_no: 'SYN-2026-001',
        tarih: '2026-04-01',
        kdv_haric: 100.01,
        toplam: 110.00
      },
      kalemler: [
        { urun_adi: 'Sentetik Ürün A', miktar: 2, birim_fiyat: 30, iskonto_orani: 0, kdv_tutari: 6, tutar: 60 },
        { urun_adi: 'Sentetik Ürün B', miktar: 4, birim_fiyat: 10, iskonto_orani: 0, kdv_tutari: 4, tutar: 40 }
      ]
    });

    assert.equal(uyarilar.some((u) => u.includes('KDV hariç toplamı')), false);
    assert.equal(uyarilar.some((u) => u.includes('ödenecek tutardan')), false);
  });

  it('net+KDV toplamı 110,00 ile başlık toplamı 110,01 arasında ödenecek tutar uyarısında 0,01 TL yazar', () => {
    const uyarilar = faturaOku.kontrolEt({
      baslik: {
        fatura_no: 'SYN-2026-002',
        tarih: '2026-04-01',
        kdv_haric: 100.00,
        toplam: 110.01
      },
      kalemler: [
        { urun_adi: 'Sentetik Ürün C', miktar: 1, birim_fiyat: 100, iskonto_orani: 0, kdv_tutari: 10, tutar: 100 }
      ]
    });

    const toplamUyari = uyarilar.find((u) => u.includes('ödenecek tutardan'));
    assert.ok(toplamUyari, 'Ödenecek tutar uyarısı üretilmeli');
    assert.match(toplamUyari, /0,01\s*TL/i);
    assert.equal(uyarilar.some((u) => u.includes('KDV hariç toplamı')), false);
  });

  it('0,10+0,20 eşit başlıkta veya ilgili başlık toplamı yoksa yanlış toplam uyarısı üretmez', () => {
    const kalemler = [
      { urun_adi: 'Sentetik Kalem 1', miktar: 1, birim_fiyat: 0.10, iskonto_orani: 0, kdv_tutari: 0.01, tutar: 0.10 },
      { urun_adi: 'Sentetik Kalem 2', miktar: 1, birim_fiyat: 0.20, iskonto_orani: 0, kdv_tutari: 0.02, tutar: 0.20 }
    ];

    const esitUyarilar = faturaOku.kontrolEt({
      baslik: {
        fatura_no: 'SYN-2026-003',
        tarih: '2026-04-01',
        kdv_haric: 0.30,
        toplam: 0.33
      },
      kalemler
    });

    assert.equal(
      esitUyarilar.some((u) => u.includes('KDV hariç toplamı') || u.includes('ödenecek tutardan')),
      false
    );

    const basliksizUyarilar = faturaOku.kontrolEt({
      baslik: {
        fatura_no: 'SYN-2026-004',
        tarih: '2026-04-01',
        kdv_haric: null,
        toplam: null
      },
      kalemler
    });

    assert.equal(
      basliksizUyarilar.some((u) => u.includes('KDV hariç toplamı') || u.includes('ödenecek tutardan')),
      false
    );
  });

  for (const adet of [2, 3, 5]) {
    for (const yon of [-1, 1]) {
      it(`${adet} satırda iki toplam için ${yon > 0 ? 'artı' : 'eksi'} yuvarlama sınırı kabul edilir, fazlası uyarılır`, () => {
        const kalemler = Array.from({ length: adet }, (_, i) => ({
          urun_adi: `Sentetik Kalem ${i + 1}`, miktar: 1, birim_fiyat: 10, tutar: 10, kdv_tutari: 1
        }));
        for (const fazla of [0, 1]) {
          const fark = yon * (adet + fazla);
          const uyarilar = faturaOku.kontrolEt({
            baslik: {
              fatura_no: 'SYN-YUVARLAMA', tarih: '2026-04-01',
              kdv_haric: (adet * 1000 + fark) / 100, toplam: (adet * 1100 + fark) / 100
            },
            kalemler
          });
          assert.equal(uyarilar.some((u) => u.includes('Satırların KDV hariç toplamı')), fazla === 1);
          assert.equal(uyarilar.some((u) => u.includes('ödenecek tutardan')), fazla === 1);
        }
      });
    }
  }

  it('üç sentetik satırın bir kuruşluk farkında başlık KDV ile de satır KDV ile de uyarı vermez', () => {
    const kalemler = [
      { urun_adi: 'Sentetik E', miktar: 7, birim_fiyat: 123.45, tutar: 864.15, kdv_tutari: 86.42 },
      { urun_adi: 'Sentetik F', miktar: 15, birim_fiyat: 23.45, tutar: 351.75, kdv_tutari: 35.18 },
      { urun_adi: 'Sentetik G', miktar: 11, birim_fiyat: 12.34, tutar: 135.74, kdv_tutari: 13.57 }
    ];
    const baslik = { fatura_no: 'SYN-UC-SATIR', tarih: '2026-04-01', kdv_haric: 1351.65, kdv: 135.17, toplam: 1486.82 };
    assert.deepEqual(faturaOku.kontrolEt({ baslik, kalemler }), []);
    assert.deepEqual(faturaOku.kontrolEt({ baslik, kalemler: kalemler.map((k) => ({ ...k, kdv_tutari: null })) }), []);
  });

  it('tek satırda KDV hariç bir kuruş farkı uyarılmaya devam eder', () => {
    const uyarilar = faturaOku.kontrolEt({
      baslik: { fatura_no: 'SYN-TEK', tarih: '2026-04-01', kdv_haric: 100.01, toplam: 110 },
      kalemler: [{ urun_adi: 'Sentetik Tek', miktar: 1, birim_fiyat: 100, tutar: 100, kdv_tutari: 10 }]
    });
    assert.ok(uyarilar.some((u) => u.includes('Satırların KDV hariç toplamı') && u.includes('0,01 TL')));
  });
});

describe('faturaOku.kontrolEt satır tutarı KDV hariç/dahil ayrımı', () => {
  const baslik = { fatura_no: 'SYN-2026-010', tarih: '2026-04-01', kdv_haric: 4803.31, kdv: 480.33, toplam: 5283.64 };
  it('satır tutarları KDV hariçse (satır KDV tutarı yok) yanlış ödenecek tutar uyarısı vermez', () => {
    const uyarilar = faturaOku.kontrolEt({ baslik, kalemler: [
      { urun_adi: 'Sentetik A', miktar: 1, birim_fiyat: 3000, iskonto_orani: 0, tutar: 3000 },
      { urun_adi: 'Sentetik B', miktar: 1, birim_fiyat: 1803.31, iskonto_orani: 0, tutar: 1803.31 }
    ] });
    assert.equal(uyarilar.some((u) => u.includes('ödenecek tutardan') || u.includes('KDV hariç toplamı')), false);
  });
  it('başlık KDV ile tutan net satırlar uyarı vermez; bir kuruş fark uyarılır', () => {
    const tutan = faturaOku.kontrolEt({ baslik: { kdv_haric: 100, kdv: 10, toplam: 110 }, kalemler: [{ urun_adi: 'Sentetik C', miktar: 1, birim_fiyat: 100, iskonto_orani: 0, tutar: 100 }] });
    assert.equal(tutan.some((u) => u.includes('ödenecek tutardan')), false);
    const kurus = faturaOku.kontrolEt({ baslik: { kdv_haric: 100, kdv: 10, toplam: 110.01 }, kalemler: [{ urun_adi: 'Sentetik D', miktar: 1, birim_fiyat: 100, iskonto_orani: 0, tutar: 100 }] });
    assert.ok(kurus.some((u) => u.includes('ödenecek tutardan')));
  });
});
