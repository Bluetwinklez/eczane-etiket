const test = require('node:test');
const assert = require('node:assert/strict');
const { farkHesapla, siniflandir, ozetle, sktDurumu } = require('../server/sayimKarsilastir');

test('fark: sayılan + sayımdan sonraki net hareket - sistem stoğu', () => {
  assert.equal(farkHesapla({ sayilan: 5, sistem_stok: 8 }), -3);
  assert.equal(farkHesapla({ sayilan: 5, sistem_stok: 2, sonraki: -1 }), 2, 'sayımdan sonra 1 satış');
  assert.equal(farkHesapla({ sayilan: 1, sistem_stok: 0, sonraki: -4 }), 0, 'beklenen stok eksiye düşmez');
  assert.equal(farkHesapla({ sayilan: null, sistem_stok: 9 }), null);
  assert.equal(farkHesapla({ sayilan: 5, sistem_stok: 8, kayitli_fark: 1 }, { kapali: true }), 1, 'kapanmış sayımda kayıtlı fark');
  assert.equal(farkHesapla({ sayilan: 5, sistem_stok: 8, kayitli_fark: 1 }), -3, 'açık sayımda güncel stok');
});

test('sınıflandırma ve özet: sayılan, eşit, eksik, fazla, sistemde olmayan, sayılmayan', () => {
  assert.deepEqual([null, 0, -2, 3].map(siniflandir), ['sayilmayan', 'esit', 'eksik', 'fazla']);
  const satirlar = [
    { sayilan: 10, sistem_stok: 10, alis_fiyati: 5, seri_yok_adet: 0 },
    { sayilan: 4, sistem_stok: 7, alis_fiyati: 2.5, seri_yok_adet: 1 },
    { sayilan: 6, sistem_stok: 7, alis_fiyati: 1, seri_yok_adet: 0 },
    { sayilan: 3, sistem_stok: 1, alis_fiyati: 0.1, seri_yok_adet: 2 },
    { sayilan: null, sistem_stok: 50, alis_fiyati: 100 }
  ];
  const o = ozetle(satirlar, { sistemdeYok: 2, sistemdeYokKutu: 5, sayilmayan: 7 });
  assert.deepEqual(o, {
    sayilan_urun: 4, sayilan_kutu: 23, esit: 1, eksik: 2, fazla: 1, eksik_adet: 4, fazla_adet: 2,
    seri_yok_kutu: 3, fark_degeri: -8.3, sistemde_yok: 2, sistemde_yok_kutu: 5, sayilmayan: 7
  });
});

test('SKT uyarısı: geçmiş, 6 ay içinde yakın, iyi; ay sonu taşması', () => {
  assert.equal(sktDurumu('2026-12-16', '2026-12-17'), 'gecmis');
  assert.equal(sktDurumu('2026-12-17', '2026-12-17'), 'yakin');
  assert.equal(sktDurumu('2027-06-16', '2026-12-17'), 'yakin');
  assert.equal(sktDurumu('2027-06-17', '2026-12-17'), 'iyi');
  assert.equal(sktDurumu('2027-02-28', '2026-08-31'), 'yakin');
  assert.equal(sktDurumu(null, '2026-12-17'), null);
  assert.equal(sktDurumu('31.12.2027', '2026-12-17'), null);
});
