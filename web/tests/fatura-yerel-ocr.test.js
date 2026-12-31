const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-f18-yerel-ocr-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
test.after(() => fs.rmSync(GECICI, { recursive: true, force: true }));

const { sunucuBaslat, girisliIstemci, bilgisizSayfaOcr, okumaBitince } = require('./helpers');
require('../server/app').locals.faturaSayfaOcr = bilgisizSayfaOcr();
const { db } = require('../server/db');
const { qrCoz, kalemGuveni, normalize, duzeltmeHatasi } = require('../server/faturaOku');
const Barkod = require('../public/js/barkod');
const { metindenFaturaCoz, ocrSayiDuzelt, belgeTipiBul, alanKaynaklari } = require('../server/faturaMetinCoz');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7), Buffer.from([0xff, 0xd9])]);
const SAYFA = `data:image/jpeg;base64,${JPEG.toString('base64')}`;

const ORNEK_METIN = [
  '--- SAYFA 1 ---',
  'ANADOLU ECZA DEPOSU TIC. A.S.',
  'VKN: 1234567890  Ticaret Sicil: 99881',
  'Alıcı VKN: 9876543210  Sayın Yıldız Eczanesi',
  'Fatura No: ABC2026000000123',
  'Fatura Tarihi: 05.12.2026',
  'Vade Tarihi: 05.01.2027',
  'ETTN: 11111111-2222-4333-8444-555555555555',
  'Sıra  Ürün Adı               Barkod          Miktar Birim  Birim Fiyat  İsk%  KDV%   KDV Tutarı   Tutar',
  '1 PAROL 500 MG 20 TABLET 8699546O901l5 10+2 KUTU 50,00 %10 %10 45,00 450,00 LOT: P-26 SKT: 2028-06-30',
  '--- SAYFA 2 ---',
  '2 AUGMENTIN BID 1000 MG 14 TB 8699522700117 5 MF:3 ADET 100,00 %0 %1 5,00 500,00',
  '3 BEPANTHOL KREM 30 GR 8699546112233 2 ADET 150,00 %0 %20 60,00 300,00',
  'Mal Hizmet Toplam Tutarı: 1.250,00 TL',
  'Toplam İskonto: 50,00 TL',
  'Hesaplanan KDV: 110,00 TL',
  'Ödenecek Tutar: 1.360,00 TL',
  'IBAN: TR120001000200030004000506 MERSİS: 0123456789012345',
  'Yalnız Bin Üç Yüz Altmış Türk Lirasıdır.'
].join('\n');

test('OCR sayısal parti numarasını barkodla ve geçersiz SKT’yi tutarla karıştırmaz', () => {
  const { kalemler } = metindenFaturaCoz('1 Deneme ürün 2 KUTU 50,00 %10 10,00 100,00 LOT: 1234567890123 SKT: 31.02.2028');
  assert.equal(kalemler.length, 1);
  assert.deepEqual([kalemler[0].parti_no, kalemler[0].skt, kalemler[0].barkod, kalemler[0].tutar], ['1234567890123', null, null, 100]);
});

test('yerel OCR metin cozumleyici: cok sayfali Turkce depo faturasini ve kalemleri ayristirir', () => {
  assert.equal(ocrSayiDuzelt('8699546O901l5'), '8699546090115');
  assert.equal(belgeTipiBul('İADE FATURASI\nABC'), 'iade');
  assert.equal(belgeTipiBul('FİYAT FARKI FATURASI\nABC'), 'fiyat_farki');
  assert.equal(belgeTipiBul(ORNEK_METIN), 'alis');

  const r = metindenFaturaCoz(ORNEK_METIN);
  assert.equal(r.belge_tipi, 'alis');
  assert.equal(r.baslik.tedarikci_ad, 'ANADOLU ECZA DEPOSU TIC. A.S.');
  assert.equal(r.baslik.tedarikci_vkn, '1234567890');
  assert.equal(r.baslik.fatura_no, 'ABC2026000000123');
  assert.equal(r.baslik.tarih, '2026-12-05');
  assert.equal(r.baslik.vade_tarihi, '2027-01-05');
  assert.equal(r.baslik.ettn, '11111111-2222-4333-8444-555555555555');
  assert.equal(r.baslik.kdv_haric, 1250);
  assert.equal(r.baslik.iskonto, 50);
  assert.equal(r.baslik.kdv, 110);
  assert.equal(r.baslik.toplam, 1360);

  assert.equal(r.kalemler.length, 3);
  assert.equal(r.kalemler[0].barkod, '8699546090115');
  assert.match(r.kalemler[0].urun_adi, /PAROL 500 MG/i);
  assert.equal(r.kalemler[0].miktar, 10);
  assert.equal(r.kalemler[0].mf, 2);
  assert.equal(r.kalemler[0].birim, 'KUTU');
  assert.equal(r.kalemler[0].birim_fiyat, 50);
  assert.equal(r.kalemler[0].iskonto_orani, 10);
  assert.equal(r.kalemler[0].kdv_orani, 10);
  assert.equal(r.kalemler[0].kdv_tutari, 45);
  assert.equal(r.kalemler[0].tutar, 450);

  assert.equal(r.kalemler[1].barkod, '8699522700117');
  assert.equal(r.kalemler[1].miktar, 5);
  assert.equal(r.kalemler[1].mf, 3);
  assert.equal(r.kalemler[1].kdv_orani, 1);
  assert.equal(r.kalemler[1].tutar, 500);

  assert.equal(r.kalemler[2].kdv_orani, 20);
  assert.equal(r.kalemler[2].tutar, 300);

  // QR verisi varsa kesin alanlarda QR kazanir
  const qr = qrCoz(JSON.stringify({ vkntckn: '9999999999', no: 'QR2026000000009', tarih: '06.12.2026', malhizmettoplam: '1250,00', 'hesaplanankdv(10)': '110,00', odenecek: '1360,00' }));
  const rQr = metindenFaturaCoz(ORNEK_METIN, qr);
  assert.equal(rQr.baslik.tedarikci_vkn, '9999999999');
  assert.equal(rQr.baslik.fatura_no, 'QR2026000000009');
  assert.equal(rQr.baslik.tarih, '2026-12-06');
});

test('yerel OCR metin cozumleyici: satir sonundaki parti no ve SKT bilgisini ayristirir, tutar ve miktari korur', () => {
  const metin = [
    'ANADOLU ECZA DEPOSU TIC. A.S.',
    'VKN: 1234567890',
    'Fatura No: PRT2026000000456',
    'Fatura Tarihi: 05.12.2026',
    'Sıra  Ürün Adı               Barkod          Miktar Birim  Birim Fiyat  İsk%  KDV%   KDV Tutarı   Tutar',
    '1 PAROL 500 MG 20 TABLET 8699546090115 10 KUTU 50,00 %0 %10 50,00 500,00 PARTİ NO: L26-11 SKT: 30.06.2028',
    'Mal Hizmet Toplam Tutarı: 500,00 TL',
    'Hesaplanan KDV: 50,00 TL',
    'Ödenecek Tutar: 550,00 TL'
  ].join('\n');

  const r = metindenFaturaCoz(metin);
  assert.equal(r.kalemler.length, 1);
  assert.equal(r.kalemler[0].barkod, '8699546090115');
  assert.equal(r.kalemler[0].miktar, 10);
  assert.equal(r.kalemler[0].birim_fiyat, 50);
  assert.equal(r.kalemler[0].kdv_orani, 10);
  assert.equal(r.kalemler[0].kdv_tutari, 50);
  assert.equal(r.kalemler[0].tutar, 500);
  assert.equal(r.kalemler[0].parti_no, 'L26-11');
  assert.equal(r.kalemler[0].skt, '2028-06-30');
});

test('yerel OCR metin cozumleyici: alt satira dusen etiketli parti/SKT devam satirlarini baglar, sinir ve oncelikleri korur', () => {
  const sentetikFatura = (...kalemSatirlari) => [
    'ANADOLU ECZA DEPOSU TIC. A.S.',
    'VKN: 1234567890',
    'Fatura No: DVM2026000000359',
    'Fatura Tarihi: 05.12.2026',
    'Sıra  Ürün Adı               Barkod          Miktar Birim  Birim Fiyat  İsk%  KDV%   KDV Tutarı   Tutar',
    ...kalemSatirlari,
    'Mal Hizmet Toplam Tutarı: 1.000,00 TL',
    'Hesaplanan KDV: 55,00 TL',
    'Ödenecek Tutar: 1.055,00 TL'
  ].join('\n');

  // Tek devam satiri (ay/yil son gun) + iki ardisik devam satiri (artik yil) + sonraki ayri kalem
  const ikiSatirli = metindenFaturaCoz(sentetikFatura(
    '1 PAROL 500 MG 20 TABLET 8699546090115 10 KUTU 50,00 %0 %10 50,00 500,00',
    'PARTİ NO: L26-11 SKT: 06/2028',
    '2 AUGMENTIN BID 1000 MG 14 TB 8699522700117 5 ADET 100,00 %0 %1 5,00 500,00',
    'LOT: P-26',
    'Son Kullanma Tarihi: 02.2028',
    '3 BEPANTHOL KREM 30 GR 8699546112233 2 ADET 150,00 %0 %20 60,00 300,00'
  ));
  assert.deepEqual(
    [ikiSatirli.baslik.fatura_no, ikiSatirli.baslik.tarih, ikiSatirli.baslik.kdv_haric, ikiSatirli.baslik.kdv, ikiSatirli.baslik.toplam],
    ['DVM2026000000359', '2026-12-05', 1000, 55, 1055]
  );
  assert.equal(ikiSatirli.kalemler.length, 3);
  assert.deepEqual(
    [
      ikiSatirli.kalemler[0].barkod,
      ikiSatirli.kalemler[0].miktar,
      ikiSatirli.kalemler[0].tutar,
      ikiSatirli.kalemler[0].parti_no,
      ikiSatirli.kalemler[0].skt
    ],
    ['8699546090115', 10, 500, 'L26-11', '2028-06-30']
  );
  assert.deepEqual(
    [
      ikiSatirli.kalemler[1].barkod,
      ikiSatirli.kalemler[1].miktar,
      ikiSatirli.kalemler[1].tutar,
      ikiSatirli.kalemler[1].parti_no,
      ikiSatirli.kalemler[1].skt
    ],
    ['8699522700117', 5, 500, 'P-26', '2028-02-29']
  );
  assert.deepEqual(
    [
      ikiSatirli.kalemler[2].barkod,
      ikiSatirli.kalemler[2].miktar,
      ikiSatirli.kalemler[2].tutar,
      ikiSatirli.kalemler[2].parti_no,
      ikiSatirli.kalemler[2].skt
    ],
    ['8699546112233', 2, 300, null, null]
  );
  // Guven davranisi korunur
  const guvenOnce = kalemGuveni({ ...ikiSatirli.kalemler[0], ilac_id: 1, alis_degisim: 0, parti_no: null, skt: null });
  const guvenSonra = kalemGuveni({ ...ikiSatirli.kalemler[0], ilac_id: 1, alis_degisim: 0 });
  assert.deepEqual(guvenSonra, guvenOnce);

  // En cok iki ardisik metadata satiri baglanir; ucuncu satir baglanmaz
  const ucSatirSiniri = metindenFaturaCoz(sentetikFatura(
    '1 PAROL 500 MG 20 TABLET 8699546090115 10 KUTU 50,00 %0 %10 50,00 500,00',
    'PARTİ NO: L26-01',
    'LOT: L26-02',
    'SKT: 06/2028'
  ));
  assert.equal(ucSatirSiniri.kalemler.length, 1);
  assert.deepEqual([ucSatirSiniri.kalemler[0].parti_no, ucSatirSiniri.kalemler[0].skt], ['L26-01', null]);

  // Gecersiz ay ve gecersiz takvim tarihi devam satirinda da null kalir
  const gecersizTarihler = metindenFaturaCoz(sentetikFatura(
    '1 PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %0 %10 10,00 100,00',
    'PARTİ NO: L26-13 SKT: 13/2028',
    '2 AUGMENTIN BID 1000 MG 14 TB 8699522700117 1 ADET 100,00 %0 %1 1,00 100,00',
    'LOT: P-31, SKT: 31.02.2028'
  ));
  assert.equal(gecersizTarihler.kalemler.length, 2);
  assert.deepEqual([gecersizTarihler.kalemler[0].parti_no, gecersizTarihler.kalemler[0].skt], ['L26-13', null]);
  assert.deepEqual([gecersizTarihler.kalemler[1].parti_no, gecersizTarihler.kalemler[1].skt], ['P-31', null]);

  // Mevcut satir ici degerler alt satirdaki degerlerle ezilmez, yalnizca eksik alan tamamlanir
  const satirIciOncelik = metindenFaturaCoz(sentetikFatura(
    '1 PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %0 %10 10,00 100,00 LOT: IC-1 SKT: 30.06.2028',
    'PARTİ NO: ALT-1 SKT: 12/2029',
    '2 AUGMENTIN BID 1000 MG 14 TB 8699522700117 1 ADET 100,00 %0 %1 1,00 100,00 LOT: IC-2',
    'PARTİ NO: ALT-2 SKT: 06/2028',
    '3 BEPANTHOL KREM 30 GR 8699546112233 1 ADET 150,00 %0 %20 30,00 150,00 SKT: 2028-09-30',
    'LOT: ALT-3 SKT: 12/2029'
  ));
  assert.equal(satirIciOncelik.kalemler.length, 3);
  assert.deepEqual([satirIciOncelik.kalemler[0].parti_no, satirIciOncelik.kalemler[0].skt], ['IC-1', '2028-06-30']);
  assert.deepEqual([satirIciOncelik.kalemler[1].parti_no, satirIciOncelik.kalemler[1].skt], ['IC-2', '2028-06-30']);
  assert.deepEqual([satirIciOncelik.kalemler[2].parti_no, satirIciOncelik.kalemler[2].skt], ['ALT-3', '2028-09-30']);

  // Yanlis baglamama: sahipsiz satir, ortuk sayi, ek aciklama, araya giren aciklama/alt toplam zinciri keser
  const yanlisBaglamama = metindenFaturaCoz([
    'ANADOLU ECZA DEPOSU TIC. A.S.',
    'VKN: 1234567890',
    'Fatura No: YNL2026000000359',
    'Fatura Tarihi: 05.12.2026',
    'PARTİ NO: SAHIPSIZ-0 SKT: 06/2028',
    '1 PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %0 %10 10,00 100,00',
    'L26-99 06/2028',
    'PARTİ NO: KESILEN-1 SKT: 06/2028',
    '2 AUGMENTIN BID 1000 MG 14 TB 8699522700117 1 ADET 100,00 %0 %1 1,00 100,00',
    'PARTİ NO: L26-11 100,00',
    '3 BEPANTHOL KREM 30 GR 8699546112233 1 ADET 150,00 %0 %20 30,00 150,00',
    'Açıklama: Soğuk zincir ürünüdür',
    'PARTİ NO: KESILEN-2 SKT: 06/2028',
    '4 MAJEZIK 100 MG 15 TB 8699546010014 1 KUTU 40,00 %0 %10 4,00 40,00',
    'PARTİ NO: L26-44 soğuk zincir',
    'Mal Hizmet Toplam Tutarı: 390,00 TL',
    'PARTİ NO: ALT-TOPLAM-SONRASI SKT: 06/2028',
    'Ödenecek Tutar: 435,00 TL'
  ].join('\n'));
  assert.equal(yanlisBaglamama.kalemler.length, 4);
  for (const kesinti of ['', '--- SAYFA 2 ---']) {
    const { kalemler } = metindenFaturaCoz(sentetikFatura(
      '1 PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %0 %10 10,00 100,00',
      kesinti,
      'LOT: SAHIPSIZ-SAYFA SKT: 06/2028'
    ));
    assert.equal(kalemler.length, 1);
    assert.deepEqual([kalemler[0].parti_no, kalemler[0].skt], [null, null]);
  }
  for (const kalem of yanlisBaglamama.kalemler) {
    assert.deepEqual([kalem.parti_no, kalem.skt], [null, null]);
  }
  // Alt satirdaki Barkod / GTIN bilgisi (tek basina veya Parti/SKT ile birlikte) onceki kaleme baglanir
  const altBarkod = metindenFaturaCoz([
    'BARKOD ÜRÜN ADI MİKTAR TUTAR',
    '1 PAROL 500 MG 20 TABLET 5 KUTU 50,00 %10 25,00 250,00',
    'Barkod: 8699546090115 · Parti: P-26 · SKT: 06/2028',
    '2 AUGMENTIN 1000 MG 2 KUTU 80,00 %10 16,00 160,00',
    'GTIN: 08699525095328'
  ].join('\n'));
  assert.equal(altBarkod.kalemler.length, 2);
  assert.deepEqual(
    [altBarkod.kalemler[0].barkod, altBarkod.kalemler[0].parti_no, altBarkod.kalemler[0].skt],
    ['8699546090115', 'P-26', '2028-06-30']
  );
  assert.equal(altBarkod.kalemler[1].barkod, '08699525095328');
});

test('yerel OCR metin cozumleyici: etiketli KDV ve iskonto oranlarini her iki sirada ayristirir, etiketsiz sirayi korur', () => {
  const sentetikKalemFaturasi = (kalemSatiri) => [
    'ANADOLU ECZA DEPOSU TIC. A.S.',
    'VKN: 1234567890',
    'Fatura No: ORN2026000000101',
    'Fatura Tarihi: 05.12.2026',
    kalemSatiri,
    'Ödenecek Tutar: 522,50 TL'
  ].join('\n');

  // Ters sirali acik etiketli oranlar: KDV once, Iskonto sonra
  const tersEtiketli = metindenFaturaCoz(
    sentetikKalemFaturasi('1 PAROL 500 MG 20 TABLET 8699546090115 10 KUTU 50,00 KDV %10 İskonto %5 47,50 475,00')
  );
  assert.equal(tersEtiketli.kalemler.length, 1);
  assert.deepEqual(
    [
      tersEtiketli.kalemler[0].urun_adi,
      tersEtiketli.kalemler[0].miktar,
      tersEtiketli.kalemler[0].birim_fiyat,
      tersEtiketli.kalemler[0].iskonto_orani,
      tersEtiketli.kalemler[0].kdv_orani,
      tersEtiketli.kalemler[0].kdv_tutari,
      tersEtiketli.kalemler[0].tutar
    ],
    ['PAROL 500 MG 20 TABLET', 10, 50, 5, 10, 47.5, 475]
  );

  // Her iki oran da gecerli KDV orani olsa bile ters etiketli sirada yer degistirmez
  const tersKdvAdayi = metindenFaturaCoz(
    sentetikKalemFaturasi('1 PAROL 500 MG 20 TABLET 8699546090115 10 KUTU 50,00 KDV %10 İskonto %1 49,50 495,00')
  );
  assert.deepEqual(
    [tersKdvAdayi.kalemler[0].iskonto_orani, tersKdvAdayi.kalemler[0].kdv_orani, tersKdvAdayi.kalemler[0].kdv_tutari, tersKdvAdayi.kalemler[0].tutar],
    [1, 10, 49.5, 495]
  );

  // Duz sirali acik etiketli oranlar: Iskonto once, KDV sonra
  const duzEtiketli = metindenFaturaCoz(
    sentetikKalemFaturasi('1 PAROL 500 MG 20 TABLET 8699546090115 10 KUTU 50,00 İskonto %5 KDV %10 47,50 475,00')
  );
  assert.deepEqual(
    [duzEtiketli.kalemler[0].iskonto_orani, duzEtiketli.kalemler[0].kdv_orani, duzEtiketli.kalemler[0].birim_fiyat, duzEtiketli.kalemler[0].kdv_tutari, duzEtiketli.kalemler[0].tutar],
    [5, 10, 50, 47.5, 475]
  );

  // Turkce varyantlar ve barkodsuz satir
  const barkodsuzVaryant = metindenFaturaCoz(
    sentetikKalemFaturasi('1 PAROL 500 MG 20 TABLET 10 KUTU 50,00 KDV: %20 isk.: %7,5 92,50 462,50')
  );
  assert.deepEqual(
    [
      barkodsuzVaryant.kalemler[0].urun_adi,
      barkodsuzVaryant.kalemler[0].miktar,
      barkodsuzVaryant.kalemler[0].birim_fiyat,
      barkodsuzVaryant.kalemler[0].iskonto_orani,
      barkodsuzVaryant.kalemler[0].kdv_orani,
      barkodsuzVaryant.kalemler[0].kdv_tutari,
      barkodsuzVaryant.kalemler[0].tutar
    ],
    ['PAROL 500 MG 20 TABLET', 10, 50, 7.5, 20, 92.5, 462.5]
  );

  const kisaltmaVeYuzdeSonra = metindenFaturaCoz(
    sentetikKalemFaturasi('1 PAROL 500 MG 20 TABLET 8699546090115 10 KUTU 50,00 kdv 10% ISK % 5 47,50 475,00')
  );
  assert.deepEqual(
    [kisaltmaVeYuzdeSonra.kalemler[0].iskonto_orani, kisaltmaVeYuzdeSonra.kalemler[0].kdv_orani, kisaltmaVeYuzdeSonra.kalemler[0].tutar],
    [5, 10, 475]
  );

  // Etiketsiz mevcut konumsal davranis korunur (Isk% sonra KDV%, veya tek KDV%)
  const etiketsizCift = metindenFaturaCoz(
    sentetikKalemFaturasi('1 PAROL 500 MG 20 TABLET 8699546090115 10 KUTU 50,00 %5 %10 47,50 475,00')
  );
  assert.deepEqual(
    [etiketsizCift.kalemler[0].iskonto_orani, etiketsizCift.kalemler[0].kdv_orani, etiketsizCift.kalemler[0].kdv_tutari, etiketsizCift.kalemler[0].tutar],
    [5, 10, 47.5, 475]
  );

  const etiketsizTekKdv = metindenFaturaCoz(
    sentetikKalemFaturasi('1 PAROL 500 MG 20 TABLET 8699546090115 10 KUTU 50,00 %10 50,00 500,00')
  );
  assert.deepEqual(
    [etiketsizTekKdv.kalemler[0].kdv_orani, etiketsizTekKdv.kalemler[0].kdv_tutari, etiketsizTekKdv.kalemler[0].tutar],
    [10, 50, 500]
  );
  assert.ok(etiketsizTekKdv.kalemler[0].iskonto_orani === null || etiketsizTekKdv.kalemler[0].iskonto_orani === 0);
  // KDV ve iskonto oranlari sonda % isaretiyle (5%, 10%) yazildiginda da ayristirilir
  const sondaYuzde = metindenFaturaCoz([
    '1 PAROL 500 MG 8699546090115 10 KUTU 50,00 5% 10% 47,50 475,00',
    '2 AUGMENTIN 1000 MG 2 KUTU 100,00 10% 20,00 200,00'
  ].join('\n'));
  assert.equal(sondaYuzde.kalemler.length, 2);
  assert.deepEqual(
    [sondaYuzde.kalemler[0].iskonto_orani, sondaYuzde.kalemler[0].kdv_orani, sondaYuzde.kalemler[0].kdv_tutari, sondaYuzde.kalemler[0].tutar],
    [5, 10, 47.5, 475]
  );
  assert.deepEqual(
    [sondaYuzde.kalemler[1].iskonto_orani, sondaYuzde.kalemler[1].kdv_orani, sondaYuzde.kalemler[1].kdv_tutari, sondaYuzde.kalemler[1].tutar],
    [null, 10, 20, 200]
  );
  // Barkodsuz ve birimsiz satirda sonda % isaretli oranlar urun adina karismaz
  const barkodsuzSondaYuzde = metindenFaturaCoz('1 PAROL 500 MG 10 50,00 5% 10% 47,50 475,00');
  assert.equal(barkodsuzSondaYuzde.kalemler.length, 1);
  assert.deepEqual(
    [
      barkodsuzSondaYuzde.kalemler[0].urun_adi,
      barkodsuzSondaYuzde.kalemler[0].miktar,
      barkodsuzSondaYuzde.kalemler[0].birim_fiyat,
      barkodsuzSondaYuzde.kalemler[0].iskonto_orani,
      barkodsuzSondaYuzde.kalemler[0].kdv_orani,
      barkodsuzSondaYuzde.kalemler[0].kdv_tutari,
      barkodsuzSondaYuzde.kalemler[0].tutar
    ],
    ['PAROL 500 MG', 10, 50, 5, 10, 47.5, 475]
  );
});

test('yerel OCR metin cozumleyici: bozuk KDV oraninda tekil miktar+birim ciftini korur, oran tahmin etmez', () => {
  // Canli tarayici Tesseract sentetik satir ciktisi: "KDV %10" -> "KDV 410"
  const hamTesseractSatiri = '1 DENEME URUN 2 KUTU 50,00 KDV 410 10,00 100,00';
  const bozukKdv = metindenFaturaCoz(hamTesseractSatiri);
  assert.equal(bozukKdv.kalemler.length, 1);
  const k = bozukKdv.kalemler[0];
  assert.deepEqual(
    [k.urun_adi, k.miktar, k.birim, k.birim_fiyat, k.kdv_orani, k.kdv_tutari, k.tutar],
    ['DENEME URUN', 2, 'KUTU', 50, null, 10, 100]
  );
  assert.ok(k.iskonto_orani === null || k.iskonto_orani === 0);
  const guven = kalemGuveni(k);
  assert.ok(!guven.uyari_bayraklari.some((b) => b.kod === 'tutar_uyusmaz'));
  assert.notEqual(guven.guven, 'yuksek');

  const tamSayiKdvTutari = metindenFaturaCoz('1 DENEME URUN 8699546090115 2 KUTU 750,00 KDV 150 1500,00').kalemler[0];
  assert.deepEqual(
    [tamSayiKdvTutari.miktar, tamSayiKdvTutari.birim_fiyat, tamSayiKdvTutari.kdv_orani, tamSayiKdvTutari.kdv_tutari, tamSayiKdvTutari.tutar],
    [2, 750, null, 150, 1500]
  );

  // Temiz sentetik referans satirinda bilinen KDV yuzdesi korunur
  const temizKdv = metindenFaturaCoz('1 DENEME URUN 2 KUTU 50,00 KDV %10 10,00 100,00');
  assert.equal(temizKdv.kalemler.length, 1);
  assert.deepEqual(
    [
      temizKdv.kalemler[0].urun_adi,
      temizKdv.kalemler[0].miktar,
      temizKdv.kalemler[0].birim,
      temizKdv.kalemler[0].birim_fiyat,
      temizKdv.kalemler[0].kdv_orani,
      temizKdv.kalemler[0].kdv_tutari,
      temizKdv.kalemler[0].tutar
    ],
    ['DENEME URUN', 2, 'KUTU', 50, 10, 10, 100]
  );

  // Bilinen iskonto yuzdesi korunurken bozuk KDV null kalir
  const iskontoVeBozukKdv = metindenFaturaCoz('1 DENEME URUN 2 KUTU 50,00 İskonto %5 KDV 410 9,50 95,00');
  assert.equal(iskontoVeBozukKdv.kalemler.length, 1);
  assert.deepEqual(
    [
      iskontoVeBozukKdv.kalemler[0].miktar,
      iskontoVeBozukKdv.kalemler[0].birim,
      iskontoVeBozukKdv.kalemler[0].birim_fiyat,
      iskontoVeBozukKdv.kalemler[0].iskonto_orani,
      iskontoVeBozukKdv.kalemler[0].kdv_orani,
      iskontoVeBozukKdv.kalemler[0].kdv_tutari,
      iskontoVeBozukKdv.kalemler[0].tutar
    ],
    [2, 'KUTU', 50, 5, null, 9.5, 95]
  );

  // Barkodlu ve MF'li satirlarda uyumluluk korunur
  const barkodluBozukKdv = metindenFaturaCoz('1 DENEME URUN 8699546090115 2 KUTU 50,00 KDV 410 10,00 100,00');
  assert.deepEqual(
    [
      barkodluBozukKdv.kalemler[0].barkod,
      barkodluBozukKdv.kalemler[0].miktar,
      barkodluBozukKdv.kalemler[0].birim,
      barkodluBozukKdv.kalemler[0].birim_fiyat,
      barkodluBozukKdv.kalemler[0].kdv_orani,
      barkodluBozukKdv.kalemler[0].kdv_tutari,
      barkodluBozukKdv.kalemler[0].tutar
    ],
    ['8699546090115', 2, 'KUTU', 50, null, 10, 100]
  );

  const artiMfBozukKdv = metindenFaturaCoz('1 PAROL 500 MG 10+2 KUTU 50,00 KDV 410 45,00 450,00');
  assert.deepEqual(
    [
      artiMfBozukKdv.kalemler[0].urun_adi,
      artiMfBozukKdv.kalemler[0].miktar,
      artiMfBozukKdv.kalemler[0].mf,
      artiMfBozukKdv.kalemler[0].birim,
      artiMfBozukKdv.kalemler[0].birim_fiyat,
      artiMfBozukKdv.kalemler[0].kdv_orani,
      artiMfBozukKdv.kalemler[0].kdv_tutari,
      artiMfBozukKdv.kalemler[0].tutar
    ],
    ['PAROL 500 MG', 10, 2, 'KUTU', 50, null, 45, 450]
  );

  const etiketMfBozukKdv = metindenFaturaCoz('1 AUGMENTIN 1000 MG 5 MF:3 ADET 100,00 KDV 410 5,00 500,00');
  assert.deepEqual(
    [
      etiketMfBozukKdv.kalemler[0].urun_adi,
      etiketMfBozukKdv.kalemler[0].miktar,
      etiketMfBozukKdv.kalemler[0].mf,
      etiketMfBozukKdv.kalemler[0].birim,
      etiketMfBozukKdv.kalemler[0].birim_fiyat,
      etiketMfBozukKdv.kalemler[0].kdv_orani,
      etiketMfBozukKdv.kalemler[0].kdv_tutari,
      etiketMfBozukKdv.kalemler[0].tutar
    ],
    ['AUGMENTIN 1000 MG', 5, 3, 'ADET', 100, null, 5, 500]
  );

  // Urun adinda olcu/adet gecen orneklerde ve belirsiz birim eslesmelerinde yapisal sinir korunur
  const olculuAd = metindenFaturaCoz('1 PAROL 500 MG 20 TABLET 2 KUTU 50,00 KDV 410 10,00 100,00');
  assert.deepEqual(
    [
      olculuAd.kalemler[0].urun_adi,
      olculuAd.kalemler[0].miktar,
      olculuAd.kalemler[0].birim,
      olculuAd.kalemler[0].birim_fiyat,
      olculuAd.kalemler[0].kdv_orani,
      olculuAd.kalemler[0].kdv_tutari,
      olculuAd.kalemler[0].tutar
    ],
    ['PAROL 500 MG 20 TABLET', 2, 'KUTU', 50, null, 10, 100]
  );

  const adIcindeBirim = metindenFaturaCoz('1 BEPANTHOL 2 ADET PAKET 50,00 100,00');
  assert.deepEqual(
    [adIcindeBirim.kalemler[0].urun_adi, adIcindeBirim.kalemler[0].birim_fiyat, adIcindeBirim.kalemler[0].tutar],
    ['BEPANTHOL 2 ADET PAKET', 50, 100]
  );

  const belirsizBirim = metindenFaturaCoz('1 DENEME URUN 2 ADET 3 KUTU 50,00 KDV 410 10,00 100,00');
  assert.equal(belirsizBirim.kalemler.length, 1);
  assert.match(belirsizBirim.kalemler[0].urun_adi, /2 ADET 3 KUTU/);
  assert.equal(belirsizBirim.kalemler[0].kdv_orani, null);
});

test('yerel OCR metin cozumleyici: ayni satirdaki fatura ve vade tarihlerini iki sirada da ayri ayristirir', () => {
  const sentetikFatura = (tarihSatiri) => [
    'ANADOLU ECZA DEPOSU TIC. A.S.',
    'VKN: 1234567890',
    'Fatura No: TRH2026000000789',
    tarihSatiri,
    '1 PAROL 500 MG 20 TABLET 8699546090115 4 KUTU 50,00 %0 %10 20,00 200,00 LOT: P-99 SKT: 30.06.2028',
    'Ödenecek Tutar: 220,00 TL'
  ].join('\n');

  const faturaOnce = metindenFaturaCoz(sentetikFatura('Fatura Tarihi: 05.12.2026   Vade Tarihi: 05.01.2027'));
  assert.deepEqual([faturaOnce.baslik.tarih, faturaOnce.baslik.vade_tarihi], ['2026-12-05', '2027-01-05']);
  assert.deepEqual([faturaOnce.kalemler.length, faturaOnce.kalemler[0].parti_no, faturaOnce.kalemler[0].skt], [1, 'P-99', '2028-06-30']);

  const vadeOnce = metindenFaturaCoz(sentetikFatura('Vade Tarihi: 05.01.2027   Fatura Tarihi: 05.12.2026'));
  assert.deepEqual([vadeOnce.baslik.tarih, vadeOnce.baslik.vade_tarihi], ['2026-12-05', '2027-01-05']);
  assert.equal(vadeOnce.kalemler.length, 1);

  const alternatifEtiket = metindenFaturaCoz(sentetikFatura('Tarih: 2026-12-05   Son Ödeme Tarihi: 2027-01-05'));
  assert.deepEqual([alternatifEtiket.baslik.tarih, alternatifEtiket.baslik.vade_tarihi], ['2026-12-05', '2027-01-05']);

  const ilkGecersizFatura = metindenFaturaCoz(sentetikFatura('Fatura Tarihi: 31.02.2026   Vade Tarihi: 05.01.2027'));
  assert.deepEqual([ilkGecersizFatura.baslik.tarih, ilkGecersizFatura.baslik.vade_tarihi], [null, '2027-01-05']);

  const ilkGecersizVade = metindenFaturaCoz(sentetikFatura('Vade Tarihi: 31.02.2027   Fatura Tarihi: 05.12.2026'));
  assert.deepEqual([ilkGecersizVade.baslik.tarih, ilkGecersizVade.baslik.vade_tarihi], ['2026-12-05', null]);

  const tekilEtiketOnceTarih = metindenFaturaCoz(sentetikFatura('05.12.2026 Fatura Tarihi\n05.01.2027 Vade Tarihi'));
  assert.deepEqual([tekilEtiketOnceTarih.baslik.tarih, tekilEtiketOnceTarih.baslik.vade_tarihi], ['2026-12-05', '2027-01-05']);
});

test('yerel OCR metin cozumleyici: tek haneli gun/ay tarihlerini ve etiketli SKT tarihini normalleştirir, gecersiz/kismi tarihleri yok sayar', () => {
  const sentetikFatura = (tarihSatiri, kalemSatiri = '1 PAROL 500 MG 20 TABLET 8699546090115 4 KUTU 50,00 %0 %10 20,00 200,00 LOT: P-99 SKT 2.7.2028') => [
    'ANADOLU ECZA DEPOSU TIC. A.S.',
    'VKN: 1234567890',
    'Fatura No: KSA2026000000101',
    tarihSatiri,
    kalemSatiri,
    'Ödenecek Tutar: 220,00 TL'
  ].join('\n');

  const tekHaneli = metindenFaturaCoz(sentetikFatura('Fatura Tarihi: 9.2.2026 Vade Tarihi: 1/3/2026'));
  assert.deepEqual([tekHaneli.baslik.tarih, tekHaneli.baslik.vade_tarihi], ['2026-02-09', '2026-03-01']);
  assert.equal(tekHaneli.kalemler.length, 1);
  assert.deepEqual([tekHaneli.kalemler[0].parti_no, tekHaneli.kalemler[0].skt, tekHaneli.kalemler[0].tutar], ['P-99', '2028-07-02', 200]);

  const tersSira = metindenFaturaCoz(
    sentetikFatura(
      'Vade Tarihi: 1/3/2026 Fatura Tarihi: 9-2-2026',
      '1 PAROL 500 MG 20 TABLET 8699546090115 4 KUTU 50,00 %0 %10 20,00 200,00 SKT: 2.7.2028'
    )
  );
  assert.deepEqual([tersSira.baslik.tarih, tersSira.baslik.vade_tarihi], ['2026-02-09', '2026-03-01']);
  assert.deepEqual([tersSira.kalemler[0].skt, tersSira.kalemler[0].tutar], ['2028-07-02', 200]);

  const sktUzunEtiket = metindenFaturaCoz(
    sentetikFatura(
      'Fatura Tarihi: 05.12.2026   Vade Tarihi: 2027-01-05',
      '1 PAROL 500 MG 20 TABLET 8699546090115 4 KUTU 50,00 %0 %10 20,00 200,00 Son Kullanma Tarihi 2.7.2028'
    )
  );
  assert.deepEqual([sktUzunEtiket.baslik.tarih, sktUzunEtiket.baslik.vade_tarihi], ['2026-12-05', '2027-01-05']);
  assert.deepEqual([sktUzunEtiket.kalemler[0].skt, sktUzunEtiket.kalemler[0].tutar], ['2028-07-02', 200]);

  // Gecersiz takvim tarihi, iki haneli yil ve kismi tarihler yok sayilir; ayni satirdaki diger alan karismaz
  const gecersizTakvim = metindenFaturaCoz(
    sentetikFatura(
      'Fatura Tarihi: 31.2.2026 Vade Tarihi: 1/3/2026',
      '1 Deneme ürün 2 KUTU 50,00 %10 10,00 100,00 LOT: 1234567890123 SKT 31.2.2026'
    )
  );
  assert.deepEqual([gecersizTakvim.baslik.tarih, gecersizTakvim.baslik.vade_tarihi], [null, '2026-03-01']);
  assert.deepEqual([gecersizTakvim.kalemler[0].parti_no, gecersizTakvim.kalemler[0].skt, gecersizTakvim.kalemler[0].tutar], ['1234567890123', null, 100]);

  const gecersizVade = metindenFaturaCoz(sentetikFatura('Fatura Tarihi: 9.2.2026 Vade Tarihi: 31.2.2026'));
  assert.deepEqual([gecersizVade.baslik.tarih, gecersizVade.baslik.vade_tarihi], ['2026-02-09', null]);

  const ikiHaneliYil = metindenFaturaCoz(sentetikFatura('Fatura Tarihi: 9.2.26 Vade Tarihi: 1/3/2026'));
  assert.deepEqual([ikiHaneliYil.baslik.tarih, ikiHaneliYil.baslik.vade_tarihi], [null, '2026-03-01']);

  const ikiHaneliYilVade = metindenFaturaCoz(sentetikFatura('Fatura Tarihi: 9.2.2026 Vade Tarihi: 01/03/26'));
  assert.deepEqual([ikiHaneliYilVade.baslik.tarih, ikiHaneliYilVade.baslik.vade_tarihi], ['2026-02-09', null]);

  const kismiAyYil = metindenFaturaCoz(sentetikFatura('Fatura Tarihi: 2.2026 Vade Tarihi: 1/3/2026'));
  assert.deepEqual([kismiAyYil.baslik.tarih, kismiAyYil.baslik.vade_tarihi], [null, '2026-03-01']);

  const kismiGunAy = metindenFaturaCoz(sentetikFatura('Fatura Tarihi: 9.2 Vade Tarihi: 2026-03'));
  assert.deepEqual([kismiGunAy.baslik.tarih, kismiGunAy.baslik.vade_tarihi], [null, null]);

  const onceGecersizSonraEtiket = metindenFaturaCoz(sentetikFatura('9.2.2026 Fatura Tarihi: 31.2.2026'));
  assert.equal(onceGecersizSonraEtiket.baslik.tarih, null);
  // Ay/Yil bicimindeki SKT (06/2028, 02.2028 artik yil) o ayin son gunune cevrilir; gecersiz ay yok sayilir
  const ayYilSkt = metindenFaturaCoz([
    '1 PAROL 500 MG 8699546090115 2 KUTU 50,00 %10 10,00 100,00 SKT: 06/2028',
    '2 AUGMENTIN 1000 MG 8699525095328 1 KUTU 80,00 %10 8,00 80,00 SKT: 02.2028',
    '3 MAJEZIK 100 MG 8699546010014 1 KUTU 40,00 %10 4,00 40,00 SKT: 13/2028'
  ].join('\n'));
  assert.equal(ayYilSkt.kalemler.length, 3);
  assert.equal(ayYilSkt.kalemler[0].skt, '2028-06-30');
  assert.equal(ayYilSkt.kalemler[1].skt, '2028-02-29');
  assert.equal(ayYilSkt.kalemler[2].skt, null);
});

test('yerel OCR metin cozumleyici: ayni satirdaki toplam etiketlerini kendi diliminden ayristirir', () => {
  const sentetikAltBilgi = (altSatir, kalemli = true) => [
    'ANADOLU ECZA DEPOSU TIC. A.S.',
    'VKN: 1234567890',
    'Fatura No: TPL2026000000101',
    'Fatura Tarihi: 05.12.2026',
    ...(kalemli ? ['1 PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %0 %10 10,00 100,00'] : []),
    altSatir
  ].join('\n');

  const yatay = metindenFaturaCoz(sentetikAltBilgi('Ara Toplam: 100,00 TL  Toplam KDV: 10,00 TL  Genel Toplam: 110,00 TL'));
  assert.deepEqual([yatay.baslik.kdv_haric, yatay.baslik.iskonto, yatay.baslik.kdv, yatay.baslik.toplam], [100, null, 10, 110]);
  assert.equal(yatay.kalemler.length, 1);

  const iskontolu = metindenFaturaCoz(sentetikAltBilgi('Mal Hizmet Toplam Tutarı: 1.250,00 TL  Toplam İskonto: 50,00 TL  Hesaplanan KDV (%10): 110,00 TL  Ödenecek Tutar: 1.360,00 TL'));
  assert.deepEqual([iskontolu.baslik.kdv_haric, iskontolu.baslik.iskonto, iskontolu.baslik.kdv, iskontolu.baslik.toplam], [1250, 50, 110, 1360]);
  assert.equal(iskontolu.kalemler.length, 1);

  const tersSira = metindenFaturaCoz(sentetikAltBilgi('Vergiler Dahil Toplam Tutar: 110,00 TL  KDV Tutarı: 10,00 TL  İskonto Toplam: 5,00 TL  KDV Hariç: 100,00 TL'));
  assert.deepEqual([tersSira.baslik.kdv_haric, tersSira.baslik.iskonto, tersSira.baslik.kdv, tersSira.baslik.toplam], [100, 5, 10, 110]);
  assert.equal(tersSira.kalemler.length, 1);

  const eksikIlk = metindenFaturaCoz(sentetikAltBilgi('Ara Toplam:   Toplam KDV: 10,00 TL', false));
  assert.deepEqual([eksikIlk.baslik.kdv_haric, eksikIlk.baslik.iskonto, eksikIlk.baslik.kdv, eksikIlk.baslik.toplam], [null, null, 10, null]);
  assert.equal(eksikIlk.kalemler.length, 0);

  const eksikKdvOranli = metindenFaturaCoz(sentetikAltBilgi('Toplam İskonto:   Hesaplanan KDV (%10):   Genel Toplam: 110,00 TL', false));
  assert.deepEqual([eksikKdvOranli.baslik.kdv_haric, eksikKdvOranli.baslik.iskonto, eksikKdvOranli.baslik.kdv, eksikKdvOranli.baslik.toplam], [null, null, null, 110]);
  assert.equal(eksikKdvOranli.kalemler.length, 0);

  const eksikBoslukluKdvOrani = metindenFaturaCoz(sentetikAltBilgi('Hesaplanan KDV % 10   Genel Toplam: 110,00 TL', false));
  assert.deepEqual([eksikBoslukluKdvOrani.baslik.kdv_haric, eksikBoslukluKdvOrani.baslik.iskonto, eksikBoslukluKdvOrani.baslik.kdv, eksikBoslukluKdvOrani.baslik.toplam], [null, null, null, 110]);
  assert.equal(eksikBoslukluKdvOrani.kalemler.length, 0);

  const boslukluKdvOraniTutarli = metindenFaturaCoz(sentetikAltBilgi('Hesaplanan KDV % 10: 100,00  Genel Toplam: 1.100,00 TL', false));
  assert.deepEqual([boslukluKdvOraniTutarli.baslik.kdv_haric, boslukluKdvOraniTutarli.baslik.iskonto, boslukluKdvOraniTutarli.baslik.kdv, boslukluKdvOraniTutarli.baslik.toplam], [null, null, 100, 1100]);
  assert.equal(boslukluKdvOraniTutarli.kalemler.length, 0);

  const ayriSatirVaryant = metindenFaturaCoz(sentetikAltBilgi('Matrah Toplam: 100,00 TL\nKDV Tutarı: 10,00 TL\nVergiler Dahil: 110,00 TL', false));
  assert.deepEqual([ayriSatirVaryant.baslik.kdv_haric, ayriSatirVaryant.baslik.kdv, ayriSatirVaryant.baslik.toplam], [100, 10, 110]);
  assert.equal(ayriSatirVaryant.kalemler.length, 0);
  // Alt satira dusen toplam tutarlari (etiket ust satirda, tutar sonraki satirda) ayristirilir
  const altSatirToplam = metindenFaturaCoz([
    'ANADOLU ECZA DEPOSU A.S.',
    'Fatura No: ALT202600000001',
    'MAL HİZMET TOPLAM TUTARI:',
    '1.000,00 TL',
    'HESAPLANAN KDV:',
    '100,00 TL',
    'ÖDENECEK TUTAR:',
    '1.100,00 TL'
  ].join('\n'));
  assert.equal(altSatirToplam.baslik.kdv_haric, 1000);
  assert.equal(altSatirToplam.baslik.kdv, 100);
  assert.equal(altSatirToplam.baslik.toplam, 1100);

  // Etiket altindaki tarih tutar olarak alinmaz
  const altSatirTarih = metindenFaturaCoz([
    'GENEL TOPLAM:',
    '12.12.2026'
  ].join('\n'));
  assert.equal(altSatirTarih.baslik.toplam, null);
});

test('yerel OCR metin cozumleyici: etiketli bosluklu GIB fatura numarasini birlestirir, bitisik ve ilgisiz formatlari korur', () => {
  const sentetikFaturaNo = (noSatiri, tarihSatiri = 'Fatura Tarihi: 05.12.2026') => [
    'ANADOLU ECZA DEPOSU TIC. A.S.',
    'VKN: 1234567890',
    noSatiri,
    ...(tarihSatiri ? [tarihSatiri] : []),
    '1 PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %0 %10 10,00 100,00',
    'Ödenecek Tutar: 110,00 TL'
  ].join('\n');

  // Acik etiketli bosluklu kanonik GIB numaralari birlestirilir
  const tamBosluklu = metindenFaturaCoz(sentetikFaturaNo('Fatura No: ABC 2026 000000101'));
  assert.equal(tamBosluklu.baslik.fatura_no, 'ABC2026000000101');
  assert.equal(tamBosluklu.baslik.tarih, '2026-12-05');
  assert.equal(tamBosluklu.kalemler.length, 1);

  assert.equal(metindenFaturaCoz(sentetikFaturaNo('Fatura No: abc 2026 000000101')).baslik.fatura_no, 'ABC2026000000101');
  assert.equal(metindenFaturaCoz(sentetikFaturaNo('Belge No: A1B 2026000000202')).baslik.fatura_no, 'A1B2026000000202');
  assert.equal(metindenFaturaCoz(sentetikFaturaNo('Seri Sıra: XYZ2026 000000303')).baslik.fatura_no, 'XYZ2026000000303');
  assert.equal(metindenFaturaCoz(sentetikFaturaNo('Seri/Sıra: DEP 2026 000000404')).baslik.fatura_no, 'DEP2026000000404');
  assert.equal(metindenFaturaCoz(sentetikFaturaNo('Seri-Sıra No: ECZ 2026 000000505')).baslik.fatura_no, 'ECZ2026000000505');

  const ayniSatirTarihli = metindenFaturaCoz(sentetikFaturaNo('Fatura No: ABC 2026 000000101   Fatura Tarihi: 05.12.2026', null));
  assert.deepEqual([ayniSatirTarihli.baslik.fatura_no, ayniSatirTarihli.baslik.tarih], ['ABC2026000000101', '2026-12-05']);

  // Bitisik GIB ve manuel numaralar degismez
  assert.equal(metindenFaturaCoz(sentetikFaturaNo('Fatura No: ABC2026000000123')).baslik.fatura_no, 'ABC2026000000123');
  assert.equal(metindenFaturaCoz(sentetikFaturaNo('ABC2026000000777')).baslik.fatura_no, 'ABC2026000000777');
  assert.equal(metindenFaturaCoz(sentetikFaturaNo('Fatura No: MAN-2026/0045')).baslik.fatura_no, 'MAN-2026/0045');

  // Etiketsiz, gecersiz uzunluklu, ilgisiz veya serbest manuel bosluklu formatlar birlestirilmez
  assert.equal(metindenFaturaCoz(sentetikFaturaNo('ABC 2026 000000101')).baslik.fatura_no, null);
  assert.equal(metindenFaturaCoz(sentetikFaturaNo('Sipariş No: ABC 2026 000000101')).baslik.fatura_no, null);
  assert.equal(metindenFaturaCoz(sentetikFaturaNo('Fatura No: ABC 2026 0000001019')).baslik.fatura_no, null);
  assert.equal(metindenFaturaCoz(sentetikFaturaNo('Fatura No: ABC 2026 00000010')).baslik.fatura_no, null);
  assert.equal(metindenFaturaCoz(sentetikFaturaNo('Fatura No: ABC 1999 000000101')).baslik.fatura_no, null);
  assert.equal(metindenFaturaCoz(sentetikFaturaNo('Fatura No: MAN 2026 45')).baslik.fatura_no, null);
  const fazlaHarfli = metindenFaturaCoz(sentetikFaturaNo('Fatura No: ABCD 2026 000000101'));
  assert.equal(fazlaHarfli.baslik.fatura_no, null);
  assert.ok(fazlaHarfli.kaynak.uyarilar.some((u) => u.includes('ABCD2026000000101')));
  assert.equal(metindenFaturaCoz(sentetikFaturaNo('Fatura No: VKN 2026 000000101')).baslik.fatura_no, null);
  // Alt satira dusen fatura no, fatura tarihi ve vade tarihi ayristirilir
  const altSatirBaslik = metindenFaturaCoz([
    'ANADOLU ECZA DEPOSU A.S.',
    'FATURA NO:',
    'DEP-2026-445',
    'FATURA TARİHİ:',
    '12.12.2026',
    'VADE TARİHİ:',
    '11.01.2027'
  ].join('\n'));
  assert.equal(altSatirBaslik.baslik.fatura_no, 'DEP-2026-445');
  assert.equal(altSatirBaslik.baslik.tarih, '2026-12-12');
  assert.equal(altSatirBaslik.baslik.vade_tarihi, '2027-01-11');

  // Etiket altindaki baska bir etiket fatura no olarak alinmaz
  const altSatirEtiket = metindenFaturaCoz([
    'FATURA NO:',
    'FATURA TARİHİ: 12.12.2026'
  ].join('\n'));
  assert.equal(altSatirEtiket.baslik.fatura_no, null);
  assert.equal(altSatirEtiket.baslik.tarih, '2026-12-12');
});

test('yerel OCR metin cozumleyici: karisik satici/alici satirinda yalnizca acik satici VKN/TCKN alir, aliciyi atamaz', () => {
  const sentetikVkn = (vknSatiri) => [
    'ANADOLU ECZA DEPOSU TIC. A.S.',
    vknSatiri,
    'Fatura No: VKN2026000000101',
    'Fatura Tarihi: 05.12.2026',
    'ETTN: 11111111-2222-4333-8444-555555555555',
    '1 PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %0 %10 10,00 100,00',
    'Ödenecek Tutar: 110,00 TL'
  ].join('\n');

  // Karisik sutunlarda sira fark etmeksizin acik satici/tedarikci VKN veya TCKN alinir
  const saticiOnce = metindenFaturaCoz(sentetikVkn('Satıcı VKN: 1234567890   Alıcı VKN: 9876543210'));
  assert.equal(saticiOnce.baslik.tedarikci_vkn, '1234567890');
  assert.equal(saticiOnce.baslik.ettn, '11111111-2222-4333-8444-555555555555');
  assert.equal(saticiOnce.baslik.fatura_no, 'VKN2026000000101');
  assert.equal(saticiOnce.baslik.tarih, '2026-12-05');
  assert.equal(saticiOnce.kalemler.length, 1);

  const aliciOnce = metindenFaturaCoz(sentetikVkn('Alıcı VKN: 9876543210   Satıcı VKN: 1234567890'));
  assert.equal(aliciOnce.baslik.tedarikci_vkn, '1234567890');
  assert.equal(aliciOnce.kalemler.length, 1);

  const tedarikciTckn = metindenFaturaCoz(sentetikVkn('Alıcı TCKN: 98765432101   Tedarikçi TCKN: 12345678901'));
  assert.equal(tedarikciTckn.baslik.tedarikci_vkn, '12345678901');
  assert.equal(tedarikciTckn.kalemler.length, 1);

  const ocrDuzeltmeli = metindenFaturaCoz(sentetikVkn('Sayın Yıldız Eczanesi VKN: 9876543210   Satıcı Vergi Kimlik No: 123456789O'));
  assert.equal(ocrDuzeltmeli.baslik.tedarikci_vkn, '1234567890');

  const vknTcknBirlesik = metindenFaturaCoz(sentetikVkn('Müşteri VKN: 9876543210 | Satıcı VKN/TCKN: 123456789S'));
  assert.equal(vknTcknBirlesik.baslik.tedarikci_vkn, '1234567895');

  // Karisik satirda acik satici etiketi yoksa veya gecersizse alici kimligi asla atanmaz
  assert.equal(metindenFaturaCoz(sentetikVkn('VKN: 1234567890   Alıcı VKN: 9876543210')).baslik.tedarikci_vkn, null);
  assert.equal(metindenFaturaCoz(sentetikVkn('Satıcı: Anadolu Ecza Deposu   Alıcı VKN: 9876543210')).baslik.tedarikci_vkn, null);
  assert.equal(metindenFaturaCoz(sentetikVkn('Satıcı VKN: 123456789   Alıcı VKN: 9876543210')).baslik.tedarikci_vkn, null);
  assert.equal(metindenFaturaCoz(sentetikVkn('Satıcı VKN: 123456789012   Alıcı VKN: 9876543210')).baslik.tedarikci_vkn, null);

  // Hem etiketsiz sezgisel hem gecerli acik satici eslesmesi varsa acik satici tercih edilir
  assert.equal(
    metindenFaturaCoz(sentetikVkn('VKN: 1111111111\nSatıcı VKN: 2222222222   Alıcı VKN: 9876543210')).baslik.tedarikci_vkn,
    '2222222222'
  );
  assert.equal(
    metindenFaturaCoz(sentetikVkn('VKN: 1111111111   Tedarikçi VKN: 2222222222')).baslik.tedarikci_vkn,
    '2222222222'
  );
  // Acik satici degeri gecersizse gecerli sezgisel satici eslesmesi korunur
  assert.equal(
    metindenFaturaCoz(sentetikVkn('VKN: 1111111111\nSatıcı VKN: 12345   Alıcı VKN: 9876543210')).baslik.tedarikci_vkn,
    '1111111111'
  );

  // Yalnizca alici satirlari reddedilir
  assert.equal(metindenFaturaCoz(sentetikVkn('Alıcı VKN: 9876543210')).baslik.tedarikci_vkn, null);
  assert.equal(metindenFaturaCoz(sentetikVkn('Alıcı TCKN: 98765432101')).baslik.tedarikci_vkn, null);
  assert.equal(metindenFaturaCoz(sentetikVkn('Müşteri Vergi No: 9876543210')).baslik.tedarikci_vkn, null);
  assert.equal(metindenFaturaCoz(sentetikVkn('Sayın Yıldız Eczanesi VKN: 9876543210')).baslik.tedarikci_vkn, null);

  // Tekil satici satirlari (etiketsiz ve acik) regresyonsuz calisir
  assert.equal(metindenFaturaCoz(sentetikVkn('VKN: 1234567890')).baslik.tedarikci_vkn, '1234567890');
  assert.equal(metindenFaturaCoz(sentetikVkn('TCKN: 12345678901')).baslik.tedarikci_vkn, '12345678901');
  assert.equal(metindenFaturaCoz(sentetikVkn('Vergi Kimlik No: 1234567890')).baslik.tedarikci_vkn, '1234567890');
  assert.equal(metindenFaturaCoz(sentetikVkn('Satıcı VKN: 1234567890')).baslik.tedarikci_vkn, '1234567890');

  // Kesin QR verisi karisik satirdaki acik satici VKN degerini de gecersiz kilar
  const qr = qrCoz(JSON.stringify({ vkntckn: '9999999999', no: 'QR2026000000009' }));
  assert.equal(metindenFaturaCoz(sentetikVkn('Satıcı VKN: 1234567890   Alıcı VKN: 9876543210'), qr).baslik.tedarikci_vkn, '9999999999');
});

test('yerel OCR metin cozumleyici: ayni acik satici VKN/TCKN tekrarini korur, celiskide bos birakir ve sezgisele dusmez', () => {
  const sentetikCokluVkn = (...ekSatirlar) => [
    'ANADOLU ECZA DEPOSU TIC. A.S.',
    ...ekSatirlar,
    'Fatura No: VKN2026000000202',
    'Fatura Tarihi: 05.12.2026',
    'ETTN: 11111111-2222-4333-8444-555555555555',
    '1 PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %0 %10 10,00 100,00',
    'Ödenecek Tutar: 110,00 TL'
  ].join('\n');

  // Ayni acik satici VKN/TCKN farkli sayfalarda veya ayni satirda tekrarlaniyorsa korunur
  const ayniCokSayfa = metindenFaturaCoz(
    sentetikCokluVkn('Satıcı VKN: 1234567890   Alıcı VKN: 9876543210', '--- SAYFA 2 ---', 'Tedarikçi Vergi Kimlik No: 123456789O')
  );
  assert.equal(ayniCokSayfa.baslik.tedarikci_vkn, '1234567890');
  assert.equal(ayniCokSayfa.baslik.fatura_no, 'VKN2026000000202');
  assert.equal(ayniCokSayfa.kalemler.length, 1);

  assert.equal(
    metindenFaturaCoz(sentetikCokluVkn('Satıcı VKN: 1234567890   Tedarikçi VKN: 1234567890')).baslik.tedarikci_vkn,
    '1234567890'
  );

  // Farkli sayfalarda veya ayni satirda birden fazla farkli gecerli acik satici degeri varsa bos birakilir
  const celiskiliSayfalar = metindenFaturaCoz(
    sentetikCokluVkn('Satıcı VKN: 1234567890   Alıcı VKN: 9876543210', '--- SAYFA 2 ---', 'Satıcı VKN: 2222222222   Alıcı VKN: 9876543210')
  );
  assert.equal(celiskiliSayfalar.baslik.tedarikci_vkn, null);
  assert.equal(celiskiliSayfalar.baslik.fatura_no, 'VKN2026000000202');
  assert.equal(celiskiliSayfalar.baslik.ettn, '11111111-2222-4333-8444-555555555555');
  assert.equal(celiskiliSayfalar.kalemler.length, 1);

  assert.equal(
    metindenFaturaCoz(sentetikCokluVkn('Satıcı VKN: 1234567890   Tedarikçi TCKN: 22222222221')).baslik.tedarikci_vkn,
    null
  );

  // Celiskili acik satici degerlerinde etiketsiz sezgisel VKN tahmini devreye girmez (once veya sonra)
  assert.equal(
    metindenFaturaCoz(sentetikCokluVkn('VKN: 3333333333', 'Satıcı VKN: 1234567890', '--- SAYFA 2 ---', 'Tedarikçi VKN: 2222222222')).baslik.tedarikci_vkn,
    null
  );
  assert.equal(
    metindenFaturaCoz(sentetikCokluVkn('Satıcı VKN: 1234567890', 'Satıcı VKN: 2222222222', 'VKN: 3333333333')).baslik.tedarikci_vkn,
    null
  );

  // Gecersiz acik satici degeri tekil gecerli acik satici degerini bozmaz
  assert.equal(
    metindenFaturaCoz(sentetikCokluVkn('Satıcı VKN: 1234567890', '--- SAYFA 2 ---', 'Satıcı VKN: 12345')).baslik.tedarikci_vkn,
    '1234567890'
  );

  // QR onceligi celiskili acik satici VKN durumunda da korunur
  const qr = qrCoz(JSON.stringify({ vkntckn: '9999999999', no: 'QR2026000000009' }));
  assert.equal(
    metindenFaturaCoz(sentetikCokluVkn('Satıcı VKN: 1234567890', '--- SAYFA 2 ---', 'Satıcı VKN: 2222222222'), qr).baslik.tedarikci_vkn,
    '9999999999'
  );
  // Alt satira dusen acik satici VKN ve sezgisel VKN ayristirilir; alici VKN alinmaz
  const altSatirSaticiVkn = metindenFaturaCoz([
    'ANADOLU ECZA DEPOSU A.S.',
    'SATICI VKN:',
    '1234567890',
    'ALICI VKN:',
    '9999999999'
  ].join('\n'));
  assert.equal(altSatirSaticiVkn.baslik.tedarikci_vkn, '1234567890');

  const altSatirSezgiselVkn = metindenFaturaCoz([
    'ANADOLU ECZA DEPOSU A.S.',
    'VERGİ NO:',
    '9876543210'
  ].join('\n'));
  assert.equal(altSatirSezgiselVkn.baslik.tedarikci_vkn, '9876543210');

  const altSatirSadeceAliciVkn = metindenFaturaCoz([
    'ALICI VKN:',
    '9999999999'
  ].join('\n'));
  assert.equal(altSatirSadeceAliciVkn.baslik.tedarikci_vkn, null);
});

test('yerel OCR metin cozumleyici: acik ETTN satirini tercih eder, sonraki satir ETTN ve belirsiz UUID durumlarini ayristirir', () => {
  const U1 = 'aaaaaaaa-1111-4222-8333-444444444444';
  const U2 = 'bbbbbbbb-2222-4333-8444-555555555555';
  const U3 = 'cccccccc-3333-4444-8555-666666666666';
  const sentetikEttn = (...ekSatirlar) => [
    'ANADOLU ECZA DEPOSU TIC. A.S.',
    'VKN: 1234567890',
    'Fatura No: ETN2026000000101',
    'Fatura Tarihi: 05.12.2026',
    ...ekSatirlar,
    '1 PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %0 %10 10,00 100,00',
    'Ödenecek Tutar: 110,00 TL'
  ].join('\n');

  // Onceki etiketsiz UUID yerine sonraki acik ETTN satiri secilir ve kucuk harfe normalize edilir
  const sonraAcik = metindenFaturaCoz(sentetikEttn(`Referans: ${U1.toUpperCase()}`, `ETTN: ${U2.toUpperCase()}`));
  assert.equal(sonraAcik.baslik.ettn, U2);
  assert.equal(sonraAcik.baslik.tedarikci_vkn, '1234567890');
  assert.equal(sonraAcik.baslik.fatura_no, 'ETN2026000000101');
  assert.equal(sonraAcik.kalemler.length, 1);

  // Ayni satirda once veya sonra baska UUID olsa da ETTN etiketine bagli UUID alinir
  assert.equal(metindenFaturaCoz(sentetikEttn(`Ref: ${U1}   ETTN: ${U2.toUpperCase()}`)).baslik.ettn, U2);
  assert.equal(metindenFaturaCoz(sentetikEttn(`ETTN: ${U2}   Ref: ${U1}`)).baslik.ettn, U2);
  assert.equal(metindenFaturaCoz(sentetikEttn(`ETTN No: ${U2.toUpperCase()}`)).baslik.ettn, U2);
  assert.equal(metindenFaturaCoz(sentetikEttn(`ettn = ${U2.toUpperCase()}`)).baslik.ettn, U2);
  assert.equal(metindenFaturaCoz(sentetikEttn(`ETTN ${U2.toUpperCase()}`)).baslik.ettn, U2);

  // Yalnizca ETTN etiketi satirindan hemen sonraki bos olmayan normalize satirdaki UUID alinir
  assert.equal(metindenFaturaCoz(sentetikEttn(`Sipariş: ${U1}`, 'ETTN:', '', `   ${U2.toUpperCase()}   `)).baslik.ettn, U2);
  assert.equal(metindenFaturaCoz(sentetikEttn('ETTN', U2.toUpperCase())).baslik.ettn, U2);

  // ETTN etiketi satirindan sonraki satir guvenli tekil UUID degilse tahmin yapilmaz
  assert.equal(metindenFaturaCoz(sentetikEttn('ETTN:', `İrsaliye Ref: ${U1}`, `Sipariş Ref: ${U2}`)).baslik.ettn, null);
  assert.equal(metindenFaturaCoz(sentetikEttn('ETTN:', `${U1} ${U2}`)).baslik.ettn, null);

  // Ayni acik ETTN birden fazla sayfada/satirda tekrarlaniyorsa celiski sayilmaz
  assert.equal(metindenFaturaCoz(sentetikEttn(`ETTN: ${U2}`, '--- SAYFA 2 ---', `ETTN: ${U2.toUpperCase()}`)).baslik.ettn, U2);

  // Tekil etiketsiz UUID yedegi korunur (ayni UUID tekrar etse bile)
  assert.equal(metindenFaturaCoz(sentetikEttn(U1.toUpperCase())).baslik.ettn, U1);
  assert.equal(metindenFaturaCoz(sentetikEttn(`Ref: ${U1}`, `Not: ${U1.toUpperCase()}`)).baslik.ettn, U1);

  // Birden fazla farkli etiketsiz UUID varsa tahmin edilmez
  assert.equal(metindenFaturaCoz(sentetikEttn(`Ref 1: ${U1}`, `Ref 2: ${U2}`)).baslik.ettn, null);

  // Celiskili acik ETTN degerleri varsa tahmin edilmez
  assert.equal(metindenFaturaCoz(sentetikEttn(`ETTN: ${U1}`, `ETTN: ${U2}`)).baslik.ettn, null);
  assert.equal(metindenFaturaCoz(sentetikEttn(`ETTN: ${U1}  ETTN: ${U2}`)).baslik.ettn, null);
  assert.equal(metindenFaturaCoz(sentetikEttn(`ETTN: ${U1}`, 'ETTN:', U2)).baslik.ettn, null);

  // QR verisindeki ETTN her durumda OCR sonucuna ustun gelir
  const qr = qrCoz(JSON.stringify({ ettn: U3.toUpperCase(), vkntckn: '9999999999', no: 'QR2026000000999', tarih: '06.12.2026' }));
  assert.equal(metindenFaturaCoz(sentetikEttn(`ETTN: ${U1}`), qr).baslik.ettn, U3.toUpperCase());
  assert.equal(metindenFaturaCoz(sentetikEttn(`ETTN: ${U1}`, `ETTN: ${U2}`), qr).baslik.ettn, U3.toUpperCase());
  assert.equal(metindenFaturaCoz(sentetikEttn(U1, U2), qr).baslik.ettn, U3.toUpperCase());
});

test('yerel OCR metin cozumleyici: kosul/aciklama satirlarinda belge tipini bozmaz, gercek baslik ve degerleri korur', () => {
  const sentetikBelgeTipi = (...ekSatirlar) => [
    'ANADOLU ECZA DEPOSU TIC. A.S.',
    'VKN: 1234567890',
    'Fatura No: BLG2026000000101',
    'Fatura Tarihi: 05.12.2026',
    ...ekSatirlar,
    '1 PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %0 %10 10,00 100,00',
    'Ödenecek Tutar: 110,00 TL'
  ].join('\n');

  // Siradan kosul, not, aciklama ve tablo sutun satirlari alis faturasini iade veya fiyat_farki yapmaz
  const yanlisPozitifSatirlar = [
    'Fiyat farkı talepleri bir sonraki aya aktarılır',
    'IADE koşulları için depoya başvurun',
    'İade ve değişim süresi 7 gündür.',
    'Not: Fiyat farkı faturası ay sonunda ayrıca düzenlenir.',
    'Açıklama: Hasarlı ürünler için iade faturası düzenleyiniz.',
    'Satıştan iade talepleri 7 gün içinde değerlendirilir.',
    'Alınan iade ürünleri depo onayına tabidir.',
    'İade / değişim şartları arka sayfadadır.',
    'Belge tipi iade koşullarına göre belirlenir.',
    'Sıra  Ürün Adı   Birim Fiyat   Fiyat Farkı   Tutar',
    'Sıra  Ürün Adı   Miktar   İade   Tutar'
  ];

  for (const satir of yanlisPozitifSatirlar) {
    const metin = sentetikBelgeTipi(satir);
    assert.equal(belgeTipiBul(metin), 'alis', `belgeTipiBul -> alis: ${satir}`);
    const sonuc = metindenFaturaCoz(metin);
    assert.equal(sonuc.belge_tipi, 'alis', `metindenFaturaCoz -> alis: ${satir}`);
    assert.equal(sonuc.baslik.tedarikci_vkn, '1234567890', `vkn korunur: ${satir}`);
    assert.equal(sonuc.baslik.fatura_no, 'BLG2026000000101', `fatura_no korunur: ${satir}`);
    assert.equal(sonuc.baslik.tarih, '2026-12-05', `tarih korunur: ${satir}`);
    assert.equal(sonuc.kalemler.length, 1, `kalem korunur: ${satir}`);
  }

  // Gercek iade basliklari, etiketli degerler, acik iade varyantlari ve tekil/ASCII kisa degerler korunur
  const iadeSatirlari = [
    'İADE FATURASI',
    'IADE FATURASI',
    'İade Faturası',
    'E-FATURA - İADE FATURASI',
    '*** İADE FATURASI ***',
    'ANADOLU ECZA DEPOSU TIC. A.S.   İADE FATURASI',
    'İADE',
    'IADE',
    'iade',
    'Belge Tipi:\nIADE',
    'Belge Tipi: İADE',
    'Belge Tipi: IADE',
    'Fatura Tipi: İADE   Senaryo: TİCARİFATURA',
    'Belge Türü: İade Faturası',
    'SATIŞTAN İADE',
    'SATISTAN IADE',
    'Satıştan İade Faturası',
    'ALINAN İADE',
    'ALINAN IADE',
    'Alınan İade Faturası',
    'ALIŞ İADE',
    'ALIS IADE',
    'Alıştan İade',
    'ANADOLU ECZA DEPOSU   SATIŞTAN İADE',
    'ALINAN İADE   Fatura No: BLG2026000000101'
  ];

  for (const satir of iadeSatirlari) {
    const metin = sentetikBelgeTipi(satir);
    assert.equal(belgeTipiBul(metin), 'iade', `belgeTipiBul -> iade: ${satir}`);
    assert.equal(metindenFaturaCoz(metin).belge_tipi, 'iade', `metindenFaturaCoz -> iade: ${satir}`);
  }

  // Gercek fiyat farki basliklari, etiketli degerler ve tekil/ASCII kisa degerler korunur
  const fiyatFarkiSatirlari = [
    'FİYAT FARKI FATURASI',
    'FIYAT FARKI FATURASI',
    'E-ARŞİV FATURA / FİYAT FARKI FATURASI',
    'FİYAT FARKI FATURASI   Fatura No: BLG2026000000101',
    'FİYAT FARKI',
    'FIYAT FARKI',
    'fiyat farki',
    'FIYAT_FARKI',
    'Belge Tipi:\nFIYAT FARKI',
    'Belge Tipi: Fiyat Farkı',
    'Belge Tipi: FIYAT FARKI',
    'Belge Tipi: FIYAT_FARKI',
    'Fatura No: BLG2026000000101   Fatura Tipi: FİYAT FARKI',
    'Fatura Türü: Fiyat Farkı'
  ];

  for (const satir of fiyatFarkiSatirlari) {
    const metin = sentetikBelgeTipi(satir);
    assert.equal(belgeTipiBul(metin), 'fiyat_farki', `belgeTipiBul -> fiyat_farki: ${satir}`);
    assert.equal(metindenFaturaCoz(metin).belge_tipi, 'fiyat_farki', `metindenFaturaCoz -> fiyat_farki: ${satir}`);
  }

  // Gercek iade faturasinda gecen fiyat farki kosul notu belge tipini fiyat_farki yapmaz
  const iadeVeFiyatFarkiNotu = sentetikBelgeTipi('İADE FATURASI', 'Fiyat farkı talepleri bir sonraki aya aktarılır');
  assert.equal(belgeTipiBul(iadeVeFiyatFarkiNotu), 'iade');
  assert.equal(metindenFaturaCoz(iadeVeFiyatFarkiNotu).belge_tipi, 'iade');
});

test('kalemGuveni: satir guven skoru ve uyari bayraklarini uretir', () => {
  const temiz = kalemGuveni({
    urun_adi: 'PAROL', barkod: '8699546090112', ilac_id: 1,
    miktar: 10, birim_fiyat: 50, iskonto_orani: 10, kdv_orani: 10, kdv_tutari: 45, tutar: 450, alis_degisim: 0
  });
  assert.equal(temiz.guven, 'yuksek');
  assert.deepEqual(temiz.uyari_bayraklari, []);

  const uyusmaz = kalemGuveni({
    urun_adi: 'PAROL', barkod: '8699546090115', ilac_id: 1,
    miktar: 10, birim_fiyat: 50, iskonto_orani: 0, kdv_orani: 18, kdv_tutari: 90, tutar: 300, alis_degisim: 0
  });
  assert.equal(uyusmaz.guven, 'dusuk');
  const kodlar = uyusmaz.uyari_bayraklari.map((b) => b.kod);
  assert.ok(kodlar.includes('tutar_uyusmaz'));
  assert.ok(kodlar.includes('kdv_supheli'));

  const orta = kalemGuveni({
    urun_adi: 'YENİ ÜRÜN', barkod: null, ilac_id: null,
    miktar: 2, birim_fiyat: 100, iskonto_orani: 0, kdv_orani: 10, kdv_tutari: 20, tutar: 200, alis_degisim: 15
  });
  assert.equal(orta.guven, 'orta');
  const ortaKodlar = orta.uyari_bayraklari.map((b) => b.kod);
  assert.ok(ortaKodlar.includes('barkod_eksik'));
  assert.ok(ortaKodlar.includes('katalog_yok'));
  assert.ok(ortaKodlar.includes('fiyat_farki'));

  const gecmisSkt = kalemGuveni({
    urun_adi: 'PAROL', barkod: '8699546090112', ilac_id: 1,
    miktar: 2, birim_fiyat: 50, iskonto_orani: 0, kdv_orani: 10, kdv_tutari: 10, tutar: 100, skt: '2020-01-01'
  });
  assert.equal(gecmisSkt.guven, 'dusuk');
  assert.ok(gecmisSkt.uyari_bayraklari.some((b) => b.kod === 'skt_gecmis'));

  const gelecekSkt = kalemGuveni({
    urun_adi: 'PAROL', barkod: '8699546090112', ilac_id: 1,
    miktar: 2, birim_fiyat: 50, iskonto_orani: 0, kdv_orani: 10, kdv_tutari: 10, tutar: 100, skt: '2035-06-30'
  });
  assert.ok(!gelecekSkt.uyari_bayraklari.some((b) => b.kod === 'skt_gecmis'));
});

test('kalemGuveni ve Barkod: 13/14 hane GS1 kontrol hanesi uyarisi, kisa barkod uyumlulugu ve engellememe', () => {
  const temizSatir = (barkod) => ({
    urun_adi: 'SENTETIK URUN', barkod, ilac_id: 1,
    miktar: 5, birim_fiyat: 20, iskonto_orani: 0, kdv_orani: 10, kdv_tutari: 10, tutar: 100, alis_degisim: 0
  });

  const vakalar = [
    // Gecerli EAN-13 (13 hane)
    { ad: 'gecerli EAN-13', barkod: '1234567890128', gtin: true, guven: 'yuksek', kodlar: [] },
    { ad: 'gecerli EAN-13 kontrol 0', barkod: '1000000000030', gtin: true, guven: 'yuksek', kodlar: [] },
    // 1 hane bozulmus EAN-13
    { ad: 'bozuk EAN-13 kontrol hanesi', barkod: '1234567890129', gtin: false, guven: 'orta', kodlar: ['barkod_kontrol_hatali'] },
    { ad: 'bozuk EAN-13 govde hanesi', barkod: '2234567890128', gtin: false, guven: 'orta', kodlar: ['barkod_kontrol_hatali'] },
    { ad: 'bozuk EAN-13 kontrol 0->1', barkod: '1000000000031', gtin: false, guven: 'orta', kodlar: ['barkod_kontrol_hatali'] },
    // Gecerli GTIN-14 (14 hane)
    { ad: 'gecerli GTIN-14 sifir on ekli', barkod: '01234567890128', gtin: true, guven: 'yuksek', kodlar: [] },
    { ad: 'gecerli GTIN-14 gosterge 1', barkod: '11234567890125', gtin: true, guven: 'yuksek', kodlar: [] },
    { ad: 'gecerli GTIN-14 kontrol 0', barkod: '20000000000110', gtin: true, guven: 'yuksek', kodlar: [] },
    // 1 hane bozulmus GTIN-14
    { ad: 'bozuk GTIN-14 kontrol hanesi', barkod: '01234567890127', gtin: false, guven: 'orta', kodlar: ['barkod_kontrol_hatali'] },
    { ad: 'bozuk GTIN-14 gosterge hanesi', barkod: '11234567890128', gtin: false, guven: 'orta', kodlar: ['barkod_kontrol_hatali'] },
    { ad: 'bozuk GTIN-14 govde hanesi', barkod: '12234567890125', gtin: false, guven: 'orta', kodlar: ['barkod_kontrol_hatali'] },
    { ad: 'bozuk GTIN-14 son hane 5->6', barkod: '11234567890126', gtin: false, guven: 'orta', kodlar: ['barkod_kontrol_hatali'] },
    // 8-12 hane mevcut uyumluluk (GS1 uyarisi uretmez)
    { ad: '8 hane kisa barkod', barkod: '12345678', gtin: false, guven: 'yuksek', kodlar: [] },
    { ad: '10 hane kisa barkod', barkod: '1234567890', gtin: false, guven: 'yuksek', kodlar: [] },
    { ad: '12 hane kisa barkod', barkod: '123456789012', gtin: false, guven: 'yuksek', kodlar: [] },
    // Eksik / gecersiz uzunluk / sayisal olmayan mevcut uyari korunur
    { ad: 'eksik barkod null', barkod: null, gtin: false, guven: 'orta', kodlar: ['barkod_eksik'] },
    { ad: '7 hane cok kisa', barkod: '1234567', gtin: false, guven: 'orta', kodlar: ['barkod_eksik'] },
    { ad: '15 hane cok uzun', barkod: '123456789012345', gtin: false, guven: 'orta', kodlar: ['barkod_eksik'] },
    { ad: 'sayisal olmayan 13 karakter', barkod: '123456789012X', gtin: false, guven: 'orta', kodlar: ['barkod_eksik'] }
  ];

  for (const v of vakalar) {
    assert.equal(Barkod.gtinGecerli(v.barkod), v.gtin, `${v.ad}: gtinGecerli`);
    const satir = temizSatir(v.barkod);
    const sonuc = kalemGuveni(satir);
    assert.equal(sonuc.guven, v.guven, `${v.ad}: guven`);
    assert.deepEqual(sonuc.uyari_bayraklari.map((b) => b.kod), v.kodlar, `${v.ad}: bayrak kodlari`);
    for (const b of sonuc.uyari_bayraklari) {
      assert.equal(b.seviye, 'orta', `${v.ad}: seviye`);
    }
    // Ham barkod degeri degistirilmez
    assert.equal(satir.barkod, v.barkod, `${v.ad}: ham deger korunur`);
  }

  // Paylasilan EAN-13 yardimcilari ve SVG cikti davranisi korunur
  assert.equal(Barkod.ean13KontrolHanesi('123456789012'), 8);
  assert.equal(Barkod.ean13KontrolHanesi([...'123456789012']), 8);
  assert.ok(Number.isNaN(Barkod.ean13KontrolHanesi('123')));
  assert.equal(Barkod.ean13Gecerli('1234567890128'), true);
  assert.equal(Barkod.ean13Gecerli('1234567890129'), false);
  assert.equal(Barkod.ean13Gecerli('01234567890128'), false);
  assert.match(Barkod.svg('1234567890128'), /data-tur="EAN-13"/);
  assert.match(Barkod.svg('01234567890128'), /data-tur="Code 128"/);
  assert.match(Barkod.svg('1234567890129'), /data-tur="Code 128"/);

  // Hatali kontrol haneli GTIN normalize ve duzeltme akisini engellemez, ham degeri korur
  const bozukGtin14 = '11234567890126';
  const norm = normalize({ kalemler: [temizSatir(bozukGtin14)] });
  assert.equal(norm.kalemler[0].barkod, bozukGtin14);
  assert.equal(duzeltmeHatasi({ kalemler: [temizSatir(bozukGtin14)] }), null);
});

test('API yerel-oku: yetki, sube, bozuk girdi, koruma ve guven bayraklari', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;

  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const parol = (await eczaci.get('/api/ilaclar')).data.find((i) => i.ad.startsWith('Parol'));

    // 1) AI kapaliyken ocr_metin olmadan sunucu yerelde okur; okunamazsa bekliyor'da kalir
    const bosFoto = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA] });
    assert.equal(bosFoto.status, 201);
    assert.equal(bosFoto.data.durum, 'okunuyor');
    assert.equal((await okumaBitince(eczaci, bosFoto.data.id)).durum, 'bekliyor');

    // Bozuk sayfa numarasi 404 doner (500 degil)
    assert.equal((await eczaci.get(`/api/faturalar/${bosFoto.data.id}/sayfa/0`)).status, 404);
    assert.equal((await eczaci.get(`/api/faturalar/${bosFoto.data.id}/sayfa/abc`)).status, 404);

    // 2) AI kapaliyken ocr_metin ile doğrudan yerel-ocr okur
    const iadeMetin = `İADE FATURASI\n${ORNEK_METIN
      .replace('11111111-2222-4333-8444-555555555555', '22222222-3333-4444-8555-666666666666')
      .replace('ABC2026000000123', 'IAD2026000000123')
      .replace('05.12.2026', '04.12.2026')}`;
    const iadeSayfa = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 11), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
    const ocrFoto = await eczaci.post('/api/faturalar', { sayfalar: [iadeSayfa], ocr_metin: iadeMetin });
    assert.equal(ocrFoto.status, 201);
    assert.equal(ocrFoto.data.okuyan, 'yerel-ocr');
    const okunanOcr = (await eczaci.get(`/api/faturalar/${ocrFoto.data.id}`)).data;
    assert.equal(okunanOcr.okuyan, 'yerel-ocr');
    assert.equal(okunanOcr.belge_tipi, 'iade');
    assert.equal(okunanOcr.kalemler.length, 3);
    assert.ok(okunanOcr.kalemler[0].guven);
    assert.ok(Array.isArray(okunanOcr.kalemler[0].uyari_bayraklari));

    // Bozuk ocr_metin 400 verir
    assert.equal((await eczaci.post('/api/faturalar', { sayfalar: [SAYFA], ocr_metin: 123 })).status, 400);

    // 3) POST /:id/yerel-oku yetki, sube ve bozuk girdi kontrolleri
    const fid = bosFoto.data.id;
    assert.equal((await kasiyer.post(`/api/faturalar/${fid}/yerel-oku`, { metin: ORNEK_METIN })).status, 403);

    // Baska subedeki faturaya erisim 404
    const baskaId = Number(
      db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, sayfa_sayisi) VALUES (2, 'foto', 'bekliyor', 1)").run().lastInsertRowid
    );
    assert.equal((await eczaci.post(`/api/faturalar/${baskaId}/yerel-oku`, { metin: ORNEK_METIN })).status, 404);

    for (const bozuk of [{}, { metin: 123 }, { metin: ['x'] }, { metin: {} }, { metin: '   ' }, { metin: 'a'.repeat(200001) }]) {
      const bRes = await eczaci.post(`/api/faturalar/${fid}/yerel-oku`, bozuk);
      assert.equal(bRes.status, 400, JSON.stringify(bozuk));
    }

    // Once elle bir satir ekleyelim; anlamsiz OCR metni gelince bu satir korunmali (422)
    assert.equal(
      (await eczaci.put(`/api/faturalar/${fid}`, {
        tedarikci_ad: 'Elle Depo',
        kalemler: [{ urun_adi: 'PAROL', barkod: parol.barkod, miktar: 1, birim_fiyat: 10, kdv_orani: 10, kdv_tutari: 1, tutar: 10 }]
      })).status,
      200
    );
    const bosSonuc = await eczaci.post(`/api/faturalar/${fid}/yerel-oku`, { metin: '... 12 34 ...' });
    assert.equal(bosSonuc.status, 422);
    assert.equal(bosSonuc.data.korundu, true);
    assert.equal((await eczaci.get(`/api/faturalar/${fid}`)).data.kalemler.length, 1);

    const once = (await eczaci.get(`/api/faturalar/${fid}`)).data;
    const baslik = await eczaci.post(`/api/faturalar/${fid}/yerel-oku`, { metin: 'Genel Toplam: 123,00 TL', revizyon: once.revizyon });
    assert.equal(baslik.status, 422);
    assert.equal(baslik.data.korundu, true);
    const sonra = (await eczaci.get(`/api/faturalar/${fid}`)).data;
    assert.deepEqual(sonra.kalemler, once.kalemler);
    assert.equal(sonra.revizyon, once.revizyon);
    assert.equal(sonra.toplam, once.toplam);

    // Gecerli OCR metniyle yerel-oku basarili olur
    const ok = await eczaci.post(`/api/faturalar/${fid}/yerel-oku`, { metin: ORNEK_METIN });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.okuyan, 'yerel-ocr');
    assert.equal(ok.data.kalem_sayisi, 3);
    const guncel = (await eczaci.get(`/api/faturalar/${fid}`)).data;
    assert.equal(guncel.okuyan, 'yerel-ocr');
    assert.equal(guncel.kalemler.length, 3);
    assert.deepEqual([guncel.kalemler[0].parti_no, guncel.kalemler[0].skt], ['P-26', '2028-06-30']);

    // Ayni ETTN baska faturada tekrar yerel-oku ile okunursa 500 yerine 409 doner
    const digerSayfa = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 13), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
    const digerFoto = await eczaci.post('/api/faturalar', { sayfalar: [digerSayfa] });
    const cakisma = await eczaci.post(`/api/faturalar/${digerFoto.data.id}/yerel-oku`, { metin: ORNEK_METIN });
    assert.equal(cakisma.status, 409);
    assert.equal(cakisma.data.korundu, true);

    // Stoga alinan fatura yerel-oku ile degistirilemez (409)
    db.exec('PRAGMA foreign_keys = OFF');
    db.prepare('UPDATE faturalar SET mal_kabul_id = 88 WHERE id = ?').run(fid);
    db.exec('PRAGMA foreign_keys = ON');
    assert.equal((await eczaci.post(`/api/faturalar/${fid}/yerel-oku`, { metin: ORNEK_METIN })).status, 409);

    // Dizi govde: PUT /api/faturalar/:id ve POST /api/faturalar/elle 400 doner (500 ya da sessiz 200 olmaz)
    assert.equal((await eczaci.post('/api/faturalar/elle', ['bozuk'])).status, 400);
    assert.equal((await eczaci.put(`/api/faturalar/${digerFoto.data.id}`, ['bozuk'])).status, 400);

    // Diger fatura uclarinda dizi/gecersiz govde 400 doner (asla 500 ya da sessiz islem olmaz)
    const admin = await girisliIstemci(s.base, 'admin');
    const tedarikciId = Number(
      db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Test Depo', '1234567890')").run().lastInsertRowid
    );
    assert.equal((await admin.put(`/api/faturalar/depo/${tedarikciId}`, ['bozuk'])).status, 400);
    assert.equal((await eczaci.post(`/api/faturalar/depo/${tedarikciId}/cek`, ['bozuk'])).status, 400);
    assert.equal((await admin.put('/api/faturalar/klasor', ['bozuk'])).status, 400);
    assert.equal((await eczaci.post('/api/faturalar/ekstre-karsilastir', ['bozuk'])).status, 400);

    const ffId = Number(
      db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, belge_tipi, tedarikci_ad, tedarikci_vkn, toplam) VALUES (1, 'elle', 'okundu', 'fiyat_farki', 'Test Depo', '1234567890', 100)").run().lastInsertRowid
    );
    assert.equal((await eczaci.post(`/api/faturalar/${ffId}/tedarikci-hesabina-isle`, ['bozuk'])).status, 400);
    assert.equal((await eczaci.put(`/api/faturalar/${digerFoto.data.id}/kalem/1/ilac`, ['bozuk'])).status, 400);
  } finally {
    await s.kapat();
  }
});

test('yerel OCR metin cozumleyici: SATICI/TEDARİKÇİ etiketinden tedarikçi adını çözer ve ALICI eczane adını yok sayar', () => {
  const aliciUstte = metindenFaturaCoz([
    'ALICI: ÇINAR ECZANESİ',
    'ANADOLU ECZA DEPOSU A.Ş.',
    'Fatura No: ABC2026000000101',
    '1 PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %10 10,00 100,00',
    'Ödenecek Tutar: 110,00 TL'
  ].join('\n'));
  assert.equal(aliciUstte.baslik.tedarikci_ad, 'ANADOLU ECZA DEPOSU A.Ş.');

  const etiketliSatici = metindenFaturaCoz([
    'ALICI: ŞİFA ECZANESİ',
    'SATICI: GÜNEŞ MEDİKAL DAĞITIM',
    'Fatura No: ABC2026000000102',
    '1 PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %10 10,00 100,00'
  ].join('\n'));
  assert.equal(etiketliSatici.baslik.tedarikci_ad, 'GÜNEŞ MEDİKAL DAĞITIM');

  const altSatirTedarikci = metindenFaturaCoz([
    'TEDARİKÇİ ÜNVANI:',
    'YILDIZ SAĞLIK ÜRÜNLERİ',
    'Fatura No: ABC2026000000103',
    '1 PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %10 10,00 100,00'
  ].join('\n'));
  assert.equal(altSatirTedarikci.baslik.tedarikci_ad, 'YILDIZ SAĞLIK ÜRÜNLERİ');

  const sadeceAlici = metindenFaturaCoz([
    'ALICI: ŞİFA ECZANESİ',
    'Fatura No: ABC2026000000104',
    '1 PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %10 10,00 100,00'
  ].join('\n'));
  assert.equal(sadeceAlici.baslik.tedarikci_ad, null);
});

test('yerel OCR metin cozumleyici: noktalı birim (AD./FLAKON) ve M.F./MAL FAZLASI kalıplarını ayrıştırır', () => {
  const sonuc = metindenFaturaCoz([
    'ANADOLU ECZA DEPOSU A.Ş.',
    'Fatura No: ABC2026000000105',
    '1 PAROL 500 MG 20 TABLET 8699546090115 4 AD. M.F.: 1 50,00 %10 20,00 200,00',
    '2 AMOKLAVIN 1000 MG 5 FLAKON MAL FAZLASI: 2 80,00 %10 40,00 400,00',
    'Ödenecek Tutar: 660,00 TL'
  ].join('\n'));
  assert.equal(sonuc.kalemler.length, 2);
  assert.deepEqual([sonuc.kalemler[0].miktar, sonuc.kalemler[0].mf, sonuc.kalemler[0].birim, sonuc.kalemler[0].tutar], [4, 1, 'AD', 200]);
  assert.deepEqual([sonuc.kalemler[1].miktar, sonuc.kalemler[1].mf, sonuc.kalemler[1].birim, sonuc.kalemler[1].tutar], [5, 2, 'FLAKON', 400]);
});

// ---- Paket 18: alan kaynakları ve yerel okuma ----
// Sentetik veri: uydurma depo ve ürün adları; barkodların kontrol hanesi hesaplanır.
function gtin(govde12) {
  const t = [...govde12].reduce((top, h, i) => top + Number(h) * (i % 2 ? 3 : 1), 0);
  return govde12 + ((10 - (t % 10)) % 10);
}
const B1 = gtin('869900000001');
const B2 = gtin('869900000002');
const B3 = gtin('869900000003');
async function bekle(kosul, sure = 5000) {
  const son = Date.now() + sure;
  while (Date.now() < son) {
    const v = await kosul();
    if (v) return v;
    await new Promise((coz) => setTimeout(coz, 25));
  }
  throw new Error('Beklenen durum oluşmadı');
}
const kaynagi = (satirlar, alan, kalemSira = null) => satirlar.filter((r) => r.alan === alan && r.kalem_sira === kalemSira);

test('Paket 18 kabul 1a: alıcı ve satıcı ayrılır; satıcı VKN kaynağı etiketli satırdır, alıcı VKN satıcıya atanmaz', () => {
  const metin = [
    '--- SAYFA 1 ---',
    'SATICI: DENEME ECZA DEPOSU A.S.',
    'SATICI VKN: 1111111111',
    'ALICI: DENEME ECZANESI  ALICI VKN: 2222222222',
    'Fatura No: DNM2026000000501',
    'Fatura Tarihi: 05.12.2026',
    `1 DENEME URUN BIR 20 TABLET ${B1} 10 KUTU 50,00 %0 %10 50,00 500,00`,
    'Ödenecek Tutar: 550,00 TL'
  ].join('\n');
  const r = metindenFaturaCoz(metin);
  assert.equal(r.baslik.tedarikci_vkn, '1111111111');
  assert.equal(r.baslik.tedarikci_ad, 'DENEME ECZA DEPOSU A.S.');
  const { satirlar } = alanKaynaklari(r, { yol: 'ocr' });
  const vkn = kaynagi(satirlar, 'tedarikci_vkn');
  assert.equal(vkn.length, 1);
  assert.deepEqual([vkn[0].deger, vkn[0].orijinal_metin, vkn[0].sayfa, vkn[0].kontrol], ['1111111111', 'SATICI VKN: 1111111111', 1, false]);
  assert.equal(kaynagi(satirlar, 'tedarikci_ad')[0].kontrol, false);
  assert.ok(!satirlar.some((x) => x.deger === '2222222222'), 'alıcı VKN hiçbir alana kaynak olmaz');

  // Etiketsiz VKN ve etiketsiz satıcı adı tahmin edilir; kaynağı belirsiz sayılır ve kontrole düşer
  const sezgisel = metindenFaturaCoz(['DENEME ECZA DEPOSU TIC. A.S.', 'VKN: 3333333333', 'Fatura No: DNM2026000000502'].join('\n'));
  const sk = alanKaynaklari(sezgisel, { yol: 'ocr' }).satirlar;
  assert.equal(kaynagi(sk, 'tedarikci_vkn')[0].kontrol, true);
  assert.match(kaynagi(sk, 'tedarikci_vkn')[0].gerekce, /satıcı VKN tahmin edildi/);
  assert.match(kaynagi(sk, 'tedarikci_ad')[0].gerekce, /etiketsiz satırdan/);

  // İki farklı açık satıcı VKN'si: alan boş kalır, kontrol gerekçesi çelişkiyi söyler
  const iki = metindenFaturaCoz(['SATICI VKN: 1111111111', 'SATICI VKN: 4444444444', 'Fatura No: DNM2026000000503'].join('\n'));
  assert.equal(iki.baslik.tedarikci_vkn, null);
  const ik = kaynagi(alanKaynaklari(iki, { yol: 'ocr' }).satirlar, 'tedarikci_vkn')[0];
  assert.deepEqual([ik.deger, ik.kontrol], [null, true]);
  assert.match(ik.gerekce, /birden çok satıcı VKN/);
});

test('Paket 18 kabul 1b: devreden ve nakli yekün satırları kalem ya da belge toplamı sayılmaz', () => {
  const metin = [
    '--- SAYFA 1 ---',
    'DENEME ECZA DEPOSU A.S.',
    'Fatura No: DNM2026000000510',
    'Fatura Tarihi: 05.12.2026',
    `1 DENEME URUN BIR 20 TABLET ${B1} 10 KUTU 50,00 %0 %10 50,00 500,00`,
    'Nakli Yekün: 500,00',
    'Sonraki sayfaya devreden toplam 500,00',
    '--- SAYFA 2 ---',
    'Önceki Sayfadan Devreden Ara Toplam: 500,00',
    'Devreden: 500,00 TL',
    `2 DENEME URUN IKI 30 KAPSUL ${B2} 2 ADET 100,00 %0 %20 40,00 200,00`,
    'Ara Toplam: 700,00',
    'Hesaplanan KDV: 90,00',
    'Ödenecek Tutar: 790,00 TL'
  ].join('\n');
  const r = metindenFaturaCoz(metin);
  assert.deepEqual(r.kalemler.map((k) => k.urun_adi), ['DENEME URUN BIR 20 TABLET', 'DENEME URUN IKI 30 KAPSUL']);
  assert.deepEqual([r.baslik.kdv_haric, r.baslik.kdv, r.baslik.toplam], [700, 90, 790]);
  const { satirlar } = alanKaynaklari(r, { yol: 'ocr' });
  const ikinci = kaynagi(satirlar, 'tutar', 2)[0];
  assert.deepEqual([ikinci.deger, ikinci.sayfa], [200, 2]);
  assert.equal(kaynagi(satirlar, 'kdv_haric')[0].orijinal_metin, 'Ara Toplam: 700,00');
});

test('Paket 18 kabul 1c: karma KDV oranları toplanır, zincir iskonto birleşik orana çevrilir ve kaynağında gösterilir', () => {
  const metin = [
    'DENEME ECZA DEPOSU A.S.',
    'Fatura No: DNM2026000000520',
    'Fatura Tarihi: 05.12.2026',
    `1 DENEME URUN BIR 20 TABLET ${B1} 10 KUTU 50,00 %10 %10 45,00 450,00`,
    `2 DENEME URUN IKI 30 KAPSUL ${B2} 5 ADET 100,00 İSK %10+5 KDV %20 85,50 427,50`,
    `3 DENEME KREM UC 30 GR ${B3} 4 ADET 25,00 %10+%5+%5 %1 0,81 81,23`,
    'Ara Toplam: 958,73',
    'Hesaplanan KDV (%1): 0,81',
    'Hesaplanan KDV (%10): 45,00',
    'Hesaplanan KDV (%20): 85,50',
    'Ödenecek Tutar: 1.090,04'
  ].join('\n');
  const r = metindenFaturaCoz(metin);
  assert.equal(r.kalemler.length, 3);
  assert.deepEqual([r.kalemler[1].miktar, r.kalemler[1].mf, r.kalemler[1].birim_fiyat, r.kalemler[1].iskonto_orani, r.kalemler[1].kdv_orani, r.kalemler[1].kdv_tutari, r.kalemler[1].tutar],
    [5, null, 100, 14.5, 20, 85.5, 427.5]);
  assert.deepEqual([r.kalemler[2].miktar, r.kalemler[2].iskonto_orani, r.kalemler[2].kdv_orani, r.kalemler[2].tutar], [4, 18.775, 1, 81.23]);
  assert.equal(r.baslik.kdv, 131.31);
  const { satirlar } = alanKaynaklari(r, { yol: 'ocr' });
  const kdv = kaynagi(satirlar, 'kdv')[0];
  assert.match(kdv.gerekce, /%1 0,81 \+ %10 45,00 \+ %20 85,50/);
  const isk = kaynagi(satirlar, 'iskonto_orani', 2)[0];
  assert.match(isk.gerekce, /Zincir iskonto %10 \+ %5 birleşik %14\.5/);
  assert.equal(isk.kontrol, false);
  // Genel KDV toplamı yazılıysa oran satırları toplanmaz
  const genel = metindenFaturaCoz(['Fatura No: DNM2026000000521', 'Hesaplanan KDV (%10): 45,00', 'Hesaplanan KDV (%20): 85,50', 'Toplam KDV: 130,00'].join('\n'));
  assert.equal(genel.baslik.kdv, 130);
  const kaynak = kaynagi(alanKaynaklari(genel, { yol: 'ocr' }).satirlar, 'kdv')[0];
  assert.equal(kaynak.orijinal_metin, 'Toplam KDV: 130,00');
  assert.equal(kaynak.kontrol, true);
  assert.match(kaynak.gerekce, /130,00.*130,50/);
});

test('KDV etiketleri yan yana, ayrı veya tekrarlı basıldığında yalnız kendi tutarını alır', () => {
  const on = 'Hesaplanan KDV (%10): 10,00 TL';
  const yirmi = 'Hesaplanan KDV (%20): 20,00 TL';
  for (const metin of [
    on + ' ' + yirmi + ' Ödenecek Tutar: 230,00 TL',
    [on, yirmi, 'Toplam KDV: 30,00 TL'].join('\n'),
    ['Toplam KDV: 30,00 TL', on, yirmi].join('\n'),
    [on, yirmi, on].join('\n'),
    ['KDV %10 10,00 TL', 'KDV %20 20,00 TL'].join('\n'),
    ['Hesaplanan KDV (%10)', '10,00 TL', yirmi].join('\n')
  ]) assert.equal(metindenFaturaCoz(metin).baslik.kdv, 30, metin);
  assert.equal(metindenFaturaCoz('KDV %10 10,00 TL').baslik.kdv, 10);
  assert.equal(metindenFaturaCoz('KDV %10').baslik.kdv, null);
  assert.equal(metindenFaturaCoz('Hesaplanan KDV (24610): 10,00 TL').baslik.kdv, null);
  assert.equal(metindenFaturaCoz(on + ' Toplam KDV: 0,00 TL').baslik.kdv, 0);
});

test('Paket 18 kabul 1d: okunamayan rakam uydurulmaz, sıfır yazılmaz; harf karışan tutar düzeltilip kontrole düşer', () => {
  const metin = [
    'DENEME ECZA DEPOSU A.S.',
    'Fatura No: DNM2026000000530',
    `1 DENEME URUN BIR 20 TABLET ${B1} 2 ADET ?? %0 %1 3,00 3OO,O0`,
    `2 DENEME URUN IKI 30 KAPSUL ${B2} 2 ADET 15,00 %0 %10 1?,?0 30,00`,
    'DENEME KREM UC 30 GR 3 ADET 4?,50 %0 %20 ??,?? ???',
    'Ödenecek Tutar: ????'
  ].join('\n');
  const r = metindenFaturaCoz(metin);
  assert.equal(r.kalemler.length, 3);
  const [a, b, c] = r.kalemler;
  assert.deepEqual([a.birim_fiyat, a.kdv_tutari, a.tutar], [null, 3, 300]);
  assert.deepEqual([b.birim_fiyat, b.kdv_tutari, b.tutar], [15, null, 30], 'okunamayan KDV tutarı orandan doldurulmaz');
  assert.deepEqual([c.urun_adi, c.miktar, c.birim_fiyat, c.kdv_tutari, c.tutar], ['DENEME KREM UC 30 GR', 3, null, null, null]);
  assert.deepEqual([r.baslik.tarih, r.baslik.toplam], [null, null]);

  const { satirlar } = alanKaynaklari(r, { yol: 'ocr' });
  const bf = kaynagi(satirlar, 'birim_fiyat', 1)[0];
  assert.deepEqual([bf.deger, bf.kontrol], [null, true]);
  assert.match(bf.gerekce, /uydurulmadı, boş bırakıldı/);
  const tutar = kaynagi(satirlar, 'tutar', 1)[0];
  assert.deepEqual([tutar.deger, tutar.kontrol], [300, true]);
  assert.match(tutar.gerekce, /"3OO,O0" → 300,00/);
  for (const alan of ['tarih', 'toplam']) {
    const k = kaynagi(satirlar, alan)[0];
    assert.deepEqual([k.deger, k.kontrol], [null, true], alan);
    assert.match(k.gerekce, /okunamadı; boş bırakıldı/);
  }
  assert.ok(!satirlar.some((x) => x.deger === 0 && ['birim_fiyat', 'tutar', 'toplam'].includes(x.alan)), 'okunamayan değer sıfır olmaz');
  // Hesaplanan KDV tutarı belgeden okunmuş gibi gösterilmez
  const hes = kaynagi(alanKaynaklari(metindenFaturaCoz(`1 DENEME URUN BIR ${B1} 2 ADET 10,00 %10 20,00`), { yol: 'ocr' }).satirlar, 'kdv_tutari', 1)[0];
  assert.deepEqual([hes.deger, hes.kontrol], [2, true]);
  assert.match(hes.gerekce, /hesaplandı/);
});

test('Paket 18: konum ve ölçülen güven satıra bağlanır, ölçüm yoksa güven boş kalır; PDF metni karekoddan önce gelir ve çelişki açık döner', () => {
  const metin = ['--- SAYFA 1 ---', 'DENEME ECZA DEPOSU A.S.', 'Fatura No: DNM2026000000540', '--- SAYFA 2 ---', `1 DENEME URUN BIR 20 TABLET ${B1} 10 KUTU 50,00 %0 %10 50,00 500,00`, 'Ödenecek Tutar: 550,00 TL'].join('\n');
  const konumlar = [
    { sayfa: 1, satirlar: [{ metin: 'Fatura No: DNM2026000000540', x: 40, y: 80, genislik: 300, yukseklik: 20, guven: 91.5 }] },
    { sayfa: 2, satirlar: [{ metin: `1 DENEME URUN BIR 20 TABLET ${B1} 10 KUTU 50,00 %0 %10 50,00 500,00`, x: 10, y: 200, genislik: 900, yukseklik: 22, guven: 61 }] }
  ];
  const { satirlar } = alanKaynaklari(metindenFaturaCoz(metin), { yol: 'ocr', konumlar });
  const no = kaynagi(satirlar, 'fatura_no')[0];
  assert.deepEqual([no.sayfa, no.x, no.y, no.genislik, no.yukseklik, no.guven, no.kontrol], [1, 40, 80, 300, 20, 91.5, false]);
  const t = kaynagi(satirlar, 'tutar', 1)[0];
  assert.deepEqual([t.sayfa, t.y, t.guven, t.kontrol], [2, 200, 61, true]);
  assert.match(t.gerekce, /güveni düşük \(%61\)/);
  const top = kaynagi(satirlar, 'toplam')[0];
  assert.deepEqual([top.sayfa, top.x, top.guven], [2, null, null], 'konumu gelmeyen satırda güven uydurulmaz');

  const qr = qrCoz(JSON.stringify({ no: 'QRF2026000000541', odenecek: '550,00' }));
  const pdf = metindenFaturaCoz(metin, qr, { oncelik: 'metin' });
  assert.equal(pdf.baslik.fatura_no, 'DNM2026000000540');
  const pk = alanKaynaklari(pdf, { yol: 'pdf_metin' });
  assert.equal(pk.celiskiler.length, 1);
  assert.deepEqual(pk.celiskiler[0].kaynaklar.map((x) => [x.yol, x.deger]), [['pdf_metin', 'DNM2026000000540'], ['qr', 'QRF2026000000541']]);
  const iki = kaynagi(pk.satirlar, 'fatura_no');
  assert.deepEqual(iki.map((x) => [x.yol, x.secili, x.kontrol]), [['pdf_metin', true, true], ['qr', false, true]]);
  // Yerel OCR yolunda karekod kesin veridir
  const ocr = metindenFaturaCoz(metin, qr);
  assert.equal(ocr.baslik.fatura_no, 'QRF2026000000541');
  assert.deepEqual(kaynagi(alanKaynaklari(ocr, { yol: 'ocr' }).satirlar, 'fatura_no').map((x) => [x.yol, x.secili]), [['ocr', false], ['qr', true]]);
});

test('Paket 18 API: kaynaklar sayfa ve konumla saklanır, düzeltme eski kaynağı silmeden eklenir, kayıt değiştirilemez, yetki ve şube sınırı', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const metin = ['--- SAYFA 1 ---', 'SATICI: DENEME ECZA DEPOSU A.S.', 'SATICI VKN: 1111111111', 'Fatura No: DNM2026000000550', 'Fatura Tarihi: 05.12.2026',
      `1 DENEME URUN BIR 20 TABLET ${B1} 10 KUTU ?? %0 %10 50,00 500,00`, 'Ödenecek Tutar: 550,00 TL'].join('\n');
    const konumlar = [{ sayfa: 1, genislik: 1200, yukseklik: 1600, satirlar: [{ metin: 'Fatura No: DNM2026000000550', x: 50, y: 120, genislik: 400, yukseklik: 24, guven: 93 }] }];
    const sayfa = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 21), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
    assert.equal((await eczaci.post('/api/faturalar', { sayfalar: [sayfa], ocr_metin: metin, okuma: 'yerel', ocr_konumlar: [{ sayfa: 0, satirlar: [] }] })).status, 400);
    assert.equal((await eczaci.post('/api/faturalar', { sayfalar: [sayfa], ocr_metin: metin, okuma: 'yerel', ocr_konumlar: [{ sayfa: 1, satirlar: [{ metin: 'x', x: 'a', y: 1, genislik: 1, yukseklik: 1 }] }] })).status, 400);
    const r = await eczaci.post('/api/faturalar', { sayfalar: [sayfa], ocr_metin: metin, okuma: 'yerel', ocr_konumlar: konumlar, ocr_motor: 'tesseract.js-tur' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.ok(r.data.alan_kaynaklari.kontrol >= 1);
    const id = r.data.id;

    const k1 = (await eczaci.get(`/api/faturalar/${id}/kaynaklar`)).data;
    const no = k1.guncel.baslik.fatura_no;
    assert.deepEqual([no.yol, no.deger, no.sayfa, no.konum, no.guven, no.orijinal_metin], ['ocr', 'DNM2026000000550', 1, { x: 50, y: 120, genislik: 400, yukseklik: 24 }, 93, 'Fatura No: DNM2026000000550']);
    assert.equal(k1.guncel.kalemler[1].birim_fiyat.kontrol, true);
    assert.ok(k1.guncel.kontrol.some((x) => x.alan === 'birim_fiyat' && x.kalem_sira === 1));
    assert.deepEqual(k1.okuma_kayitlari.map((x) => [x.yol, x.motor, x.durum]), [['ocr', 'tesseract.js-tur', 'tamam']]);
    const detay = (await eczaci.get(`/api/faturalar/${id}`)).data;
    assert.equal(detay.alan_kaynaklari.baslik.fatura_no.yol, 'ocr');
    assert.equal(detay.kalemler[0].birim_fiyat, null, 'okunamayan fiyat sıfır kaydedilmez');

    // Kullanıcı düzeltmesi: eski OCR kaynağı durur, yeni "elle" kaynağı eklenir; revizyon değişiklik geçmişiyle eşleşir
    const kalem = detay.kalemler[0];
    const duz = await eczaci.put(`/api/faturalar/${id}`, {
      fatura_no: 'DNM2026000000551', revizyon: detay.revizyon,
      kalemler: [{ id: kalem.id, urun_adi: kalem.urun_adi, barkod: kalem.barkod, miktar: 10, birim: 'KUTU', birim_fiyat: 50, iskonto_orani: 0, kdv_orani: 10, kdv_tutari: 50, tutar: 500 }]
    });
    assert.equal(duz.status, 200, JSON.stringify(duz.data));
    const k2 = (await eczaci.get(`/api/faturalar/${id}/kaynaklar`)).data;
    assert.deepEqual([k2.guncel.baslik.fatura_no.yol, k2.guncel.baslik.fatura_no.deger, k2.guncel.baslik.fatura_no.kontrol], ['elle', 'DNM2026000000551', false]);
    assert.equal(k2.guncel.kalemler[1].birim_fiyat.yol, 'elle');
    assert.match(k2.guncel.baslik.fatura_no.orijinal_metin, /Önceki değer: DNM2026000000550/);
    const gecmisNo = k2.gecmis.filter((x) => x.alan === 'fatura_no');
    assert.deepEqual(gecmisNo.map((x) => [x.yol, x.deger]), [['ocr', 'DNM2026000000550'], ['elle', 'DNM2026000000551']]);
    assert.ok(!k2.guncel.kontrol.some((x) => x.alan === 'birim_fiyat'), 'düzeltilen alan artık kontrol beklemez');
    const olaylar = (await eczaci.get(`/api/faturalar/${id}/gecmis`)).data;
    const olayListesi = olaylar.kayitlar;
    assert.ok(olayListesi.some((o) => o.revizyon === gecmisNo[1].revizyon), 'düzeltme kaynağı değişiklik geçmişindeki revizyona bağlı');
    assert.throws(() => db.prepare('UPDATE fatura_alan_kaynaklari SET deger = ? WHERE id = ?').run('"X"', gecmisNo[0].id), /değiştirilemez/);

    // Yetki ve şube sınırı
    const baskaId = Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, sayfa_sayisi) VALUES (2, 'foto', 'bekliyor', 1)").run().lastInsertRowid);
    assert.equal((await eczaci.get(`/api/faturalar/${baskaId}/kaynaklar`)).status, 404);
    const kasiyerYanit = await kasiyer.get(`/api/faturalar/${id}/kaynaklar`);
    assert.ok([403, 404].includes(kasiyerYanit.status), String(kasiyerYanit.status));
    assert.equal((await eczaci.post(`/api/faturalar/${id}/yerel-oku`, { metin, konumlar: 'bozuk' })).status, 400);

    // e-Fatura XML: kaynak öğe yoluyla bağlanır
    const xml = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'));
    const x = await fetch(s.base + '/api/faturalar/xml', { method: 'POST', headers: { Cookie: eczaci.cerez(), 'Content-Type': 'application/octet-stream' }, body: xml });
    const xd = await x.json();
    assert.equal(x.status, 201, JSON.stringify(xd));
    const xk = (await eczaci.get(`/api/faturalar/${xd.id}/kaynaklar`)).data;
    assert.deepEqual([xk.guncel.baslik.fatura_no.yol, xk.guncel.baslik.fatura_no.xml_yolu], ['xml', 'Invoice/cbc:ID']);
    assert.match(xk.guncel.kalemler[1].urun_adi.xml_yolu, /InvoiceLine\[1\]\/cac:Item\/cbc:Name$/);
    assert.ok(xk.guncel.baslik.fatura_no.ozgun_belge_id > 0);
  } finally {
    await s.kapat();
  }
});

test('Paket 18 kabul 3: belge bazında onay yoksa dış istemci çağrılmaz; hata günlüğü ve işlem kaydında belge metni ve kimlik alanı yok', async () => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  const app = require('../server/app');
  app.locals.faturaSayfaOcr = require('./helpers').bilgisizSayfaOcr();
  require('./helpers').bilgisayarOkusun();
  let cagri = 0;
  const GIZLI_VKN = '5555555555';
  const GIZLI_NO = 'GZL2026000000560';
  app.locals.faturaOkuyucu = async () => {
    cagri++;
    throw Object.assign(new Error(`Sağlayıcı yanıtı: SATICI VKN ${GIZLI_VKN} Fatura No ${GIZLI_NO} DENEME URUN BIR`), { status: 500 });
  };
  const yazilanlar = [];
  const eskiHata = console.error;
  console.error = (...a) => yazilanlar.push(a.map(String).join(' '));
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const sayfa = (n) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, n), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
    const r = await eczaci.post('/api/faturalar', { sayfalar: [sayfa(31)] });
    assert.equal(r.status, 201);
    assert.deepEqual([r.data.durum, r.data.dis_aktarim_onayi_gerekli], ['okunuyor', true]);
    assert.equal((await okumaBitince(eczaci, r.data.id)).durum, 'bekliyor');
    assert.equal((await eczaci.post('/api/faturalar', { sayfalar: [sayfa(32)], dis_aktarim_onayi: 'evet' })).status, 400);
    const yeniden = await eczaci.post(`/api/faturalar/${r.data.id}/yeniden-oku`, {});
    assert.deepEqual([yeniden.status, yeniden.data.kod], [409, 'dis_aktarim_onayi_gerekli']);
    await new Promise((coz) => setTimeout(coz, 50));
    assert.equal(cagri, 0, 'onaysız istekte dış istemci çağrılmadı');
    const f0 = (await eczaci.get(`/api/faturalar/${r.data.id}`)).data;
    assert.match(f0.uyarilar.join(' '), /dış aktarım onayı verilmedi/);

    // Açık onayla bir kez gönderilir; onay kaydı kullanılmış olur
    app.locals.apiSinirlayici.sifirla();
    assert.equal((await eczaci.post(`/api/faturalar/${r.data.id}/yeniden-oku`, { dis_aktarim_onayi: true })).status, 202);
    await bekle(async () => (await eczaci.get(`/api/faturalar/${r.data.id}`)).data.durum === 'hata');
    assert.equal(cagri, 1);
    const onaylar = db.prepare('SELECT kullanildi, kullanici_id FROM fatura_dis_aktarim_onaylari WHERE fatura_id = ?').all(r.data.id);
    assert.equal(onaylar.length, 1);
    assert.equal(onaylar[0].kullanildi, 1);
    assert.ok(onaylar[0].kullanici_id > 0);

    const gunluk = yazilanlar.join('\n');
    assert.match(gunluk, /Fatura okuma hatasi/);
    for (const gizli of [GIZLI_VKN, GIZLI_NO, 'DENEME URUN']) assert.ok(!gunluk.includes(gizli), `günlükte ${gizli} yok`);
    const kayitlar = db.prepare('SELECT * FROM fatura_okuma_kayitlari WHERE fatura_id = ? ORDER BY id').all(r.data.id);
    assert.deepEqual(kayitlar.map((k) => [k.yol, k.durum, k.hata_kodu]), [
      ['yapay_zeka', 'onay_yok', 'onay_yok'], ['ocr', 'bos', 'metin_yok'], ['yapay_zeka', 'onay_yok', 'onay_yok'], ['yapay_zeka', 'hata', 'saglayici_hatasi']
    ]);
    const tumu = JSON.stringify(db.prepare('SELECT * FROM fatura_okuma_kayitlari').all());
    for (const gizli of [GIZLI_VKN, GIZLI_NO, 'DENEME', '1111111111', 'DNM2026']) assert.ok(!tumu.includes(gizli), `işlem kaydında ${gizli} yok`);
  } finally {
    console.error = eskiHata;
    delete app.locals.faturaOkuyucu;
    delete app.locals.faturaSayfaOcr;
    delete process.env.ANTHROPIC_API_KEY;
    await s.kapat();
  }
});

test('Paket 18: SEMA_SURUMU 7 veritabanı açılışta kaynak, onay ve işlem kaydı tablolarını kurar; tablolar yedek listesinde', () => {
  const { execFileSync } = require('node:child_process');
  const { DatabaseSync } = require('node:sqlite');
  const { TABLO_SIRASI } = require('../server/yedek');
  for (const t of ['fatura_alan_kaynaklari', 'fatura_dis_aktarim_onaylari', 'fatura_okuma_kayitlari']) assert.ok(TABLO_SIRASI.includes(t), t);
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-f18-sema-'));
  const dbYolu = path.join(dizin, 'eczane.db');
  const ac = () => JSON.parse(execFileSync(process.execPath, [
    '--no-warnings=ExperimentalWarning', '-e',
    "const { baseDb, SEMA_SURUMU } = require('./server/db'); console.log(JSON.stringify({ v: baseDb.prepare('PRAGMA user_version').get().user_version, hedef: SEMA_SURUMU })); baseDb.close();"
  ], { cwd: path.join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' }).trim().split('\n').pop());
  try {
    const ilk = ac();
    assert.equal(ilk.v, ilk.hedef);
    assert.ok(ilk.hedef >= 8);
    const vt = new DatabaseSync(dbYolu);
    try {
      vt.exec(`DROP TABLE fatura_alan_kaynaklari; DROP TABLE fatura_dis_aktarim_onaylari; DROP TABLE fatura_okuma_kayitlari;
        INSERT INTO faturalar (sube_id, kaynak, fatura_no, durum) VALUES (1, 'elle', 'ESKI-F18', 'bekliyor');
        PRAGMA user_version = 7;`);
    } finally {
      vt.close();
    }
    const son = ac();
    assert.equal(son.v, son.hedef);
    const yeni = new DatabaseSync(dbYolu);
    try {
      for (const [tablo, sutunlar] of [
        ['fatura_alan_kaynaklari', ['alan', 'kalem_sira', 'kalem_id', 'deger', 'orijinal_metin', 'yol', 'ozgun_belge_id', 'xml_yolu', 'sayfa', 'x', 'y', 'genislik', 'yukseklik', 'guven', 'secili', 'kontrol', 'gerekce', 'kullanici_id', 'revizyon', 'olusturma']],
        ['fatura_dis_aktarim_onaylari', ['fatura_id', 'sube_id', 'kullanici_id', 'hedef', 'kullanildi']],
        ['fatura_okuma_kayitlari', ['yol', 'motor', 'durum', 'hata_kodu', 'alan_sayisi', 'kontrol_sayisi', 'celiski_sayisi']]
      ]) {
        const var_ = yeni.prepare(`PRAGMA table_info(${tablo})`).all().map((r) => r.name);
        for (const s of sutunlar) assert.ok(var_.includes(s), `${tablo}.${s}`);
      }
      assert.ok(yeni.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'trg_fatura_alan_kaynagi_degismez'").get());
      assert.equal(yeni.prepare("SELECT fatura_no FROM faturalar WHERE fatura_no = 'ESKI-F18'").get().fatura_no, 'ESKI-F18');
    } finally {
      yeni.close();
    }
  } finally {
    fs.rmSync(dizin, { recursive: true, force: true });
  }
});

test('Paket 18: rakam okunan yüzde işareti yalnız tutarlar doğrularsa düzeltilir; doğrulanamayan sütun yok sayılıp kontrole düşer', () => {
  // Gerçek motor çıktısı (Manrope, temiz sayfa): "%0 %10" -> "260 2610", "%0 %20" -> "60 2620"
  const r = metindenFaturaCoz([
    `1 DENEME URUN BIR ${B1} 10 KUTU 50,00 260 2610 50,00 500,00`,
    `2 DENEME URUN IKI ${B2} 2 ADET 100,00 60 2620 40,00 200,00`,
    `3 DENEME URUN UC ${B3} 2 ADET 100,00 777 40,00 200,00`,
    `4 DENEME URUN DORT ${B3} 2 ADET 100,00 2610 33,00 200,00`
  ].join('\n'));
  const ozet = (k) => [k.birim_fiyat, k.iskonto_orani, k.kdv_orani, k.kdv_tutari, k.tutar];
  assert.deepEqual(ozet(r.kalemler[0]), [50, 0, 10, 50, 500]);
  assert.deepEqual(ozet(r.kalemler[1]), [100, 0, 20, 40, 200]);
  assert.deepEqual(ozet(r.kalemler[2]), [100, null, null, 40, 200], 'aradaki hücre orana uymuyorsa oran uydurulmaz');
  // Hiçbir oran tutmuyorsa eski sütun sırası kalır ama kesin sayılmaz (aşağıda kontrol gerekçesi)
  assert.deepEqual(ozet(r.kalemler[3]), [100, null, null, 2610, 200]);
  const { satirlar } = alanKaynaklari(r, { yol: 'ocr' });
  const oran = kaynagi(satirlar, 'kdv_orani', 1)[0];
  assert.deepEqual([oran.kontrol, oran.gerekce], [true, 'OCR harf/rakam düzeltmesi: "2610" → %10']);
  assert.match(kaynagi(satirlar, 'birim_fiyat', 3)[0].gerekce, /Okunamayan sütun yok sayıldı: 777/);
  assert.match(kaynagi(satirlar, 'kdv_tutari', 4)[0].gerekce, /sırası kesinleşmedi/);
});

test('yerel fatura yüklemesinde iki vergi satırı ve yazılı toplam kayıtta korunur', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const eczaci = await girisliIstemci(s.base, 'eczaci');
  const metin = [
    'DENEME ECZA DEPOSU', 'Fatura No: KDV2026000000001', 'Fatura Tarihi: 10.12.2026',
    '1 DENEME KREM 2 KUTU 50,00 %0 %10 10,00 100,00',
    '2 DENEME JEL 4 KUTU 25,00 %0 %20 20,00 100,00',
    'Ara Toplam: 200,00 TL', 'Hesaplanan KDV (%10): 10,00 TL',
    'Hesaplanan KDV (%20): 20,00 TL', 'Toplam KDV: 30,00 TL', 'Genel Toplam: 230,00 TL'
  ].join('\n');
  const jpeg = Buffer.from(JPEG);
  jpeg[10] = 42;
  const sayfalar = ['data:image/jpeg;base64,' + jpeg.toString('base64')];
  const r = await eczaci.post('/api/faturalar', { sayfalar, okuma: 'yerel', ocr_metin: metin });
  assert.equal(r.status, 201);
  const { data: f } = await eczaci.get('/api/faturalar/' + r.data.id);
  assert.deepEqual([f.kdv_haric, f.kdv, f.toplam], [200, 30, 230]);
  assert.deepEqual(f.kalemler.map(k => [k.miktar, k.birim_fiyat, k.kdv_orani, k.kdv_tutari, k.tutar]),
    [[2, 50, 10, 10, 100], [4, 25, 20, 20, 100]]);
});

test('gürültülü fiş fotoğrafı yerel OCR ile kaydedilir: alanlar okunur, ödeme vadeli, belge kontrolde kalır', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const eczaci = await girisliIstemci(s.base, 'eczaci');
  // Sentetik gürültülü termal fiş metni (ürün adları, tutarlar, tarihler uydurmadır)
  const metin = [
    'NN : eri — —— — —SOÖO e ALL ———', 'Ra cefa sarar ij Ee ve oo', 'Tarıfı 10 12 2026', '1$02026017373767',
    '1 DENEMOL 20M3 ENJ/INF COZ ICİN TÜL     AA', 'EEG İN           10| 1.234.56',
    '—— -—— ——— ~ —— 10', 'ee Ea a 08.12.2026 ii 2026', 'Vade - 18 03 7027 | 1.358,02',
    'Toplam    |   1.234,56', 'Kav  123,46', 'Senel m 01.358, 02', 'Süfortarana Vade | TE. 01.2021'
  ].join('\n');
  const jpeg = Buffer.from(JPEG);
  jpeg[10] = 43;
  const r = await eczaci.post('/api/faturalar', { sayfalar: ['data:image/jpeg;base64,' + jpeg.toString('base64')], okuma: 'yerel', ocr_metin: metin });
  assert.equal(r.status, 201);
  const { data: f } = await eczaci.get('/api/faturalar/' + r.data.id);
  assert.deepEqual([f.tarih, f.vade_tarihi, f.kdv_haric, f.kdv, f.toplam, f.fatura_no], ['2026-12-10', '2027-03-18', 1234.56, 123.46, 1358.02, null]);
  assert.deepEqual(f.kalemler.map((k) => [k.urun_adi, k.kdv_orani, k.tutar]), [['DENEMOL 20M3 ENJ/INF COZ ICİN TÜL', 10, 1234.56]]);
  assert.equal(f.durum, 'kontrol');
  assert.ok(f.uyarilar.some((u) => /gürültülü/.test(u)));
  assert.equal(f.odeme_sekli, 'vadeli');
});
