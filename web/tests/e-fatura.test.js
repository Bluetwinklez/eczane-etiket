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

test('bedelsiz kutunun farklı partisi veya SKT’si fatura ayrıştırırken korunur', () => {
  const parti = '<cac:ItemInstance><cac:LotIdentification><cbc:LotNumberID>BED-2</cbc:LotNumberID><cbc:ExpiryDate>2029-01-31</cbc:ExpiryDate></cac:LotIdentification></cac:ItemInstance>';
  const xml = XML.replace(/(<cbc:Name>[^<]*BEDELSİZ[^<]*<\/cbc:Name>[\s\S]*?)(<\/cac:Item>)/, `$1${parti}$2`);
  assert.notEqual(xml, XML);
  const parol = faturaCoz(xml).satirlar.filter((satir) => satir.barkod === '8699504010012');
  assert.deepEqual(parol.map((satir) => [satir.parti_no, satir.skt, satir.adet, satir.mf]), [
    ['L2610A', '2028-06-30', 10, 0], ['BED-2', '2029-01-31', 1, 0]
  ]);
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

// ---- MF (mal fazlası) ayrıştırma: ürün adındaki doz bilgisi MF sayılmaz ----
const mfBaslik = XML.slice(0, XML.indexOf('<cac:InvoiceLine>'));
const mfSatir = ({ id = 1, ad, adet, fiyat = 10, barkod = '8690000001111', not = [], kdv = true }) => {
  const tutar = (adet * fiyat).toFixed(2);
  return `<cac:InvoiceLine><cbc:ID>${id}</cbc:ID>${[].concat(not).map((n) => `<cbc:Note>${n}</cbc:Note>`).join('')}`
    + `<cbc:InvoicedQuantity unitCode="NIU">${adet}</cbc:InvoicedQuantity>`
    + `<cbc:LineExtensionAmount currencyID="TRY">${tutar}</cbc:LineExtensionAmount>`
    + (kdv ? `<cac:TaxTotal><cbc:TaxAmount currencyID="TRY">${(tutar * 0.1).toFixed(2)}</cbc:TaxAmount><cac:TaxSubtotal><cbc:Percent>10</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal>` : '')
    + `<cac:Item><cbc:Name>${ad}</cbc:Name>${barkod ? `<cac:StandardItemIdentification><cbc:ID>${barkod}</cbc:ID></cac:StandardItemIdentification>` : ''}</cac:Item>`
    + `<cac:Price><cbc:PriceAmount currencyID="TRY">${fiyat}</cbc:PriceAmount></cac:Price></cac:InvoiceLine>`;
};
const mfFatura = (...satirlar) => faturaCoz(mfBaslik + satirlar.join('') + '</Invoice>');
const mfUyarilari = (r) => r.uyarilar.filter((u) => /MF belirsiz/.test(u));

test('MF: ürün adındaki "10 + 5 MG" bedava kutu sayılmaz, uyarı da vermez', () => {
  const r = mfFatura(mfSatir({ ad: 'ORNEKMIX 10 + 5 MG 30 TB', adet: 10 }));
  assert.equal(r.satirlar[0].mf, 0);
  assert.equal(r.satirlar[0].maliyet.birim_maliyet_haric, 10, 'bedava kutu yok, maliyet düşmez');
  assert.deepEqual(mfUyarilari(r), []);
});

test('MF: nottaki "MF: 2" okunur ve birim maliyet kutu sayısına bölünür', () => {
  const r = mfFatura(mfSatir({ ad: 'ORNEKMIX 10 MG', adet: 10, not: 'MF: 2' }));
  assert.equal(r.satirlar[0].mf, 2);
  assert.equal(r.satirlar[0].maliyet.gelen_adet, 12);
  assert.equal(Math.round(r.satirlar[0].maliyet.birim_maliyet_haric * 100) / 100, 8.33, '100 TL / 12 kutu');
  assert.deepEqual(mfUyarilari(r), []);
});

test('MF: nottaki "10+2" miktar 10 ise 2, miktar 7 ise belirsiz (0 + uyarı)', () => {
  const uygun = mfFatura(mfSatir({ ad: 'ORNEKMIX', adet: 10, not: '10+2' }));
  assert.equal(uygun.satirlar[0].mf, 2);
  assert.deepEqual(mfUyarilari(uygun), []);
  const uyumsuz = mfFatura(mfSatir({ ad: 'ORNEKMIX', adet: 7, not: '10+2' }));
  assert.equal(uyumsuz.satirlar[0].mf, 0);
  assert.equal(uyumsuz.satirlar[0].maliyet.birim_maliyet_haric, 10);
  assert.equal(mfUyarilari(uyumsuz).length, 1);
  assert.match(mfUyarilari(uyumsuz)[0], /^1\. satır \(ORNEKMIX\): MF belirsiz/);
});

test('MF: notta "5+1 MG" doz bilgisidir, "10+2 MF" ve "Mal fazlası 2" açık MF’dir', () => {
  const doz = mfFatura(mfSatir({ ad: 'ORNEKMIX', adet: 5, not: '5+1 MG' }));
  assert.equal(doz.satirlar[0].mf, 0);
  assert.deepEqual(mfUyarilari(doz), []);
  const acik = mfFatura(mfSatir({ ad: 'ORNEKMIX', adet: 7, not: '10+2 MF' }));
  assert.equal(acik.satirlar[0].mf, 2);
  const yazili = mfFatura(mfSatir({ ad: 'ORNEKMIX', adet: 7, not: 'Mal fazlası 2' }));
  assert.equal(yazili.satirlar[0].mf, 2);
  const ilgisiz = mfFatura(mfSatir({ ad: 'ORNEKMIX', adet: 7, not: 'Soğuk zincir, teslim 3 gün' }));
  assert.equal(ilgisiz.satirlar[0].mf, 0);
  assert.deepEqual(mfUyarilari(ilgisiz), []);
});

test('MF: ayrı bedelsiz satır (fiyat 0, aynı barkod) bir kez MF olarak sayılır', () => {
  const r = mfFatura(
    mfSatir({ id: 1, ad: 'ORNEKMIX 10 + 5 MG', adet: 10 }),
    mfSatir({ id: 2, ad: 'ORNEKMIX 10 + 5 MG', adet: 2, fiyat: 0, kdv: false })
  );
  assert.equal(r.satirlar.length, 1);
  assert.equal(r.satirlar[0].mf, 2);
  assert.equal(Math.round(r.satirlar[0].maliyet.birim_maliyet_haric * 100) / 100, 8.33);
  assert.deepEqual(mfUyarilari(r), []);
});

test('MF: barkodsuz bedelsiz satır ürün adıyla ücretli satıra birleşir', () => {
  const r = mfFatura(
    mfSatir({ id: 1, ad: 'ORNEKMIX 20 MG 30 TB', adet: 10, barkod: null }),
    mfSatir({ id: 2, ad: 'ORNEKMIX 20 MG 30 TB (BEDELSİZ)', adet: 3, fiyat: 0, barkod: null, kdv: false })
  );
  assert.equal(r.satirlar.length, 1);
  assert.equal(r.satirlar[0].mf, 3);
});

test('MF: ücretli satır notu "MF: 2" ve 2 kutuluk bedelsiz satır çift sayılmaz; uyuşmazlık uyarı verir', () => {
  const ayni = mfFatura(
    mfSatir({ id: 1, ad: 'ORNEKMIX', adet: 10, not: 'MF: 2' }),
    mfSatir({ id: 2, ad: 'ORNEKMIX', adet: 2, fiyat: 0, kdv: false })
  );
  assert.equal(ayni.satirlar.length, 1);
  assert.equal(ayni.satirlar[0].mf, 2);
  assert.deepEqual(mfUyarilari(ayni), []);
  const farkli = mfFatura(
    mfSatir({ id: 1, ad: 'ORNEKMIX', adet: 10, not: 'MF: 3' }),
    mfSatir({ id: 2, ad: 'ORNEKMIX', adet: 2, fiyat: 0, kdv: false })
  );
  assert.equal(farkli.satirlar.length, 1);
  assert.equal(farkli.satirlar[0].mf, 0);
  assert.equal(mfUyarilari(farkli).length, 1);
});

test('MF: belirsiz satır onay listesinde işaret ister, ara kayıtta kaybolmaz, otomatik stoğa alınmaz', async () => {
  const parolGetir = async () => (await admin.get('/api/ilaclar')).data.find((i) => i.ad.startsWith('Parol'));
  const parol = await parolGetir();
  const damla = { ad: 'ORNEKDAMLA', barkod: '8690000003333' };
  const xml = (no, uuid) => mfBaslik.replace('DEP2026000012345', no).replace('3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f5a6b', uuid)
    .replace(/<cac:TaxTotal>[\s\S]*?<\/cac:LegalMonetaryTotal>/, '<cac:TaxTotal><cbc:TaxAmount currencyID="TRY">17.00</cbc:TaxAmount></cac:TaxTotal><cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="TRY">170.00</cbc:TaxExclusiveAmount><cbc:PayableAmount currencyID="TRY">187.00</cbc:PayableAmount></cac:LegalMonetaryTotal>')
    + mfSatir({ id: 1, ...damla, adet: 10 }) + mfSatir({ id: 2, ...damla, adet: 1, fiyat: 0, kdv: false })
    + mfSatir({ id: 3, ad: 'ORNEKMIX', barkod: parol.barkod, adet: 7, not: '10+2' }) + '</Invoice>';
  const gonder = (govde, basliklar = {}) => fetch(sunucu.base + '/api/faturalar/xml', { method: 'POST', headers: { 'Content-Type': 'application/xml', Cookie: admin.cerez(), ...basliklar }, body: govde });
  const y = await gonder(xml('MFB2026000000001', '3f2b8c1e-0000-4e7f-9a0b-1c2d3e4f0001'), { 'X-Eczam-Otomatik-Stok': '1' });
  assert.equal(y.status, 201);
  const { id } = await y.json();
  const f = (await admin.get(`/api/faturalar/${id}`)).data;
  assert.equal(f.mal_kabul_id, null, 'belirsiz MF kendiliğinden stoğa alınmaz');
  assert.equal((await parolGetir()).stok, parol.stok);
  assert.ok(f.uyarilar.includes('2. satır (ORNEKMIX): MF belirsiz; mal fazlasını elle girin.'), 'birleşen satırdan sonra ekrandaki sıra yazılır');

  const sorunlular = async () => (await admin.get(`/api/faturalar/${id}/kontrol`)).data.maddeler.filter((m) => m.sorun).map((m) => m.kod);
  assert.ok((await sorunlular()).includes('mf'));
  assert.equal((await admin.put(`/api/faturalar/${id}`, { kalemler: f.kalemler })).status, 200);
  const kodlar = await sorunlular();
  assert.ok(kodlar.includes('mf'), 'onaysız ara kayıt uyarıyı silmez');
  const red = await admin.put(`/api/faturalar/${id}`, { onayla: true, kontrol_onay: kodlar.filter((k) => k !== 'mf') });
  assert.equal(red.status, 409);
  assert.deepEqual(red.data.eksik, ['mf']);

  const mfli = f.kalemler.map((k) => (k.urun_adi === 'ORNEKMIX' ? { ...k, mf: 2 } : k));
  assert.equal((await admin.put(`/api/faturalar/${id}`, { kalemler: mfli })).status, 200);
  assert.ok(!(await sorunlular()).includes('mf'), 'MF girilince madde kalkar');
});
