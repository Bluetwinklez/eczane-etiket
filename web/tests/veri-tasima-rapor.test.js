// Eski programlarin rapor ciktilari: ustte rapor basligi, her sayfada tekrarlanan sutun basligi,
// "Sayfa 1 / 2" ve dipte "TOPLAM" satiri, dikey cizgi ya da boslukla hizali metin, borc/alacak ekstresi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { dosyadanTablolar } = require('../server/veriOkuyucu');
const V = require('../server/veriTasima');

const tablo = (metin, ad = 'liste.csv') => dosyadanTablolar(Buffer.from(metin, 'utf8'), ad);
const eslesme = (tur, t) => Object.fromEntries(Object.entries(V.eslestir(tur, t.basliklar)).map(([i, a]) => [t.basliklar[i], a]));

test('rapor ciktisi: tekrarlanan baslik, sayfa ve toplam satirlari veri sayilmaz; gercek urun korunur', () => {
  const r = tablo([
    'STOK LISTESI;;;',
    'Tarih: 10.12.2026;;;',
    'Barkod;İlaç Adı;Stok;PSF',
    '8699514090014;PAROL;12;45,50',
    'Sayfa 1 / 2;;;',
    'Barkod;İlaç Adı;Stok;PSF',
    '8699514090021;TOPLAM VİTAMİN 30 TB;5;30,00',
    ';GENEL TOPLAM;17;75,50 TL'
  ].join('\n'));
  const t = r.tablolar[0];
  assert.deepEqual(t.basliklar, ['Barkod', 'İlaç Adı', 'Stok', 'PSF']);
  assert.deepEqual(t.satirlar.map((s) => s[1]), ['PAROL', 'TOPLAM VİTAMİN 30 TB'], 'adi TOPLAM ile baslayan urun atilmaz');
  assert.equal(t.atlanan_satir, 3);
  assert.equal(t.toplam_satir, 2);
  assert.ok(r.uyarilar.some((u) => /3 satır veri olmadığı için atlandı/.test(u)), r.uyarilar.join(' | '));
  // Ozet satiri olmayan dosyada uyari cikmaz
  const duz = tablo('Barkod;İlaç Adı;Stok\n8699514090014;PAROL;12\n');
  assert.equal(duz.tablolar[0].atlanan_satir, 0);
  assert.deepEqual(duz.uyarilar, []);
});

test('dikey cizgili ve boslukla hizali metin dosyalari tabloya cevrilir', () => {
  const cizgi = tablo('BARKOD|URUN ADI|STOK|FIYAT\n8699514090014|PAROL|12|45,50\n', 'stok.txt').tablolar[0];
  assert.deepEqual(cizgi.basliklar, ['BARKOD', 'URUN ADI', 'STOK', 'FIYAT']);
  assert.deepEqual(cizgi.satirlar[0], ['8699514090014', 'PAROL', '12', '45,50']);
  const hizali = tablo([
    'BARKOD         ILAC ADI                 STOK   PSF',
    '8699514090014  PAROL 500 MG 20 TB         12  45,50',
    '8699514090021  ASPIRIN 100 MG              5  30,00'
  ].join('\n'), 'stok.txt').tablolar[0];
  assert.deepEqual(hizali.basliklar, ['BARKOD', 'ILAC ADI', 'STOK', 'PSF']);
  assert.deepEqual(hizali.satirlar[1], ['8699514090021', 'ASPIRIN 100 MG', '5', '30,00']);
  // Tek sutunlu duz metin tabloya cevrilmeye calisilmaz
  assert.equal(tablo('bu bir not\nikinci satir\n', 'not.txt').tablolar.length, 0);
});

test('sutun tanima: miad SKT olur, kamu fiyati satis fiyati olmaz, sira/kod sutunu ad olmaz', () => {
  const stok = tablo('STOK KODU;ILAC ISMI;BARKOD NO;KAMU FIYATI;PERAKENDE;ALIS FIYATI;MEVCUT STOK;MIAD\nA1;PAROL;8699514090014;40,00;45,50;32,10;12;01.2028\n').tablolar[0];
  const es = eslesme('urun', stok);
  assert.equal(es.MIAD, 'skt');
  assert.equal(es.PERAKENDE, 'satis_fiyati');
  assert.equal(es['KAMU FIYATI'], undefined);
  // Yalnizca kamu fiyati varsa satis fiyati yine eslenmez (yanlis fiyat yazmaktansa bos birakilir)
  assert.equal(eslesme('urun', tablo('ILAC ADI;KAMU FIYATI\nPAROL;40,00\n').tablolar[0])['KAMU FIYATI'], undefined);

  const hasta = tablo('HASTA NO;ADI;SOYADI;TC KIMLIK NO;CEP TEL;BORC;ALACAK;BAKIYE\n15;AYSE;YILMAZ;10000000146;05551112233;150,00;50,00;100,00\n').tablolar[0];
  const eh = eslesme('musteri', hasta);
  assert.equal(eh['HASTA NO'], undefined, 'hasta numarasi ad soyad sanilmaz');
  assert.equal(eh.ADI, 'ad');
  assert.equal(eh.SOYADI, 'soyad');
  assert.equal(eh.BAKIYE, 'bakiye', 'hazir bakiye sutunu varsa o kullanilir');
  assert.equal(eh.ALACAK, undefined, 'bakiye hazirken alacak ayrica dusulmez');

  const depo = tablo('CARI KODU;CARI UNVANI;VERGI NO\nD01;DENEME ECZA DEPOSU;1234567890\n').tablolar[0];
  const ed = eslesme('tedarikci', depo);
  assert.equal(ed['CARI KODU'], undefined);
  assert.equal(ed['CARI UNVANI'], 'firma_adi');
});

test('satis dokumu stok listesi sanilmaz: uyari doner ve kendiliginden secilmez', async () => {
  const satis = 'TARIH;FIS NO;BARKOD;ILAC ADI;ADET;BIRIM FIYAT;TUTAR\n10.12.2026;1001;8699514090014;PAROL;2;45,50;91,00\n';
  const stok = 'BARKOD;ILAC ADI;STOK;PSF;SON KULLANMA TARIHI\n8699514090014;PAROL;12;45,50;31.01.2028\n';
  assert.equal(V.hareketListesiMi(tablo(satis).tablolar[0].basliklar), true);
  assert.equal(V.hareketListesiMi(tablo(stok).tablolar[0].basliklar), false, 'SKT tarihi hareket tarihi degildir');
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const yukle = async (ad, govde) => {
      const res = await fetch(`${s.base}/api/veri-tasima/analiz?ad=${ad}`, { method: 'POST', headers: { Cookie: admin.cerez(), 'Content-Type': 'application/octet-stream' }, body: govde });
      return res.json();
    };
    const a = await yukle('satislar.csv', satis);
    assert.match(a.tablolar[0].hareket_uyarisi, /satış ya da hareket dökümüne benziyor/);
    assert.deepEqual(a.otomatik, [], 'satis dokumu otomatik secilmez');
    const b = await yukle('stok.csv', stok);
    assert.equal(b.tablolar[0].hareket_uyarisi, null);
    assert.equal(b.otomatik.length, 1);
  } finally {
    await s.kapat();
  }
});

test('borc/alacak ekstresi: ayni kisinin satirlari toplanir, tek devir bakiyesi yazilir', () => {
  const t = tablo([
    'TARIH;HASTA ADI;ACIKLAMA;BORC;ALACAK',
    '01.12.2026;Ekstre Deneme Bir;ILAC;150,00;',
    '05.12.2026;Ekstre Deneme Bir;ODEME;;50,00',
    '09.12.2026;Ekstre Deneme Bir;ILAC;20,00;',
    '03.12.2026;Ekstre Deneme Iki;ILAC;80,00;',
    '04.12.2026;Ekstre Deneme Iki;ODEME;;80,00'
  ].join('\n')).tablolar[0];
  const es = V.eslestir('musteri', t.basliklar);
  assert.deepEqual(eslesme('musteri', t), { 'HASTA ADI': 'ad_soyad', BORC: 'bakiye', ALACAK: 'alacak' }, 'islem aciklamasi saglik notu olmaz');
  const sube = db.prepare('SELECT id FROM subeler LIMIT 1').get().id;
  const sonuc = V.aktar('musteri', t, es, { subeId: sube, kullaniciId: null });
  assert.equal(sonuc.eklendi, 2);
  assert.equal(sonuc.bakiye_aktarilan, 120);
  const hareketler = db.prepare(`SELECT m.ad_soyad, c.tip, c.tutar FROM cari_hareketler c JOIN musteriler m ON m.id = c.musteri_id
    WHERE m.ad_soyad LIKE 'Ekstre Deneme%' ORDER BY m.ad_soyad`).all().map((x) => ({ ...x }));
  assert.deepEqual(hareketler, [{ ad_soyad: 'Ekstre Deneme Bir', tip: 'borc', tutar: 120 }], 'borcu kapanan kisiye hareket yazilmaz');
});
