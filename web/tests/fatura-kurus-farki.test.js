const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const faturaOku = require('../server/faturaOku');

describe('faturaOku.kontrolEt kuruş farkı kontrolleri', () => {
  it('net toplam 100,00 ile başlık KDV hariç toplamı 100,01 arasında 0,01 TL fark uyarısı verir', () => {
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

    const netUyari = uyarilar.find((u) => u.includes('KDV hariç toplamı'));
    assert.ok(netUyari, 'KDV hariç toplamı uyarısı üretilmeli');
    assert.match(netUyari, /0,01\s*TL/i);
    assert.match(netUyari, /fark/i);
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
