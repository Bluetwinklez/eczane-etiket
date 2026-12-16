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
  // "00" gün ayın son günü
  assert.equal(GS1.karekodCoz(`010869950401001221X${GS}17280200`).skt, '2028-02-29');
  // Seri numarası olmayan karekod: GTIN ve SKT var, seri yok
  const serisiz = GS1.karekodCoz('01086995040100121729123110P9');
  assert.equal(serisiz.seri_no, null);
  assert.equal(serisiz.barkod, '8699504010012');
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
