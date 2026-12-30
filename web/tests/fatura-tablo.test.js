// Paket 21: fatura tablosu durum işlevleri ve çoklu belge grup düzeni (saf işlevler, sentetik veri)
const test = require('node:test');
const assert = require('node:assert/strict');
const FT = require('../public/js/faturaTablo.js');

const satir = (alanlar, ds = {}) => ({ ...FT.bosSatir(), ...alanlar, _elle: { tutar: true, kdv_tutari: true }, _ds: { ...ds } });
const kurus = (n) => Math.round(Number(n) * 100);
const toplam = (satirlar, alan) => satirlar.reduce((t, s) => t + kurus(s[alan] || 0), 0);

test('satır bölme miktar, MF, tutar ve KDV toplamını kuruşu kuruşuna korur', () => {
  const ilk = [satir({ urun_adi: 'Deneme Urun 1', miktar: '15', mf: '3', birim_fiyat: '14.1', kdv_orani: '10', tutar: '211.5', kdv_tutari: '21.15' }, { kalemId: '7', ilac: '4' })];
  const r = FT.bol(ilk, 0);
  assert.equal(r.satirlar.length, 2);
  assert.equal(r.odak, 1);
  assert.deepEqual(r.satirlar.map((s) => s.miktar), ['8', '7']);
  assert.deepEqual(r.satirlar.map((s) => s.mf), ['2', '1']);
  assert.equal(toplam(r.satirlar, 'tutar'), 21150);
  assert.equal(toplam(r.satirlar, 'kdv_tutari'), 2115);
  // Yeni satır kayıtlı kalemin kimliğini taşımaz; katalog bağı geçer
  assert.equal(r.satirlar[1]._ds.kalemId, undefined);
  assert.equal(r.satirlar[1]._ds.ilac, '4');
  // Tek kuruşluk tutarlar da kaybolmaz
  for (const [tutar, miktar] of [['0.01', '3'], ['100.03', '3'], ['33.33', '7'], ['0.07', '2']]) {
    const b = FT.bol([satir({ urun_adi: 'Deneme Urun 2', miktar, tutar, kdv_tutari: tutar })], 0).satirlar;
    assert.equal(toplam(b, 'tutar'), kurus(tutar), `${tutar} / ${miktar}`);
    assert.equal(toplam(b, 'kdv_tutari'), kurus(tutar));
  }
});

test('fiyatın içindeki iskonto miktar düzeltilince ikinci kez düşülmez; oran ya da fiyat değişince düşülür', () => {
  const { iskontoFiyatta } = require('../public/mobil/sayi-oku.js');
  assert.equal(iskontoFiyatta({ miktar: 1, birim_fiyat: 195.63, iskonto_orani: 10, tutar: 195.63 }), true);
  assert.equal(iskontoFiyatta({ miktar: 12, birim_fiyat: 5055.55, iskonto_orani: 35, tutar: 60666.61 }), true);
  for (const k of [{ miktar: 10, birim_fiyat: 50, iskonto_orani: 10, tutar: 450 }, { miktar: 2, birim_fiyat: 50, iskonto_orani: null, tutar: 100 },
    { miktar: '', birim_fiyat: 50, iskonto_orani: 10, tutar: 50 }, { miktar: 2, birim_fiyat: 50, iskonto_orani: 10, tutar: null }]) assert.equal(iskontoFiyatta(k), false);
  const belge = { ...satir({ urun_adi: 'Deneme Urun 3', miktar: '1', birim_fiyat: '195.63', iskonto_orani: '10', kdv_orani: '10', tutar: '195.63', kdv_tutari: '19.56' }, { net: '1' }), _elle: { tutar: 'belge', kdv_tutari: 'belge' } };
  const iki = FT.topluDuzenle([belge], [0], 'miktar', '2').satirlar[0];
  assert.deepEqual([iki.tutar, iki.kdv_tutari], ['391.26', '39.13']);
  const oran = FT.topluDuzenle([belge], [0], 'iskonto_orani', '20').satirlar[0];
  assert.equal(oran.tutar, '156.5');
  // Başlıkta aynı iskonto yazar; toplam satırlardan doldurulurken ikinci kez düşülmez
  assert.deepEqual(FT.satirToplamlari([belge], '21.74'), { net: 195.63, kdv: 19.56, dusuldu: false });
});

test('satır birleştirme toplamı korur, farklı ürün ya da fiyatı birleştirmez', () => {
  const ust = satir({ urun_adi: 'Deneme Urun 1', barkod: '8690000000012', miktar: '10', mf: '1', birim_fiyat: '14.1', kdv_orani: '10', tutar: '141', kdv_tutari: '14.1' });
  const alt = satir({ urun_adi: 'DENEME  urun 1', barkod: '8690000000012', miktar: '5', mf: '2', birim_fiyat: '14.10', kdv_orani: '10', tutar: '70.5', kdv_tutari: '7.05' });
  const r = FT.birlestir([ust, alt], 1);
  assert.equal(r.satirlar.length, 1);
  assert.deepEqual([r.satirlar[0].miktar, r.satirlar[0].mf, r.satirlar[0].tutar, r.satirlar[0].kdv_tutari], ['15', '3', '211.5', '21.15']);
  // Böl + birleştir eski satırı geri verir
  const geri = FT.birlestir(FT.bol(r.satirlar, 0).satirlar, 1).satirlar[0];
  assert.deepEqual([geri.miktar, geri.mf, geri.tutar, geri.kdv_tutari], ['15', '3', '211.5', '21.15']);
  assert.match(FT.birlestir([ust, { ...alt, birim_fiyat: '15' }], 1).hata, /birim fiyat/);
  assert.match(FT.birlestir([ust, { ...alt, barkod: '8690000000029' }], 1).hata, /barkod farklı/);
  assert.match(FT.birlestir([satir({ ...ust, _ds: undefined }, { parti: 'P1' }), satir({ ...alt }, { parti: 'P2' })], 1).hata, /parti/);
  assert.match(FT.birlestir([ust], 0).hata, /üst satır yok/);
});

test('geri al / ileri al durumları sırayla döndürür, yeni değişiklik ileri geçmişi siler', () => {
  const g = FT.gecmisOlustur({ satirlar: [satir({ urun_adi: 'A', miktar: '1' })] }, 3);
  assert.equal(g.geriVar(), false);
  assert.equal(g.kaydet({ satirlar: [satir({ urun_adi: 'A', miktar: '1' })] }), false, 'aynı durum ikinci kez yazılmaz');
  g.kaydet({ satirlar: [satir({ urun_adi: 'A', miktar: '2' })] });
  g.kaydet({ satirlar: [satir({ urun_adi: 'A', miktar: '3' })] });
  assert.equal(g.geriAl().satirlar[0].miktar, '2');
  assert.equal(g.geriAl().satirlar[0].miktar, '1');
  assert.equal(g.geriAl(), null);
  assert.equal(g.ileriAl().satirlar[0].miktar, '2');
  // Geri alınmış durumdayken yeni değişiklik: ileri geçmiş silinir
  g.kaydet({ satirlar: [satir({ urun_adi: 'A', miktar: '9' })] });
  assert.equal(g.ileriVar(), false);
  assert.equal(g.geriAl().satirlar[0].miktar, '2');
  // Sınır: en eski kayıt düşer
  g.ileriAl();
  g.kaydet({ satirlar: [] });
  assert.equal(g.boyut(), 3);
  // Döndürülen durum kopyadır; değiştirmek geçmişi bozmaz
  const d = g.simdiki();
  d.satirlar.push('x');
  assert.equal(g.simdiki().satirlar.length, 0);
});

test('çoklu yapıştırma: Türkçe sayılar çevrilir, yeni satır açılır, çevrilemeyen hücre atlanır ve hesap yenilenir', () => {
  const tablo = FT.yapistirmaCoz('Deneme Urun 1\t8690000000012\t10\t1\tKUTU\t14,10\r\nDeneme Urun 2\t8690000000029\t2\t\tADET\t1.234,50\nDeneme Urun 3\t\tiki\t\t\t5\n');
  assert.equal(tablo.length, 3);
  const r = FT.yapistir([satir({ urun_adi: 'Eski', kdv_orani: '10' }, { ilac: '3' })], { satir: 0, alan: 'urun_adi' }, tablo);
  assert.equal(r.satirlar.length, 3);
  assert.equal(r.eklenen, 2);
  assert.equal(r.atlanan, 1, '"iki" miktar olarak yazılmaz');
  assert.equal(r.satirlar[0].urun_adi, 'Deneme Urun 1');
  assert.equal(r.satirlar[0].birim_fiyat, '14.1');
  assert.equal(r.satirlar[0]._ds.ilac, undefined, 'ad değişince eski katalog bağı düşer');
  assert.equal(r.satirlar[1].birim_fiyat, '1234.5');
  assert.equal(r.satirlar[2].miktar, '', 'çevrilemeyen sayı sıfır yazılmaz');
  // Elle yazılmamış tutar ve KDV miktar × fiyattan yeniden hesaplanır
  const yeni = FT.yapistir([{ ...FT.bosSatir(), kdv_orani: '10' }], { satir: 0, alan: 'miktar' }, FT.yapistirmaCoz('4\t\t\t2,5'));
  assert.equal(yeni.satirlar[0].tutar, '10');
  assert.equal(yeni.satirlar[0].kdv_tutari, '1');
  // Sondan taşan hücreler atlanır
  assert.equal(FT.yapistir([FT.bosSatir()], { satir: 0, alan: 'psf' }, [['5', '6', '7']]).atlanan, 2);
  assert.equal(FT.cokHucreliMi('12,5'), false);
  assert.equal(FT.cokHucreliMi('12,5\t3'), true);
  assert.equal(FT.cokHucreliMi('a\nb'), true);
  // Kopyalanan satırlar aynı değerlerle geri yapıştırılır
  const kaynak = [satir({ urun_adi: 'Deneme Urun 4', miktar: '1.234', birim_fiyat: '12.5', tutar: '15.43' })];
  const metin = FT.kopyalaMetni(kaynak, [0]);
  const donus = FT.yapistir([FT.bosSatir()], { satir: 0, alan: 'urun_adi' }, FT.yapistirmaCoz(metin)).satirlar[0];
  assert.deepEqual([donus.miktar, donus.birim_fiyat, donus.tutar], ['1.234', '12.5', '15.43']);
});

test('sayı çözümleme Türkçe ve İngilizce biçimleri ayırır', () => {
  for (const [g, b] of [['14,10', 14.1], ['1.234,56', 1234.56], ['1,234.56', 1234.56], ['1.234', 1234], ['%10', 10], ['141,00 TL', 141], ['-5', -5], ['1,234,567', 1234567], ['abc', null], ['', null], ['12a', null]]) {
    assert.equal(FT.sayiCoz(g), b, g);
  }
});

test('toplu düzenleme seçili satırlara yazar ve hesabı yeniler; geçersiz sayı yazılmaz', () => {
  const s = [satir({ urun_adi: 'A', miktar: '2', birim_fiyat: '10', tutar: '20', kdv_tutari: '2', kdv_orani: '10' }), satir({ urun_adi: 'B', miktar: '1', birim_fiyat: '5', tutar: '5', kdv_tutari: '0.5', kdv_orani: '10' })];
  s[0]._elle = {};
  const r = FT.topluDuzenle(s, [0], 'kdv_orani', '20');
  assert.equal(r.degisen, 1);
  assert.equal(r.satirlar[0].kdv_tutari, '4', 'otomatik KDV yeni orandan hesaplanır');
  assert.equal(r.satirlar[1].kdv_orani, '10');
  assert.match(FT.topluDuzenle(s, [0], 'miktar', 'çok').hata, /geçerli bir sayı/);
  assert.match(FT.topluDuzenle(s, [], 'birim', 'KUTU').hata, /satır seçin/);
});

test('sabit toplam: fark kuruşla, faturada yazan boşsa fark hesaplanmaz; eşleşmeyen ve adet sayılır', () => {
  const s = [
    satir({ urun_adi: 'A', miktar: '10', mf: '1', birim_fiyat: '1240.5', kdv_orani: '0', tutar: '12405', kdv_tutari: '0' }, { ilac: '1' }),
    satir({ urun_adi: 'B', miktar: '1', birim_fiyat: '-54.25', kdv_orani: '0', tutar: '-54.25', kdv_tutari: '0' }, { bagli: '1' }),
    satir({ urun_adi: 'C', miktar: '2', birim_fiyat: '0', kdv_orani: '0', tutar: '0', kdv_tutari: '0' })
  ];
  const o = FT.ozet(s, '12450.75', 2);
  assert.equal(o.hesaplanan, 12350.75);
  assert.equal(o.fark, 100);
  assert.equal(o.adet, 13);
  assert.equal(o.mf, 1);
  assert.equal(o.eslesmeyen, 1);
  assert.equal(o.urun, 3);
  assert.ok(o.kontrol >= 3, 'negatif fiyat ve kaynak kontrolleri sayılır');
  assert.equal(FT.ozet(s, '').fark, null);
  assert.equal(FT.ozet(s, '').faturada, null);
});

test('hatalı alanlar satır ve sütun sırasıyla bulunur, sonraki hata başa döner', () => {
  const s = [
    satir({ urun_adi: 'A', barkod: '8690000000018', miktar: '2', birim_fiyat: '10', kdv_orani: '10', tutar: '25', kdv_tutari: '2.5' }),
    satir({ urun_adi: '', miktar: '-1', birim_fiyat: '5', kdv_orani: '7', tutar: '-5', kdv_tutari: '' }),
    FT.bosSatir(),
    satir({ urun_adi: 'D', barkod: '8690000000012', miktar: '1', birim_fiyat: '5', kdv_orani: '10', tutar: '5', kdv_tutari: '0.5' })
  ];
  const h = FT.hatalar(s);
  assert.deepEqual(h.map((x) => `${x.satir}:${x.alan}`), ['0:barkod', '0:tutar', '1:urun_adi', '1:miktar', '1:kdv_orani']);
  assert.equal(h.find((x) => x.alan === 'tutar').seviye, 'kritik');
  assert.equal(FT.sonrakiHata(h, null), h[0]);
  assert.equal(FT.sonrakiHata(h, { satir: 0, alan: 'miktar' }), h[1]);
  assert.equal(FT.sonrakiHata(h, { satir: 1, alan: 'kdv_orani' }), h[0], 'sonda başa döner');
  assert.equal(FT.sonrakiHata(h, { satir: 1, alan: 'urun_adi' }, true), h[1]);
  assert.equal(FT.sonrakiHata([], null), null);
  assert.equal(FT.gtinGecerli('8690000000012'), true);
  assert.equal(FT.gtinGecerli('8690000000018'), false);
});

test('alan kutusu: OCR pikselinden ve PDF sayfa biriminden yüzdeye çevrilir', () => {
  assert.deepEqual(FT.konumKutusu({ konum: { x: 150, y: 80, genislik: 300, yukseklik: 40 }, yol: 'ocr', gorsel: { genislik: 1500, yukseklik: 1100 } }), { sol: 10, ust: 7.27, en: 20, boy: 3.64 });
  // 2200 pikselden büyük görsel OCR'da küçültülür: konum küçültülmüş pikseldedir
  assert.deepEqual(FT.konumKutusu({ konum: { x: 220, y: 0, genislik: 1100, yukseklik: 110 }, yol: 'ocr', gorsel: { genislik: 4400, yukseklik: 2200 } }), { sol: 10, ust: 0, en: 50, boy: 10 });
  assert.deepEqual(FT.konumKutusu({ konum: { x: 59.5, y: 84.2, genislik: 119, yukseklik: 16.84 }, yol: 'pdf_metin', gorsel: { genislik: 1272, yukseklik: 1800 }, pdfSayfa: { genislik: 595, yukseklik: 842 } }), { sol: 10, ust: 10, en: 20, boy: 2 });
  assert.equal(FT.konumKutusu({ konum: { x: 1, y: 1, genislik: 1, yukseklik: 1 }, yol: 'pdf_metin', gorsel: { genislik: 10, yukseklik: 10 } }), null, 'PDF sayfa boyutu yoksa çizilmez');
  assert.equal(FT.konumKutusu({ konum: null, yol: 'ocr', gorsel: { genislik: 10, yukseklik: 10 } }), null);
  assert.equal(FT.konumKutusu({ konum: { x: 1, y: 1, genislik: 1, yukseklik: 1 }, yol: 'yapay_zeka', gorsel: { genislik: 10, yukseklik: 10 } }), null);
  const guncel = {
    baslik: { fatura_no: { yol: 'ocr', sayfa: 1, konum: { x: 1, y: 2, genislik: 3, yukseklik: 4 } } },
    kalemler: { 2: { urun_adi: { yol: 'ocr', sayfa: 2, konum: { x: 5, y: 6, genislik: 7, yukseklik: 8 } }, tutar: { yol: 'ocr', deger: 5 } } }
  };
  assert.equal(FT.kaynakBul(guncel, { alan: 'fatura_no' }).sayfa, 1);
  const tutar = FT.kaynakBul(guncel, { kalemSira: 2, alan: 'tutar' });
  assert.equal(tutar.sayfa, 2, 'satır düzeyindeki konum aynı satırın alanlarında kullanılır');
  assert.equal(tutar.deger, 5);
  assert.equal(FT.kaynakBul(guncel, { kalemSira: 3, alan: 'tutar' }), null);
});

// Kuyruk durumu (GET /kuyruk/:id biçimi)
function kuyrukDurumu() {
  const belge = (id, sira, durum, grup_id = null, sinyaller = {}) => ({ id, sira, ad: `deneme-${sira}.jpg`, uzanti: 'jpg', durum, grup_id, sinyaller });
  return {
    is: { id: 5, kip: 'otomatik', belge_sayisi: 7, durum: 'acik' },
    ozet: { secilen: 7, alinan: 7, isleniyor: 0, okundu: 6, kontrol_bekliyor: 4, yeniden_taranmali: 1, hata: 0, tekrar: 0, cikarildi: 0, taslak: 0 },
    eksik_siralar: [],
    belgeler: [belge(11, 1, 'okundu', 101), belge(12, 2, 'okundu', 101), belge(13, 3, 'okundu', 102), belge(14, 4, 'okundu', 103), belge(15, 5, 'okundu'), belge(16, 6, 'yeniden_tara'), belge(17, 7, 'okundu', 104)],
    gruplar: [
      { id: 101, durum: 'oneri', kontrol_gerekli: false, belgeler: [11, 12], gerekceler: [] },
      { id: 102, durum: 'kontrol', kontrol_gerekli: true, belgeler: [13], gerekceler: ['Belge 3: fatura numarası ya da ETTN okunamadı'] },
      { id: 103, durum: 'kontrol', kontrol_gerekli: true, belgeler: [14], gerekceler: ['Benzer fatura: #41, #42'], hata: 'Olası tekrar' },
      { id: 104, durum: 'onaylandi', kontrol_gerekli: false, belgeler: [17], gerekceler: [] }
    ]
  };
}

test('kuyruk ilerlemesi gerçek durumdan sayılır ve gruplama önizlemesi kurulur', () => {
  const d = kuyrukDurumu();
  const i = FT.ilerleme(d);
  assert.equal(i.secilen, 7);
  assert.equal(i.biten, 7);
  assert.ok(i.satirlar.some((s) => s.yazi === '1 belge yeniden taranmalı'));
  assert.ok(!i.satirlar.some((s) => s.kod === 'hata'), 'sıfır olan sayaç gösterilmez');
  const dz = FT.duzenKur(d);
  // Onaylanmış grup (104) ve yeniden taranacak belge önizlemeye girmez; grupsuz okunmuş belge kendi grubunu alır
  assert.deepEqual(dz.gruplar.map((g) => g.belgeler), [[11, 12], [13], [14], [15]]);
  assert.deepEqual(dz.gruplar[2].benzerler, [41, 42]);
  assert.equal(FT.oneriOnaylanabilir(d), false, 'kontrol gerektiren grup varken öneri olduğu gibi onaylanmaz');
  assert.equal(FT.duzenKur({ ...d, is: { ...d.is, durum: 'tamamlandi' } }), null);
});

test('sayfa taşıma, sıralama, ayırma, birleştirme ve dışarıda bırakma her belgeyi tek yerde tutar', () => {
  let dz = FT.duzenKur(kuyrukDurumu());
  dz = FT.grupBirlestir(dz, 0); // 1. faturaya 13 eklenir
  assert.deepEqual(dz.gruplar[0].belgeler, [11, 12, 13]);
  dz = FT.sayfaKaydir(dz, 13, -1);
  assert.deepEqual(dz.gruplar[0].belgeler, [11, 13, 12]);
  dz = FT.grupAyir(dz, 13);
  assert.deepEqual(dz.gruplar.map((g) => g.belgeler), [[11], [13, 12], [14], [15]]);
  dz = FT.sayfaTasi(dz, 15, 0, 0); // 15 birinci faturanın başına; boşalan grup düşer
  assert.deepEqual(dz.gruplar.map((g) => g.belgeler), [[15, 11], [13, 12], [14]]);
  dz = FT.sayfaTasi(dz, 15, 0, 2); // aynı grupta sona
  assert.deepEqual(dz.gruplar[0].belgeler, [11, 15]);
  dz = FT.sayfaTasi(dz, 14, 'disarida');
  dz = FT.sayfaTasi(dz, 12, 'yeni');
  assert.deepEqual(dz.gruplar.map((g) => g.belgeler), [[11, 15], [13], [12]]);
  dz.gruplar[1].ayri_belge = true;
  const govde = FT.gruplaGovdesi(dz);
  assert.deepEqual(govde, { gruplar: [{ belgeler: [11, 15] }, { belgeler: [13], ayri_belge: true }, { belgeler: [12] }], disarida: [14] });
  const hepsi = [...govde.gruplar.flatMap((g) => g.belgeler), ...govde.disarida].sort();
  assert.deepEqual(hepsi, [11, 12, 13, 14, 15], 'hiçbir belge kaybolmaz ya da yinelenmez');
  // Dışarıdaki belge geri alınabilir; bilinmeyen belge ya da grup düzeni değiştirmez
  assert.deepEqual(FT.sayfaTasi(dz, 14, 0).disarida, []);
  assert.equal(FT.sayfaTasi(dz, 999, 0), dz);
  assert.equal(FT.sayfaTasi(dz, 11, 9), dz);
  assert.equal(FT.grupAyir(dz, 11), dz, 'ilk sayfadan ayırmak bir şey değiştirmez');
});

test('öneri yalnız bütün gruplar önerilmişken olduğu gibi onaylanabilir', () => {
  const d = kuyrukDurumu();
  d.belgeler = d.belgeler.filter((b) => [11, 12].includes(b.id));
  d.gruplar = [d.gruplar[0]];
  assert.equal(FT.oneriOnaylanabilir(d), true);
});

test('yarım kuruş yukarı yuvarlanır: 3 x 0,335 = 1,005 -> 1,01', () => {
  assert.equal(FT.topluDuzenle([{ ...FT.bosSatir(), miktar: '3', birim_fiyat: '0.335' }], [0], 'kdv_orani', '0').satirlar[0].tutar, '1.01');
});

test('satırlardan toplam: belge iskontosu düşülür, satırda düşülmüş iskonto ikinci kez düşülmez', () => {
  const satirlar = [{ miktar: 10, birim_fiyat: 20, iskonto_orani: '', tutar: 200, kdv_tutari: 20 }];
  assert.deepEqual(FT.satirToplamlari(satirlar, '20'), { net: 180, kdv: 18, dusuldu: true });
  assert.deepEqual(FT.satirToplamlari(satirlar, ''), { net: 200, kdv: 20, dusuldu: false });
  const indirimli = [{ miktar: 10, birim_fiyat: 20, iskonto_orani: 10, tutar: 180, kdv_tutari: 18 }];
  assert.deepEqual(FT.satirToplamlari(indirimli, '20'), { net: 180, kdv: 18, dusuldu: false });
  assert.equal(FT.ozet(satirlar, 198, 0, '20').fark, 0);
  assert.equal(FT.ozet(satirlar, 220, 0, '20').fark, 0);
  assert.equal(FT.ozet(satirlar, 250, 0, '20').fark, 30);
});
