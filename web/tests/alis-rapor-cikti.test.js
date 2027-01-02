// Fatura paketi 15: Ay Sonu Alış Özeti çıktıları (şartname 22, 30, 36 TEST 9-10, 40).
// Ekran JSON'u, PDF, XLSX, CSV, yazdırma görünümü ve muhasebe ZIP'i aynı rapor kimliği ve aynı rakamları taşır.
// Yalnız sentetik veri kullanılır.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const AR = require('../server/alisRaporu');
const C = require('../server/alisRaporCiktilari');
const { xlsxYaz } = require('../server/xlsxYaz');
const { xlsxOku, zipDosyalari, dosyaOku, dosyaOkuIkili } = require('../server/xlsxOku');

const AY = '2021-03';
const ENJEKSIYON_NO = '=HYPERLINK("http://ornek.invalid","x")';
const ENJEKSIYON_AD = '<script>alert(1)</script>Deneme Depo B';

const yeniSube = (ad) => Number(db.prepare('INSERT INTO subeler (ad) VALUES (?)').run(ad).lastInsertRowid);
const tedarikci = (ad, vkn) => Number(db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run(ad, vkn).lastInsertRowid);

function fatura({ sube, no, tarih, vkn = null, ad = 'Deneme Depo A', durum = 'onaylandi', tip = 'alis', matrah, kdv, toplam, kalemler = [] }) {
  const id = Number(db.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, fatura_no, tarih, tedarikci_vkn, tedarikci_ad, durum, belge_tipi, para_birimi, kdv_haric, kdv, toplam, olusturma)
    VALUES (?, 'elle', ?, ?, ?, ?, ?, ?, 'TRY', ?, ?, ?, ?)`)
    .run(sube, no, tarih, vkn, ad, durum, tip, matrah, kdv, toplam, tarih + ' 09:00:00').lastInsertRowid);
  const yaz = db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, kdv_orani, tutar, kdv_tutari)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  for (const [i, [oran, net, vergi]] of kalemler.entries()) yaz.run(id, i + 1, `Deneme Urun ${no} ${i + 1}`, 1, oran, net, vergi);
  return id;
}

function hareket(sube, ted, tip, tutar, gun, sekil = null) {
  db.prepare(`INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_tarihi, odeme_sekli, tarih, belge_no)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(ted, sube, tip, tutar, gun, sekil, gun + ' 09:00:00', `H-${tip}-${tutar}`);
}

// TEST 6 verisi: 12.100 + 6.000 − 360 + 110 = 17.850 TL; onaysız 900 TL dışarıda; 2.000 + … − 9.000 = 10.850 TL.
function test6Verisi(sube, ay, { vknA = '1000000101', vknB = '1000000102', onek = 'D' } = {}) {
  const a = tedarikci('Deneme Depo A', vknA);
  const b = tedarikci('Deneme Depo B', vknB);
  fatura({ sube, no: `${onek}-A1`, tarih: `${ay}-05`, vkn: vknA, matrah: 11000, kdv: 1100, toplam: 12100, kalemler: [[10, 11000, 1100]] });
  fatura({ sube, no: `${onek}-B1`, tarih: `${ay}-05`, vkn: vknB, ad: 'Deneme Depo B', matrah: 5000, kdv: 1000, toplam: 6000, kalemler: [[20, 5000, 1000]] });
  fatura({ sube, no: `${onek}-İ1`, tarih: `${ay}-07`, vkn: vknA, tip: 'iade', matrah: 300, kdv: 60, toplam: 360, kalemler: [[20, 300, 60]] });
  fatura({ sube, no: `${onek}-F1`, tarih: `${ay}-06`, vkn: vknA, tip: 'fiyat_farki', matrah: 100, kdv: 10, toplam: 110, kalemler: [[10, 100, 10]] });
  // Onaysız belge formül ve HTML gibi görünen metin taşır: toplama girmez, kontrol listesinde görünür.
  fatura({ sube, no: ENJEKSIYON_NO, tarih: `${ay}-08`, vkn: vknB, ad: ENJEKSIYON_AD, durum: 'okundu', matrah: 900, kdv: 0, toplam: 900 });
  const onceki = new Date(Date.UTC(Number(ay.slice(0, 4)), Number(ay.slice(5)) - 1, 0)).toISOString().slice(0, 10);
  hareket(sube, a, 'fatura', 2000, onceki);
  hareket(sube, a, 'fatura', 12100, `${ay}-05`);
  hareket(sube, a, 'fatura', 110, `${ay}-06`);
  hareket(sube, a, 'odeme', 360, `${ay}-07`, 'iade');
  hareket(sube, a, 'odeme', 9000, `${ay}-20`, 'nakit');
  hareket(sube, b, 'fatura', 6000, `${ay}-05`);
  return { a, b };
}

let pdfjs;
async function pdfMetni(tampon) {
  pdfjs ??= await import('pdfjs-dist/legacy/build/pdf.mjs');
  const belge = await pdfjs.getDocument({ data: new Uint8Array(tampon), useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  const sayfalar = [];
  for (let i = 1; i <= belge.numPages; i++) {
    const icerik = await (await belge.getPage(i)).getTextContent();
    sayfalar.push(icerik.items.map((x) => x.str).join(' '));
  }
  await belge.destroy();
  return { sayfa: sayfalar.length, metin: sayfalar.join('\n') };
}

async function indir(sunucu, istemci, yol, secenek = {}) {
  const res = await fetch(sunucu.base + yol, { ...secenek, headers: { Cookie: istemci.cerez(), ...(secenek.headers || {}) } });
  return { res, govde: Buffer.from(await res.arrayBuffer()) };
}

test('xlsxYaz: formül gibi metin hücresi metin kalır ve düzenlemede formüle dönmez; bozuk karakterler atılır', () => {
  const kitap = xlsxYaz([{ ad: 'Deneme', satirlar: [['Başlık', 'Tutar'], [ENJEKSIYON_NO, { deger: 17850, para: true }], ['@SUM(A1)', '-2+3'],
    ['Deneme \uD800 ￾ metin', 'x'.repeat(40000)]] }]);
  const xml = dosyaOku(kitap, zipDosyalari(kitap), 'xl/worksheets/sheet1.xml');
  assert.doesNotMatch(xml, /<f>/);
  assert.match(xml, /<c r="A2" t="inlineStr" s="3"><is><t xml:space="preserve">=HYPERLINK\(&quot;/);
  assert.match(xml, /<c r="B2" s="2"><v>17850<\/v><\/c>/);
  assert.match(xml, /<c r="A3" t="inlineStr" s="3">/);
  assert.match(xml, /<c r="B3" t="inlineStr" s="3">/);
  assert.doesNotMatch(xml, /\uD800|￾/);
  const [sayfa] = xlsxOku(kitap);
  assert.equal(sayfa.satirlar[3][1].length, 32767);
  assert.match(dosyaOku(kitap, zipDosyalari(kitap), 'xl/styles.xml'), /<cellXfs count="\d+"><xf\/><xf [^>]*\/><xf [^>]*\/><xf quotePrefix="1"\/>/);
});

test('eksik tutar çıktılarda sıfır yazılmaz', () => {
  assert.equal(C.csvDegeri(C.P(null)), 'Hesaplanamadı');
  assert.equal(C.gorunen(C.P(null)), 'Hesaplanamadı');
  assert.equal(C.csvDegeri(C.P(17850)), '17850,00');
  assert.equal(C.gorunen(C.P(17850)), '17.850,00 TL');
  assert.equal(C.csvDegeri(C.P(-60)), '-60,00');
});

test('TEST 9-10: ekran, JSON, PDF, XLSX, CSV, yazdırma ve ZIP aynı rapor kimliğiyle 17.850 TL verir; başka şube pakete girmez', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  const kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  const sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  const { a } = test6Verisi(sube, AY);

  // Başka şubenin mali kayıtları: belge, ödeme ve gider.
  const diger = yeniSube('Deneme Şube Diğer');
  const dt = tedarikci('Deneme Depo Diğer', '1000000199');
  fatura({ sube: diger, no: 'D-DIGER-1', tarih: `${AY}-10`, vkn: '1000000199', ad: 'Deneme Depo Diğer', matrah: 700, kdv: 77, toplam: 777, kalemler: [[10, 700, 77]] });
  hareket(diger, dt, 'odeme', 4444, `${AY}-11`, 'nakit');
  db.prepare("INSERT INTO giderler (sube_id, kategori, aciklama, tutar, tarih) VALUES (?, 'diger', 'Deneme diğer şube gideri', 5555, ?)").run(diger, `${AY}-12`);

  await AR.kapanisKuyrugunuIsle({ simdiAy: '2021-04', subeId: sube });
  assert.equal(AR.sonSurum(sube, AY).meta.surum, 1);

  // Rol sınırı: kasiyer ve eczacı 403 (sunucu tarafında).
  for (const istemci of [kasiyer, eczaci]) {
    assert.equal((await istemci.get(`/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=pdf`)).status, 403);
    assert.equal((await istemci.post('/api/aylik-rapor/alis/paket', { ay: AY })).status, 403);
  }
  assert.equal((await admin.get(`/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=docx`)).status, 400);
  assert.equal((await admin.get(`/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=pdf&tablo=kdv`)).status, 400);
  assert.equal((await admin.get(`/api/aylik-rapor/alis/cikti?ay=${AY}&tur=bilinmeyen`)).status, 400);
  assert.equal((await admin.get(`/api/aylik-rapor/alis/cikti?ay=${AY}&surum=9`)).status, 404);
  assert.equal((await admin.post('/api/aylik-rapor/alis/paket', { ay: AY, icerik: ['ozgun_belgeler'] })).status, 400);
  assert.equal((await admin.post('/api/aylik-rapor/alis/paket', { ay: AY, icerik: 'ozet_pdf' })).status, 400);

  // Ekran sözleşmesi ve JSON çıktısı aynı nesne ve kimlik.
  const ekran = await admin.get(`/api/aylik-rapor/alis?ay=${AY}`);
  assert.equal(ekran.status, 200);
  assert.equal(ekran.data.kaynak, 'arsiv');
  const kimlik = ekran.data.rapor_kimligi;
  assert.equal(kimlik.surum, 1);
  assert.equal(kimlik.ozet, AR.sonSurum(sube, AY).meta.ozet);
  assert.match(kimlik.no, new RegExp(`^AAR-${sube}-${AY}-S1-[0-9a-f]{12}$`));
  const [g] = ekran.data.rapor.a_genel;
  assert.deepEqual([g.kdv_haric, g.kdv, g.toplam, g.donem_basi_borc, g.odeme, g.donem_sonu_borc], [15800, 2050, 17850, 2000, 9000, 10850]);
  const json = await admin.get(`/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=json`);
  assert.equal(json.status, 200);
  assert.deepEqual(json.data.rapor, ekran.data.rapor);
  assert.deepEqual(json.data.rapor_kimligi, kimlik);
  assert.equal(json.headers.get('x-eczam-rapor-kimligi'), kimlik.no);
  // Canlı hesap aynı veriden aynı özeti verir (kimlik yalnız kaynağı belirtir).
  const canli = await admin.get(`/api/aylik-rapor/alis?ay=${AY}&canli=1`);
  assert.equal(canli.data.rapor_kimligi.ozet, kimlik.ozet);

  // PDF: ayrıntılı rapor ve kısa özet.
  const pdf = await indir(sunucu, admin, `/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=pdf`);
  assert.equal(pdf.res.status, 200);
  assert.equal(pdf.res.headers.get('x-eczam-rapor-kimligi'), kimlik.no);
  assert.match(pdf.res.headers.get('content-disposition'), /eczam-alis-ayrintili-2021-03-s1\.pdf/);
  const pdfIcerik = await pdfMetni(pdf.govde);
  assert.ok(pdfIcerik.metin.includes('17.850,00 TL'), 'PDF 17.850,00 TL içermeli');
  assert.ok(pdfIcerik.metin.includes('10.850,00 TL'));
  assert.ok(pdfIcerik.metin.includes(kimlik.no));
  assert.ok(!pdfIcerik.metin.includes('1000000101'), 'vergi numarası PDF’e yazılmaz');
  const yonetici = await indir(sunucu, admin, `/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=pdf&tur=yonetici`);
  const yoneticiIcerik = await pdfMetni(yonetici.govde);
  assert.ok(yoneticiIcerik.sayfa <= 2, 'kısa PDF fatura listesiyle en çok iki sayfa sürer');
  assert.ok(yoneticiIcerik.metin.includes('17.850,00 TL'));
  assert.ok(yoneticiIcerik.metin.includes(kimlik.no) && yoneticiIcerik.metin.includes('D-A1'), 'kısa PDF rapor numarasını ve fatura listesini taşır');

  // XLSX: şartname 30'daki sayfalar, tutar sayı hücresi, formül gibi metin quotePrefix'li metin.
  const xlsx = await indir(sunucu, admin, `/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=xlsx`);
  assert.equal(xlsx.res.status, 200);
  assert.equal(xlsx.res.headers.get('x-eczam-rapor-kimligi'), kimlik.no);
  const sayfalar = xlsxOku(xlsx.govde);
  const adlar = sayfalar.map((s) => s.ad);
  assert.deepEqual(adlar.slice(0, 6), ['Özet', 'Faturalar', 'Ürün satırları', 'Tedarikçiler', 'KDV', 'Toplama girmeyenler']);
  for (const ad of ['Ürünler', 'Tedarikçiler', 'KDV', 'İskontolar', 'Mal Fazlası', 'Ödemeler', 'Borçlar',
    'İadeler', 'Fiyat Farkları', 'Giderler', 'Kontrol Bekleyenler']) assert.ok(adlar.includes(ad), `${ad} sayfası olmalı`);
  const sayfa = (ad) => sayfalar.find((s) => s.ad === ad).satirlar;
  assert.deepEqual(sayfa('Rapor Bilgisi').find((s) => s[0] === 'Rapor kimliği'), ['Rapor kimliği', kimlik.no]);
  assert.deepEqual(sayfa('Özet').find((s) => s[0] === 'KDV dahil net alış'), ['KDV dahil net alış', '17850']);
  assert.deepEqual(sayfa('Özet').find((s) => s[0] === 'Dönem sonu borç'), ['Dönem sonu borç', '10850']);
  // Liste fiyatı yok: brüt alış bilinmez, sıfır yazılmaz.
  assert.deepEqual(sayfa('Özet').find((s) => s[0] === 'Brüt alış'), ['Brüt alış', 'Hesaplanamadı']);
  assert.deepEqual(sayfa('Faturalar').slice(1, -1).map((s) => s[1]), ['D-A1', 'D-B1', 'D-F1', 'D-İ1']);
  assert.deepEqual(sayfa('Faturalar').at(-1), ['4 belge', '', '', '', '', '', '15800', '2050', '17850']);
  const kitapDosyalari = zipDosyalari(xlsx.govde);
  const kontrolNo = adlar.indexOf('Kontrol Bekleyenler') + 1;
  const kontrolXml = dosyaOku(xlsx.govde, kitapDosyalari, `xl/worksheets/sheet${kontrolNo}.xml`);
  assert.doesNotMatch(kontrolXml, /<f>/);
  const kacisli = Number(kontrolXml.match(/t="inlineStr" s="(\d+)"><is><t xml:space="preserve">=HYPERLINK/)[1]);
  const stiller = dosyaOku(xlsx.govde, kitapDosyalari, 'xl/styles.xml').match(/<cellXfs.*<\/cellXfs>/)[0].match(/<xf\b/g).length;
  assert.ok(kacisli < stiller);
  assert.match(dosyaOku(xlsx.govde, kitapDosyalari, 'xl/styles.xml').match(/<cellXfs.*<\/cellXfs>/)[0].split('<xf').at(kacisli + 1), /quotePrefix="1"/);
  assert.ok(!xlsx.govde.includes('1000000101') && !dosyaOku(xlsx.govde, kitapDosyalari, 'xl/worksheets/sheet3.xml').includes('vkn:'));

  // CSV: Genel Özet ve kontrol tablosu; formül kaçışı.
  const csv = await indir(sunucu, admin, `/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=csv`);
  assert.equal(csv.res.headers.get('x-eczam-rapor-kimligi'), kimlik.no);
  const csvMetin = csv.govde.toString('utf8');
  assert.ok(csvMetin.startsWith('﻿Kalem;Para birimi;Değer'));
  assert.match(csvMetin, /\nKDV dahil net alış;TRY;17850,00\n/);
  assert.match(csvMetin, /\nToplam brüt alış;TRY;Hesaplanamadı\n/);
  const kontrolCsv = (await indir(sunucu, admin, `/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=csv&tablo=kontrol`)).govde.toString('utf8');
  assert.match(kontrolCsv, /;"'=HYPERLINK\(""http:\/\/ornek\.invalid"",""x""\)";/);
  assert.doesNotMatch(kontrolCsv, /;=HYPERLINK/);

  // Yazdırma görünümü: kaçışlı HTML, betiksiz CSP.
  const yazdir = await indir(sunucu, admin, `/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=yazdir`);
  assert.equal(yazdir.res.status, 200);
  assert.match(yazdir.res.headers.get('content-type'), /text\/html/);
  assert.match(yazdir.res.headers.get('content-security-policy'), /default-src 'none'/);
  const html = yazdir.govde.toString('utf8');
  assert.ok(html.includes('17.850,00 TL') && html.includes(kimlik.no));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!html.includes('<script>'));

  // Muhasebe paketi: seçilen içerik, düzenli klasörler, aynı kimlik ve rakamlar, yalnız bu şube.
  const paket = await indir(sunucu, admin, '/api/aylik-rapor/alis/paket', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ay: AY })
  });
  assert.equal(paket.res.status, 200);
  assert.equal(paket.res.headers.get('x-eczam-rapor-kimligi'), kimlik.no);
  assert.match(paket.res.headers.get('content-disposition'), /eczam-alis-paketi-2021-03-s1\.zip/);
  const dosyalar = zipDosyalari(paket.govde);
  assert.deepEqual([...dosyalar.keys()], ['01-Ozet/aylik-ozet.pdf', '02-Excel/ayrintili-rapor.xlsx', '03-Faturalar/alis-faturalari.csv',
    '03-Faturalar/iade-faturalari.csv', '03-Faturalar/fiyat-farki-faturalari.csv', '04-Giderler/gider-kayitlari.csv',
    '05-Odemeler/odeme-hareketleri.csv', '06-KDV/kdv-dokumu.csv', '07-Mutabakat/mutabakat-farklari.csv', 'paket-bilgisi.json']);
  const bilgi = JSON.parse(dosyaOku(paket.govde, dosyalar, 'paket-bilgisi.json'));
  assert.deepEqual(bilgi.rapor_kimligi, kimlik);
  assert.deepEqual(bilgi.notlar, []);
  assert.ok(bilgi.dahil_edilmeyen.some((d) => d.icerik === 'Özgün belgeler'));
  const icPdf = await pdfMetni(dosyaOkuIkili(paket.govde, dosyalar, '01-Ozet/aylik-ozet.pdf'));
  assert.ok(icPdf.metin.includes('17.850,00 TL'));
  const icKitap = xlsxOku(dosyaOkuIkili(paket.govde, dosyalar, '02-Excel/ayrintili-rapor.xlsx'));
  assert.deepEqual(icKitap.find((s) => s.ad === 'Özet').satirlar.find((s) => s[0] === 'KDV dahil net alış'), ['KDV dahil net alış', '17850']);
  const odemeCsv = dosyaOku(paket.govde, dosyalar, '05-Odemeler/odeme-hareketleri.csv');
  assert.match(odemeCsv, /;Ödeme;nakit;H-odeme-9000;TRY;9000,00/);
  assert.match(odemeCsv, /;İade \(ödeme sayılmaz\);iade;H-odeme-360;TRY;360,00/);
  assert.match(dosyaOku(paket.govde, dosyalar, '03-Faturalar/iade-faturalari.csv'), /D-İ1/);
  assert.match(dosyaOku(paket.govde, dosyalar, '06-KDV/kdv-dokumu.csv'), /TRY;Toplam;;15800,00;2050,00/);
  for (const ad of dosyalar.keys()) {
    const icerik = dosyaOkuIkili(paket.govde, dosyalar, ad);
    let metin = ad.endsWith('.xlsx') ? JSON.stringify(xlsxOku(icerik)) : ad.endsWith('.pdf') ? (await pdfMetni(icerik)).metin : icerik.toString('utf8');
    // Özet (SHA-256) ve rapor kimliğindeki onaltılık değerler rastlantıyla rakam dizisi içerebilir.
    metin = metin.replace(/[0-9a-f]{12,64}/g, '');
    for (const yasak of ['D-DIGER', 'Deneme Depo Diğer', '4444', '5555', '777', '1000000199', '1000000101']) {
      assert.ok(!metin.includes(yasak), `${ad} başka şubenin kaydını ya da vergi numarasını içermemeli: ${yasak}`);
    }
  }
  const secili = await indir(sunucu, admin, '/api/aylik-rapor/alis/paket', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ay: AY, icerik: ['kdv_dokumu', 'odeme_hareketleri'] })
  });
  assert.deepEqual([...zipDosyalari(secili.govde).keys()], ['05-Odemeler/odeme-hareketleri.csv', '06-KDV/kdv-dokumu.csv', 'paket-bilgisi.json']);

  // Arşiv sürümü sabit kalır: sonradan eklenen belge ve ödeme sürüm 1 çıktılarını değiştirmez.
  fatura({ sube, no: 'D-SONRA', tarih: `${AY}-25`, vkn: '1000000101', matrah: 1000, kdv: 100, toplam: 1100, kalemler: [[10, 1000, 100]] });
  hareket(sube, a, 'odeme', 100, `${AY}-26`, 'nakit');
  await AR.kapanisKuyrugunuIsle({ simdiAy: '2021-04', subeId: sube });
  assert.equal(AR.sonSurum(sube, AY).meta.surum, 2);
  const s1 = await indir(sunucu, admin, `/api/aylik-rapor/alis/cikti?ay=${AY}&surum=1&bicim=csv`);
  assert.equal(s1.res.headers.get('x-eczam-rapor-kimligi'), kimlik.no);
  assert.match(s1.govde.toString('utf8'), /\nKDV dahil net alış;TRY;17850,00\n/);
  const s2 = await indir(sunucu, admin, `/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=csv`);
  assert.match(s2.res.headers.get('x-eczam-rapor-kimligi'), new RegExp(`^AAR-${sube}-${AY}-S2-`));
  assert.match(s2.govde.toString('utf8'), /\nKDV dahil net alış;TRY;18950,00\n/);
  // Eski sürümün paketi, değişen ödeme hareketlerini uyarı olarak bildirir.
  const eskiPaket = await indir(sunucu, admin, '/api/aylik-rapor/alis/paket', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ay: AY, surum: 1, icerik: ['odeme_hareketleri'] })
  });
  const eskiBilgi = JSON.parse(dosyaOku(eskiPaket.govde, zipDosyalari(eskiPaket.govde), 'paket-bilgisi.json'));
  assert.equal(eskiBilgi.rapor_kimligi.no, kimlik.no);
  assert.match(eskiBilgi.notlar.join(' '), /Ödeme hareketleri \(TRY\) listesinin toplamı 9100\.00, rapordaki tutar 9000\.00/);

  // Şube sınırı: başka şubeye geçen yönetici bu şubenin arşivini ve belgelerini göremez.
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(diger);
  try {
    assert.equal((await admin.get(`/api/aylik-rapor/alis/cikti?ay=${AY}&surum=1`)).status, 404);
    const baska = await admin.get(`/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=json`);
    assert.equal(baska.data.kaynak, 'canli');
    assert.ok(baska.data.rapor.belge_kimlikleri.every((x) => db.prepare('SELECT sube_id FROM faturalar WHERE id = ?').get(x.id).sube_id === diger));
    const baskaCsv = (await indir(sunucu, admin, `/api/aylik-rapor/alis/cikti?ay=${AY}&bicim=csv&tur=ayrintili&tablo=faturalar`)).govde.toString('utf8');
    assert.match(baskaCsv, /D-DIGER-1/);
    assert.doesNotMatch(baskaCsv, /D-A1|D-B1/);
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(sube);
  }
});
