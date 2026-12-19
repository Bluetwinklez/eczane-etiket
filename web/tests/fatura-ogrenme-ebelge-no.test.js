'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const OG = require('../server/faturaOgrenme');

describe('öğrenen okuma: e-fatura numarası karşılaştırması', () => {
  const baslik = (no) => ({ fatura_no: no, tarih: '2026-12-03', vade_tarihi: null, toplam: 110, kdv: 10, kdv_haric: 100 });
  const kalem = [{ miktar: 1, tutar: 100, barkod: null }];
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
