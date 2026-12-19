const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const kaynak = readFileSync(require.resolve('../public/js/views/veriTasima.js'), 'utf8');

test('aktarım yoklamaları ve geçmiş yenilemesi aktarımın sayfasına aittir', async () => {
  const dugme = { addEventListener() {} };
  const kutular = {
    '#vt-govde': { querySelector: (secici) => kutular[secici], querySelectorAll: () => [] },
    '#vt-dosya': {},
    '#vt-ilerleme': { isConnected: true },
    '#vt-ilerleme-yazi': {},
    '#vt-aktarim-tekrar': dugme,
    '#vt-gecmis': { isConnected: true }
  };
  const container = { querySelector: (secici) => kutular[secici] };
  const istekler = [];
  let istekSayfasi;
  let yoklama = 0;
  const sonuc = { toplam: 1, islenen: 1, sonuclar: [] };
  const bekle = runInNewContext(kaynak.replace('  Views.veriTasima = view;', '  globalThis.bekle = aktarimSonucunuBekle;') + '\nbekle;', {
    Api: {
      async get(rota) {
        istekler.push([rota, istekSayfasi]);
        if (rota.endsWith('/aktarimlar')) return { aktarimlar: [] };
        return { ...sonuc, durum: ++yoklama === 1 ? 'suruyor' : 'tamamlandi' };
      }
    },
    SayfaIsleri: {
      istek(sayfa, calistir) {
        istekSayfasi = sayfa;
        try {
          return calistir();
        } finally {
          istekSayfasi = undefined;
        }
      },
      pencereAc: () => ({ querySelector: () => dugme, dataset: {} }),
      yoklamaBekle: () => Promise.resolve()
    },
    sessionStorage: { removeItem() {} },
    setTimeout: queueMicrotask
  });

  assert.equal(await bekle(container, { id: 'ornek' }), true);
  assert.deepEqual(istekler, [
    ['/api/veri-tasima/aktarim/ornek', container],
    ['/api/veri-tasima/aktarim/ornek', container],
    ['/api/veri-tasima/aktarimlar', container]
  ]);
});
