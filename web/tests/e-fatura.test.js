const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { faturaCoz, xmlAgac } = require('../server/eFatura');

const XML = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'), 'utf8');
const UYGULAMA_YANITI_XML = '<?xml version="1.0" encoding="UTF-8"?><ApplicationResponse xmlns="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:ID>YANIT2026000001</cbc:ID></ApplicationResponse>';

const zipOlustur = (dosyalar) => {
  const yereller = [];
  const dizinler = [];
  let konum = 0;
  for (const [dosyaAdi, icerik] of dosyalar) {
    const ad = Buffer.from(dosyaAdi);
    const veri = Buffer.isBuffer(icerik) ? icerik : Buffer.from(icerik);
    const crc = zlib.crc32 ? zlib.crc32(veri) >>> 0 : 0;
    const yerel = Buffer.alloc(30);
    yerel.writeUInt32LE(0x04034b50, 0);
    yerel.writeUInt32LE(crc, 14);
    yerel.writeUInt32LE(veri.length, 18);
    yerel.writeUInt32LE(veri.length, 22);
    yerel.writeUInt16LE(ad.length, 26);
    yereller.push(yerel, ad, veri);

    const dizin = Buffer.alloc(46);
    dizin.writeUInt32LE(0x02014b50, 0);
    dizin.writeUInt32LE(crc, 16);
    dizin.writeUInt32LE(veri.length, 20);
    dizin.writeUInt32LE(veri.length, 24);
    dizin.writeUInt16LE(ad.length, 28);
    dizin.writeUInt32LE(konum, 42);
    dizinler.push(dizin, ad);

    konum += 30 + ad.length + veri.length;
  }
  const dizinBuf = Buffer.concat(dizinler);
  const son = Buffer.alloc(22);
  son.writeUInt32LE(0x06054b50, 0);
  son.writeUInt16LE(dosyalar.length, 8);
  son.writeUInt16LE(dosyalar.length, 10);
  son.writeUInt32LE(dizinBuf.length, 12);
  son.writeUInt32LE(konum, 16);
  return Buffer.concat([...yereller, dizinBuf, son]);
};
let sunucu;
let admin;
let kasiyer;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

const yukle = (govde, istemci = admin) =>
  fetch(sunucu.base + '/api/mal-kabul/e-fatura', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: istemci.cerez() }, body: govde });

const BLOKLAR = XML.match(/<cac:InvoiceLine>[\s\S]*?<\/cac:InvoiceLine>/g);
const parolSatirlari = (xml) => faturaCoz(xml).satirlar.filter((s) => s.barkod === '8699504010012');
const bedelsizOnce = () => XML.replace(/<cac:InvoiceLine>[\s\S]*?<\/cac:InvoiceLine>/g,
  (blok) => blok === BLOKLAR[0] ? BLOKLAR[1] : blok === BLOKLAR[1] ? BLOKLAR[0] : blok);

test('bedelsiz satır ücretli satırdan önceyse aynı MF, toplam ve parti çıkar', () => {
  const ters = bedelsizOnce();
  assert.notEqual(ters, XML);
  const [parol] = parolSatirlari(ters);
  assert.equal(parolSatirlari(ters).length, 1);
  assert.deepEqual(parol.bedelsiz_satirlar, [1]);
  assert.deepEqual([parol.adet, parol.mf, parol.birim_fiyat_kdv_dahil, parol.parti_no, parol.skt], [10, 1, 16.5, 'L2610A', '2028-06-30']);
  assert.equal(faturaCoz(ters).fatura.odenecek, 521.4);
  assert.deepEqual(faturaCoz(ters).uyarilar, []);
});

test('birden çok ücretli parti varsa eksik lot bilgilerinde MF ayrı kalır ve uyarı verilir', () => {
  const lotB = BLOKLAR[0].replace('L2610A', 'L2610B').replace('<cbc:ID>1</cbc:ID>', '<cbc:ID>5</cbc:ID>');
  const xml = XML.replace(BLOKLAR[0], BLOKLAR[0] + '\n  ' + lotB);
  const f = faturaCoz(xml);
  assert.deepEqual(parolSatirlari(xml).map((s) => [s.adet, s.mf]), [[10, 0], [10, 0], [1, 0]]);
  assert.ok(f.uyarilar.some((s) => /bedelsiz.+birden fazla/i.test(s)));

  const partiB = '<cac:ItemInstance><cac:LotIdentification><cbc:LotNumberID>L2610B</cbc:LotNumberID><cbc:ExpiryDate>2028-06-30</cbc:ExpiryDate></cac:LotIdentification></cac:ItemInstance>';
  const kesin = xml.replace(BLOKLAR[1], BLOKLAR[1].replace('</cac:Item>', partiB + '</cac:Item>'));
  assert.deepEqual(parolSatirlari(kesin).map((s) => [s.parti_no, s.mf]), [['L2610A', 0], ['L2610B', 1]]);
});

test('negatif tutar, farklı ölçü birimi ve eksik tutar MF olarak birleştirilmez', () => {
  for (const degistir of [
    (s) => s.replace('>0.00</cbc:LineExtensionAmount>', '>-0.001</cbc:LineExtensionAmount>'),
    (s) => s.replace('</cac:InvoiceLine>', '<cac:TaxTotal><cbc:TaxAmount>0.01</cbc:TaxAmount></cac:TaxTotal></cac:InvoiceLine>'),
    (s) => s.replace('unitCode="NIU"', 'unitCode="KGM"'),
    (s) => s.replace(/<cbc:LineExtensionAmount[^>]*>[^<]*<\/cbc:LineExtensionAmount>/, ''),
  ]) {
    const bedelsiz = degistir(BLOKLAR[1]);
    assert.notEqual(bedelsiz, BLOKLAR[1]);
    assert.deepEqual(parolSatirlari(XML.replace(BLOKLAR[1], bedelsiz)).map((s) => [s.adet, s.mf]), [[10, 0], [1, 0]]);
  }
});

test('bedelsiz kutunun farklı partisi veya SKT’si fatura ayrıştırırken korunur', () => {
  const parti = '<cac:ItemInstance><cac:LotIdentification><cbc:LotNumberID>BED-2</cbc:LotNumberID><cbc:ExpiryDate>2029-01-31</cbc:ExpiryDate></cac:LotIdentification></cac:ItemInstance>';
  const xml = XML.replace(/(<cbc:Name>[^<]*BEDELSİZ[^<]*<\/cbc:Name>[\s\S]*?)(<\/cac:Item>)/, `$1${parti}$2`);
  assert.notEqual(xml, XML);
  const parol = faturaCoz(xml).satirlar.filter((satir) => satir.barkod === '8699504010012');
  assert.deepEqual(parol.map((satir) => [satir.parti_no, satir.skt, satir.adet, satir.mf]), [
    ['L2610A', '2028-06-30', 10, 0], ['BED-2', '2029-01-31', 1, 0]
  ]);
});

test('ürün adındaki sayılar, doz veya MF ibaresi fazladan kutu üretmez', () => {
  for (const ad of ['SENTETİK 10 + 5 MG', 'SENTETİK 10,5 + 2,5 MG', 'SENTETİK MF: 5 ÜRÜN']) {
    const yeni = BLOKLAR[0].replace(/<cbc:Name>[^<]*<\/cbc:Name>/, () => '<cbc:Name>' + ad + '</cbc:Name>');
    assert.notEqual(yeni, BLOKLAR[0]);
    const f = faturaCoz(XML.replace(BLOKLAR[0], yeni));
    assert.deepEqual(f.satirlar.map((s) => [s.adet, s.mf]), [[10, 1], [12, 2], [2, 0]]);
    assert.equal(f.fatura.odenecek, 521.4);
    assert.deepEqual([f.satirlar[0].parti_no, f.satirlar[0].skt], ['L2610A', '2028-06-30']);
  }
});

test('satır notunda etiketsiz toplama veya ondalıklı MF kutu sayılmaz', () => {
  for (const not of ['10 + 5', 'MF: 2,5', 'MF: 2.5']) {
    const yeni = BLOKLAR[0].replace('</cac:InvoiceLine>', () => '<cbc:Note>' + not + '</cbc:Note></cac:InvoiceLine>');
    assert.equal(parolSatirlari(XML.replace(BLOKLAR[0], yeni))[0].mf, 1);
  }
  const beli = BLOKLAR[0].replace('</cac:InvoiceLine>', '<cbc:Note>Depo promosyonu; MF: 2</cbc:Note></cac:InvoiceLine>');
  assert.equal(parolSatirlari(XML.replace(BLOKLAR[0], beli))[0].mf, 3, 'açık not ve ayrı bedelsiz satır korunur');
});

test('UBL-TR ayrıştırma: başlık, tedarikçi VKN, satırlar, iskonto, KDV, parti/SKT, MF', () => {
  const { fatura, satirlar, uyarilar } = faturaCoz(XML);
  assert.equal(fatura.no, 'DEP2026000012345');
  assert.equal(fatura.tarih, '2026-10-03');
  assert.equal(fatura.tip, 'SATIS');
  assert.deepEqual(fatura.tedarikci, { ad: 'Selçuk Ecza Deposu Tic. A.Ş.', vkn: '4560012345' });
  assert.equal(fatura.odenecek, 521.4);
  assert.equal(satirlar.length, 3, 'bedelsiz satır ücretli satıra MF olarak eklenir');
  const parol = satirlar[0];
  assert.equal(parol.barkod, '8699504010012');
  assert.equal(parol.adet, 10);
  assert.equal(parol.mf, 1);
  assert.equal(parol.birim_fiyat_kdv_haric, 15);
  assert.equal(parol.birim_fiyat_kdv_dahil, 16.5);
  assert.equal(parol.iskonto, 5);
  assert.equal(parol.parti_no, 'L2610A');
  assert.equal(parol.skt, '2028-06-30');
  assert.equal(satirlar[1].ad, 'Nurofen 400mg 24 Tablet & Ağrı', 'XML varlıkları çözülür');
  assert.equal(satirlar[1].mf, 2, 'satır notundaki MF okunur');
  assert.equal(satirlar[2].ad, 'YENİ ÜRÜN <ÖRNEK> 5 MG 30 TABLET', 'CDATA');
  assert.deepEqual(uyarilar, []);
});

test('güvenlik ve hatalı belgeler', () => {
  assert.throws(() => xmlAgac('<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>'), /DOCTYPE/);
  assert.throws(() => faturaCoz('<root><a/></root>'), /Invoice/);
  const iade = faturaCoz(XML.replace('<cbc:InvoiceTypeCode>SATIS', '<cbc:InvoiceTypeCode>IADE'));
  assert.ok(iade.uyarilar.some((u) => /iade faturası/.test(u)));
  const fark = faturaCoz(XML.replace('521.40</cbc:PayableAmount>', '600.00</cbc:PayableAmount>'));
  assert.ok(fark.uyarilar.some((u) => /farklı/.test(u)));
});

test('önizleme uç noktası: katalog eşleşmesi, tedarikçi adla bulunur, yetki ve bozuk dosya', async () => {
  assert.equal((await yukle(XML, kasiyer)).status, 403);
  assert.equal((await yukle('bozuk')).status, 400);
  const y = await yukle(XML);
  assert.equal(y.status, 200);
  const v = await y.json();
  assert.equal(v.ozet.satir, 3);
  assert.equal(v.ozet.eslesen, 2);
  assert.equal(v.satirlar[0].eslesme, 'barkod');
  assert.equal(v.satirlar[2].ilac_id, null);
  assert.equal(v.fatura.tedarikci.eslesen.firma_adi, 'Selçuk Ecza Deposu');
  assert.equal(v.fatura.tedarikci.eslesen.vkn_ile, false);
  assert.equal(v.mukerrer, null);
});

test('mal kabul kaydı vergi numarasını tedarikçiye işler; aynı fatura ikinci kez uyarı verir; ZIP içindeki XML okunur', async () => {
  const v = await (await yukle(XML)).json();
  const tedId = v.fatura.tedarikci.eslesen.id;
  const kalemler = v.satirlar.filter((s) => s.ilac_id).map((s) => ({ ilac_id: s.ilac_id, adet: s.adet, mf: s.mf, alis_fiyati: s.birim_fiyat_kdv_dahil, parti_no: s.parti_no, skt: s.skt }));
  const mk = await admin.post('/api/mal-kabul', { tedarikci_id: tedId, fatura_no: v.fatura.no, fatura_tarihi: v.fatura.tarih, tedarikci_vkn: v.fatura.tedarikci.vkn, kalemler });
  assert.equal(mk.status, 201);

  const ikinci = await (await yukle(XML)).json();
  assert.equal(ikinci.fatura.tedarikci.eslesen.vkn_ile, true, 'artık vergi numarasıyla eşleşir');
  assert.equal(ikinci.mukerrer, mk.data.id);
  assert.ok(ikinci.uyarilar[0].includes('daha önce'));

  // Tek dosyalı ZIP (stored)
  const zip = zipOlustur([['fatura.xml', XML]]);
  const z = await yukle(zip);
  assert.equal(z.status, 200);
  assert.equal((await z.json()).fatura.no, 'DEP2026000012345');
});

test('ZIP içinde fatura olmayan XML önde gelse de önizleme asıl faturayı seçer', async () => {
  const zip = zipOlustur([
    ['01-uygulama-yaniti.xml', UYGULAMA_YANITI_XML],
    ['02-fatura.xml', XML],
  ]);
  const z = await yukle(zip);
  assert.equal(z.status, 200);
  const v = await z.json();
  assert.equal(v.fatura.no, 'DEP2026000012345');
  assert.equal(v.ozet.satir, 3);
});

test('iki geçerli fatura içeren ZIP önizlemesi 400 döner ve iki fatura bulunduğunu bildirir', async () => {
  const ikinciFaturaXml = XML.replace('DEP2026000012345', 'DEP2026000012346');
  const zip = zipOlustur([
    ['fatura-1.xml', XML],
    ['fatura-2.xml', ikinciFaturaXml],
  ]);
  const z = await yukle(zip);
  assert.equal(z.status, 400);
  const { error } = await z.json();
  assert.match(error, /iki fatura bulundu/);
  const say = () => db.prepare('SELECT COUNT(*) AS adet FROM faturalar').get().adet;
  const once = say();
  const kayit = await fetch(sunucu.base + '/api/faturalar/xml', {
    method: 'POST', headers: { 'Content-Type': 'application/zip', Cookie: admin.cerez() }, body: zip
  });
  assert.equal(kayit.status, 400);
  assert.equal(say(), once);
});

test('ters XML, inceleme ve açık mal kabulden sonra 11 kutu ve 15 TL maliyet kaydeder', async () => {
  const ilkStok = (await admin.get('/api/ilaclar')).data.find((s) => s.barkod === '8699504010012');
  const yanit = await fetch(sunucu.base + '/api/faturalar/xml', {
    method: 'POST', headers: { 'Content-Type': 'application/xml', Cookie: admin.cerez() }, body: bedelsizOnce().replace('DEP2026000012345', 'DEP2026000098765')
  });
  assert.equal(yanit.status, 201);
  const { id } = await yanit.json();
  const { data: f } = await admin.get(`/api/faturalar/${id}`);
  const p = f.kalemler.filter((s) => s.ilac_id === ilkStok.id);
  assert.deepEqual(p.map((s) => [s.miktar, s.mf, s.birim_maliyet]), [[10, 1, 15]]);
  const { data: o } = await admin.get(`/api/faturalar/${id}/mal-kabul-onizleme`);
  const satirlar = o.satirlar.filter((s) => s.ilac_id === ilkStok.id);
  assert.deepEqual(satirlar.map((s) => [s.adet, s.mf, s.birim_fiyat_kdv_dahil, s.parti_no, s.skt]), [[10, 1, 16.5, 'L2610A', '2028-06-30']]);
  assert.equal((await admin.get('/api/ilaclar')).data.find((s) => s.id === ilkStok.id).stok, ilkStok.stok);
  const mk = await admin.post('/api/mal-kabul', { fatura_id: id, kalemler: satirlar.map((s) => ({
    ilac_id: s.ilac_id, adet: s.adet, mf: s.mf, alis_fiyati: s.birim_fiyat_kdv_dahil, parti_no: s.parti_no, skt: s.skt
  })) });
  assert.equal(mk.status, 201, JSON.stringify(mk.data));
  const k = db.prepare('SELECT adet, mf, birim_maliyet, parti_no, skt FROM mal_kabul_kalemleri WHERE mal_kabul_id = ?').get(mk.data.id);
  assert.deepEqual({ ...k }, { adet: 10, mf: 1, birim_maliyet: 15, parti_no: 'L2610A', skt: '2028-06-30' });
  assert.equal((await admin.get('/api/ilaclar')).data.find((s) => s.id === ilkStok.id).stok, ilkStok.stok + 11);
});
