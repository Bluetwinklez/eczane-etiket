// Ay sonu alış raporunun PDF, Excel ve yazdırma düzeni: fatura listesi, toplamlar, dışarıda kalanlar ve eski arşiv.
// Yalnız sentetik veri kullanılır.
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers');
const { db } = require('../server/db');
const AR = require('../server/alisRaporu');
const C = require('../server/alisRaporCiktilari');
const { kurus } = require('../server/faturaMaliyet');
const { xlsxOku, zipDosyalari, dosyaOku } = require('../server/xlsxOku');

const AY = '2022-05';
const yeniSube = (ad) => Number(db.prepare('INSERT INTO subeler (ad) VALUES (?)').run(ad).lastInsertRowid);

// kalemler: [{ urun, barkod, miktar, mf, fiyat, iskonto, oran, tutar, kdv, parti, skt }]
function fatura(sube, no, tarih, { matrah, kdv, ad = 'Deneme Depo', tip = 'alis', durum = 'onaylandi', birim = 'TRY', odeme = null, vade = null, iptal = null,
  iskonto = null, kaynak = 'elle', kalemler = [] }) {
  const toplam = (Math.round(matrah * 100) + Math.round(kdv * 100)) / 100;
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, fatura_no, tarih, tedarikci_ad, durum, belge_tipi, para_birimi, kdv_haric, kdv, toplam,
      iskonto, odeme_sekli, vade_tarihi, iptal_tarihi, olusturma) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(sube, kaynak, no, tarih, ad, durum, tip, birim, matrah, kdv, toplam, iskonto, odeme, vade, iptal, tarih + ' 09:00:00').lastInsertRowid);
  const yaz = db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, mf, birim_fiyat, iskonto_orani, kdv_orani, tutar, kdv_tutari, parti_no, skt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  kalemler.forEach((k, i) => yaz.run(id, i + 1, k.urun, k.barkod ?? null, k.miktar ?? 1, k.mf ?? null, k.fiyat ?? null, k.iskonto ?? null, k.oran ?? 10, k.tutar, k.kdv,
    k.parti ?? null, k.skt ?? null));
  return id;
}

const raporAl = (sube, ay = AY, bugun = ay + '-28') => AR.alisRaporu(sube, { ...AR.donemCoz({ ay }, bugun), bugun });
const uret = async (sube, rapor, tur, bicim, kaynak = 'canli', meta = null) => (await C.ciktiUret(sube, { kaynak, meta, rapor }, { tur, bicim })).govde;
const kitap = (govde, ad) => xlsxOku(govde, { tipli: true }).find((s) => s.ad === ad).satirlar;
function sayfaXml(govde, ad) {
  const no = xlsxOku(govde).findIndex((s) => s.ad === ad) + 1;
  return dosyaOku(govde, zipDosyalari(govde), `xl/worksheets/sheet${no}.xml`);
}

let pdfjs;
async function pdfSayfalari(tampon) {
  pdfjs ??= await import('pdfjs-dist/legacy/build/pdf.mjs');
  const belge = await pdfjs.getDocument({ data: new Uint8Array(tampon), useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  const sayfalar = [];
  for (let i = 1; i <= belge.numPages; i++) {
    sayfalar.push((await (await belge.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ').replace(/\s+/g, ' '));
  }
  await belge.destroy();
  return sayfalar;
}

test('fatura listesi toplamları para birimi başına rapor toplamına kuruşu kuruşuna eşittir; iadeler eksi yazılır', async () => {
  const s = yeniSube('Deneme Liste Eczanesi');
  for (let i = 0; i < 90; i++) {
    const matrah = (i * 7919 % 100000) / 100 + 10;
    const kdv = Math.round(matrah * 10) / 100;
    fatura(s, `L-${i}`, `${AY}-${String(1 + (i % 28)).padStart(2, '0')}`, { matrah, kdv, tip: i % 9 === 4 ? 'iade' : i % 20 === 3 ? 'fiyat_farki' : 'alis', birim: i % 10 === 0 ? 'USD' : 'TRY',
      ad: `Deneme Depo ${i % 4}${i % 4 === 2 ? ' Çok Uzun Adlı Medikal Ürünler Sanayi ve Dış Ticaret Anonim Şirketi Şanlıurfa Şubesi' : ''}`,
      odeme: ['pesin', 'haftalik', 'vadeli', null][i % 4], vade: `${AY}-30`, kalemler: [{ urun: `Deneme ürün ${i}`, tutar: matrah, kdv }] });
  }
  const r = raporAl(s);
  assert.equal(r.fatura_listesi.length, 90);
  for (const g of r.a_genel) {
    const liste = r.fatura_listesi.filter((f) => f.para_birimi === g.para_birimi);
    for (const alan of ['kdv_haric', 'kdv', 'toplam']) assert.equal(liste.reduce((t, f) => t + kurus(f[alan]), 0n), kurus(g[alan]), `${g.para_birimi} ${alan}`);
  }
  const iadeler = r.fatura_listesi.filter((f) => f.belge_tipi === 'iade');
  assert.ok(iadeler.length > 5 && iadeler.every((f) => f.toplam < 0 && f.kdv < 0 && f.kdv_haric < 0));
  const iadeSatiri = r.fatura_satirlari.find((x) => x.id === iadeler[0].id);
  assert.equal(iadeSatiri.tutar, iadeler[0].kdv_haric);
  assert.equal(iadeSatiri.miktar, -1);

  // Excel: gerçek sayı ve tarih hücreleri, para birimi başına formüllü toplam.
  const xlsx = await uret(s, r, 'yonetici', 'xlsx');
  const satirlar = kitap(xlsx, 'Faturalar');
  assert.deepEqual(satirlar[0], ['Tarih', 'Fatura no', 'Tedarikçi', 'Tür', 'Ödeme şekli', 'Vade', 'KDV hariç', 'KDV', 'Toplam', 'Para birimi']);
  const tl = r.a_genel.find((g) => g.para_birimi === 'TRY');
  const usd = r.a_genel.find((g) => g.para_birimi === 'USD');
  assert.deepEqual(satirlar.slice(-2).map((x) => x.slice(6)), [[tl.kdv_haric, tl.kdv, tl.toplam, 'TL'], [usd.kdv_haric, usd.kdv, usd.toplam, 'USD']]);
  assert.equal(satirlar[1][0], Date.parse(`${AY}-01T00:00:00Z`) / 86400000 + 25569, 'tarih Excel gün numarasıdır');
  const xml = sayfaXml(xlsx, 'Faturalar');
  assert.match(xml, /<f>SUMIF\(J2:J91,&quot;TL&quot;,I2:I91\)<\/f>/);
  assert.match(xml, /<autoFilter ref="A1:J91"\/>/);
  assert.match(xml, /state="frozen"/);
  const stil = Number(xml.match(/<c r="A2" s="(\d+)"><v>/)[1]);
  const stiller = dosyaOku(xlsx, zipDosyalari(xlsx), 'xl/styles.xml');
  assert.match(stiller.match(/<cellXfs.*<\/cellXfs>/)[0].split('<xf').at(stil + 1), /numFmtId="164"/);
  assert.match(stiller, /numFmtId="164" formatCode="dd\\\.mm\\\.yyyy"/);

  // PDF: sütun başlığı listenin her sayfasında yinelenir, para birimleri ayrı tablodadır, sayfa numaraları tamdır.
  const sayfalar = await pdfSayfalari(await uret(s, r, 'yonetici', 'pdf'));
  const listeli = sayfalar.filter((m) => /L-\d+ /.test(m));
  assert.ok(listeli.length >= 3);
  for (const m of listeli) assert.match(m, /Tarih Fatura no Tedarikçi Tür Ödeme şekli Vade KDV hariç KDV Toplam/);
  sayfalar.forEach((m, i) => assert.ok(m.includes(`Sayfa ${i + 1} / ${sayfalar.length}`) && m.includes('Rapor no: AAR-')));
  const metin = sayfalar.join(' ');
  for (const g of [tl, usd]) assert.ok(metin.includes(C.gorunen(C.P(g.toplam, g.para_birimi))));
  assert.match(metin, /Fatura listesi \(TL\).*Fatura listesi \(USD\)/);
  assert.match(metin, /Mayıs 2022 \(01\.05\.2022 – 31\.05\.2022\)/);
  assert.doesNotMatch(metin.replace(/AAR-\S+/g, ''), /\d{4}-\d{2}-\d{2}/, 'tarihler GG.AA.YYYY yazılır');
  assert.ok(metin.includes('Peşin') && metin.includes('Haftalık') && metin.includes('Vadeli') && metin.includes('Belirtilmemiş'));
});

test('ürün satırları: barkod metin kalır, belge altı iskontosu dağıtılır, formül gibi ad metindir, satırsız belge belirtilir', async () => {
  const s = yeniSube('Deneme Satır Eczanesi');
  fatura(s, 'S-1', `${AY}-03`, { matrah: 90, kdv: 9, iskonto: 10, kalemler: [
    { urun: '=1+1 Deneme Krem', barkod: '0869000000017', miktar: 2, mf: 1, fiyat: 30, oran: 10, tutar: 60, kdv: 6, parti: 'P1', skt: '2029-05-31' },
    { urun: 'Deneme Şurup', miktar: 1, fiyat: 40, oran: 10, tutar: 40, kdv: 4, skt: '2029-07' }] });
  fatura(s, 'S-2', `${AY}-04`, { matrah: 50, kdv: 5 });
  fatura(s, 'S-3', `${AY}-05`, { matrah: 20.05, kdv: 2, kaynak: 'xml', kalemler: [{ urun: 'Deneme Damla', tutar: 20, kdv: 2 }] });
  const r = raporAl(s);
  assert.deepEqual(r.fatura_satirlari.slice(0, 2).map((x) => x.tutar), [54, 36]);
  const xlsx = await uret(s, r, 'ayrintili', 'xlsx');
  const satirlar = kitap(xlsx, 'Ürün satırları');
  assert.equal(satirlar[1][5], '0869000000017');
  assert.deepEqual(satirlar[1].slice(6), [2, 1, 30, '', 10, 54, satirlar[1][12], 'P1', Date.parse('2029-05-31') / 86400000 + 25569]);
  assert.equal(satirlar[2][14], '07.2029');
  assert.equal(satirlar[3][4], 'Bu belgede ürün satırı kayıtlı değil');
  const xml = sayfaXml(xlsx, 'Ürün satırları');
  assert.match(xml, /<c r="F2" t="inlineStr"/);
  assert.match(xml, /t="inlineStr" s="\d+"><is><t xml:space="preserve">=1\+1 Deneme Krem/);
  assert.doesNotMatch(xml, /<f>/);
  const pdf = (await pdfSayfalari(await uret(s, r, 'ayrintili', 'pdf'))).join(' ');
  assert.ok(pdf.includes('0869000000017') && pdf.includes('31.05.2029'));
  assert.match(pdf, /Bu belgede ürün satırı kayıtlı değil\./);
  assert.match(pdf, /arasında 0,05 TL fark var/);
  // Ay olmayan aralıkta satırlar raporda taşınmaz, dışa aktarımda okunur.
  const aralik = AR.alisRaporu(s, { bas: `${AY}-01`, bit: `${AY}-10`, bugun: `${AY}-28` });
  assert.equal(aralik.fatura_satirlari, undefined);
  assert.equal(kitap(await uret(s, aralik, 'ayrintili', 'xlsx'), 'Ürün satırları').length, 5);
});

test('toplama girmeyenler ayrı listede nedeniyle durur; toplama girmiş mükerrer belge uyarılır', async () => {
  const s = yeniSube('Deneme Hariç Eczanesi');
  fatura(s, 'H-1', `${AY}-03`, { matrah: 100, kdv: 10 });
  fatura(s, 'H-2', `${AY}-04`, { matrah: 200, kdv: 20 });
  fatura(s, 'H-2', `${AY}-04`, { matrah: 200, kdv: 20 });
  fatura(s, 'H-1', `${AY}-05`, { matrah: 100, kdv: 10, durum: 'kontrol' });
  fatura(s, 'H-3', `${AY}-06`, { matrah: 300, kdv: 30, iptal: `${AY}-07 10:00:00` });
  fatura(s, 'H-4', `${AY}-06`, { matrah: 400, kdv: 40, birim: '??' });
  const r = raporAl(s);
  const xlsx = await uret(s, r, 'yonetici', 'xlsx');
  assert.deepEqual(kitap(xlsx, 'Faturalar').slice(1, -1).map((x) => x[1]), ['H-1', 'H-2', 'H-2']);
  const haric = kitap(xlsx, 'Toplama girmeyenler').slice(1).map((x) => [x[1], x[3], x[4]]);
  assert.deepEqual(haric, [['H-1', 110, 'Onay bekliyor; aynı numarayla başka kayıt var'], ['H-4', 440, 'Para birimi okunamadı'], ['H-3', 330, 'İptal edildi']]);
  const pdf = (await pdfSayfalari(await uret(s, r, 'yonetici', 'pdf'))).join(' ');
  assert.match(pdf, /Toplam: 3 belge 500,00 50,00 550,00/);
  assert.match(pdf, /Toplama girmeyen kayıtlar .*İptal edildi/);
  assert.match(pdf, /Dikkat: H-2 numaralı Deneme Depo faturası 2 kez kayıtlı ve hepsi toplama girdi/);
  assert.doesNotMatch(pdf, /Dikkat: H-1/);
});

test('boş ay: bir cümleyle söylenir, önceki ayın belge sayısı ve tutarı yazılır', async () => {
  const s = yeniSube('Deneme Boş Eczanesi');
  fatura(s, 'O-1', '2022-04-10', { matrah: 1000, kdv: 100 });
  fatura(s, 'O-2', '2022-04-11', { matrah: 100, kdv: 10, tip: 'iade' });
  const r = raporAl(s, AY, `${AY}-02`);
  assert.deepEqual(r.onceki_ay, { ay: '2022-04', para_birimleri: [{ para_birimi: 'TRY', belge_adedi: 2, toplam: 990 }] });
  const cumle = /Mayıs 2022 döneminde toplama giren fatura yok\. Önceki ay \(Nisan 2022\) 2 belge, KDV dahil net 990,00 TL vardı\. Dönem sürüyor \(02\.05\.2022 itibarıyla\)/;
  for (const tur of ['yonetici', 'ayrintili']) {
    assert.match((await pdfSayfalari(await uret(s, r, tur, 'pdf'))).join(' '), cumle);
    assert.match(kitap(await uret(s, r, tur, 'xlsx'), 'Faturalar')[1][0], cumle);
    assert.match((await uret(s, r, tur, 'yazdir')).toString('utf8'), cumle);
  }
  assert.equal(raporAl(s, '2022-04').onceki_ay, undefined);
});

test('fatura listesi olmayan eski arşiv sürümü açılır ve listenin o arşivde olmadığını söyler', async () => {
  const s = yeniSube('Deneme Arşiv Eczanesi');
  fatura(s, 'A-1', `${AY}-03`, { matrah: 100, kdv: 10 });
  const eski = raporAl(s);
  for (const alan of ['fatura_listesi', 'fatura_satirlari', 'onceki_ay']) delete eski[alan];
  assert.equal(AR.surumKaydet(s, AY, eski).durum, 'yeni');
  const donem = AR.donemCoz({ ay: AY });
  const kaynak = C.raporKaynagi(s, { donem });
  assert.equal(kaynak.kaynak, 'arsiv');
  for (const tur of Object.keys(C.TURLER)) for (const bicim of ['pdf', 'xlsx', 'yazdir', 'csv']) assert.ok((await uret(s, kaynak.rapor, tur, bicim, 'arsiv', kaynak.meta)).length);
  for (const tur of ['yonetici', 'ayrintili']) {
    const pdf = (await pdfSayfalari(await uret(s, kaynak.rapor, tur, 'pdf', 'arsiv', kaynak.meta))).join(' ');
    assert.match(pdf, /Bu arşiv sürümünde fatura listesi yok/);
    assert.ok(pdf.includes('110,00 TL') && pdf.includes('Arşiv sürümü 1'));
  }
  const xlsx = await uret(s, kaynak.rapor, 'ayrintili', 'xlsx', 'arsiv', kaynak.meta);
  assert.match(kitap(xlsx, 'Faturalar')[1][0], /Bu arşiv sürümünde fatura listesi yok/);
  assert.match(kitap(xlsx, 'Ürün satırları')[1][0], /Bu arşiv sürümünde ürün satırları yok/);
});
