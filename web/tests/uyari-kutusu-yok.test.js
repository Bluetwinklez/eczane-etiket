const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

test('Web panelinde tarayıcı uyarı kutuları çağrılmaz', () => {
  const kok = join(__dirname, '../public/js');
  const haric = new Set(['api.js', 'giris.js', 'tema-baslangic.js', 'musteri-ekrani.js']);
  const cagri = /(?:\b(?:confirm|alert|prompt)|\b(?:window|globalThis)\s*\[\s*['"](?:confirm|alert|prompt)['"]\s*\])\s*(?:\?\.\s*)?\(/g;
  const bulunanlar = [];
  for (const dosya of readdirSync(kok, { recursive: true })) {
    if (!dosya.endsWith('.js') || haric.has(dosya)) continue;
    const kaynak = readFileSync(join(kok, dosya), 'utf8');
    for (const eslesme of kaynak.matchAll(cagri)) {
      const satir = kaynak.slice(0, eslesme.index).split('\n').length;
      bulunanlar.push(`${dosya}:${satir}`);
    }
  }
  assert.deepEqual(bulunanlar, []);
});

test('Depo iadesi onay beklerken ikinci kez başlatılamaz ve vazgeçince tekrar denenebilir', async () => {
  const Views = {};
  const bekleyenOnay = Promise.withResolvers();
  const dugme = { dataset: { g: '0' }, disabled: false };
  const olaylar = {};
  const alan = { value: '90', addEventListener() {} };
  const panel = {
    addEventListener: (ad, isleyici) => { olaylar[ad] = isleyici; },
    querySelectorAll: () => [{ dataset: { parti: '1' } }],
    querySelector: () => ({ value: '2' })
  };
  let onaySayisi = 0;
  runInNewContext(readFileSync(require.resolve('../public/js/views/depoIade.js'), 'utf8'), {
    Views, document: { getElementById: () => alan }, WebDil: { t: String }, SayiAlani: { engel: () => false },
    UI: {
      kilitli: (f) => f,
      esc: String, tl: String, toast: assert.fail,
      onay: () => { onaySayisi += 1; return bekleyenOnay.promise; }
    },
    Api: {
      get: async (yol) => yol.includes('/adaylar')
        ? { gruplar: [{ tedarikci_id: 1, tedarikci_adi: 'Deneme Depo 1', toplam: 0, kalemler: [] }] }
        : [],
      post: () => assert.fail('Vazgeçilen iade gönderildi')
    }
  });
  await Views.depoIade.render(panel);
  const tikla = () => olaylar.click({ target: { closest: (secici) => secici === '.di-iade' ? dugme : null } });
  const ilk = tikla();
  const ikinci = tikla();
  bekleyenOnay.resolve(false);
  await Promise.all([ilk, ikinci]);
  assert.equal(onaySayisi, 1);
  assert.equal(dugme.disabled, false);
  await tikla();
  assert.equal(onaySayisi, 2);
});
