'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const OG = require('../server/faturaOgrenme');

describe('öğrenen okuma: e-fatura numarası karşılaştırması', () => {
  const baslik = (no) => ({ fatura_no: no, tarih: '2026-12-03', vade_tarihi: null, toplam: 110, kdv: 10, kdv_haric: 100 });
  const kalem = [{ miktar: 1, tutar: 100, barkod: null }];
  for (const [a, b, fark] of [
    ['IS02026017373767', 'ISQ2026017373767', false],
    ['OLI2026000000582', 'Q112026000000SBZ', false],
    ['IS02026017373767', 'ISQ2026017373768', true],
    ['IS0', 'ISQ', true]
  ]) {
    it(`OCR karşılaştırması: ${a} ve ${b}`, () => {
      const f = OG.kritikFarklar({ baslik: baslik(a), kalemler: kalem }, { baslik: baslik(b), kalemler: kalem });
      assert.equal(f.includes('fatura_no'), fark);
    });
  }
  it('yerel geçerli 16 haneli numara bulduysa yapay zekânın bozuk numarası fark sayılmaz', () => {
    const f = OG.kritikFarklar({ baslik: baslik('ABC2026000000123'), kalemler: kalem }, { baslik: baslik('2026000000123'), kalemler: kalem });
    assert.equal(f.includes('fatura_no'), false);
  });
  it('iki taraf da geçerli ama farklı numaraysa fark sayılır', () => {
    const f = OG.kritikFarklar({ baslik: baslik('ABC2026000000123'), kalemler: kalem }, { baslik: baslik('ABC2026000000999'), kalemler: kalem });
    assert.ok(f.includes('fatura_no'));
  });
  it('yerel numara geçerli biçimde değilse fark sayılır', () => {
    const f = OG.kritikFarklar({ baslik: baslik('6186065072'), kalemler: kalem }, { baslik: baslik('ABC2026000000123'), kalemler: kalem });
    assert.ok(f.includes('fatura_no'));
  });
});
