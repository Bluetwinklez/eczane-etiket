// "Vade Tarihi" / "Son Ödeme Tarihi" yazılı birden çok ödeme günü: en erkeni yazılır, hepsi uyarıda sayılır. Bütün veriler uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');
const { metindenOdemeSekli, odemeSekliBelirle } = require('../server/odemeSekli');

// 1 satır: 10 kutu × 27,27 = 272,73; %10 KDV 27,27; toplam 300,00
const belge = (...vadeler) => `DENEME ECZA DEPOSU
VKN: 1234567890
Fatura No: TKS2027000000001
Fatura Tarihi: 05.03.2027
1 DENEME KREM 8691234567890 10 KUTU 27,273 %0 %10 27,27 272,73
Ara Toplam: 272,73 TL
Hesaplanan KDV: 27,27 TL
Genel Toplam: 300,00 TL
${vadeler.join('\n')}`;
const oku = (...vadeler) => {
  const metin = belge(...vadeler);
  const { baslik: b, kaynak: { uyarilar } } = metindenFaturaCoz(metin);
  const odeme = odemeSekliBelirle({ metin, tarih: '2027-03-05', belge_vadesi: b.vade_tarihi, toplam: 300 });
  const yalnizMetin = odemeSekliBelirle({ metin, tarih: '2027-03-05', toplam: 300 });
  return { vade: b.vade_tarihi, sonuc: [b.vade_tarihi, odeme.vade_tarihi, yalnizMetin.vade_tarihi], taksit: uyarilar.filter((u) => /taksit var/.test(u)), odeme };
};
const hepsi = (gun) => [gun, gun, gun];
const NISAN = '1. Taksit Vade Tarihi: 20.04.2027 150,00 TL';
const MAYIS = '2. Taksit Vade Tarihi: 20.05.2027 150,00 TL';

test('numaralı taksitler hangi sırada yazılırsa yazılsın en erken gün alınır, uyarı iki tarihi ve tutarı sayar', () => {
  for (const sira of [[NISAN, MAYIS], [MAYIS, NISAN], [`${MAYIS}  ${NISAN}`]]) {
    const r = oku(...sira);
    assert.deepEqual(r.sonuc, hepsi('2027-04-20'), sira.join(' / '));
    assert.equal(r.taksit.length, 1);
    assert.match(r.taksit[0], /^Faturada 2 taksit var:/);
    assert.match(r.taksit[0], /20\.04\.2027 – 150,00/);
    assert.match(r.taksit[0], /20\.05\.2027 – 150,00/);
    assert.match(r.odeme.dayanak, /2 ödeme günü/);
  }
});

test('düz "Vade Tarihi" ve "Son Ödeme Tarihi" etiketleri de toplanır', () => {
  for (const satirlar of [
    ['Vade Tarihi: 10.02.2028', 'Vade Tarihi: 10.01.2028'],
    ['Son Ödeme Tarihi: 10.02.2028', 'Son Ödeme Tarihi: 10.01.2028'],
    ['Vade Tarihi: 10.02.2028', 'Son Ödeme Tarihi: 10.01.2028'],
    ['Vade Tarihi: 10.02.2028  Vade Tarihi: 10.01.2028'],
    ['VADE TARİHİ 10/02/2028 Tutar: 150,00', 'VADE TARİHİ 10/01/2028 Tutar: 150,00']
  ]) {
    const r = oku(...satirlar);
    assert.deepEqual(r.sonuc, hepsi('2028-01-10'), satirlar.join(' / '));
    assert.equal(r.taksit.length, 1);
    assert.match(r.taksit[0], /10\.02\.2028/);
    assert.match(r.taksit[0], /10\.01\.2028/);
  }
});

test('tek gün taksit sayılmaz: tek satır, iki etikette aynı gün, her sayfada yinelenen satır', () => {
  for (const satirlar of [
    ['Vade Tarihi: 20.04.2027'],
    ['Vade Tarihi: 20.04.2027', 'Son Ödeme Tarihi: 20.04.2027'],
    ['Vade Tarihi: 20.04.2027 300,00', 'Vade Tarihi: 20.04.2027 300,00'],
    ['Vade Tarihi: 20.04.2027', 'Vade = 20.04.2027 | 300,00']
  ]) {
    const r = oku(...satirlar);
    assert.deepEqual(r.sonuc, hepsi('2027-04-20'), satirlar.join(' / '));
    assert.deepEqual(r.taksit, []);
  }
});

test('fatura gününden önceki tarih (eski borç hatırlatması) ödeme günü olmaz', () => {
  const r = oku('Vade Tarihi: 20.04.2027', 'Önceki fatura son ödeme tarihi: 01.02.2027');
  assert.deepEqual(r.sonuc, hepsi('2027-04-20'));
  assert.deepEqual(r.taksit, []);
});

test('ortalama vade ve "Vade = tarih | tutar" satırları eski kuralıyla kalır', () => {
  const ortalama = 'Vade Tarihi: 20.05.2027\nOrtalama Vade Tarihi: 05.05.2027\nVade Tarihi: 20.04.2027';
  assert.equal(metindenOdemeSekli(ortalama).vade, '2027-05-05');
  assert.equal(oku('Vade = 20.05.2027 | 150,00', 'Vade = 20.04.2027 | 150,00').vade, '2027-04-20');
  assert.equal(metindenOdemeSekli('Vade Tarihi: 20.04.2027').dayanak, "Metinde 'Vade Tarihi: 20.04.2027'");
});

test('ilk taksidin tarihi okunamadıysa sonraki taksidin günü yazılmaz', () => {
  const r = oku('1. Taksit Vade Tarihi: 2?.04.2027 150,00 TL', MAYIS);
  assert.equal(r.vade, null);
  assert.match(r.taksit[0], /tarihi okunamadı.*20\.05\.2027/);
  assert.equal(r.sonuc[1], null);
});
