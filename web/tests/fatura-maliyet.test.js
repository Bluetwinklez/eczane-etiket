const test = require('node:test');
const assert = require('node:assert/strict');
const { faturaCoz, netBirim } = require('../server/eFatura');

const xml = (satir, baslik = '') => `
  <Invoice><ID>DENEME-01</ID><DocumentCurrencyCode>TRY</DocumentCurrencyCode>${baslik}
    <InvoiceLine><Item><Name>Deneme Urun 1</Name></Item>${satir}</InvoiceLine>
  </Invoice>`;

test('hazır toplamı olmayan XML satırında 10 × 120 − 100 ve 1 MF', () => {
  const { satirlar: [s] } = faturaCoz(xml(`
    <InvoicedQuantity>10</InvoicedQuantity><Note>MF: 1</Note>
    <Price><PriceAmount>120</PriceAmount></Price>
    <AllowanceCharge><ChargeIndicator>false</ChargeIndicator><Amount>100</Amount></AllowanceCharge>
    <TaxTotal><TaxSubtotal><Percent>0</Percent></TaxSubtotal></TaxTotal>`));
  assert.equal(s.tutar, 1100);
  assert.equal(s.maliyet.gelen_adet, 11);
  assert.equal(s.maliyet.birim_maliyet_haric, 100);
  assert.equal(s.maliyet.birim_maliyet_dahil, 100);
  assert.deepEqual(netBirim({ miktar: 10, mf: 1, birim_fiyat: 120, iskonto_tutari: 100 }), { haric: 110, dahil: 110 });
});

test('sıralı oranlar 2.000 → 1.800 → 1.710 TL ve %14,5 üretir', () => {
  const { satirlar: [s] } = faturaCoz(xml(`
    <InvoicedQuantity>2</InvoicedQuantity><Price><PriceAmount>1000</PriceAmount></Price>
    <AllowanceCharge><ChargeIndicator>false</ChargeIndicator><MultiplierFactorNumeric>0.10</MultiplierFactorNumeric></AllowanceCharge>
    <AllowanceCharge><ChargeIndicator>false</ChargeIndicator><MultiplierFactorNumeric>0.05</MultiplierFactorNumeric></AllowanceCharge>
    <TaxTotal><TaxSubtotal><Percent>10</Percent></TaxSubtotal></TaxTotal>`));
  assert.deepEqual(s.maliyet.iskonto_adimlari, [1800, 1710]);
  assert.equal(s.tutar, 1710);
  assert.equal(s.iskonto, 290);
  assert.equal(s.maliyet.iskonto_orani, 14.5);
  assert.equal(s.kdv_tutari, 171);
  assert.equal(s.maliyet.birim_maliyet_dahil, 940.5);
});

test('eksik fiyat, açık sıfır ve yabancı para ayrıdır', () => {
  const baslik = '<TaxTotal><TaxAmount currencyID="USD">25</TaxAmount></TaxTotal>';
  const miktar = '<InvoicedQuantity>2</InvoicedQuantity>';
  const a = faturaCoz(xml(miktar, baslik));
  assert.equal(a.fatura.kdv, null);
  assert.equal(a.satirlar[0].liste_fiyati, null);
  assert.equal(a.satirlar[0].tutar, null);
  assert.equal(a.satirlar[0].maliyet.eksik, true);
  const { satirlar: [s] } = faturaCoz(xml(miktar + '<Price><PriceAmount>0</PriceAmount></Price>'));
  assert.equal(s.tutar, 0);
  assert.equal(s.maliyet.birim_maliyet_haric, 0);
  assert.equal(s.maliyet.birim_maliyet_dahil, null);
  assert.deepEqual(netBirim({ miktar: 2 }), { haric: null, dahil: null });
});

test('belge indirimi ve navlun kalan kuruşu korur, KDV ve kur ayrı kalır', () => {
  const { belgeMaliyeti } = require('../server/faturaMaliyet');
  const k = { miktar: 1, birim_fiyat: 1 };
  const sonuc = belgeMaliyeti([
    { ...k, kdv_orani: 1 }, { ...k, kdv_orani: 10 }, { ...k, kdv_orani: 20 },
    { ...k, kdv_orani: 10, para_birimi: 'EUR' }
  ], { para_birimi: 'TRY', belge_iskontosu: 0.02, navlun: 0.01 });
  assert.deepEqual(sonuc.satirlar.map((s) => s.belge_iskontosu), [0.01, 0.01, 0, 0]);
  assert.deepEqual(sonuc.satirlar.map((s) => s.navlun), [0.01, 0, 0, 0]);
  assert.deepEqual(sonuc.satirlar.map((s) => s.kdv_tutari), [0.01, 0.10, 0.20, 0.10]);
  assert.deepEqual(sonuc.toplamlar, [
    { para_birimi: 'TRY', kdv_haric: 2.99, kdv: 0.31, kdv_dahil: 3.30 },
    { para_birimi: 'EUR', kdv_haric: 1, kdv: 0.10, kdv_dahil: 1.10 }
  ]);
  const eksik = belgeMaliyeti([k, { miktar: 1 }], { para_birimi: 'TRY', navlun: 1 });
  assert.equal(eksik.satirlar[0].navlun, null);
  assert.equal(eksik.toplamlar[0].kdv_haric, null);
});

test('yüksek hassasiyet ve kayıtlı tutarlar korunur', () => {
  const { satirMaliyeti } = require('../server/faturaMaliyet');
  const k = { miktar: 3, mf: 4, birim_fiyat: '0.00125', kdv_orani: 0 };
  assert.equal(satirMaliyeti(k).tutar, 0);
  const x = satirMaliyeti({ ...k, tutar: 0.10, kdv_tutari: 0 });
  assert.equal(x.hesaplanan_tutar, 0);
  assert.equal(x.tutar, 0.10);
  assert.equal(x.birim_maliyet_dahil, 0.01428571);
  assert.deepEqual(netBirim({ ...k, tutar: 0.10, kdv_tutari: 0 }), { haric: 0.03, dahil: 0.03 });
  assert.equal(satirMaliyeti({ ...k, miktar: 1000 }).tutar, 1.25);
  assert.equal(satirMaliyeti({ ...k, miktar: '0.00000101', birim_fiyat: '4950.49504950' }).tutar, 0);
});

test('XML belge paylarını uygular ve yeni matrahın KDV sınırını gözetir', () => {
  const { satirlar: [s] } = faturaCoz(xml(`
    <InvoicedQuantity>1</InvoicedQuantity><LineExtensionAmount>0.03</LineExtensionAmount>
    <TaxTotal><TaxAmount>0.01</TaxAmount><TaxSubtotal><Percent>20</Percent></TaxSubtotal></TaxTotal>`,
  '<AllowanceCharge><ChargeIndicator>false</ChargeIndicator><Amount>0.01</Amount></AllowanceCharge>'));
  assert.equal(s.maliyet.bildirilen_tutar, 0.03);
  assert.equal(s.maliyet.belge_iskontosu, 0.01);
  assert.equal(s.maliyet.tutar, 0.02);
  assert.equal(s.kdv_tutari, 0);
  const karma = faturaCoz(xml(`
    <InvoicedQuantity>1</InvoicedQuantity><LineExtensionAmount>100</LineExtensionAmount>
    <TaxTotal><TaxAmount>15</TaxAmount><TaxSubtotal><Percent>10</Percent></TaxSubtotal>
      <TaxSubtotal><Percent>20</Percent></TaxSubtotal></TaxTotal>`,
  '<AllowanceCharge><ChargeIndicator>false</ChargeIndicator><Amount>10</Amount></AllowanceCharge>'));
  assert.equal(karma.satirlar[0].tutar, 90);
  assert.equal(karma.satirlar[0].kdv_tutari, null);
  assert.ok(karma.uyarilar.some((u) => u.includes('belge payı sonrası KDV hesaplanamadı')));
});

test('XML özetindeki iskonto satır iskontosunu ikinci kez düşmez', () => {
  const satir = `<InvoicedQuantity>1</InvoicedQuantity><Price><PriceAmount>100</PriceAmount></Price>
    <LineExtensionAmount>90</LineExtensionAmount>
    <AllowanceCharge><ChargeIndicator>false</ChargeIndicator><Amount>10</Amount></AllowanceCharge>
    <TaxTotal><TaxSubtotal><Percent>0</Percent></TaxSubtotal></TaxTotal>`;
  const ozet = (matrah) => `<LegalMonetaryTotal><LineExtensionAmount>90</LineExtensionAmount>
    <TaxExclusiveAmount>${matrah}</TaxExclusiveAmount><AllowanceTotalAmount>10</AllowanceTotalAmount>
    <PayableAmount>${matrah}</PayableAmount></LegalMonetaryTotal>`;
  const satis = faturaCoz(xml(satir, ozet(90)));
  assert.equal(satis.satirlar[0].tutar, 90);
  assert.deepEqual(satis.uyarilar, []);
  assert.equal(faturaCoz(xml(satir, ozet(80))).satirlar[0].tutar, 80);
});

test('elle kaydedilen hassas fiyat, MF maliyeti ve eksik tutar onayda korunur', async (t) => {
  const { sunucuBaslat, girisliIstemci } = require('./helpers');
  const sunucu = await sunucuBaslat();
  t.after(() => sunucu.kapat());
  const istemci = await girisliIstemci(sunucu.base, 'eczaci');
  const { status, data: { id } } = await istemci.post('/api/faturalar/elle', {});
  assert.equal(status, 201);
  const yol = `/api/faturalar/${id}`;
  const kayit = await istemci.put(yol, {
    fatura_no: 'DENEME-002', para_birimi: 'EUR', kdv_haric: 1.25, kdv: 0, toplam: 1.25,
    kalemler: [
      { urun_adi: 'Deneme Urun 1', miktar: 1000, mf: 250, birim_fiyat: 0.00125, kdv_orani: 0 },
      { urun_adi: 'Deneme Urun 2', miktar: 1, kdv_orani: 0 }
    ]
  });
  assert.equal(kayit.status, 200);
  const { data: { kalemler: [s] } } = await istemci.get(yol);
  assert.equal(s.birim_fiyat, 0.00125);
  assert.equal(s.maliyet.para_birimi, 'EUR');
  assert.equal(s.maliyet.tutar, 1.25);
  assert.equal(s.birim_maliyet, 0.001);
  const { data: { satirlar } } = await istemci.get(`${yol}/mal-kabul-onizleme`);
  assert.equal(satirlar[0].birim_fiyat_kdv_dahil, 0.00125);
  assert.equal(satirlar[1].birim_fiyat_kdv_haric, null);
  const { data: { maddeler } } = await istemci.get(`${yol}/kontrol`);
  assert.match(maddeler.find((m) => m.kod === 'toplam').detay.join(' '), /tutarı eksik satır/);
});

test('depo karşılaştırması aynı üründe dövizi TL maliyetiyle birleştirmez', async (t) => {
  const { sunucuBaslat, girisliIstemci } = require('./helpers');
  const sunucu = await sunucuBaslat();
  t.after(() => sunucu.kapat());
  const { db } = require('../server/db');
  const istemci = await girisliIstemci(sunucu.base, 'eczaci');
  const id = Number(db.prepare('INSERT INTO ilaclar (ad) VALUES (?)').run('Deneme Urun 1').lastInsertRowid);
  const fatura = db.prepare(`INSERT INTO faturalar (sube_id, kaynak, tedarikci_ad, tarih, para_birimi)
    VALUES (1, 'elle', ?, '2026-01-01', ?)`);
  const satir = db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, ilac_id, miktar, mf, tutar, kdv_orani)
    VALUES (?, 1, 'Deneme Urun 1', ?, 3, 1, ?, 0)`);
  for (const [tedarikci, kod, tutar] of [['Deneme Depo 1', 'TRY', 10.01], ['Deneme Depo 2', 'EUR', 1]]) {
    satir.run(fatura.run(tedarikci, kod).lastInsertRowid, id, tutar);
  }
  const { status, data } = await istemci.get('/api/faturalar/depo-karsilastirma?bas=2026-01-01&bit=2026-01-31');
  assert.equal(status, 200);
  const urun = data.urunler.find((u) => u.ilac_id === id);
  assert.deepEqual(urun.depolar.map((d) => [d.tedarikci, d.tutar]), [['Deneme Depo 1', 10.01]]);
  assert.equal(urun.en_iyi_maliyet, 2.5025);
  assert.equal(urun.olasi_tasarruf, 0);
});

test('XML fiyat baz adedini, sayısal iskonto işaretini ve satır masrafını uygular', () => {
  const { satirlar: [s] } = faturaCoz(xml(`
    <InvoicedQuantity>10</InvoicedQuantity>
    <Price><PriceAmount>60</PriceAmount><BaseQuantity>5</BaseQuantity></Price>
    <AllowanceCharge><ChargeIndicator>0</ChargeIndicator><Amount>10</Amount></AllowanceCharge>
    <AllowanceCharge><ChargeIndicator>1</ChargeIndicator><Amount>2</Amount></AllowanceCharge>
    <TaxTotal><TaxSubtotal><Percent>20</Percent></TaxSubtotal></TaxTotal>`,
  '<AllowanceCharge><ChargeIndicator>1</ChargeIndicator><Amount>3</Amount></AllowanceCharge>'));
  assert.equal(s.liste_fiyati, 12);
  assert.equal(s.iskonto, 10);
  assert.equal(s.maliyet.hesaplanan_tutar, 112);
  assert.equal(s.tutar, 115);
  assert.equal(s.kdv_tutari, 23);
});

test('XML düşük fiyatı bedelsiz saymaz ve MF satırını belge sırasından bağımsız birleştirir', () => {
  const satir = (adet, fiyat, birim) => `<InvoiceLine>
    <InvoicedQuantity unitCode="${birim}">${adet}</InvoicedQuantity><Price><PriceAmount>${fiyat}</PriceAmount></Price>
    <Item><Name>Deneme Urun 1</Name><StandardItemIdentification><ID>8699504010012</ID></StandardItemIdentification></Item>
  </InvoiceLine>`;
  const { satirlar } = faturaCoz(`<Invoice><DocumentCurrencyCode>TRY</DocumentCurrencyCode>
    ${satir(1, 0, 'C62')}${satir(10, 12, 'C62')}${satir(1, 0.001, 'C62')}${satir(2, 0, 'BX')}
  </Invoice>`);
  assert.deepEqual(satirlar.map((s) => [s.adet, s.mf, s.tutar]), [[10, 1, 120], [1, 0, 0], [2, 0, 0]]);
});

test('XML para kodunu doğrular ve başka para birimindeki satır toplamını kullanmaz', () => {
  const icerik = `<InvoicedQuantity>1</InvoicedQuantity><Price><PriceAmount currencyID="TRY">2</PriceAmount></Price>
    <LineExtensionAmount currencyID="USD">50</LineExtensionAmount>`;
  const gecerli = faturaCoz(xml(icerik).replace('>TRY<', '>try<'));
  assert.equal(gecerli.fatura.para, 'TRY');
  assert.equal(gecerli.satirlar[0].tutar, 2);
  const gecersiz = faturaCoz(xml(icerik).replace('>TRY<', '>TRY-USD<'));
  assert.equal(gecersiz.fatura.para, null);
  assert.equal(gecersiz.satirlar[0].tutar, null);
  assert.ok(gecersiz.uyarilar.some((u) => /para birimi.*geçersiz/i.test(u)));
});

test('netBirim eski KDV ve alt kuruşlu tutar sözleşmesini korur', () => {
  assert.deepEqual(netBirim({ miktar: 2, tutar: 0.009 }), { haric: 0, dahil: 0 });
  assert.deepEqual(netBirim({ miktar: 2, tutar: -0.01 }), { haric: -0, dahil: -0 });
});

test('XML içe aktarma belge navlununu fiyat uyuşmazlığı saymaz', async (t) => {
  const { sunucuBaslat, girisliIstemci } = require('./helpers');
  const sunucu = await sunucuBaslat();
  t.after(() => sunucu.kapat());
  const istemci = await girisliIstemci(sunucu.base, 'eczaci');
  const belge = xml(`
    <InvoicedQuantity>2</InvoicedQuantity><LineExtensionAmount>20</LineExtensionAmount>
    <Price><PriceAmount>10</PriceAmount></Price>
    <TaxTotal><TaxSubtotal><Percent>0</Percent></TaxSubtotal></TaxTotal>`, `
    <IssueDate>2026-01-01</IssueDate>
    <AllowanceCharge><ChargeIndicator>true</ChargeIndicator><Amount>5</Amount></AllowanceCharge>
    <LegalMonetaryTotal><TaxExclusiveAmount>25</TaxExclusiveAmount><PayableAmount>25</PayableAmount></LegalMonetaryTotal>`);
  const yanit = await fetch(`${sunucu.base}/api/faturalar/xml`, {
    method: 'POST', headers: { Cookie: istemci.cerez(), 'Content-Type': 'application/xml' }, body: belge
  });
  assert.equal(yanit.status, 201);
  const { id } = await yanit.json();
  const yol = `/api/faturalar/${id}`;
  const { data } = await istemci.get(yol);
  assert.equal(data.kalemler[0].tutar, 25);
  assert.deepEqual(data.uyarilar, []);
  assert.equal((await istemci.put(yol, { notlar: 'Deneme Notu' })).status, 200);
  assert.deepEqual((await istemci.get(yol)).data.uyarilar, []);
});
