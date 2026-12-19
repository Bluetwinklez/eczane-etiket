// Termal depo fişi fotoğrafı: yerel OCR metninden alan çıkarma, özet satırı ayıklama, Türkçe sayı okuma,
// iki satırlı kalem düzeni, hesaplanan toplam ve tarayıcı ön işlemesinin saf işlevleri (sentetik veri).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { metindenFaturaCoz, alanKaynaklari } = require('../server/faturaMetinCoz');
const { metindenOdemeSekli, odemeSekliBelirle } = require('../server/odemeSekli');
const FT = require('../public/js/faturaTablo.js');

// Sentetik depo fişi (gerçek veri değil)
const FIS = [
  'ORNEK ECZA DEPOSU A.S.',
  'Deneme Mah. Test Cad. No:1 Ankara',
  'Deneme V.D. VKN : 1234567890 Mersis No: 0123456789000015',
  'SAYIN DENEME ECZANESI',
  'Alıcı VKN: 9876543210',
  'Fatura No : 202700001234',
  'Fatura Tarihi : 18.02.2027',
  'Fatura Saati : 10:42',
  'PSF Miktar Ecz. Kârı DSF İskonto KDV Tutar',
  'MISINTU 20MG ENJ/INF COZ ICIN TOZ',
  '2.862,50 1 572,50 2.290,00 22,68 %10 2.267,32',
  'Vade = 18.03.2027 | 2.494,05',
  'Taşıma Birimleri 1',
  'Toplam 2.267,32',
  'Aidiyet İsk. 0,00',
  'Kdv 226,73',
  'Genel 2.494,05',
  'Ortalama Vade 18.03.2027',
  '%10 Kdv Mtr 2.267,32 Kdv 226,73',
  'Yalnız ikibindörtyüzdoksandörtTL beşkuruş'
].join('\n');

// Tarayıcıda (tesseract.js, yeni ön işleme) sentetik fiş fotoğrafından okunan metin: OCR hataları korunmuştur
const OCR_CIKTISI = [
  '--- SAYFA 1 ---',
  'Fa A AL Em O am Tl',
  'ORNEK ECZA DEPOSU A.S.',
  '',
  'Deneme Mah. Test Cad. No:1 Ankara',
  'Deneme V.D. VKN : 1234567890',
  'SAYIN DENEME ECZANESİ',
  'Fatura No : 202700001234',
  'Fatura Tarihi : 18.02.2027',
  'PSF Miktar Ecz.Kari DSF Iskonto KDV Tutar',
  'MISINTU 2©MG ENJ/INF COZ ICIN TOZ',
  '',
  '2.862,50 1 572,50 2.290,00 22,68 X10 2.267,32',
  '| Vade - 18.03.2027 | 2.494,05',
  '|   Toplam            2.267,32',
  '“Aidiyet Isk.          ©,00',
  'Kdv                 226,73',
  'Genel             2.494,05',
  '   Ortalama Vade 18.03.2027',
  'X10 Kdv Mtr 2.267,32 Kdv 226,73',
  '                 |',
  '|'
].join('\n');

test('bozuk OCR çıktısındaki özet satırları ürün kalemi olmaz, tutar uydurulmaz', () => {
  const r = metindenFaturaCoz(['Toplam 6', 'Toplam €', 'S \\" Genel 494', 'x Toplam 6', 've Yaş Genel 494'].join('\n'));
  assert.deepEqual(r.kalemler, []);
  assert.equal(r.baslik.toplam, null, 'kırpık "Genel 494" ödenecek tutar sayılmaz');
  assert.equal(r.baslik.tedarikci_ad, null, '"ve Yaş Genel" satıcı adı sayılmaz');
  assert.equal(r.baslik.para_birimi, 'TRY', 'tek başına okunan € döviz sayılmaz');
});

test('toplam, KDV, iskonto, vade ve üst bilgi satırları kalem listesine girmez', () => {
  const ozetler = [
    'Toplam 6', 'x Toplam 2.267,32', 'Ara Toplam 100,00', 'Genel 2.494,05', 'Genel Toplam 1.234,56', 'KDV 22,00', 'Kdv Mtr 100,00 Kdv 10,00',
    '%10 Kdv Matrah 100,00', 'İskonto 5,00', 'Isk. 5,00', 'Aidiyet İsk. 0,00', 'Ortalama Vade 18.03.2027', 'Vade = 18.03.2027 | 2.494,05',
    'Vade 18.03.2027 2.494,05', 'Yalnız Bin TL', 'Ödenecek 1.000,00', 'Taşıma Birimleri 2 KUTU 12,00', 'Fatura No : 123456',
    'Fatura Tarihi 18.02.2027', 'Fatura Saati 10:20 12,00', 'VKN 1234567890 1,00', 'Mersis 0123456789000015 1,00',
    'ETTN 11111111-2222-4333-8444-555555555555 1,00', 'Nakli Yekün 1.000,00', 'Hesaplanan KDV 10,00'
  ];
  for (const ozet of ozetler) {
    const r = metindenFaturaCoz(`PAROL 500 MG 20 TABLET 8699546090115 2 KUTU 50,00 %10 10,00 100,00\n${ozet}`);
    assert.equal(r.kalemler.length, 1, ozet);
    assert.equal(r.kalemler[0].urun_adi, 'PAROL 500 MG 20 TABLET', ozet);
  }
  // Kalem içindeki etiketli oranlar ("KDV %10", "İSK %5") kalemi özet satırı yapmaz
  const k = metindenFaturaCoz('1 BEPANTHOL KREM 30 GR 8699546112233 2 ADET 150,00 İSK %5 KDV %20 57,00 285,00').kalemler;
  assert.equal(k.length, 1);
  assert.equal(k[0].kdv_orani, 20);
});

test('Türkçe sayılar baştaki binlik grubu kaybolmadan okunur (OCR boşlukları dahil)', () => {
  const ornekler = [
    ['Genel 2.494,05', 2494.05], ['Genel 2. 494,05', 2494.05], ['Genel 2 .494,05', 2494.05], ['Genel 2 494,05', 2494.05],
    ['Genel 1.234.567,89', 1234567.89], ['Genel 1. 234.567,89', 1234567.89], ['Genel 1 234 567,89', 1234567.89],
    ['Genel Toplam: 2.494,05 TL', 2494.05], ['Genel 494,05', 494.05]
  ];
  for (const [satir, beklenen] of ornekler) assert.equal(metindenFaturaCoz(satir).baslik.toplam, beklenen, satir);
});

test('depo fişinin üst bilgisi, alt toplamları ve iki satırlı kalemi okunur', () => {
  const r = metindenFaturaCoz(FIS);
  const b = r.baslik;
  assert.equal(b.tedarikci_ad, 'ORNEK ECZA DEPOSU A.S.');
  assert.equal(b.tedarikci_vkn, '1234567890');
  assert.equal(b.fatura_no, '202700001234');
  assert.equal(b.tarih, '2027-02-18');
  assert.equal(b.vade_tarihi, '2027-03-18');
  assert.equal(b.toplam, 2494.05, 'Genel -> ödenecek');
  assert.equal(b.kdv, 226.73);
  assert.equal(b.kdv_haric, 2267.32, 'yalın Toplam, Genel ve KDV ile tutarlı olduğu için KDV hariç toplam');
  assert.equal(b.iskonto, 0);
  assert.equal(r.kalemler.length, 1);
  const k = r.kalemler[0];
  assert.equal(k.urun_adi, 'MISINTU 20MG ENJ/INF COZ ICIN TOZ');
  assert.deepEqual([k.miktar, k.birim_fiyat, k.kdv_orani, k.tutar, k.kdv_tutari], [1, 2290, 10, 2267.32, 226.73]);
  // İskonto tutarı (22,68) yüzdeye çevrilir; miktar × fiyat × (1 - isk) kuruşu kuruşuna tutar
  assert.ok(Math.abs(Math.round(k.miktar * k.birim_fiyat * (1 - k.iskonto_orani / 100) * 100) - 226732) <= 1);
  // Satırların toplamı fişin genel toplamına eşit
  assert.equal(Math.round(k.tutar * 100) + Math.round(k.kdv_tutari * 100), Math.round(b.toplam * 100));
  // Ödeme şekli tespiti aynı metni alır
  assert.deepEqual(metindenOdemeSekli(FIS), { odeme_sekli: 'vadeli', vade: '2027-03-18', dayanak: "Metinde 'Ortalama Vade 18.03.2027'" });
});

test('tarayıcı OCR çıktısı (X10, ©, boş satır, kenar çizgileri) ile de fiş okunur', () => {
  const r = metindenFaturaCoz(OCR_CIKTISI);
  assert.equal(r.baslik.fatura_no, '202700001234');
  assert.equal(r.baslik.tarih, '2027-02-18');
  assert.equal(r.baslik.vade_tarihi, '2027-03-18');
  assert.equal(r.baslik.toplam, 2494.05);
  assert.equal(r.baslik.kdv, 226.73);
  assert.equal(r.baslik.iskonto, 0, '"©,00" sıfır okunur');
  assert.equal(r.kalemler.length, 1);
  const k = r.kalemler[0];
  assert.deepEqual([k.miktar, k.birim_fiyat, k.kdv_orani, k.tutar], [1, 2290, 10, 2267.32]);
  assert.equal(metindenOdemeSekli(OCR_CIKTISI).odeme_sekli, 'vadeli');
});

test('iki satırlı kalem: sütunlar doğrulanamazsa kontrol istenir, tablo başlığı yoksa miktar tahmin edilmez', () => {
  const bozuk = metindenFaturaCoz('PSF Miktar Ecz.Kari DSF Iskonto KDV Tutar\nMISINTU 20MG ENJ/INF COZ ICIN TOZ\n2.862,50 1 572,50 2.290,00 22,68 %10 2.000,00');
  assert.equal(bozuk.kalemler.length, 1);
  assert.equal(bozuk.kaynak.kalemler[0].meta.atama_belirsiz, true);
  const basliksiz = metindenFaturaCoz('DENEME KREM 30 GR\n12,50 3 37,50 %10 37,50');
  assert.equal(basliksiz.kalemler.length, 1);
  assert.equal(basliksiz.kalemler[0].miktar, null);
  assert.equal(basliksiz.kalemler[0].tutar, 37.5);
  assert.equal(basliksiz.kalemler[0].kdv_orani, 10);
  // Adresin altındaki telefon ya da tarih satırı kalem yapmaz
  assert.equal(metindenFaturaCoz('ORNEK ECZA DEPOSU A.S.\n0312 123 45 67').kalemler.length, 0);
});

test('hesaplanan toplam miktarı ve fiyatı olmayan satırı katmaz ve satırı işaretler', () => {
  const satir = (a) => ({ ...FT.bosSatir(), ...a, _elle: { tutar: true, kdv_tutari: true }, _ds: {} });
  const s = [
    satir({ urun_adi: 'x Toplam', tutar: '6' }),
    satir({ urun_adi: 've Yaş Genel', tutar: '494' }),
    satir({ urun_adi: 'MISINTU', miktar: '1', birim_fiyat: '2267.32', kdv_orani: '10', tutar: '2267.32', kdv_tutari: '226.73' })
  ];
  const o = FT.ozet(s, '2494.05');
  assert.equal(o.hesaplanan, 2494.05);
  assert.equal(o.fark, 0);
  assert.equal(o.haric, 2);
  const h = FT.hatalar(s).filter((x) => x.alan === 'tutar' && x.seviye === 'kritik');
  assert.deepEqual(h.map((x) => x.satir), [0, 1]);
  assert.match(h[0].mesaj, /hesaplanan toplama katılmadı/);
  assert.ok(o.kontrol >= 2);
});

// ---- Tarayıcı ön işlemesi (public/js/fatura-ocr.js saf işlevleri) ----
function ocrIc() {
  const pencere = {};
  pencere.window = pencere;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'fatura-ocr.js'), 'utf8'), pencere);
  return pencere.FaturaOCR._ic;
}

// Koyu, gürültülü zeminde açık renkli, 2° eğik fiş; üzerinde soluk yazı satırları
function fisGorseli(w, h, { kx, ky, kg, kh, aci = 2, zemin = 45, kagit = 215, yazi = 150 }) {
  const gri = new Uint8Array(w * h);
  const r = (aci * Math.PI) / 180;
  const cx = kx + kg / 2;
  const cy = ky + kh / 2;
  let tohum = 11;
  const rnd = () => (tohum = (tohum * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Fiş koordinatına döndür
      const dx = x - cx;
      const dy = y - cy;
      const u = dx * Math.cos(r) + dy * Math.sin(r) + kg / 2;
      const v = -dx * Math.sin(r) + dy * Math.cos(r) + kh / 2;
      let g = zemin + rnd() * 25;
      if (u >= 0 && u < kg && v >= 0 && v < kh) {
        g = kagit - (u / kg) * 30;
        const satir = Math.floor(v / 24);
        if (satir > 1 && v % 24 < 7 && u > kg * 0.08 && u < kg * (0.5 + (satir % 4) * 0.1) && Math.floor(u / 5) % 3 !== 0) g = yazi;
      }
      gri[y * w + x] = Math.max(0, Math.min(255, Math.round(g)));
    }
  }
  return gri;
}

test('ön işleme: koyu zeminde kâğıt bölgesi bulunur, taranmış sayfada kırpma yapılmaz', () => {
  const ic = ocrIc();
  const w = 300;
  const h = 400;
  const gri = fisGorseli(w, h, { kx: 90, ky: 20, kg: 120, kh: 360 });
  const kutu = ic.kagitBul(gri, w, h);
  assert.ok(kutu, 'kâğıt bulunmalı');
  assert.ok(kutu.x >= 70 && kutu.x <= 92, `x ${kutu.x}`);
  assert.ok(kutu.x + kutu.genislik >= 208 && kutu.x + kutu.genislik <= 235, `sağ ${kutu.x + kutu.genislik}`);
  assert.ok(kutu.y <= 22 && kutu.y + kutu.yukseklik >= 378, `dikey ${kutu.y}-${kutu.y + kutu.yukseklik}`);
  // Kâğıt dışı maskede yok, kâğıt ortası (yazı satırı dahil) maskede
  assert.equal(kutu.maske[5 * w + 5], 0);
  assert.equal(kutu.maske[200 * w + 150], 1);
  // Bütünüyle açık sayfa (tarama) ya da düz koyu kare kırpılmaz
  assert.equal(ic.kagitBul(new Uint8Array(w * h).fill(230), w, h), null);
  const tarama = fisGorseli(w, h, { kx: -5, ky: -5, kg: 320, kh: 420, aci: 0 });
  assert.equal(ic.kagitBul(tarama, w, h), null);
});

test('ön işleme: aydınlatma düzeltme soluk yazıyı koyulaştırır, kâğıdı beyaza çeker; eğim bulunur', () => {
  const ic = ocrIc();
  const w = 600;
  const h = 1200;
  const gri = fisGorseli(w, h, { kx: -10, ky: -10, kg: 620, kh: 1220, aci: 2, kagit: 200, yazi: 160 });
  const bas = performance.now();
  const duz = ic.aydinlatmaDuzelt(gri, w, h);
  const sure = performance.now() - bas;
  // Yazı pikseli (soluk, kâğıttan yalnız ~40 koyu) belirgin koyulaşır; kâğıt beyaza yakın
  let yaziToplam = 0;
  let yaziAdet = 0;
  let kagitToplam = 0;
  let kagitAdet = 0;
  for (let i = 0; i < gri.length; i++) {
    if (gri[i] <= 162 && gri[i] >= 140) { yaziToplam += duz[i]; yaziAdet++; } else if (gri[i] >= 175) { kagitToplam += duz[i]; kagitAdet++; }
  }
  assert.ok(yaziAdet > 1000 && kagitAdet > 1000);
  assert.ok(yaziToplam / yaziAdet < 110, `yazı ${yaziToplam / yaziAdet}`);
  assert.ok(kagitToplam / kagitAdet > 225, `kâğıt ${kagitToplam / kagitAdet}`);
  assert.ok(sure < 2000, `süre ${sure} ms`);
  const egim = ic.egimBul(duz, w, h);
  assert.ok(Math.abs(egim - 2) <= 0.5, `eğim ${egim}`);
  // Düz metinde döndürme önerilmez
  const duzMetin = ic.aydinlatmaDuzelt(fisGorseli(w, h, { kx: -10, ky: -10, kg: 620, kh: 1220, aci: 0 }), w, h);
  assert.equal(ic.egimBul(duzMetin, w, h), 0);
});

test('ön işleme: dar fiş büyütülür, büyük sayfa piksel sınırında kalır', () => {
  const ic = ocrIc();
  assert.equal(ic.olcekBul(800, 1200), 2.5);
  const s = ic.olcekBul(900, 5000);
  assert.ok(900 * 5000 * s * s <= 8e6 + 1);
  assert.ok(ic.olcekBul(2480, 3508) < 1);
  assert.equal(ic.olcekBul(300, 400), 3, 'büyütme en çok 3 kat');
});

// ---- Gürültülü termal fiş OCR metni (sentetik: ürün adları, tutarlar ve tarihler uydurmadır) ----
const gurultuluFis = (degis = {}) => [
  '--- SAYFA 1 ---',
  'NN : eri — —— — —SOÖO e ALL ———',
  'ORNEK EGZA DEP0SU A.Ş',
  'Ra cefa sarar ij Ee ve oo',
  degis.tarih ?? 'Tarıfı 10 12 2026',
  '1$02026017373767',
  'PSF Mıktar Ecz Karı DSF lskonto KDV Tutar',
  '1 DENEMOL 20M3 ENJ/INF COZ ICİN TÜL     AA',
  degis.sayi1 ?? 'EEG İN           10| 1.034.56',
  ...(degis.tekKalem ? [] : ['2 ORNEKSIN 500 MG FILM TABLET   a', 'ı — 10| 200,00']),
  '—— -—— ——— ~ —— 10',
  'ee Ea a 08.12.2026 ii 2026',
  degis.vade ?? 'Vade - 18 03 7027 | 1.358,02',
  'Toplam    |   1.234,56',
  degis.kdv ?? 'Kav  123,46',
  degis.genel ?? 'Senel m 01.358, 02',
  'Süfortarana Vade | TE. 01.2021',
  '— | —'
].join('\n');

test('gürültülü fiş: bulanık etiketlerden üst bilgi ve toplamlar okunur, çöp satır kalem olmaz', () => {
  const r = metindenFaturaCoz(gurultuluFis());
  const b = r.baslik;
  assert.equal(b.tarih, '2026-12-10', '"Tarıfı 10 12 2026" fatura tarihi');
  assert.equal(b.vade_tarihi, '2027-03-18', '7027 yılı 7↔2 karışıklığıyla düzeltilir');
  assert.deepEqual([b.kdv_haric, b.kdv, b.toplam], [1234.56, 123.46, 1358.02], 'Senel/Kav bulanık etiketleri ve "01.358, 02"');
  assert.equal(b.fatura_no, null, 'güvenilir fatura no yoksa boş kalır; belge kimliği fatura no ya da tutar olmaz');
  assert.equal(b.para_birimi, 'TRY', '"1$0202..." kırıntısı döviz sayılmaz');
  assert.deepEqual(r.kalemler.map((k) => [k.urun_adi, k.kdv_orani, k.tutar]), [
    ['DENEMOL 20M3 ENJ/INF COZ ICİN TÜL', 10, 1034.56],
    ['ORNEKSIN 500 MG FILM TABLET', 10, 200]
  ], 'tarih/yıl, çizgi ve bozuk "Genel" satırları kalem değildir; "1.034.56" son grubu kuruştur');
  for (const k of r.kalemler) assert.ok(![2026, 10, 2, 1358].includes(k.tutar));
  // Kalem toplamı = KDV hariç toplam; KDV hariç + KDV = genel toplam
  assert.equal(r.kalemler.reduce((t, k) => t + Math.round(k.tutar * 100), 0), 123456);
  // Ödeme şekli aynı metinden vadeli bulunur; vade tarihi başlıktaki düzeltilmiş vadeden gelir
  assert.equal(metindenOdemeSekli(gurultuluFis()).odeme_sekli, 'vadeli');
  const o = odemeSekliBelirle({ metin: gurultuluFis(), tarih: b.tarih, belge_vadesi: b.vade_tarihi });
  assert.deepEqual([o.odeme_sekli, o.vade_tarihi], ['vadeli', '2027-03-18']);
});

test('gürültülü fiş: her OCR alanı kontrol ister, düzeltmeler gerekçesiyle görünür, hiçbir şey kendiliğinden onaylanmaz', () => {
  const r = metindenFaturaCoz(gurultuluFis());
  assert.equal(r.kaynak.gurultulu, true);
  assert.match(r.kaynak.uyarilar[0], /gürültülü/);
  assert.ok(r.kaynak.uyarilar.some((u) => /Vade tarihi .*7027.*2027-03-18/.test(u)));
  const { satirlar } = alanKaynaklari(r, { yol: 'ocr' });
  const dolu = satirlar.filter((s) => s.deger !== null);
  assert.ok(dolu.length >= 10);
  for (const s of dolu) assert.equal(s.kontrol, true, `${s.alan} kontrol edin`);
  const vade = satirlar.find((s) => s.alan === 'vade_tarihi');
  assert.match(vade.gerekce, /güven düşük/);
  assert.match(satirlar.find((s) => s.alan === 'toplam').gerekce, /GENEL 1\.358,02/);
  assert.match(satirlar.find((s) => s.alan === 'tutar' && s.kalem_sira === 1).gerekce, /1\.034\.56/);
  // Okunamayan zorunlu olmayan alan (ETTN, VKN) boş satır üretmez
  assert.equal(satirlar.some((s) => s.alan === 'ettn'), false);
});

test('gürültülü fiş: tutarsız toplamlar ve hatalı kalem tutarı uydurulmaz, boş bırakılıp uyarılır', () => {
  // KDV yanlış okunmuş: kalem toplamı Toplam'ı doğrular, KDV %10'a uymaz -> KDV ve Genel boş
  const kdvBozuk = metindenFaturaCoz(gurultuluFis({ kdv: 'Kav  723,46' }));
  assert.deepEqual([kdvBozuk.baslik.kdv, kdvBozuk.baslik.toplam], [null, null]);
  assert.ok(kdvBozuk.kaynak.uyarilar.some((u) => /birbirini tutmuyor/.test(u)));
  // Genel yanlış okunmuş, Toplam ve KDV doğrulanıyor -> yalnız Genel boş
  const genelBozuk = metindenFaturaCoz(gurultuluFis({ genel: 'Senel m 01.958, 02' }));
  assert.deepEqual([genelBozuk.baslik.kdv_haric, genelBozuk.baslik.kdv, genelBozuk.baslik.toplam], [1234.56, 123.46, null]);
  // Tek kalemin tutarı rakamı yanlış okunmuş (4.267.32): toplamlar tutarlı, kalem tutarı boş + uyarı
  const tek = metindenFaturaCoz(gurultuluFis({ tekKalem: true, sayi1: 'EEG İN           10| 4.267.32' }));
  assert.equal(tek.kalemler.length, 1);
  assert.equal(tek.kalemler[0].tutar, null);
  assert.equal(tek.kalemler[0].kdv_tutari, null);
  assert.ok(tek.kaynak.uyarilar.some((u) => /Kalem tutarı \(4\.267,32\)/.test(u)));
  // Tek kalem toplamla tutarlıysa korunur
  const tekDogru = metindenFaturaCoz(gurultuluFis({ tekKalem: true, sayi1: 'EEG İN 10| 1.234.56' }));
  assert.equal(tekDogru.kalemler[0].tutar, 1234.56);
});

test('gürültülü fiş: vade ve fatura tarihi biçimleri; makul olmayan tarih düzeltilir ya da boş kalır', () => {
  const vade = (satir) => metindenFaturaCoz(gurultuluFis({ vade: satir })).baslik.vade_tarihi;
  assert.equal(vade('Vade = 18.03.2027 | 1.358,02'), '2027-03-18');
  assert.equal(vade('Vade 18-03-2027'), '2027-03-18');
  assert.equal(vade('Vade - 18/03/2021 | 1.358,02'), '2027-03-18', 'fatura tarihinden önceki yıl 1↔7 ile düzeltilir');
  assert.equal(vade('Vade - 18 03 9999 | 1.358,02'), null, 'tek rakamla düzeltilemeyen yıl boş kalır');
  assert.equal(vade('Vade - 18 03 2030 | 1.358,02'), null, 'fatura tarihinden iki yıldan uzak vade alınmaz');
  const tarih = metindenFaturaCoz(gurultuluFis({ tarih: 'Tarihi: 10.12.2026' })).baslik.tarih;
  assert.equal(tarih, '2026-12-10');
  // Ortalama Vade bozuk okunsa da (Süfortarana) satır kalem olmaz; okunabilir tarihi vade olur
  const ort = metindenFaturaCoz(gurultuluFis({ vade: 'Süfortarana Vade | 18 03 2027' }));
  assert.equal(ort.baslik.vade_tarihi, '2027-03-18');
  assert.equal(metindenOdemeSekli('Vade - 18 03 2027 | 5,00').vade, '2027-03-18');
  assert.equal(metindenOdemeSekli('Vade - 31 02 7027'), null, 'takvimde olmayan gün yine alınmaz');
});

test('bulanık etiket ve tutar okuma temiz metni bozmaz', () => {
  // Temiz metinde sıkı kalem denetimi açılmaz: küçük harfli ürün adı korunur
  const temiz = metindenFaturaCoz('1 Deneme ürün 2 KUTU 50,00 %10 10,00 100,00');
  assert.equal(temiz.kalemler.length, 1);
  assert.equal(temiz.kaynak.gurultulu, false);
  // Kuruşsuz sayı ve tarih bulanık etikete tutar olmaz
  for (const satir of ['Senel 2026', 'Toplam | 10', 'Kav 20', 'Genel 1$02026017373767']) {
    assert.equal(metindenFaturaCoz(satir).baslik.toplam, null, satir);
  }
  assert.equal(metindenFaturaCoz('Senel | 1.234.56').baslik.toplam, 1234.56);
  // "Kdv Mtr" oran satırı KDV tutarı diye yeniden yazılmaz
  assert.equal(metindenFaturaCoz('Kav Mtr 100,00').baslik.kdv, null);
  // Yıl tek başına kalem tutarı olmaz
  assert.deepEqual(metindenFaturaCoz('Tarıfı Deneme 10 12 2026').kalemler, []);
});
