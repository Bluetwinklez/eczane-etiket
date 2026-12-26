const test = require('node:test');
const assert = require('node:assert/strict');
const GS1 = require('../public/mobil/gs1.js');
const sunucu = require('../server/karekod');

const GS = '\x1d';
const ozet = (k) => k && { gtin: k.gtin, seri_no: k.seri_no, skt: k.skt, parti_no: k.parti_no };
const BEKLENEN = { gtin: '08699504010012', seri_no: 'SN0042', skt: '2027-03-31', parti_no: 'LOT7' };

test('sunucu ve telefon aynı GS1 çözücüyü kullanır', () => {
  assert.equal(sunucu.karekodCoz, GS1.karekodCoz);
  assert.equal(sunucu.karekodMu, GS1.karekodMu);
});

test('FNC1/GS ayırıcının farklı biçimleri aynı sonucu verir', () => {
  const govde = (ayrac) => `010869950401001221SN0042${ayrac}17270331${ayrac}10LOT7`;
  for (const ayrac of [GS, '<GS>', '{GS}', '<FNC1>', '[FNC1]', 'è', '|', '\\x1d']) {
    assert.deepEqual(ozet(GS1.karekodCoz(govde(ayrac))), BEKLENEN, JSON.stringify(ayrac));
  }
  // Başta FNC1 (zxing GS1 DataMatrix çıktısı) ve sembol tanımlayıcı, sonda fazladan GS
  assert.deepEqual(ozet(GS1.karekodCoz(GS + govde(GS) + GS)), BEKLENEN);
  assert.deepEqual(ozet(GS1.karekodCoz(']d2' + govde(GS))), BEKLENEN);
  assert.deepEqual(ozet(GS1.karekodCoz(']Q3' + govde(GS))), BEKLENEN);
  assert.deepEqual(ozet(GS1.karekodCoz('(01)08699504010012(21)SN0042(17)270331(10)LOT7')), BEKLENEN);
});

test('değişken uzunluklu alanlar: GS kaybolsa da sıra farklı olsa da ayrılır', () => {
  // GS yok: seri no 17 ile, parti sonda
  assert.deepEqual(ozet(GS1.karekodCoz('010869950401001221SN004217270331' + '10LOT7')), BEKLENEN);
  // Parti önce, seri sonda
  assert.deepEqual(ozet(GS1.karekodCoz(`010869950401001210LOT7${GS}17270331${GS}21SN0042`)), BEKLENEN);
  // 1 ve 20 karakterlik seri sınırları
  assert.equal(GS1.karekodCoz('0108699504010012211').seri_no, '1');
  assert.equal(GS1.karekodCoz('010869950401001221' + 'A'.repeat(20)).seri_no, 'A'.repeat(20));
  // Seri numarası olmayan karekod: GTIN ve SKT var, seri yok
  const serisiz = GS1.karekodCoz('01086995040100121729123110P9');
  assert.equal(serisiz.seri_no, null);
  assert.equal(serisiz.barkod, '8699504010012');
});

test('GS1 tarihleri takvimde var olmalı ve eksik tarih kabul edilmez', () => {
  for (const tarih of ['270231', '280230', '270431', '271301', '270229', '27023', '']) {
    assert.equal(GS1.tarihCevir(tarih), null, tarih);
    for (const ai of ['11', '15', '17']) {
      assert.equal(GS1.karekodCoz(`(01)08699504010012(${ai})${tarih}`), null, `${ai} ${tarih}`);
    }
  }
  assert.equal(GS1.tarihCevir('280229'), '2028-02-29');
  assert.equal(GS1.tarihCevir('000229'), '2000-02-29');
  assert.equal(GS1.karekodCoz('010869950401001221SN17270231'), null);
  assert.equal(GS1.karekodCoz('010869950401001221SN1727023'), null);
  assert.equal(GS1.karekodCoz('010869950401001221SN1727023117270301'), null);
  assert.equal(GS1.karekodCoz('(01)08699504010012(17)270231(17)270301'), null);
});

test('parti sonundaki 17, ayırıcı eksikken ikinci bir SKT sayılmaz', () => {
  const kod = GS1.karekodCoz('010869950401001221DENEME1727123110PARTI17');
  assert.equal(kod?.skt, '2027-12-31');
  assert.equal(kod.parti_no, 'PARTI17');
});

test('GS1 gün 00, artık yılda ve normal yılda ayın son günüdür', () => {
  assert.equal(GS1.karekodCoz(`010869950401001221X${GS}17280200`).skt, '2028-02-29');
  assert.equal(GS1.tarihCevir('270200'), '2027-02-28');
  assert.equal(GS1.tarihCevir('270400'), '2027-04-30');
});

test('bozuk karekod reddedilir', () => {
  for (const bozuk of [
    '', '   ', '8699504010012', // düz barkod karekod değildir
    '01869950401001221SN', // 13 haneli GTIN
    '01086995040100A221SN', // harfli GTIN
    '010869950401001221' + 'A'.repeat(21), // 21 karakterlik seri
    `010869950401001221SN${GS}17271331`, // 13. ay
    '010869950401001299XX', // bilinmeyen AI
    `010869950401001221A${GS}21B`, // aynı AI iki kez
    '21SN0042' + GS + '17270331', // GTIN yok
    '(01)08699504010012(21)', // boş seri
    '01' + '0'.repeat(14) + '21' + 'X'.repeat(240)
  ]) {
    assert.equal(GS1.karekodCoz(bozuk), null, JSON.stringify(bozuk));
  }
});

test('karekod ve düz barkod tanıma, GTIN anahtarı', () => {
  assert.equal(GS1.karekodMu('010869950401001221SN'), true);
  assert.equal(GS1.karekodMu(']d2010869950401001221SN'), true);
  assert.equal(GS1.karekodMu('8699504010012'), false);
  assert.equal(GS1.barkodMu('8699504010012'), true);
  assert.equal(GS1.barkodMu('86995040'), true);
  assert.equal(GS1.barkodMu('869950401'), false);
  assert.equal(GS1.barkodMu('https://ornek.test'), false);
  assert.equal(GS1.gtinAnahtar('08699504010012'), GS1.gtinAnahtar('8699504010012'));
});

// Sabit tohumlu üreteç: her koşuda aynı kodlar denenir
function uretec(tohum) {
  let t = tohum;
  return () => { t = (t + 0x6d2b79f5) | 0; let x = Math.imul(t ^ (t >>> 15), 1 | t); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}
const metinUret = (r, harfler, enAz, enCok) => Array.from({ length: enAz + Math.floor(r() * (enCok - enAz + 1)) }, () => harfler[Math.floor(r() * harfler.length)]).join('');
const RAKAM = '0123456789';
const HARFLI = 'ABCDEFGHJKLMNPRSTUVYZ0123456789';
const G = '08690000300001';

test('sondaki lot, içinde 21, 11, 15 ya da 17 geçse de bütün okunur', () => {
  for (const lot of ['115838', '480112', 'AB1524', '274218', '171234', 'L17290101', '2117']) {
    for (const [ad, kod, seri] of [
      ['serili', `01${G}21SN1${GS}1729063010${lot}`, 'SN1'],
      ['serili, ayırıcısız', `01${G}21SN11729063010${lot}`, 'SN1'],
      ['serisiz', `01${G}1729063010${lot}`, null],
      ['serisiz, sonda GS', `01${G}1729063010${lot}${GS}`, null],
      ['lot başta', `01${G}10${lot}${GS}17290630`, null]
    ]) {
      assert.deepEqual(ozet(GS1.karekodCoz(kod)), { gtin: G, seri_no: seri, skt: '2029-06-30', parti_no: lot }, `${ad} ${lot}`);
    }
  }
});

test('ayırıcı gönderen okuyucuda sondaki alan bölünmez', () => {
  assert.deepEqual(ozet(GS1.karekodCoz(`01${G}17290630${GS}10L721SN5`)), { gtin: G, seri_no: null, skt: '2029-06-30', parti_no: 'L721SN5' });
  assert.deepEqual(ozet(GS1.karekodCoz(`01${G}1729063021SN10L7${GS}`)), { gtin: G, seri_no: 'SN10L7', skt: '2029-06-30', parti_no: null });
  assert.equal(GS1.karekodCoz(`01${G}1729063010${'1'.repeat(11)}21${'2'.repeat(11)}${GS}`), null, '20 karakteri aşan alan tahminle bölünmez');
});

test('ayırıcısız kodda alan sırası', () => {
  const oku = (govde) => { const k = GS1.karekodCoz('01' + G + govde); return k && [k.seri_no, k.parti_no, k.skt, k.uretim_tarihi, Boolean(k.seri_belirsiz)]; };
  assert.deepEqual(oku('21SN1112501011729063010L7'), ['SN1', 'L7', '2029-06-30', '2025-01-01', true]);
  assert.deepEqual(oku('112501011729063010L7'), [null, 'L7', '2029-06-30', '2025-01-01', false]);
  assert.deepEqual(oku('10L71729063021SN5'), ['SN5', 'L7', '2029-06-30', null, false]);
  assert.deepEqual(oku('1027421817290630'), [null, '274218', '2029-06-30', null, false]);
  // Lot ile seri birlikte 20 karakteri aşıyorsa tek alan olamaz; tek bölünme yeri kesindir
  assert.deepEqual(oku('1729063010LOT777777721SERI5555555'), ['SERI5555555', 'LOT7777777', '2029-06-30', null, false]);
  assert.deepEqual(oku('1729063010LOT772177721SERI5555555').slice(-1), [true]);
  assert.deepEqual(oku('21SN510L717290630'), ['SN5', 'L7', '2029-06-30', null, true]);
  // Takvimde olmayan tarih kendi yerindeyken lota ya da seriye gömülmez
  for (const govde of ['21SN11727023110L7', '21SN11727133110L7', '10L717270231', '10L71727023121SN5', '1727023110L7', '21SN1172702311729063010L7']) {
    assert.equal(oku(govde), null, govde);
  }
  // Tarih kendi yerinde okunduysa lot içindeki 17 tarih sayılmaz; ayı 99 olan "tarih" de seriden koparılmaz
  assert.deepEqual(oku('21SN11729063010AB17270231'), ['SN1', 'AB17270231', '2029-06-30', null, false]);
  assert.deepEqual(oku('21AB179999121729063010L7'), ['AB17999912', 'L7', '2029-06-30', null, false]);
});

test('sayım okumasında tahmin edilen seri kullanılmaz, kesin seri kullanılır', () => {
  const oku = (govde) => GS1.rafOkumasiCoz('01' + G + govde).karekod;
  assert.equal(oku('21SN510L717290630').seri_no, null);
  assert.equal(oku('1729063010LOT772177721SERI5555555').seri_no, null);
  assert.equal(oku('21SN51729063010L7').seri_no, 'SN5');
  // Üretim tarihine benzeyen son ayrılınca iki kutunun serisi aynı kalırdı
  for (const son of ['01', '02']) assert.equal(oku(`2152152001${son}1729063010L7`).seri_no, null);
});

test('sabit tohumlu tarama: farklı kutular aynı seriye düşmez, lot ve seri doğru okunur', () => {
  for (const [ad, harfler] of [['sayısal', RAKAM], ['harfli', HARFLI]]) {
    const r = uretec(20261225);
    const gorulen = new Map();
    const hata = {};
    for (let i = 0; i < 1500; i++) {
      const lot = metinUret(r, harfler, 4, 10);
      const seri = String(i).padStart(4, '0') + metinUret(r, harfler, 6, 10); // her kutunun serisi ayrıdır
      for (const [bicim, govde, beklenen] of [
        ['serili GS', `21${seri}${GS}1729063010${lot}`, [seri, lot]],
        ['lot başta GS', `10${lot}${GS}1729063021${seri}`, [seri, lot]],
        ['lot ortada GS', `21${seri}${GS}10${lot}${GS}17290630`, [seri, lot]],
        ['serisiz', `1729063010${lot}`, [null, lot]],
        ['serili GS yok', `21${seri}1729063010${lot}`, [seri, lot]],
        ['lot başta GS yok', `10${lot}1729063021${seri}`, [seri, lot]],
        ['serisiz lot başta GS yok', `10${lot}17290630`, [null, lot]]
      ]) {
        const k = GS1.karekodCoz(`01${G}${govde}`);
        if (k?.seri_no !== beklenen[0] || k?.parti_no !== beklenen[1]) hata[bicim] = (hata[bicim] || 0) + 1;
        const sayimSeri = GS1.rafOkumasiCoz(`01${G}${govde}`).karekod?.seri_no;
        if (!sayimSeri) continue;
        const a = bicim + sayimSeri;
        assert.ok(!gorulen.has(a) || gorulen.get(a) === govde, `${ad} ${bicim}: ${govde} ile ${gorulen.get(a)} aynı seri sayıldı`);
        gorulen.set(a, govde);
      }
    }
    for (const bicim of ['serili GS', 'lot başta GS', 'lot ortada GS', 'serisiz']) assert.equal(hata[bicim], undefined, `${ad} ${bicim}`);
    for (const [bicim, n] of Object.entries(hata)) assert.ok(n <= 6, `${ad} ${bicim}: 1500 kodda ${n} hata`);
  }
});
