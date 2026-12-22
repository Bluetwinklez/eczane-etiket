// Veri aktarımı düzeltmeleri: veritabanından gelen sayılar, hareket listeleri, adaşlar, "boş" tarihler,
// başlıklı CSV, silinmiş kayıt süzgeci, tablo önerisi ve tablo birleştirme. Bütün veriler uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const V = require('../server/veriTasima');
const Y = require('../server/yerelKaynak');
const D = require('../server/sqlYedekDeger');
const { dosyadanTablolar } = require('../server/veriOkuyucu');
const { xlsxYaz } = require('../server/xlsxYaz');

const API = '/api/veri-tasima';
const SEC = { subeId: 1, kullaniciId: 1, stokUzerineYaz: true, fiyatGuncelle: true };
const urun = (barkod) => ({ ...db.prepare(`SELECT i.ad, i.satis_fiyati, i.alis_fiyati, i.kritik_stok, i.skt, i.receteli, s.stok
  FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = 1 WHERE i.barkod = ?`).get(barkod) });
const cariler = (ad) => db.prepare(`SELECT m.id, c.tip, c.tutar FROM musteriler m LEFT JOIN cari_hareketler c ON c.musteri_id = m.id
  WHERE m.ad_soyad = ? ORDER BY m.id, c.id`).all(ad).map((x) => ({ ...x }));
const depoCarisi = (ad) => db.prepare(`SELECT h.tip, h.tutar FROM tedarikciler t JOIN tedarikci_hareketleri h ON h.tedarikci_id = t.id
  WHERE t.firma_adi = ?`).all(ad).map((x) => ({ ...x }));
const aktar = (tur, t, es = V.eslestir(tur, t.basliklar), ek = {}) => V.aktar(tur, t, es, { ...SEC, ...ek });

// SQL Server yolunun gerçek işlevleri; yalnız PowerShell yanıtı sahtedir.
async function sqlTablosu(t, sonuc) {
  t.after(() => Y.powershellAyarla(null));
  Y.powershellAyarla(async (islem) => (islem === 'sqlListele' ? [{ sema: 'dbo', tablo: 'Stok', nesne_turu: 'U', ...sonuc }] : sonuc));
  const { tablolar: [on] } = await Y.sqlSecileniOku({ sunucu: 'localhost' }, 'Deneme');
  return Y.sqlTabloHazirla(on, { sunucu: 'localhost' });
}

test('E1/E2: SQL Server decimal(18,3) sütunları olduğu gibi okunur, binlik sanılmaz', async (t) => {
  const tablo = await sqlTablosu(t, {
    basliklar: ['IlacAdi', 'Barkod', 'StokMiktari', 'SatisFiyati', 'KritikStok'],
    turler: ['nvarchar', 'decimal', 'decimal', 'decimal', 'numeric'],
    satir: 3,
    satirlar: [
      ['Tip Parol', '8699000001012', '12.000', '45.500', '5.000'],
      ['Tip Cihaz', '8699000001036', '3.000', '80.000', '2.000'],
      ['Tip Toz', '8699000001043', '1500.000', '1250.005', '5.000']
    ]
  });
  const kuru = aktar('urun', tablo, undefined, { kuru: true });
  assert.equal(kuru.stok_girisi, 1515);
  assert.equal(kuru.hatali, 0);
  assert.equal(kuru.onizleme_uyarili_satir, 0);
  const r = aktar('urun', tablo);
  assert.deepEqual([r.eklendi, r.hatali, r.stok_girisi], [3, 0, 1515]);
  const p = urun('8699000001012');
  assert.deepEqual([p.stok, p.kritik_stok, p.satis_fiyati], [12, 5, 45.5]);
  assert.deepEqual([urun('8699000001036').stok, urun('8699000001036').kritik_stok], [3, 2]);
  assert.equal(urun('8699000001043').satis_fiyati, 1250.01, 'kuruş yuvarlaması ondalık değere göre yapılır');
});

test('E1: veritabanındaki metin sütununda duran sayılar eskisi gibi biçime göre okunur', async (t) => {
  const tablo = await sqlTablosu(t, {
    basliklar: ['IlacAdi', 'Barkod', 'Stok', 'SatisFiyati'], turler: ['nvarchar', 'varchar', 'varchar', 'varchar'], satir: 1,
    satirlar: [['Tip Metin', '08699000001050', '1.234', '1.234,50']]
  });
  aktar('urun', tablo);
  assert.deepEqual([urun('08699000001050').stok, urun('08699000001050').satis_fiyati], [1234, 1234.5]);
});

test('E1/E2: gerçek .bak dosyasında üç basamaklı ondalık sütun (ölçek 3 yapılmış) doğru okunur', async (t) => {
  const asil = D.turBilgisi;
  t.mock.method(D, 'turBilgisi', (...a) => {
    const s = asil(...a);
    return s.tur === D.T.decimal && s.olcek === 2 ? { ...s, olcek: 3 } : s;
  });
  const klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-aktarim-test-'));
  t.after(() => fs.rmSync(klasor, { recursive: true, force: true }));
  const yol = path.join(klasor, 'tam.bak');
  fs.writeFileSync(yol, zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures', 'sql-yedek', 'tam.bak.gz'))));
  const { tablolar } = await Y.yedekOku([yol], 'tam.bak');
  const stok = await Y.yedekTabloHazirla(tablolar.find((x) => x.kaynak.endsWith('dbo.STOK')), 1e9);
  const sut = (ad) => stok.basliklar.indexOf(ad);
  // ID 3000: 3000 x 1,37 = 4110,00 -> ölçek 3 ile 411.000
  const satir = stok.satirlar.find((s) => String(s[sut('ID')]) === '3000');
  assert.equal(satir[sut('SATISFIYATI')], '411.000');
  const parca = { ...stok, satirlar: [satir.with(sut('BARKOD'), '8699000001067')] };
  const r = aktar('urun', parca, { [sut('URUNADI')]: 'ad', [sut('BARKOD')]: 'barkod', [sut('SATISFIYATI')]: 'stok', [sut('ALISFIYATI')]: 'alis_fiyati' });
  assert.equal(r.hatali, 0);
  assert.equal(urun('8699000001067').stok, 411);
  const r2 = aktar('urun', { ...parca, satirlar: [satir.with(sut('BARKOD'), '8699000001074').with(sut('URUNADI'), 'Tip Bak Fiyat')] },
    { [sut('URUNADI')]: 'ad', [sut('BARKOD')]: 'barkod', [sut('SATISFIYATI')]: 'satis_fiyati' });
  assert.equal(r2.hatali, 0);
  assert.equal(urun('8699000001074').satis_fiyati, 411);
});

test('E1: XLSX sayı hücresi sayıdır; metin hücresi tahmin edilir', () => {
  const x = xlsxYaz([{ ad: 'Liste', satirlar: [
    ['Ürün Adı', 'Barkod', 'Stok', 'Satış Fiyatı', 'Kritik Stok'],
    ['Tip Excel', 8699000001081, 12, 45.125, 2.5],
    ['Tip Excel Metin', '8699000001098', '1.234', 45, 5]
  ] }]);
  const { tablolar: [t] } = dosyadanTablolar(x, 'liste.xlsx', 0, { tipli: true });
  assert.equal(typeof t.satirlar[0][3], 'number');
  const r = aktar('urun', t);
  assert.equal(urun('8699000001081').satis_fiyati, 45.13);
  assert.equal(urun('8699000001098').stok, 1234);
  assert.ok(r.hata_kayitlari.some((h) => h.alan === 'kritik_stok' && h.ham === '2.5'));
});

test('E1: küsuratlı stok sessizce yuvarlanmaz; toplamda ve raporda görünür', () => {
  const t = { kaynak: 'k', basliklar: ['Ürün Adı', 'Barkod', 'Stok'], satirlar: [['Tip Küsur', '8699000001104', 12.5], ['Tip Tam', '8699000001111', 4]] };
  const kuru = aktar('urun', t, undefined, { kuru: true });
  assert.ok(kuru.uyarilar.some((u) => u.satir === 2 && u.alan === 'stok' && /tam sayı/.test(u.neden)));
  const r = aktar('urun', t);
  assert.ok(r.hata_kayitlari.some((h) => h.alan === 'stok' && h.satir === 2 && /tam sayı değil/.test(h.neden)));
  assert.equal(r.stok_girisi, 4);
  assert.deepEqual([r.karsilastirma.dosya.toplam_stok, r.karsilastirma.yazilan.toplam_stok, r.karsilastirma.fark.toplam_stok], [16.5, 4, 12.5]);
  assert.ok(r.karsilastirma.fark_satirlari.some((f) => f.satir === 2));
  assert.equal(urun('8699000001104').ad, 'Tip Küsur');
  assert.equal(urun('8699000001104').stok ?? 0, 0);
});

test('E1: metin stok sütununda ondalık biçimi belliyse "12.000" 12 sayılır; hiç belli değilse uyarılır', () => {
  const bas = ['Ürün Adı', 'Barkod', 'Stok'];
  aktar('urun', { kaynak: 'k', basliklar: bas, satirlar: [['Biçim A', '8699000001203', '12,000'], ['Biçim B', '8699000001210', '0,000'], ['Biçim C', '8699000001227', '1500,000']] });
  assert.deepEqual(['8699000001203', '8699000001227'].map((b) => urun(b).stok), [12, 1500]);
  const r = aktar('urun', { kaynak: 'k', basliklar: bas, satirlar: [['Biçim D', '8699000001234', '12.000'], ['Biçim E', '8699000001241', '3.000']] }, undefined, { kuru: true });
  assert.ok(r.dikkat.some((d) => /Stok.*12\.000.*binlik/s.test(d)), JSON.stringify(r.dikkat));
});

test('E1: SQLite ve JSON sayıları, FoxPro para/tamsayı/çift/tarih-saat alanları', () => {
  const json = dosyadanTablolar(Buffer.from(JSON.stringify([{ ad: 'Tip Json', barkod: 8699000001128, stok: 7, 'satış fiyatı': 45.005 }])), 'x.json', 0, { tipli: true }).tablolar[0];
  aktar('urun', json);
  assert.deepEqual([urun('8699000001128').stok, urun('8699000001128').satis_fiyati], [7, 45.01]);

  const yol = path.join(os.tmpdir(), `eczam-aktarim-${process.pid}.db`);
  const v = new DatabaseSync(yol);
  v.exec("CREATE TABLE stok (ad TEXT, barkod TEXT, stok DECIMAL(18,3), satis_fiyati DECIMAL(18,3)); INSERT INTO stok VALUES ('Tip Lite', '8699000001135', '12.000', '45.500')");
  v.close();
  const lite = dosyadanTablolar(fs.readFileSync(yol), 'x.db', 0, { tipli: true }).tablolar[0];
  fs.rmSync(yol);
  aktar('urun', lite);
  assert.deepEqual([urun('8699000001135').stok, urun('8699000001135').satis_fiyati], [12, 45.5]);

  const alanlar = [['AD', 'C', 10], ['ADET', 'I', 4], ['FIYAT', 'Y', 8], ['CIFT', 'B', 8], ['ZAMAN', 'T', 8]];
  const bas = Buffer.alloc(32 + 32 * alanlar.length + 1);
  const boy = 1 + alanlar.reduce((n, a) => n + a[2], 0);
  bas[0] = 0x30;
  bas.writeUInt32LE(1, 4);
  bas.writeUInt16LE(bas.length, 8);
  bas.writeUInt16LE(boy, 10);
  alanlar.forEach(([ad, tur, b], i) => { bas.write(ad, 32 + 32 * i, 'latin1'); bas.write(tur, 32 + 32 * i + 11, 'latin1'); bas[32 + 32 * i + 16] = b; });
  bas[bas.length - 1] = 0x0d;
  const k = Buffer.alloc(boy, 0x20);
  k.write('Fox', 1, 'latin1');
  k.writeInt32LE(12, 11);
  k.writeBigInt64LE(455000n, 15);
  k.writeDoubleLE(2.25, 23);
  k.writeInt32LE(2461407, 31); // 2027-01-01
  k.writeInt32LE(0, 35);
  assert.deepEqual(dosyadanTablolar(Buffer.concat([bas, k]), 'x.dbf').tablolar[0].satirlar[0], ['Fox', 12, 45.5, 2.25, '2027-01-01']);
});

test('E2: decimal(x,3) devir bakiyesi okunur', async (t) => {
  const tablo = await sqlTablosu(t, {
    basliklar: ['AdSoyad', 'Bakiye'], turler: ['nvarchar', 'decimal'], satir: 2, satirlar: [['Tip Ali Kaya', '250.500'], ['Tip Veli Can', '-90.000']]
  });
  const r = aktar('musteri', tablo);
  assert.equal(r.bakiye_aktarilan, 160.5);
  assert.equal(cariler('Tip Ali Kaya')[0].tutar, 250.5);
  assert.deepEqual(cariler('Tip Veli Can').map((c) => [c.tip, c.tutar]), [['tahsilat', 90]]);
});

test('E4: tarihli borç listesi kişi başına toplanır; dosya toplamı ile yazılan aynıdır', () => {
  const t = { kaynak: 'veresiye', basliklar: ['Müşteri Adı', 'Telefon', 'Tarih', 'Borç'], satirlar: [
    ['Hareket Ali', '05321110001', '01.03.2026', '500,10'], ['Hareket Ali', '05321110001', '05.03.2026', '300,20'], ['Hareket Ali', '05321110001', '09.03.2026', '1.000,00']
  ] };
  const kuru = aktar('musteri', t, undefined, { kuru: true });
  assert.equal(kuru.karsilastirma.dosya.toplam_veresiye_bakiyesi, 1800.3);
  assert.equal(kuru.karsilastirma.fark.toplam_veresiye_bakiyesi, 0);
  assert.ok(kuru.dikkat.some((d) => /toplandı/.test(d)), JSON.stringify(kuru.dikkat));
  const r = aktar('musteri', t);
  assert.equal(r.bakiye_aktarilan, 1800.3);
  assert.deepEqual(cariler('Hareket Ali').map((c) => [c.tip, c.tutar]), [['borc', 1800.3]]);
});

test('E4: tedarikçi borç listesi de toplanır; borç ve alacak ayrıysa bakiye tahmin edilmez', () => {
  const r = aktar('tedarikci', { kaynak: 'depo', basliklar: ['Firma Adı', 'Vergi No', 'Tarih', 'Borç'], satirlar: [
    ['Hareket Depo', '1112223334', '01.03.2026', 500], ['Hareket Depo', '1112223334', '02.03.2026', 250.5]
  ] });
  assert.equal(r.bakiye_aktarilan, 750.5);
  assert.deepEqual(depoCarisi('Hareket Depo'), [{ tip: 'fatura', tutar: 750.5 }]);
  const iki = aktar('tedarikci', { kaynak: 'depo', basliklar: ['Firma Adı', 'Borç', 'Alacak'], satirlar: [['Hareket Depo İki', 100, 900]] });
  assert.deepEqual(depoCarisi('Hareket Depo İki'), []);
  assert.equal(iki.hatali, 1);
  assert.match(iki.hatalar.join('\n'), /borç ve alacak ayrı/i);
});

test('E4: yürüyen bakiye ve aynı tutarlı tekrar toplanmaz, açıkça reddedilir', () => {
  const r = aktar('musteri', { kaynak: 'ekstre', basliklar: ['Ad Soyad', 'Telefon', 'Tarih', 'Bakiye'], satirlar: [
    ['Yürüyen Ayşe', '05321110002', '01.03.2026', 100], ['Yürüyen Ayşe', '05321110002', '02.03.2026', 250], ['Yürüyen Tek', '05321110003', '02.03.2026', 40]
  ] });
  assert.equal(r.bakiye_aktarilan, 40);
  assert.equal(r.hatali, 1);
  assert.equal(r.karsilastirma.fark.toplam_veresiye_bakiyesi, 350);
  assert.match(r.hatalar.join('\n'), /yürüyen bakiye/i);
  assert.deepEqual(cariler('Yürüyen Ayşe').map((c) => c.tutar), [null]);
  const iki = aktar('musteri', { kaynak: 'liste', basliklar: ['Ad Soyad', 'Telefon', 'Bakiye'], satirlar: [['Tekrar Can', '05321110004', 75], ['Tekrar Can', '05321110004', 75]] });
  assert.equal(iki.bakiye_aktarilan, 0);
  assert.equal(iki.hatali, 1);
});

test('E4: tarih, borç, alacak ve yürüyen bakiye birlikteyse borç - alacak kullanılır', () => {
  const bas = ['Tarih', 'Ad Soyad', 'Borç', 'Alacak', 'Bakiye'];
  assert.deepEqual(V.eslestir('musteri', bas), { 1: 'ad_soyad', 2: 'bakiye', 3: 'alacak' });
  const r = aktar('musteri', { kaynak: 'e', basliklar: bas, satirlar: [['01.03.2026', 'Ekstre Naz', 100, 0, 100], ['02.03.2026', 'Ekstre Naz', 0, 30, 70]] });
  assert.equal(r.bakiye_aktarilan, 70);
});

test('E4: işlem türü sütunu tahsilat içeriyorsa tek tutar sütunu toplanmaz', () => {
  const t = { kaynak: 'h', basliklar: ['Ad Soyad', 'Tarih', 'İşlem Türü', 'Tutar'], satirlar: [['Türlü Ece', '01.03.2026', 'Satış', 100], ['Türlü Ece', '02.03.2026', 'Tahsilat', 60]] };
  const r = aktar('musteri', t, { 0: 'ad_soyad', 3: 'bakiye' });
  assert.equal(r.bakiye_aktarilan, 0);
  assert.equal(r.hatali, 1);
});

test('E5: telefonu ve TC\'si olmayan iki adaş birleşmez, ikisinin bakiyesi de korunur', () => {
  const t = { kaynak: 'm', basliklar: ['Ad Soyad', 'Bakiye'], satirlar: [['Adaş Mehmet', '750'], ['Adaş Mehmet', '1200'], ['Adaş Tek', '10']] };
  const kuru = aktar('musteri', t, undefined, { kuru: true });
  assert.ok(kuru.hatali_satirlar.some((h) => h.satir === 3 && /aynı ad, elle ayırın/.test(h.neden)));
  const r = aktar('musteri', t);
  assert.equal(r.bakiye_aktarilan, 1960);
  assert.equal(r.eklendi, 3);
  assert.deepEqual(cariler('Adaş Mehmet').map((c) => c.tutar), [750, 1200]);
  assert.match(r.hatalar.join('\n'), /Satır 3:.*Adaş Mehmet.*aynı ad, elle ayırın/);
  const ikinci = aktar('musteri', t);
  assert.deepEqual([ikinci.eklendi, ikinci.bakiye_aktarilan], [0, 0], 'yeniden aktarımda yeni kart ve ikinci devir oluşmaz');
});

test('E6: "boş" yerine yazılan tarihler boş sayılır, uyarı üretmez', () => {
  const bos = ['1900-01-01 00:00:00.000', '1899-12-30', '30.12.1899', '1753-01-01 00:00:00', '9999-12-31 23:59:59.997', '0001-01-01 00:00:00.0000000', '2079-06-06', '01.01.1900', '0000-00-00', '00.00.0000', '  .  .    ', '1970-01-01', 0];
  const t = { kaynak: 's', basliklar: ['Ürün Adı', 'Barkod', 'Stok', 'SKT'], satirlar: bos.map((d, i) => [`Boş SKT ${i}`, String(8699000002000 + i), 10, d]) };
  const kuru = aktar('urun', t, undefined, { kuru: true });
  assert.equal(kuru.onizleme_uyarili_satir, 0, JSON.stringify(kuru.uyarilar));
  const r = aktar('urun', t);
  assert.deepEqual(r.hatalar, []);
  const kayitlar = db.prepare("SELECT i.skt, p.skt AS parti FROM ilaclar i LEFT JOIN ilac_partileri p ON p.ilac_id = i.id WHERE i.ad LIKE 'Boş SKT %'").all();
  assert.equal(kayitlar.length, bos.length);
  assert.ok(kayitlar.every((k) => k.skt === null && k.parti === null), JSON.stringify(kayitlar));
  assert.ok(r.dikkat.some((d) => /SKT.*boş sayıldı/.test(d)));
  // 1970 doğumlu gerçek kişi vardır
  aktar('musteri', { kaynak: 'm', basliklar: ['Ad Soyad', 'Doğum Tarihi'], satirlar: [['Doğum Bir', '1970-01-01'], ['Doğum İki', '1900-01-01']] });
  assert.deepEqual(db.prepare("SELECT dogum_tarihi AS d FROM musteriler WHERE ad_soyad LIKE 'Doğum %' ORDER BY id").all().map((x) => x.d), ['1970-01-01', null]);
});

test('E7: başlık satırı olan virgüllü CSV; noktalı virgüllü dosyada ondalık virgül ayraç sanılmaz', () => {
  const a = dosyadanTablolar(Buffer.from('ECZANE STOK LISTESI\nUrun Adi,Barkod,Stok,Satis Fiyati\nParacetamol,8699000000050,5,"10,50"\nIbuprofen,8699000000067,7,"20,00"\n'), 'a.csv');
  assert.deepEqual(a.uyarilar, []);
  assert.deepEqual(a.tablolar[0].basliklar, ['Urun Adi', 'Barkod', 'Stok', 'Satis Fiyati']);
  assert.deepEqual(a.tablolar[0].satirlar[0], ['Paracetamol', '8699000000050', '5', '10,50']);
  const b = dosyadanTablolar(Buffer.from('Rapor, 01.01.2026\nUrun;Alis;Satis\nBir;1,5;2,5\nIki;3,5;4,5\n'), 'b.csv');
  assert.deepEqual(b.tablolar[0].satirlar, [['Bir', '1,5', '2,5'], ['Iki', '3,5', '4,5']]);
});

test('E9: 150 MB üstü ZIP ve öbür dosyalar da klasör seçimine yönlendirilir', { timeout: 20000 }, async (t) => {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  const c = await girisliIstemci(s.base, 'admin');
  const http = require('node:http');
  for (const ad of ['eski.bak.zip', 'liste.xlsx']) {
    const { status, data } = await new Promise((coz, reddet) => {
      const i = http.request(`${s.base}${API}/analiz?ad=${ad}`, {
        method: 'POST', headers: { Cookie: c.cerez(), 'Content-Type': 'application/octet-stream', 'Content-Length': 200 * 1024 * 1024 }
      }, (y) => {
        let m = '';
        y.on('data', (p) => { m += p; });
        y.on('end', () => { coz({ status: y.statusCode, data: JSON.parse(m) }); i.destroy(); });
      });
      i.on('error', reddet);
      i.write('PK');
    });
    assert.equal(status, 413);
    assert.match(data.error, /150 MB.*Klasör seç/);
  }
});

// ---- Akış: öneri, silinmiş kayıt süzgeci, birleştirme ----
const yukle = async (s, c, ad, govde, token) => {
  const y = await fetch(`${s.base}${API}/analiz?ad=${encodeURIComponent(ad)}${token ? `&token=${token}` : ''}`, {
    method: 'POST', headers: { Cookie: c.cerez(), 'Content-Type': 'application/octet-stream' }, body: govde
  });
  return { status: y.status, data: await y.json() };
};

test('yedekteki tablolar: ürün, müşteri ve tedarikçi önerilir; boş ve sistem tabloları ayrılır', () => {
  const { tabloOnerileri } = require('../server/tabloOneri');
  const t = (id, kaynak, basliklar, toplam_satir) => {
    const oneri_turu = V.turTahmin(kaynak, basliklar);
    return { id, kaynak: `VT › dbo.${kaynak}`, nesne_turu: 'tablo', basliklar, toplam_satir, oneri_turu, oneriler: Object.fromEntries(['urun', 'musteri', 'tedarikci'].map((k) => [k, V.eslestir(k, basliklar)])) };
  };
  const l = tabloOnerileri([
    t(0, 'STOK', ['ID', 'URUNADI', 'BARKOD', 'STOK', 'SATISFIYATI'], 900),
    t(1, 'STOK_YEDEK', ['ID', 'URUNADI', 'BARKOD', 'STOK', 'SATISFIYATI', 'ALISFIYATI'], 9000),
    t(2, 'STOKHAREKET', ['ID', 'URUNADI', 'BARKOD', 'ADET', 'FIYAT', 'TARIH', 'FATURANO'], 90000),
    t(3, 'MUSTERI', ['ADSOYAD', 'TELEFON', 'TCNO'], 50),
    t(4, 'DEPO', ['UNVAN', 'VERGINO'], 5),
    t(5, 'URUNLER', ['URUNADI', 'BARKOD', 'STOK', 'SATISFIYATI', 'ALISFIYATI', 'KATEGORI'], 0),
    t(6, 'sysdiagrams', ['name', 'definition'], 3)
  ]);
  assert.deepEqual(l.map((x) => x.onerilen || null), ['urun', null, null, 'musteri', 'tedarikci', null, null]);
  assert.deepEqual(l.map((x) => x.grup), [null, 'sistem', null, null, null, 'bos', 'sistem']);
  assert.match(l[0].oneri_nedeni, /barkod.*900 satır/);
});

test('silinmiş/pasif sütunu bulunur, istenen satırlar dışarıda kalır; satır numaraları kaymaz', async (t) => {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  const c = await girisliIstemci(s.base, 'admin');
  const v = [
    { ad: 'Süz Bir', barkod: 8699000003001, stok: 4, Silindi: false, Durum: 1 },
    { ad: 'Süz İki', barkod: 8699000003018, stok: 40, Silindi: true, Durum: 2 },
    { ad: 'Süz Üç', barkod: 8699000003025, stok: 1.5, Silindi: false, Durum: 1 }
  ];
  const y = await yukle(s, c, 'urun.json', JSON.stringify(v));
  const [tablo] = y.data.tablolar;
  assert.deepEqual(tablo.bayraklar.map((b) => [b.baslik, b.deger, b.adet, b.belirsiz]), [['Silindi', 'true', 1, false], ['Durum', '1', 2, true], ['Durum', '2', 1, true]]);
  const { sutun, deger } = tablo.bayraklar[0];
  const islem = { id: tablo.id, tur: 'urun', eslestirme: tablo.oneriler.urun, haric: [{ sutun, deger }] };
  const kuru = await c.post(`${API}/kuru-calistir`, { token: y.data.token, islemler: [islem] });
  assert.equal(kuru.data.tablolar[0].haric_satir, 1);
  assert.equal(kuru.data.turler.urun.eklendi, 2);
  assert.ok(kuru.data.tablolar[0].hatali_satirlar.some((h) => h.satir === 4), 'satır no dosyadaki yeridir');
  assert.equal((await c.post(`${API}/onizle`, { token: y.data.token, ...islem })).data.haric_satir, 1);
  for (const haric of [[{ sutun: 99, deger: 'x' }], [{ sutun: 0, deger: '' }], 'x', [{ sutun: '0', deger: 'a' }]]) {
    assert.equal((await c.post(`${API}/onizle`, { token: y.data.token, ...islem, haric })).status, 400);
  }
  const a = await c.post(`${API}/aktar`, { token: y.data.token, islemler: [islem] });
  assert.equal(a.data.sonuclar[0].eklendi, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE ad = 'Süz İki'").get().n, 0);
});

test('birleştirme: stok toplanır, barkod ilk kayıttan gelir, eşleşen ve eşleşmeyen sayılır', async (t) => {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  const c = await girisliIstemci(s.base, 'admin');
  const yol = path.join(os.tmpdir(), `eczam-birlestir-${process.pid}.db`);
  const v = new DatabaseSync(yol);
  v.exec(`CREATE TABLE STOKKART (ID INTEGER, URUNADI TEXT, GRUP TEXT, FIYAT DECIMAL(18,3));
    INSERT INTO STOKKART VALUES (11, 'Birleşik Bir', 'A', 45.5), (12, 'Birleşik İki', 'A', 30), (13, 'Birleşik Üç', 'B', 12.25);
    CREATE TABLE STOKMIKTAR (ID INTEGER, STOKID INTEGER, MIKTAR DECIMAL(18,3));
    INSERT INTO STOKMIKTAR VALUES (1, 11, 5), (2, 11, 7), (3, 12, 3), (4, 99, 8);
    CREATE TABLE BARKODLAR (STOKID TEXT, BARKOD TEXT);
    INSERT INTO BARKODLAR VALUES ('00011', '8699000004015'), ('00011', '8699000004022'), ('00013', '8699000004039');
    CREATE TABLE STOKHAREKET (STOKID INTEGER, TARIH TEXT, FISNO TEXT, MIKTAR INTEGER);
    INSERT INTO STOKHAREKET VALUES (11, '2026-01-01', 'F1', 50), (11, '2026-01-02', 'F2', -20);`);
  v.close();
  const y = await yukle(s, c, 'eski.db', fs.readFileSync(yol));
  fs.rmSync(yol);
  const { token } = y.data;
  const bul = (ad) => y.data.tablolar.find((x) => x.kaynak.endsWith(ad));
  const [kart, miktar, barkod, hareket] = ['STOKKART', 'STOKMIKTAR', 'BARKODLAR', 'STOKHAREKET'].map(bul);
  const oner = async (ek) => (await c.post(`${API}/birlestir/oner`, { token, id: kart.id, ek: ek.id })).data.oneriler[0];
  const o1 = await oner(miktar);
  assert.deepEqual([o1.baslik, o1.ek_baslik, o1.oran], ['ID', 'STOKID', 67]);
  const o2 = await oner(barkod);
  assert.deepEqual([o2.baslik, o2.ek_baslik], ['ID', 'STOKID']);
  const baglanti = (ek, o) => ({ id: ek.id, sutun: o.sutun, ek_sutun: o.ek_sutun });
  const r = await c.post(`${API}/birlestir`, { token, id: kart.id, tur: 'urun', ekler: [baglanti(miktar, o1), baglanti(barkod, o2)] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const { tablo } = r.data;
  assert.equal(tablo.satir_sayisi, 3, 'ana tablonun her satırı kalır');
  assert.deepEqual(tablo.basliklar, ['ID', 'URUNADI', 'GRUP', 'FIYAT', 'ID (STOKMIKTAR)', 'MIKTAR', 'BARKOD']);
  assert.deepEqual(tablo.birlestirme.map(({ eslesen, eslesmeyen, cok, kullanilmayan, topla }) => ({ eslesen, eslesmeyen, cok, kullanilmayan, topla })), [
    { eslesen: 2, eslesmeyen: 1, cok: 1, kullanilmayan: 1, topla: ['MIKTAR'] },
    { eslesen: 2, eslesmeyen: 1, cok: 1, kullanilmayan: 0, topla: [] }
  ]);
  assert.deepEqual(tablo.ornek.map((x) => [x[5], x[6]]), [[12, '8699000004015'], [3, null], [null, '8699000004039']]);
  const es = tablo.oneriler.urun;
  assert.deepEqual([es[1], es[3], es[5], es[6]], ['ad', 'satis_fiyati', 'stok', 'barkod']);
  const islemler = [{ id: kart.id, tur: 'urun', eslestirme: es }];
  assert.equal((await c.post(`${API}/kuru-calistir`, { token, islemler })).data.karsilastirma.dosya.toplam_stok, 15);
  assert.equal((await c.post(`${API}/aktar`, { token, islemler })).status, 200);
  assert.deepEqual([urun('8699000004015').stok, urun('8699000004015').satis_fiyati, urun('8699000004039').stok ?? 0], [12, 45.5, 0]);

  // Hareket tablosunun miktarı stok sayılmaz
  const h = await c.post(`${API}/birlestir`, { token, id: kart.id, tur: 'urun', ekler: [baglanti(hareket, await oner(hareket))] });
  assert.ok(!Object.values(h.data.tablo.oneriler.urun).includes('stok'));
  assert.match(h.data.tablo.birlestirme[0].uyari, /MIKTAR.*hareket/);
  assert.equal(h.data.tablo.ornek[0].at(-1), '2 ayrı değer');
  // Boş liste birleştirmeyi kaldırır
  const geri = await c.post(`${API}/birlestir`, { token, id: kart.id, tur: 'urun', ekler: [] });
  assert.deepEqual(geri.data.tablo.basliklar, kart.basliklar);
  assert.equal(geri.data.tablo.birlestirme, null);

  for (const govde of [
    { id: kart.id, ekler: [{ id: kart.id, sutun: 0, ek_sutun: 0 }] }, { id: 77, ekler: [] }, { id: kart.id, ekler: 'x' },
    { id: kart.id, ekler: [{ id: miktar.id, sutun: 0, ek_sutun: 50 }] }, { id: kart.id, ekler: [baglanti(miktar, o1), baglanti(miktar, o1)] },
    { id: kart.id, tur: 'constructor', ekler: [] }
  ]) assert.equal((await c.post(`${API}/birlestir`, { token, tur: 'urun', ...govde })).status, 400);
  assert.equal((await c.post(`${API}/birlestir/oner`, { token, id: kart.id, ek: kart.id })).status, 400);
  const kasiyer = await girisliIstemci(s.base, 'kasiyer');
  assert.equal((await kasiyer.post(`${API}/birlestir`, { token, id: kart.id, tur: 'urun', ekler: [] })).status, 403);
});

test('birleştirme bellek sınırında durur; kendi sıra numaraları anahtar sayılmaz', () => {
  const { birlestir, anahtarOner } = require('../server/veriBirlestir');
  const ana = { kaynak: 'STOK', basliklar: ['ID', 'AD'], satirlar: Array.from({ length: 200 }, (_, i) => [i + 1, `Ürün ${i}`]) };
  const ek = { kaynak: 'NOT', basliklar: ['STOKID', 'METIN'], satirlar: ana.satirlar.map(([id]) => [id, 'x'.repeat(1000)]) };
  assert.throws(() => birlestir({ ana, ekler: [{ tablo: ek, sutun: 0, ek_sutun: 0 }], enCokBayt: 100000 }), /bellek sınırını/);
  assert.equal(birlestir({ ana, ekler: [{ tablo: ek, sutun: 0, ek_sutun: 0 }], enCokBayt: 1e7 }).satirlar.length, 200);
  const ilgisiz = { kaynak: 'ILCE', basliklar: ['ID', 'ADI'], satirlar: ana.satirlar.map(([id]) => [id, 'y']) };
  assert.deepEqual(anahtarOner({ ana, ek: ilgisiz }), []);
});

test('birleştirme: cari kart ile borç/alacak hareketleri kişi başına toplanır', () => {
  const { birlestir } = require('../server/veriBirlestir');
  const ana = { kaynak: 'CARI', basliklar: ['KOD', 'AD SOYAD'], turler: ['varchar', 'nvarchar'], satirlar: [['m1', 'Bağlı Kişi'], ['M2', 'Bağsız Kişi']] };
  const ek = { kaynak: 'HAREKET', basliklar: ['CARIKOD', 'TARIH', 'BORC', 'ALACAK'], turler: ['varchar', 'date', 'decimal', 'decimal'], satirlar: [['M1 ', '2026-01-01', '100.100', '0.000'], ['m1', '2026-01-02', '200.200', '50.000']] };
  const r = birlestir({ ana, ekler: [{ tablo: ek, sutun: 0, ek_sutun: 0, topla: [2, 3] }], enCokBayt: 1e6 });
  assert.deepEqual(r.satirlar, [['m1', 'Bağlı Kişi', '2026-01-01', 300.3, 50], ['M2', 'Bağsız Kişi', null, null, null]]);
  const s = V.aktar('musteri', { kaynak: 'CARI', ...r, asil_basliklar: ana.basliklar }, V.eslestir('musteri', r.basliklar), SEC);
  assert.equal(s.bakiye_aktarilan, 250.3);
});

test('birlestirme: adlari farkli barkod sutunlari urunlerin azi ek tabloda olsa da onerilir', () => {
  const { anahtarOner } = require('../server/veriBirlestir');
  const barkod = (n) => String(8690000000000 + n);
  const ana = { kaynak: 'X › dbo.STOK', basliklar: ['ID', 'BARKOD', 'URUNADI'], satirlar: Array.from({ length: 1000 }, (_, i) => [String(i + 1), barkod(i), `Ürün ${i}`]) };
  const ek = { kaynak: 'X › dbo.RAF', basliklar: ['ID', 'KOD', 'YER'], satirlar: Array.from({ length: 150 }, (_, i) => [String(i + 1), barkod(i), 'A1']) };
  const [ilk] = anahtarOner({ ana, ek });
  assert.equal(ilk.baslik, 'BARKOD');
  assert.equal(ilk.ek_baslik, 'KOD');
  assert.equal(ilk.oran, 15);
});

test('bitisik yazilan veritabani basliklari: aciklama urun adinin yerine gecmez, stok miktari taninir', () => {
  const V = require('../server/veriTasima');
  const adlarla = (tur, b) => Object.fromEntries(Object.entries(V.eslestir(tur, b)).map(([i, a]) => [a, b[i]]));
  const urun = adlarla('urun', ['ID', 'BARKOD', 'URUNADI', 'STOKMIKTAR', 'SATISFIYATI', 'ALISFIYATI', 'ACIKLAMA']);
  assert.equal(urun.ad, 'URUNADI');
  assert.equal(urun.stok, 'STOKMIKTAR');
  assert.equal(adlarla('urun', ['BARKOD', 'ACIKLAMA', 'MEVCUTSTOK', 'SATISFIYAT', 'ALISFIYAT']).ad, 'ACIKLAMA', 'baska ad yoksa aciklama kullanilir');
  const kisa = adlarla('urun', ['BARKOD', 'STOKADI', 'MEVCUTSTOK', 'SATISFIYAT', 'ALISFIYAT']);
  assert.deepEqual([kisa.stok, kisa.satis_fiyati, kisa.alis_fiyati], ['MEVCUTSTOK', 'SATISFIYAT', 'ALISFIYAT']);
});
