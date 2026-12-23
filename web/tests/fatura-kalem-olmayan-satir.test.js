'use strict';
// İletişim, kimlik, adres, ödeme ve toplam satırları ürün olmaz; hesapla çelişen adet kesin yazılmaz. Bütün değerler uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.ECZANEM_DB_PATH = ':memory:';
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');

const SATIRLAR = `Tel 0212 555 01 02|Tel. 0212 555 01 02|Tel: 0212 555 01 02|Tel : (0212) 555 01 02|Telefon 0212 555 01 02|Telefon No 0212 555 01 02
Fax 0212 555 01 03|Faks 0212 555 01 03|Faks: 0212 555 01 03|Gsm 0532 555 01 02|Gsm: +90 532 555 01 02|Cep 0532 555 01 02|Tel +90 212 555 01 02
Tel 0212 555 01 02 Faks 0212 555 01 03|Tel O212 555 O1 O2|Te1 0212 555 01 02|Tel 555 01 02|Cagri Merkezi 0850 555 01 02|DENEME DEPO 0212 555 01 02
IBAN TR12 0006 1005 1978 6457 8413 26|TR12 0006 1005 1978 6457 8413 26 DENEME BANK|Banka Hesap No 1234 5678 90 12
E-posta bilgi@ornek.test 12 34 56|www.ornek.test 12 34 56
Adres Deneme Mah. Ornek Cad. No 12 34 56|Deneme Mah. Ornek Cad. No 1 Kat 2 34 Kadikoy 34710|Ornek Sk. No 5 D 3 34080 Fatih
Vergi No 123 456 78 90|Vergi Dairesi KADIKOY 123 456 78 90|V.D. KADIKOY 123 456 78 90|VKN 123 456 78 90|ETTN 3f2a9c10 7b4e 4d21 9a8b 0c1d2e3f4a5b
Fatura No ODE 2026 0000 12345|Belge No 7788 9900 11|Sayfa 1 / 2|Sayfa No 1 2 3|Siparis No 12 34 56|Musteri No 12 34 56|Ticaret Sicil No 1234 56 78|Plaka 34 ABC 12 34 56
Ara Toplam 3 1.234,56 1.234,56|Toplam 10 3.681,50 363,90 4.045,40|Mal Hizmet Toplam Tutari 3.681,50|Devreden 10 3.681,50 3.681,50|Nakli Yekun 10 3.681,50
Odeme Sekli Pesin 30 1.000,00 1.000,00|Odeme 30 gun 4.045,40 4.045,40|Nakit 1 4.045,40 4.045,40|Kredi Karti 1 4.045,40 4.045,40|Bakiye 1 4.045,40 4.045,40
Irsaliye No 5566 77 88|Irsaliye Tarihi 03 11 2026|Sevk Irsaliyesi 1 55 66|Vade 30 gun 12 2026|Vade Tarihi 03 12 2026`.split(/[|\n]/);
const BASLIK = 'Urun Adi Miktar Birim Fiyat KDV% Tutar';
const URUNLER = ['ORNEKSIN TABLET 3 20,00 10 60,00', 'DENEMOL KREM 2 10,00 20 20,00'];
const kisa = (r) => r.kalemler.map((k) => [k.urun_adi, k.miktar, k.birim_fiyat, k.tutar]);

test('iletişim, kimlik, adres, ödeme, irsaliye ve toplam satırları hiçbir yerde ürün olmaz, ürün adına da eklenmez', () => {
  const beklenen = [['ORNEKSIN TABLET', 3, 20, 60], ['DENEMOL KREM', 2, 10, 20]];
  for (const s of SATIRLAR) {
    assert.deepEqual(kisa(metindenFaturaCoz(s)), [], s);
    for (const duzen of [[s, BASLIK, ...URUNLER], [BASLIK, URUNLER[0], s, URUNLER[1]], [BASLIK, ...URUNLER, s], [s, ...URUNLER], [...URUNLER, s]]) {
      assert.deepEqual(kisa(metindenFaturaCoz(duzen.join('\n'))), beklenen, duzen.join(' / '));
    }
  }
});

test('adı iletişim ya da adres sözcüğüne benzeyen gerçek ürünler kalır', () => {
  for (const ad of ['KIRSCHNER TELI 1.5 MM', 'TEL SUTUR NO 2', 'CEP TERMOMETRESI', 'CEP DEZENFEKTANI 50 ML', 'PLAKA SILIKON 10X10', 'TELFAST 120 MG 20 TABLET', 'FAKSIN SURUP', 'NAKITOL TABLET', 'SAYFALIK DENEME BANT']) {
    for (const bas of [[BASLIK], []]) {
      assert.deepEqual(kisa(metindenFaturaCoz([...bas, `${ad} 3 20,00 10 60,00`, URUNLER[1]].join('\n'))), [[ad, 3, 20, 60], ['DENEMOL KREM', 2, 10, 20]], ad);
    }
  }
});

const ISKONTOLU = ['ORNEKSIN 20 TABLET 10 1 85,40 10 10 76,86 768,60 112,35', 'TESTAMIN B12 5 AMPUL 3 1.234,56 28 10 888,88 2.666.64 1.610.00', 'DENEMOL KREM 2 47,15 20 47,15 94,30 64,90'];
test('iskonto başlığı bozuk okunsa da sütun kaybolmaz; iskontosuz tablo değişmez', () => {
  const beklenen = [['ORNEKSIN 20 TABLET', 10, 1, 85.4, 10, 768.6], ['TESTAMIN B12 5 AMPUL', 3, 0, 1234.56, 28, 2666.64], ['DENEMOL KREM', 2, 0, 47.15, null, 94.3]];
  for (const isk of ['Isk.%', 'lsk.%', '1sk.%', '|sk.%', 'İsk.%']) {
    const r = metindenFaturaCoz([`Urun Adi Miktar MF Birim Fiyat ${isk} KDV% Net Fiyat Tutar PSF`, ...ISKONTOLU].join('\n'));
    assert.deepEqual(r.kalemler.map((k) => [k.urun_adi, k.miktar, k.mf, k.birim_fiyat, k.iskonto_orani, k.tutar]), beklenen, isk);
  }
  const duz = metindenFaturaCoz(['Urun Adi Miktar MF Birim Fiyat KDV% Net Fiyat Tutar PSF', 'ORNEKSIN 20 TABLET 10 1 76,86 10 76,86 768,60 112,35'].join('\n'));
  assert.deepEqual(duz.kalemler.map((k) => [k.urun_adi, k.miktar, k.mf, k.birim_fiyat, k.iskonto_orani]), [['ORNEKSIN 20 TABLET', 10, 1, 76.86, null]]);
});

test('hesapla çelişen adet kesin yazılmaz: boş kalır ve uyarıda geçer', () => {
  // Hiç tanınmayan iskonto başlığı: "10 1" hücreleri kayar, 1 x 76,86 = 768,60 olmaz
  const kayan = metindenFaturaCoz(['Urun Adi Miktar MF Birim Fiyat xx% KDV% Net Fiyat Tutar PSF', ISKONTOLU[0], 'KDV Matrahi: 768,60 TL', 'Odenecek Tutar: 845,46 TL'].join('\n'));
  // Başlıksız tabloda anlamsız sütunlar
  const basliksiz = metindenFaturaCoz('DENEMOL 90 n KOREM 300 47.15 015 94.30 84.90');
  for (const r of [kayan, basliksiz]) {
    assert.deepEqual(r.kalemler.map((k) => k.miktar), [null]);
    assert.match(r.kaynak.uyarilar.join('\n'), /miktar.*kesin okunamadı/);
  }
});

test('alt satıra taşan ad, üstteki satır okunamasa da sonraki ürüne geçmez', () => {
  const r = metindenFaturaCoz([BASLIK, 'TESTAMIN AMPUL 3 20,00 10 65,37', 'ENJEKSIYONLUK COZELTI ICEREN KUTU', URUNLER[1], 'KDV Matrahi: 85,37 TL', 'Odenecek Tutar: 95,91 TL'].join('\n'));
  assert.deepEqual(r.kalemler.map((k) => k.urun_adi), ['TESTAMIN AMPUL ENJEKSIYONLUK COZELTI ICEREN KUTU', 'DENEMOL KREM']);
});
