'use strict';
process.env.ECZANEM_DB_PATH = ':memory:';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { kritikFarklar } = require('../server/faturaOgrenme');

const fatura = (kalem = {}, baslik = {}) => ({
  baslik: { toplam: 110, kdv: 10, kdv_haric: 100, ...baslik },
  kalemler: [{ miktar: 7, tutar: 864.15, ...kalem }]
});

describe('öğrenen okuma: kuruş yuvarlama payları', () => {
  it('yerel ve yapay zekâ satırında bir kuruşluk fark eşit sayılır', () => {
    assert.deepEqual(kritikFarklar(fatura(), fatura({ tutar: 864.14 })), []);
  });

  for (const [miktar, sinir] of [[1, 2], [4, 2], [5, 2], [7, 3], [10, 5], [100, 50], [2.5, 2], [6.5, 3]]) {
    it(`${miktar} adet için ${sinir} kuruş kabul edilir, bir kuruş fazlası farktır`, () => {
      for (const yon of [-1, 1]) {
        for (const fazla of [0, 1]) {
          const a = fatura({ miktar, tutar: 100 });
          const b = fatura({ miktar, tutar: (10000 + yon * (sinir + fazla)) / 100 });
          const beklenen = fazla ? ['kalem_1'] : [];
          assert.deepEqual(kritikFarklar(a, b), beklenen);
          assert.deepEqual(kritikFarklar(b, a), beklenen);
        }
      }
    });
  }

  it('miktardaki küçük farklar ve barkod veya kalem sayısı farkları korunur', () => {
    for (const miktar of [8, 7.0001, 6.9999, null, undefined]) {
      assert.deepEqual(kritikFarklar(fatura(), fatura({ miktar })), ['kalem_1']);
    }
    assert.deepEqual(kritikFarklar(fatura({ miktar: '7' }), fatura()), []);
    assert.deepEqual(kritikFarklar(fatura({ barkod: 'SYN-A' }), fatura({ barkod: 'SYN-B' })), ['kalem_1']);
    assert.deepEqual(kritikFarklar(fatura(), { ...fatura(), kalemler: [] }), ['kalem_sayisi']);
  });

  for (const alan of ['toplam', 'kdv', 'kdv_haric']) {
    it(`${alan} başlığı için bir kuruş kabul edilir, iki kuruş farktır`, () => {
      const a = fatura();
      for (const yon of [-1, 1]) {
        for (const fark of [1, 2]) {
          const b = fatura({}, { [alan]: (a.baslik[alan] * 100 + yon * fark) / 100 });
          assert.deepEqual(kritikFarklar(a, b), fark === 1 ? [] : [alan]);
        }
      }
      assert.deepEqual(kritikFarklar(a, fatura({}, { [alan]: null })), [alan]);
      assert.deepEqual(kritikFarklar(fatura({}, { [alan]: null }), fatura({}, { [alan]: undefined })), []);
    });
  }

  it('eksik satır tutarı sıfır veya dolu tutarla eşit sayılmaz', () => {
    assert.deepEqual(kritikFarklar(fatura({ tutar: null }), fatura({ tutar: undefined })), []);
    for (const tutar of [0, 864.15]) {
      assert.deepEqual(kritikFarklar(fatura({ tutar: null }), fatura({ tutar })), ['kalem_1']);
    }
  });
});
