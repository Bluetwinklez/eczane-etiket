const test = require('node:test');
const assert = require('node:assert/strict');
const {
  farkHesapla, siniflandir, ozetle, sktDurumu,
  sktEsikleriCoz, sktGrubu, sktGrupla, ikinciSayimKarsilastir
} = require('../server/sayimKarsilastir');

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
    seri_yok_kutu: 3, fark_degeri: -8.3, eksik_degeri: 8.5, fazla_degeri: 0.2, sistemde_yok: 2, sistemde_yok_kutu: 5, sayilmayan: 7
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

test('SKT eşikleri ayrıştırma ve aralık sınıflandırması (geçmiş, 30/60/90/180, üstü, belirlenemeyen)', () => {
  assert.deepEqual(sktEsikleriCoz(), [30, 60, 90, 180]);
  assert.deepEqual(sktEsikleriCoz('90, 15, 45, 15'), [15, 45, 90]);
  assert.equal(sktEsikleriCoz('0,30'), null);
  assert.equal(sktEsikleriCoz('abc'), null);

  const bugun = '2026-12-17';
  assert.equal(sktGrubu('2026-12-16', bugun).kod, 'gecmis');
  assert.equal(sktGrubu('2027-01-16', bugun).kod, '30');
  assert.equal(sktGrubu('2027-02-10', bugun).kod, '60');
  assert.equal(sktGrubu('2027-03-10', bugun).kod, '90');
  assert.equal(sktGrubu('2027-06-01', bugun).kod, '180');
  assert.equal(sktGrubu('2027-07-01', bugun).kod, '180_ustu');
  assert.equal(sktGrubu(null, bugun).kod, 'belirsiz');
  assert.equal(sktGrubu('2027-02-31', bugun).kod, 'belirsiz');

  // Özel ayarlanabilir eşikler
  assert.equal(sktGrubu('2027-01-01', bugun, [15, 45]).kod, '15');
  assert.equal(sktGrubu('2027-02-10', bugun, [15, 45]).kod, '45_ustu');
});

test('SKT gruplama: ürün/raf/parti/şube/SKT/adet gruplar ve aynı kutuyu iki kez saymaz', () => {
  const bugun = '2026-12-17';
  const kutular = [
    { ilac_id: 1, urun_adi: 'Deneme Urun 1', gtin: '8699504010012', seri_no: 'S1', parti_no: 'P1', skt: '2026-12-10', raf: 'Raf A', sube_adi: 'Merkez' },
    // Aynı kutu (GTIN + seri_no) tekrar gelirse ikinci kez sayılmamalı
    { ilac_id: 1, urun_adi: 'Deneme Urun 1', gtin: '08699504010012', seri_no: 'S1', parti_no: 'P1', skt: '2026-12-10', raf: 'Raf A', sube_adi: 'Merkez' },
    { ilac_id: 1, urun_adi: 'Deneme Urun 1', gtin: '8699504010012', seri_no: 'S2', parti_no: 'P1', skt: '2026-12-10', raf: 'Raf A', sube_adi: 'Merkez' },
    { ilac_id: 1, urun_adi: 'Deneme Urun 1', gtin: '8699504010012', seri_no: 'S3', parti_no: 'P2', skt: '2027-01-10', raf: 'Raf B', sube_adi: 'Merkez' },
    { ilac_id: 2, urun_adi: 'Deneme Urun 2', barkod: '8699504010029', seri_no: null, okuma_id: 'okuma-tek-1', parti_no: null, skt: null, raf: 'Raf A', sube_adi: 'Merkez' },
    // Aynı serisiz okuma_id tekrar gelirse iki kez sayılmaz
    { ilac_id: 2, urun_adi: 'Deneme Urun 2', barkod: '8699504010029', seri_no: null, okuma_id: 'okuma-tek-1', parti_no: null, skt: null, raf: 'Raf A', sube_adi: 'Merkez' }
  ];
  const rapor = sktGrupla(kutular, { bugun });
  assert.equal(rapor.ozet.toplam_kutu, 4);
  assert.equal(rapor.ozet.gecmis, 2);
  assert.equal(rapor.ozet['30'], 1);
  assert.equal(rapor.ozet.belirsiz, 1);
  assert.equal(rapor.satirlar.length, 3);
  assert.equal(rapor.satirlar[0].adet, 2);
  assert.equal(rapor.satirlar[0].raf, 'Raf A');
  assert.equal(rapor.satirlar[0].parti, 'P1');
  assert.equal(rapor.satirlar[0].sube, 'Merkez');
});

test('ikinci sayım karşılaştırması: birinci ve ikinci sayımı yan yana değerlendirir', () => {
  const k1 = ikinciSayimKarsilastir({
    birinci_sayilan: 4, ikinci_sayilan: 7, sistem_stok: 7, alis_fiyati: 10, durum: 'tamamlandi'
  });
  assert.equal(k1.birinci_fark, -3);
  assert.equal(k1.ikinci_fark, 0);
  assert.equal(k1.tur_farki, 3);
  assert.equal(k1.birinci_maliyet_farki, -30);
  assert.equal(k1.ikinci_maliyet_farki, 0);
  assert.equal(k1.uyum, 'sistemle_esit');

  const k2 = ikinciSayimKarsilastir({
    birinci_sayilan: 4, ikinci_sayilan: 4, sistem_stok: 7, alis_fiyati: 10, durum: 'tamamlandi'
  });
  assert.equal(k2.tur_farki, 0);
  assert.equal(k2.uyum, 'birinci_ile_esit');
});
